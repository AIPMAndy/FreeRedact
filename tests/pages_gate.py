"""Assemble the exact static release and verify its public bytes and browser UX."""
import argparse
import contextlib
import hashlib
import shutil
import threading
import time
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import quote, urljoin
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[1]
ROOT_FILES = ("index.html", "app.js", "detector.js", "style.css", "favicon.svg",
              "og-cover.svg", "llms.txt", "llms-full.txt", "AGENTS.md", "index.md",
              "robots.txt", "sitemap.xml", "site-analytics.js")
WATERMARK_FILES = ("index.html", "styles.css", "favicon.svg", "manifest.webmanifest",
                   "sw.js", "og-cover.svg", "index.md")
LINKS = ("https://x.com/AIPMAndy", "https://metaver.vip/", "https://www.a6no1.cn/", "https://a.a6no1.cn/", "https://game.a6no1.cn/", "https://metaver.vip/services")


def assemble(destination):
    destination.mkdir(parents=True, exist_ok=False)
    paths = [Path(name) for name in ROOT_FILES]
    paths += [Path("FreeWatermark") / name for name in WATERMARK_FILES]
    paths += sorted(p.relative_to(ROOT) for p in (ROOT / "FreeWatermark/src").glob("*.js"))
    paths.append(Path(".well-known/ai-catalog.json"))
    for relative in paths:
        target = destination / relative
        target.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(ROOT / relative, target)
    (destination / ".nojekyll").touch()


def check_bytes(base, destination, attempts):
    files = sorted(p for p in destination.rglob("*") if p.is_file() and p.name != ".nojekyll")
    assert files, "Empty release"
    for attempt in range(attempts):
        errors = []
        for path in files:
            relative = path.relative_to(destination).as_posix()
            url = urljoin(base, quote(relative))
            try:
                with urlopen(Request(url, headers={"Cache-Control": "no-cache", "User-Agent": "FreeRedact-release-QA/1.0"}), timeout=15) as response:
                    actual = response.read()
                    assert response.status == 200, response.status
                expected = path.read_bytes()
                assert actual == expected, "SHA-256 mismatch"
            except Exception as error:
                errors.append(f"{relative}: {error}")
        if not errors:
            for path in files:
                print("HTTP 200 SHA-256", hashlib.sha256(path.read_bytes()).hexdigest(), path.relative_to(destination).as_posix())
            return
        print(f"Attempt {attempt + 1}/{attempts}: {errors}", flush=True)
        if attempt + 1 < attempts:
            time.sleep(10)
    raise AssertionError("Release not yet available byte-for-byte")


def check_entry_routes(base, destination):
    # Directory entry URLs must match index.html, not merely its explicit path.
    for route in ("", "FreeWatermark/"):
        with urlopen(Request(urljoin(base, route), headers={"Cache-Control": "no-cache",
                     "User-Agent": "FreeRedact-release-QA/1.0"}), timeout=15) as response:
            assert response.status == 200, response.status
            actual = response.read()
        expected = (destination / route / "index.html").read_bytes()
        assert actual == expected, f"Entry route mismatch: {route or '/'}"
        print("ENTRY HTTP 200 SHA-256", hashlib.sha256(actual).hexdigest(), route or "/")


@contextlib.contextmanager
def local_server(destination):
    server = ThreadingHTTPServer(("127.0.0.1", 0), partial(SimpleHTTPRequestHandler, directory=str(destination)))
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/"
    finally:
        server.shutdown()
        server.server_close()


def browser_check(base, screenshots):
    from playwright.sync_api import sync_playwright, expect
    screenshots.mkdir(parents=True, exist_ok=True)
    pages = (
        ("redact", "", ".author-panel", "#copyWechatBtn", "#authorWechat", "#copyWechatStatus", "#demoBtn", "#canvas"),
        ("watermark", "FreeWatermark/", ".footer", "#copyWechat", "#wechatValue", "#wechatStatus", "#emptyDemoBtn", "#previewCanvas"),
    )
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch()
        for name, path, section, button, value, status, demo, canvas in pages:
            for width in (360, 390, 1280):
                for theme in ("light", "dark"):
                    context = browser.new_context(locale="zh-CN",viewport={"width": width, "height": 900},
                        color_scheme=theme, reduced_motion="reduce", has_touch=width < 500,
                        permissions=["clipboard-read", "clipboard-write"])
                    page = context.new_page()
                    errors = []
                    page.on("pageerror", lambda error: errors.append(str(error)))
                    # Wait for module scripts and initialization, then use the real
                    # input method for this viewport. Never retry a failed user action.
                    response = page.goto(urljoin(base, path), wait_until="networkidle")
                    assert response and response.status == 200
                    demo_button = page.locator(demo)
                    demo_button.scroll_into_view_if_needed()
                    expect(demo_button).to_be_enabled()
                    try:
                        if width < 500:
                            demo_button.tap()
                        else:
                            demo_button.click()
                        expect(page.locator(canvas)).to_be_visible(timeout=15000)
                        if name == "watermark":
                            expect(page.locator("#fileCount")).to_have_text("已选择 1 张")
                            expect(page.locator("#downloadBtn")).to_be_enabled()
                    except Exception:
                        page.screenshot(path=str(screenshots / f"FAILED-{name}-{width}-{theme}.png"), full_page=True)
                        if name == "watermark":
                            print("DEMO DIAGNOSTIC", page.locator("#imageMeta").inner_text(),
                                  page.locator("#fileCount").inner_text(), errors, flush=True)
                        raise
                    contact = page.locator(section)
                    contact.scroll_into_view_if_needed()
                    for link in LINKS:
                        expect(contact.locator(f'a[href="{link}"]')).to_be_visible()
                    expect(page.locator(value)).to_contain_text("AIPMAndy")
                    assert page.locator(value).evaluate("(el)=>getComputedStyle(el).userSelect") == "text"
                    copy = page.locator(button)
                    copy.focus()
                    expect(copy).to_be_focused()
                    if width < 500:
                        copy.tap()
                    else:
                        copy.press("Enter")
                    expect(page.locator(status)).to_contain_text("已复制")
                    assert page.evaluate("navigator.clipboard.readText()") == "AIPMAndy"
                    assert page.evaluate("document.documentElement.scrollWidth <= innerWidth+1")
                    contact.screenshot(path=str(screenshots / f"{name}-{width}-{theme}.png"))
                    page.evaluate("""() => Object.defineProperty(navigator,'clipboard',{
                        configurable:true,value:{writeText:async()=>{throw new Error('denied')}}})""")
                    copy.click()
                    expect(page.locator(status)).to_contain_text("复制未成功")
                    assert not errors, errors
                    context.close()
                    print(f"PASS {name} {width} {theme}: demo, visible links, real clipboard, rejected copy, focus, overflow")
        browser.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("assemble", "verify"))
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--base", help="Public project URL; omit to test assembled bytes on localhost")
    parser.add_argument("--screenshots", type=Path, default=Path("tests/pages-qa"))
    parser.add_argument("--attempts", type=int, default=1)
    args = parser.parse_args()
    if args.mode == "assemble":
        assemble(args.directory)
    elif args.base:
        base = args.base.rstrip("/") + "/"
        check_bytes(base, args.directory, args.attempts)
        check_entry_routes(base, args.directory)
        browser_check(base, args.screenshots)
        check_bytes(base, args.directory, 1)
        check_entry_routes(base, args.directory)
    else:
        with local_server(args.directory) as base:
            check_bytes(base, args.directory, 1)
            browser_check(base, args.screenshots)


if __name__ == "__main__":
    main()
