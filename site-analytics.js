/*
 * 独立站通用访问埋点 —— 上报到 metaver.vip 后台统计（/admin/analytics）
 *
 * 用法：把本文件放到站点根目录，在每个 HTML 页面的 </head> 前加：
 *   <script src="/site-analytics.js" defer></script>
 * 子路径站点（如 GitHub Pages 的 /FreePhoto/）也可以用绝对路径 /site-analytics.js。
 * 单文件小游戏可以把整段内容直接内联进 <script> 标签。
 *
 * 设计要点：
 * - 无框架依赖，兼容静态页与 Vite SPA；拦截 history.pushState/replaceState 与 popstate/hashchange，
 *   所以前端路由跳转也会记为一次 PAGE_VIEW。
 * - 用 text/plain 发送 JSON：属于 CORS 安全列表内的简单请求，不触发预检，
 *   少一次网络往返，页面卸载时上报成功率更高。
 * - 站点标识由服务端按 Origin 白名单判定，本脚本不传 site，也无法伪造其他站点数据；
 *   白名单在 andy-homepage 的 lib/analytics.ts (ANALYTICS_COLLECT_ORIGINS)。
 * - 所有异常静默处理，埋点失败绝不影响页面。
 */
(function () {
  "use strict";

  var ENDPOINT = "https://metaver.vip/api/analytics/collect";
  var SESSION_KEY = "site_analytics_session";
  var PLAIN_TEXT = "text/plain;charset=UTF-8";

  function sessionId() {
    try {
      var value = window.localStorage.getItem(SESSION_KEY);
      if (!value) {
        value =
          window.crypto && typeof window.crypto.randomUUID === "function"
            ? window.crypto.randomUUID()
            : "s-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2);
        window.localStorage.setItem(SESSION_KEY, value);
      }
      return value;
    } catch (e) {
      return undefined;
    }
  }

  function currentPath() {
    return window.location.pathname || "/";
  }

  function send(payload) {
    var body;
    try {
      body = JSON.stringify(payload);
    } catch (e) {
      return;
    }

    try {
      if (navigator.sendBeacon) {
        var blob = new Blob([body], { type: PLAIN_TEXT });
        if (navigator.sendBeacon(ENDPOINT, blob)) return;
      }
    } catch (e) {
      /* 降级到 fetch */
    }

    try {
      fetch(ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": PLAIN_TEXT },
        body: body,
        keepalive: true,
        mode: "cors",
        credentials: "omit"
      }).catch(function () {});
    } catch (e) {
      /* 埋点失败不影响页面 */
    }
  }

  var lastPath = null;

  function trackPageView() {
    var path = currentPath();
    if (path === lastPath) return;
    lastPath = path;
    send({
      type: "PAGE_VIEW",
      path: path,
      sessionId: sessionId(),
      referrer: document.referrer || undefined
    });
  }

  // SPA 路由：pushState/replaceState 不会触发任何原生事件，需要包装。
  ["pushState", "replaceState"].forEach(function (name) {
    var original = window.history && window.history[name];
    if (typeof original !== "function") return;
    window.history[name] = function () {
      var result = original.apply(this, arguments);
      trackPageView();
      return result;
    };
  });
  window.addEventListener("popstate", trackPageView);
  window.addEventListener("hashchange", trackPageView);

  document.addEventListener(
    "click",
    function (event) {
      var node = event.target;
      var element =
        node && typeof node.closest === "function"
          ? node.closest("a, button")
          : null;
      if (!element) return;

      var target =
        element.tagName === "A" && element.href
          ? element.href
          : element.getAttribute("data-analytics-target") ||
            element.getAttribute("aria-label") ||
            element.getAttribute("type") ||
            "button";
      var label = (
        element.getAttribute("data-analytics-label") ||
        element.getAttribute("aria-label") ||
        element.getAttribute("title") ||
        element.textContent ||
        ""
      )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 128);

      send({
        type: "CLICK",
        path: currentPath(),
        target: String(target).slice(0, 512),
        label: label || undefined,
        sessionId: sessionId()
      });
    },
    true
  );

  trackPageView();
})();