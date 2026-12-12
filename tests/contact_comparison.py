"""Compare actual baseline and candidate at three viewports. Keep CSP enabled."""
import contextlib
import sys
import threading
from pathlib import Path
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from functools import partial
from playwright.sync_api import sync_playwright, expect

ROOT=Path(__file__).resolve().parents[1]
@contextlib.contextmanager
def host(root):
    server=ThreadingHTTPServer(('127.0.0.1',0),partial(SimpleHTTPRequestHandler,directory=str(root)))
    thread=threading.Thread(target=server.serve_forever,daemon=True)
    thread.start()
    try:
        yield f'http://127.0.0.1:{server.server_port}'
    finally:
        server.shutdown()
        server.server_close()

with host(Path(sys.argv[1])) as before, host(ROOT) as after, sync_playwright() as p:
    browser=p.chromium.launch()
    for label,path,selector in [('redact','/','.author-panel'),('watermark','/FreeWatermark/','.footer')]:
        for width in (360,390,1280):
            for theme in ('light','dark'):
                for version,origin in [('before',before),('after',after)]:
                    ctx=browser.new_context(locale='zh-CN',viewport={'width':width,'height':900},color_scheme=theme,reduced_motion='reduce',has_touch=width<500,permissions=['clipboard-read','clipboard-write'])
                    page=ctx.new_page()
                    page.goto(origin+path,wait_until='domcontentloaded')
                    section=page.locator(selector)
                    section.scroll_into_view_if_needed()
                    section.screenshot(path=str(ROOT/'tests'/f'{label}-{version}-{width}-{theme}.png'))
                    if version=='after':
                        for url in ('https://metaver.vip/','https://www.a6no1.cn/','https://metaver.vip/services'):
                            expect(section.locator(f'a[href="{url}"]')).to_be_visible()
                        assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
                        if label=='watermark':
                            btn=page.locator('#copyWechat')
                            assert page.locator('#wechatValue').evaluate('(el)=>getComputedStyle(el).userSelect')=='text'
                            btn.focus()
                            expect(btn).to_be_focused()
                            if width<500:
                                btn.tap()
                            else:
                                btn.press('Enter')
                            expect(page.locator('#wechatStatus')).to_contain_text('已复制')
                            assert page.evaluate('navigator.clipboard.readText()')=='AIPMAndy'
                            page.evaluate("""() => Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText:async()=>{throw new Error('denied')}}})""")
                            btn.click()
                            expect(page.locator('#wechatStatus')).to_contain_text('复制未成功')
                    ctx.close()
                print(f'PASS {label}: before/after {width} {theme}')
    browser.close()
