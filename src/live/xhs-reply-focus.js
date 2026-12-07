/**
 * 小红书中控台 · 评论区「回复」自动聚焦（2026-12-07 建，v1）
 * ============================================================
 * 【问题（用户原话）】「点回复别人的评论，点了打算直接打字，但光标聚焦没有在
 *   输入框，这属于平台 bug，我想通过插件完善它」。
 *   平台现状：评论区**常驻展开**，底部常驻一个 textarea（占位「按 Enter 发送
 *   消息」、0/40 计数、灰色「发送」）；点「回复」后平台把「@名字」写进框，却
 *   **不给焦点**，而且 **@名字 后面不带空格**，用户接着打字会跟名字粘在一起。
 *
 * 【现行口径（v1 · 用户选「方案①」）】先按稳健启发式落地，真机跑了再收敛：
 *   ① 在评论区范围内，用户一点（非输入框本身），下一拍就尝试把焦点放进
 *      底部那枚常驻 textarea，光标放到末尾；
 *   ② 若末尾紧贴「@名字」且其后无空白 → 补一个空格（只追加，不清空、不替换）；
 *   ③ 认不到唯一输入框 / 用户已把焦点移到别处 → 静默放弃，绝不硬抢。
 *   真机若出现「点评论想阅读却被抢焦点」这类误触发，再按结构报告收窄判据。
 *
 * 【为什么是事件委托 + 轮询而非改 DOM】平台由 React 管，直接改值/插节点会被
 *   冲掉；这里只在点击后短暂轮询（平台写 @名字 是异步的），确认落定后再动。
 *
 * 【开关】xhsReplyFocus（小红书专用行，默认开）。dycReadFlags() 返回 Promise。
 * ============================================================
 */
(function () {
  'use strict';

  // 防重复注入（SPA 路由回切 / 脚本意外重跑）
  if (window.__dycXhsReplyFocusLoaded) return;
  window.__dycXhsReplyFocusLoaded = true;

  /* 评论区范围（与 xhs-scroll.js 同口径的容器集合） */
  var COMMENT_SEL = '.comment-container,.comment-detail,.comment-list,.comments,'
    + '[class*="comment-popover"],[class*="comment-panel"]';

  /* 底部常驻输入框的占位片段 —— 强锚点，与搜索框认「请输入商品名称」同思路 */
  var INPUT_PH = '按 Enter 发送消息';

  /* 点击后等平台写「@名字」并落定的观察窗 */
  var WATCH_MS = 1200;
  var TICK_MS = 60;

  var flags = {};
  var flagsReady = false;
  var runToken = 0;   // ★ 声明必须早于 runFocus 的首次调用点（铁律 24）

  /* ---------- 页面判定 ---------- */
  function onCtrlPage() {
    try {
      var pat = window.DYC_PAGE_PATTERNS;
      return !!(pat && pat.xhsCtrl && pat.xhsCtrl.test(location.href));
    } catch (e) { return false; }
  }

  function shouldRun() {
    return flagsReady && onCtrlPage() && flags.xhsReplyFocus !== false;
  }

  /* ---------- 小工具 ---------- */
  function visible(el) {
    if (!el || el.nodeType !== 1) return false;
    var r;
    try { r = el.getBoundingClientRect(); } catch (e) { return false; }
    return r.width > 0 && r.height > 0;
  }

  function ours(el) {
    return !!(el && el.nodeType === 1 && el.closest && el.closest('[data-dyc-skip]'));
  }

  function inComments(el) {
    if (!el || el.nodeType !== 1 || !el.closest) return false;
    try { return !!el.closest(COMMENT_SEL); } catch (e) { return false; }
  }

  function noteDiag(detail, result) {
    try {
      var d = window.__dycDiag;
      if (d && typeof d.note === 'function') d.note('回复聚焦', detail, result);
    } catch (e) { /* 诊断失败不许影响功能 */ }
  }

  function say(message, type, opts) {
    try {
      if (typeof setStatus === 'function') {
        setStatus(message, type, Object.assign({ source: '回复聚焦' }, opts || {}));
      }
    } catch (e) { /* 状态条不可用不影响功能本身 */ }
  }

  function guard(label, fn) {
    return function () {
      try { return fn.apply(this, arguments); }
      catch (e) {
        noteDiag(label + '｜' + (e && e.message), '出错');
      }
    };
  }

  /* ---------- 找底部那枚常驻输入框 ---------- */

  /**
   * 在评论区范围内按占位文本认出「回复输入框」。
   * 只认唯一命中；多个或零个都返回 null（宁可不聚焦，也不聚焦错的框）。
   */
  function findInput() {
    var all;
    try { all = document.querySelectorAll('textarea'); } catch (e) { return null; }
    var hit = null;
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (ours(el)) continue;
      if (!visible(el)) continue;
      var ph = el.getAttribute('placeholder') || '';
      if (ph.indexOf(INPUT_PH) === -1) continue;
      if (!inComments(el)) continue;
      if (hit) return null;          // 命中多于一个 → 不猜
      hit = el;
    }
    return hit;
  }

  /* ---------- 光标与空格 ---------- */

  /** 末尾是否紧贴「@名字」且其后没有空白（@ 与名字之间不断行，名字不含空白） */
  function endsWithAtNameNoSpace(v) {
    return /@[^\s@]+$/.test(v);
  }

  /** 末尾是否已是「@名字 + 空白」—— 说明已有人补过空格，不用再补 */
  function endsWithAtNameThenSpace(v) {
    return /@[^\s@]+\s$/.test(v);
  }

  /** 把光标放到末尾 */
  function caretToEnd(el) {
    try {
      var n = (el.value || '').length;
      el.setSelectionRange(n, n);
    } catch (e) { /* 没 setSelectionRange 就交给 focus 默认 */ }
  }

  /**
   * 在光标处插入一个空格。优先 execCommand（会触发平台的受控 input 事件，
   * React 能收到）；不支持时退回原生 value setter + 手动派发 input。
   * 只做「追加一个空格」，不改动已有内容。
   */
  function insertSpace(el) {
    try {
      if (document.execCommand && document.execCommand('insertText', false, ' ')) {
        return true;
      }
    } catch (e) { /* 退回下面 */ }

    try {
      var v = el.value || '';
      var next = v + ' ';
      var proto = Object.getPrototypeOf(el);
      var desc = Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(el, next);
      else el.value = next;
      try {
        el.dispatchEvent(new Event('input', { bubbles: true }));
      } catch (e2) { /* 老内核没有 Event 构造器 */ }
      caretToEnd(el);
      return true;
    } catch (e3) { return false; }
  }

  /* ---------- 主流程 ---------- */

  /**
   * 点一次评论区后：等到输入框落定 → 聚焦 → 末尾紧贴 @名字则补空格。
   * @param {number} token 本次点击的令牌，期间有新点击则放弃旧的
   */
  function runFocus(token) {
    var started = Date.now();
    var focusedOnce = false;
    var spacedOnce = false;

    var tick = guard('聚焦', function () {
      if (token !== runToken) return;                 // 有更新的点击，放弃
      if (!shouldRun()) return;

      var el = findInput();
      if (el) {
        /* 只在「焦点还没进这个框」时补一次聚焦，不重复硬抢；
         * 若平台其实已聚焦、只是缺空格，也要把本框纳入后续空格处理。 */
        if (!focusedOnce) {
          if (document.activeElement !== el) {
            try { el.focus(); } catch (e) { /* 忽略 */ }
            caretToEnd(el);
            noteDiag('评论区点击｜已聚焦输入框', '已聚焦');
          }
          focusedOnce = true;
        }

        if (focusedOnce) {
          var v = el.value || '';
          var tail = v.slice(-24);
          if (!spacedOnce && endsWithAtNameNoSpace(v)) {
            caretToEnd(el);
            if (insertSpace(el)) {
              spacedOnce = true;
              noteDiag('紧贴 @名字｜已补空格｜尾「' + tail + '」', '已补空格');
            }
          } else if (endsWithAtNameThenSpace(v) || (!v)) {
            /* 已有空格，或平台还没写入 @名字：前者收工，后者继续等 */
            if (endsWithAtNameThenSpace(v)) { noteDiag('末尾已有空格｜不再补', '无需处理'); return; }
          } else if (v) {
            /* 有内容但不是 @ 结尾 —— 用户已在打字或普通评论，收工，别添乱 */
            return;
          }
        }

        if (spacedOnce) return;
      }

      if (Date.now() - started >= WATCH_MS) {
        if (!focusedOnce) noteDiag('等不到唯一输入框｜' + (Date.now() - started) + 'ms', '未聚焦');
        return;
      }
      setTimeout(tick, TICK_MS);
    });
    tick();
  }

  /* ---------- 触发点 ---------- */

  document.addEventListener('click', guard('点击', function (e) {
    if (!shouldRun()) return;
    var t = e.target;
    if (!t || t.nodeType !== 1) return;
    if (ours(t)) return;

    /* 点在输入框 / 可编辑区 / 输入框外壳内：用户本来就在打字，不干预 */
    try {
      if (t.closest('textarea, [contenteditable="true"], .d-input-wrapper')) return;
    } catch (e2) { /* 忽略 */ }

    /* 只在评论区范围内生效 */
    if (!inComments(t)) return;

    /* 用户若已把焦点落在别处的可编辑元素上，不抢 */
    var a = document.activeElement;
    if (a && a !== t && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT' || a.isContentEditable)) {
      return;
    }

    var token = ++runToken;
    setTimeout(guard('触发', function () { runFocus(token); }), 0);
  }), true);

  /* ---------- 启停 ---------- */

  function start() {
    dycReadFlags().then(function (f) {
      flags = f || {};
      flagsReady = true;
    }, function () { /* 读不到就等 onChanged 救场 */ });

    if (typeof dycWatchFlags === 'function') {
      dycWatchFlags(function (f) { flags = f || {}; flagsReady = true; });
    }
  }

  (function waitForFlags() {
    var waited = 0;
    function tryStart() {
      if (typeof dycReadFlags === 'function') { start(); return; }
      waited += 50;
      if (waited < 5000) setTimeout(tryStart, 50);
      else start();
    }
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', tryStart, { once: true });
    } else {
      tryStart();
    }
  })();
})();
