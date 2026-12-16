/**
 * 视频号助手中控台 · 隐藏「结束直播」按钮（2026-12-16）
 * ============================================================
 * 【需求】用户令：把屏蔽掉【结束直播】的按钮做成功能，默认启用，
 *   兼容三种布局（中控台布局：原生 / 常规 / 极简）。
 *
 * 【做法】
 *   只做视觉屏蔽，不删节点、不改布局：
 *     opacity: 0 + pointer-events: none，外加点击/回车捕获拦截。
 *   保留按钮原有盒子与尺寸 ⇒ 顶栏排版（wx-top-row 以「结束直播」左缘
 *   为右边界）与中控台三档布局（wx-live-layout 只改列/侧栏）都不受影响，
 *   切到哪一档都照常隐藏；关掉开关即恢复原样。
 *
 *   1. 深穿透查找（document + open shadowRoot + 同源 iframe）：wujie
 *      微前端把中控台放在 shadow 内，主文档样式进不去，必须按元素所在根
 *      分别注入 <style>（与 wx-live-layout / wx-top-row 同一手法）。
 *   2. 命中范围只认顶栏操作区里的「结束直播」按钮，不误伤弹窗里的同名
 *      确认按钮；类名兜底 + 运行时文案标记两条腿走路。
 *   3. 开关 wxHideEndLive（wxChannels 分组，默认开）订阅 storage 即时生效；
 *      离开页面或关开关时摘掉全部样式、标记与事件监听。
 * ============================================================
 */
(function dycWxHideEndLive() {
  'use strict';

  if (window.__DYC_WX_HIDE_END_LIVE__) return;
  window.__DYC_WX_HIDE_END_LIVE__ = true;

  if (typeof dycReadFlags !== 'function') return;

  var FLAG = 'wxHideEndLive';
  var PAGE_RE = /^\/platform\/live\/liveBuild(?:\/|[?#]|$)/;
  var ATTR = 'data-dyc-wx-hide-end';
  var STYLE_ID = 'dyc-wx-hide-end-live-style';
  var TICK_MS = 400;
  var DEEP_MS = 1000;
  var MAX_DEPTH = 8;
  var NODE_BUDGET = 20000;

  var flags = null;
  var applied = false;
  var timer = null;
  var lastDeep = 0;
  var marked = [];             // 当前打标的按钮
  var rootsState = [];         // [{root, style, onDown, onClick, onKey}]

  function clean(s) {
    return String(s == null ? '' : s).replace(/\u00a0/g, ' ').trim();
  }

  function isPage() {
    try { return PAGE_RE.test(String(location.pathname || '')); } catch (e) { return false; }
  }

  function enabled() {
    return !!flags && flags[FLAG] !== false;
  }

  function isExtNode(el) {
    if (!el || !el.getAttribute) return false;
    if (el.id && (el.id.indexOf('dyb-') === 0 || el.id.indexOf('dyc-') === 0)) return true;
    return false;
  }

  /** 是否顶栏操作区里的「结束直播」按钮 */
  function isEndButton(el) {
    if (!el || el.nodeType !== 1) return false;
    if (isExtNode(el)) return false;
    var txt = '';
    try { txt = clean(el.textContent); } catch (e) { txt = ''; }
    if (txt.indexOf('结束直播') === -1) return false;
    var cls = '';
    try { cls = String(el.className || ''); } catch (e2) { cls = ''; }
    if (/(^|\s)lc-basic-info__btn--danger(?:\s|$)/.test(cls)) return true;
    try {
      if (el.closest && el.closest('.lc-basic-info__actions')) return txt === '结束直播';
    } catch (e3) { /* 忽略 */ }
    return false;
  }

  /* ---------- 穿透查找（document / open shadowRoot / 同源 iframe） ---------- */

  function iframeDocOf(el) {
    try {
      var d = el.contentDocument;
      return d && d.documentElement ? d : null;
    } catch (e) { return null; }
  }

  function collectRoots() {
    var out = [];
    var queue = [{ root: document, depth: 0 }];
    var budget = NODE_BUDGET;
    while (queue.length && budget > 0) {
      var item = queue.shift();
      if (!item || !item.root) continue;
      out.push(item.root);
      if (item.depth >= MAX_DEPTH) continue;
      var els;
      try { els = item.root.querySelectorAll('*'); } catch (e) { continue; }
      for (var i = 0; i < els.length && budget > 0; i++) {
        budget--;
        var el = els[i];
        if (isExtNode(el)) continue;
        if (el.shadowRoot) queue.push({ root: el.shadowRoot, depth: item.depth + 1 });
        if (el.tagName === 'IFRAME') {
          var d = iframeDocOf(el);
          if (d) queue.push({ root: d, depth: item.depth + 1 });
        }
      }
    }
    return out;
  }

  function findButtons() {
    var roots = collectRoots();
    var out = [];
    for (var i = 0; i < roots.length; i++) {
      var list;
      try {
        list = roots[i].querySelectorAll('button,[role="button"],a,.lc-basic-info__btn--danger');
      } catch (e) { continue; }
      for (var j = 0; j < list.length; j++) {
        if (isEndButton(list[j])) out.push(list[j]);
      }
    }
    return out;
  }

  /* ---------- 样式与事件拦截（按元素所在根分别注入） ---------- */

  function cssFor(root) {
    var isDoc = root && root.nodeType === 9;
    var pre = isDoc ? 'html body ' : '';
    var bases = [
      pre + '.lc-basic-info__actions .lc-basic-info__btn--danger',
      pre + '.lc-basic-info__actions [' + ATTR + '="1"]',
      pre + '[' + ATTR + '="1"]'
    ];
    var rules = [];
    for (var i = 0; i < bases.length; i++) {
      rules.push(bases[i] + ' { opacity: 0 !important; pointer-events: none !important; cursor: default !important; }');
      rules.push(bases[i] + ' * { pointer-events: none !important; }');
    }
    return rules.join('\n');
  }

  function blockedTarget(e) {
    var t = e && e.target;
    if (!t || t.nodeType !== 1) return false;
    try {
      if (t.closest('[' + ATTR + '="1"]')) return true;
    } catch (e1) { /* 忽略 */ }
    try {
      var b = t.closest('button,[role="button"],a');
      return !!(b && isEndButton(b));
    } catch (e2) { return false; }
  }

  function ensureRoot(root) {
    for (var i = 0; i < rootsState.length; i++) {
      if (rootsState[i].root === root) return rootsState[i];
    }
    var doc = (root && root.nodeType === 11) ? root.ownerDocument : root;
    if (!doc) doc = root;
    var style = null;
    try {
      var exist = root.querySelector ? root.querySelector('#' + STYLE_ID) : null;
      if (!exist) {
        style = (doc || document).createElement('style');
        style.id = STYLE_ID;
        style.textContent = cssFor(root);
        if (root.nodeType === 9) (root.head || root.documentElement).appendChild(style);
        else root.appendChild(style);
      } else {
        style = exist;
      }
    } catch (e) { style = null; }

    var onDown = function (ev) {
      if (!blockedTarget(ev)) return;
      try {
        ev.preventDefault();
        ev.stopPropagation();
        if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
      } catch (e3) { /* 忽略 */ }
    };
    var onClick = onDown;
    var onKey = function (ev) {
      var k = ev && ev.key;
      if (k !== 'Enter' && k !== ' ' && k !== 'Spacebar') return;
      onDown(ev);
    };
    try {
      root.addEventListener('pointerdown', onDown, true);
      root.addEventListener('mousedown', onDown, true);
      root.addEventListener('click', onClick, true);
      root.addEventListener('keydown', onKey, true);
    } catch (e4) { /* 忽略 */ }

    var item = { root: root, style: style, onDown: onDown, onClick: onClick, onKey: onKey };
    rootsState.push(item);
    return item;
  }

  function clearMarks() {
    for (var i = 0; i < marked.length; i++) {
      try { marked[i].removeAttribute(ATTR); } catch (e) { /* 节点可能已被换掉 */ }
    }
    marked = [];
  }

  function removeRootState(item) {
    if (!item) return;
    try {
      if (item.style && item.style.parentNode) item.style.parentNode.removeChild(item.style);
    } catch (e) { /* 忽略 */ }
    try {
      item.root.removeEventListener('pointerdown', item.onDown, true);
      item.root.removeEventListener('mousedown', item.onDown, true);
      item.root.removeEventListener('click', item.onClick, true);
      item.root.removeEventListener('keydown', item.onKey, true);
    } catch (e2) { /* 忽略 */ }
  }

  function clearAll() {
    clearMarks();
    for (var i = 0; i < rootsState.length; i++) removeRootState(rootsState[i]);
    rootsState = [];
    applied = false;
  }

  function scan() {
    var btns = findButtons();
    clearMarks();
    for (var i = 0; i < btns.length; i++) {
      var el = btns[i];
      try { el.setAttribute(ATTR, '1'); } catch (e) { continue; }
      marked.push(el);
      var root = null;
      try { root = el.getRootNode ? el.getRootNode() : (el.ownerDocument || document); } catch (e2) { root = null; }
      if (!root) root = el.ownerDocument || document;
      ensureRoot(root);
    }
    return btns.length;
  }

  /* 已标记的按钮是否还在页面上（平台重渲染会把节点换掉）
   * 保留供诊断判断当前标记是否仍有效；扫描节拍本身就按 DEEP_MS 重跑。 */
  function alive() {
    if (!marked.length) return false;
    for (var i = 0; i < marked.length; i++) {
      var el = marked[i];
      if (!el || !el.isConnected || el.getAttribute(ATTR) !== '1') return false;
    }
    for (var j = 0; j < rootsState.length; j++) {
      var st = rootsState[j];
      if (st.style && st.style.isConnected) continue;
      return false;
    }
    return true;
  }

  function tick(force) {
    if (!enabled() || !isPage()) {
      if (applied) clearAll();
      return;
    }
    applied = true;
    var now = Date.now();
    if (force || now - lastDeep >= DEEP_MS) {
      lastDeep = now;
      try { scan(); } catch (e) { /* 单拍失败下次再试 */ }
    }
  }

  function stop() {
    if (timer) { clearInterval(timer); timer = null; }
  }

  function start() {
    if (timer) return;
    timer = setInterval(function () { tick(false); }, TICK_MS);
    try {
      window.addEventListener('dyc:pagechange', function () { tick(true); });
      window.addEventListener('resize', function () { tick(true); });
    } catch (e) { /* 监听失败只影响即时性 */ }
    tick(true);
  }

  dycReadFlags().then(function (f) {
    flags = f || {};
    if (enabled()) start();
  });
  if (typeof dycWatchFlags === 'function') {
    dycWatchFlags(function (f) {
      flags = f || {};
      if (enabled()) start();
      else { clearAll(); stop(); }
    });
  }

  /* 诊断出口（调试/自测用） */
  window.dycWxHideEndLiveDiag = function () {
    return {
      on: !!(flags && flags[FLAG] !== false),
      page: isPage(),
      applied: applied,
      marked: marked.length,
      roots: rootsState.length
    };
  };
})();
