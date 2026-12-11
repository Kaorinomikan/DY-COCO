/**
 * 视频号「直播商品 · 在售」· 搜索后高亮（闪烁）
 * ============================================================
 * 【需求（2026-12-10 用户定）】
 *   「搜索闪烁……搬过来」。母版 = 抖店中控台的「原生搜索补闪烁」
 *   （search.js · 2026-10-14 用户定 #80：原生搜索定位到的商品，
 *   也要有全能搜索那种「涂关键词 + 闪三下」的效果）。
 *
 * 【抖店的两条硬口径，照搬】
 *   ① 扩展只做两件事：关键词涂底 + 命中行呼吸灯；**不改结果数、不造命中**。
 *   ② 优先认「平台自己高亮 / 定位的那一行」——那是平台的权威答案；
 *      识别不到才退到「已渲染行里按标题文本找第一个命中」；
 *      两条都空就取第一个可见行（过滤式搜索里它本来就是结果），
 *      一行都没有 ⇒ 明说，不猜。
 *
 * 【涂色用 CSS Custom Highlight API，不改一个字节的 DOM】
 *   抖店那版是往文本节点里插 <span>，代价是平台一重绘就得重标、
 *   还要盯着「被冲掉」的情况。视频号这页也是 React 渲染，所以改用
 *   ::highlight()：Range 只指向文本，节点被换掉时高亮自动消失，
 *   重标也不会污染平台的虚拟 DOM。
 *   内核不支持（没有 CSS.highlights）时**只闪不涂**，不谎报。
 *
 * 【触发】
 *   平台搜索框里按回车，或点它旁边的「搜索」按钮（capture 阶段先读关键词，
 *   平台随后清空输入框也丢不了）。不拦默认行为、不代点、不排队重搜。
 *
 * 【开关】wxSearchFlash（默认开，与 wxLocate 互相独立：
 *   序号定位关掉时搜索高亮仍然可用）。★ dycReadFlags() 返回 Promise。
 *
 * 2026-12-11 兼容：/platform/live/liveBuild 中控台同构（同款商品行），
 *   触发仍只认平台自己的搜索输入 / 搜索按钮；没有原生搜索框时不抢动作。
 * ============================================================
 */
(function dycWxSearchFlash() {
  'use strict';

  if (window.__DYC_WX_SEARCH_FLASH__) return;
  window.__DYC_WX_SEARCH_FLASH__ = true;

  var STYLE_ID = 'dyc-wx-flash-style';
  var GLOW_ID = 'dyc-wx-flash-glow';
  var MARK_CLASS = 'dyc-wx-mark';
  var HL_NAME = 'dyc-wx-kw';
  var SKIP_ATTR = 'data-dyc-skip';

  var ROW_SEL = '.table-row-wrap';
  var TITLE_SEL = '.textoverflow-popover-wrap';
  var ANCHOR_WORDS = ['搜索商品', '商品名称', '商品ID', '请输入'];
  var OVERLAY_SEL = '[class*="modal"],[class*="dialog"],[class*="drawer"],'
    + '[class*="popover"],[class*="popup"],[role="dialog"],[role="drawer"]';

  var POLL_MS = 100;
  var POLL_MAX = 1600;      // 等列表落稳的上限
  var GLOW_MS = 3000;
  var REMARK_MS = 1500;     // 涂色被冲掉的复查窗口（抖店同口径）

  var flags = {};
  var flagsReady = false;
  var started = false;
  var bound = false;
  var anchorInput = null;
  var lastShot = 0;
  var glowEl = null, glowTimer = 0;
  var posPatched = null, posBackup = '';
  var remarkTimer = null;
  var animRafs = [];

  /* ---------- 页面判定 ---------- */
  var ONSALE_RE = /^\/platform\/live\/commodity\/onsale(?:\/|[?#]|$)/;
  var LIVE_BUILD_RE = /^\/platform\/live\/liveBuild(?:\/|[?#]|$)/;
  function onPage() {
    try {
      var p = location.pathname;
      return ONSALE_RE.test(p) || LIVE_BUILD_RE.test(p);
    } catch (e) { return false; }
  }

  /* ---------- 小工具 ---------- */
  function clean(s) {
    return String(s == null ? '' : s)
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function visible(el) {
    if (!el || el.nodeType !== 1) return false;
    var r;
    try { r = el.getBoundingClientRect(); } catch (e) { return false; }
    return r.width > 0 && r.height > 0;
  }

  function inOverlay(el) {
    if (!el || el.nodeType !== 1 || !el.closest) return false;
    try { return !!el.closest(OVERLAY_SEL); } catch (e) { return false; }
  }

  function isOwn(el) {
    if (!el || el.nodeType !== 1) return true;
    try {
      if (el.getAttribute && el.getAttribute(SKIP_ATTR) !== null) return true;
      return !!(el.closest && (el.closest('#dyc-wx-locate') || el.closest('#' + GLOW_ID)));
    } catch (e) { return false; }
  }

  function say(message, type, opts) {
    try {
      if (typeof setStatus === 'function') {
        setStatus(message, type, Object.assign({ source: '搜索高亮' }, opts || {}));
      }
    } catch (e) { /* 消息盒子不可用不影响高亮 */ }
  }

  function sayQuiet(message, type) {
    say(message, type, { keepHistory: false });
  }

  function noteDiag(detail, result) {
    try {
      var d = window.__dycDiag;
      if (d && typeof d.note === 'function') d.note('搜索高亮', detail, result);
    } catch (e) { /* 诊断失败不许影响高亮 */ }
  }

  function rows() {
    var out = deepAll(ROW_SEL);
    var arr = [];
    for (var i = 0; i < out.length; i++) if (!isOwn(out[i])) arr.push(out[i]);
    return arr;
  }

  /* ---------- 深查询（商品区在 wujie 的 shadowRoot 里，document 查不到） ---------- */
  function deepAll(sel) {
    try {
      if (window.dycWxDeep && typeof window.dycWxDeep.queryAll === 'function') {
        return window.dycWxDeep.queryAll(sel);
      }
    } catch (e) { /* 退化 */ }
    try { return document.querySelectorAll(sel); } catch (e2) { return []; }
  }

  function rootOf(el) {
    try {
      if (window.dycWxDeep && typeof window.dycWxDeep.rootOf === 'function') {
        return window.dycWxDeep.rootOf(el);
      }
    } catch (e) { /* 退化 */ }
    try { return el.getRootNode ? el.getRootNode() : document; } catch (e2) { return document; }
  }

  function inShadow(row) {
    var r = rootOf(row);
    return !!(r && r.nodeType === 11);
  }

  function ownText(root) {
    if (!root) return '';
    var parts = [];
    try {
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          if (n.nodeType === 1) {
            if (n.getAttribute && n.getAttribute(SKIP_ATTR) !== null) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_SKIP;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      var n;
      while ((n = walker.nextNode())) parts.push(n.nodeValue || '');
    } catch (e) { return ''; }
    return clean(parts.join(' '));
  }

  function nameOf(row) {
    var el = row.querySelector(TITLE_SEL) || row.querySelector('.commodity-abstract');
    return el ? clean(ownText(el)) : '';
  }

  /* ---------- 找搜索框（与 wx-locate 同判据，独立一份） ---------- */
  function findAnchor() {
    if (anchorInput && anchorInput.isConnected && visible(anchorInput) && !inOverlay(anchorInput)) {
      return anchorInput;
    }
    anchorInput = null;
    var ins;
    try { ins = deepAll('input[placeholder]'); } catch (e) { ins = []; }
    for (var i = 0; i < ins.length; i++) {
      var el = ins[i];
      var ph = el.getAttribute('placeholder') || '';
      var hit = false;
      for (var w = 0; w < ANCHOR_WORDS.length; w++) {
        if (ph.indexOf(ANCHOR_WORDS[w]) > -1) { hit = true; break; }
      }
      if (!hit) continue;
      if (!visible(el) || inOverlay(el) || isOwn(el)) continue;
      anchorInput = el;
      return el;
    }
    try { ins = deepAll('input'); } catch (e2) { ins = []; }
    for (var j = 0; j < ins.length; j++) {
      var el2 = ins[j];
      var lab = (el2.getAttribute('aria-label') || '') + '|' + (el2.getAttribute('title') || '');
      var hit2 = false;
      for (var w2 = 0; w2 < ANCHOR_WORDS.length; w2++) {
        if (lab.indexOf(ANCHOR_WORDS[w2]) > -1) { hit2 = true; break; }
      }
      if (!hit2) continue;
      if (!visible(el2) || inOverlay(el2) || isOwn(el2)) continue;
      anchorInput = el2;
      return el2;
    }
    return null;
  }

  /* ---------- 呼吸灯（与定位器同一视觉：行内 absolute + inset:0） ---------- */
  /* 样式跟着元素走：行在 shadow 里时 document 的 <style> 对它无效 */
  var STYLE_CSS = [
      '#' + GLOW_ID + '{',
      '  position: absolute; inset: 0; pointer-events: none; z-index: 2147482000;',
      '  box-sizing: border-box; border-radius: 8px;',
      '  background: rgba(255,160,60,.22);',
      '  box-shadow: 0 0 0 2px rgba(255,150,40,.55) inset;',
      '  animation: dyc-wx-flash-breathe 1s ease-in-out 3;',
      '}',
      '@keyframes dyc-wx-flash-breathe{ 0%,100%{ opacity: .15; } 50%{ opacity: 1; } }',
      'mark.' + MARK_CLASS + '{ background: #ffe58f; color: inherit; border-radius: 2px; }',
      '::highlight(' + HL_NAME + '){ background-color: #ffe58f; color: inherit; }'
  ].join('\n');

  function ensureStyle(root) {
    var tree = root || document;
    try {
      if (window.dycWxDeep && typeof window.dycWxDeep.styleInto === 'function') {
        window.dycWxDeep.styleInto(tree, STYLE_ID, STYLE_CSS);
        return;
      }
    } catch (e) { /* 退化到手写注入 */ }
    var holder = (tree.nodeType === 9) ? (tree.head || tree.documentElement) : tree;
    if (!holder) return;
    var ex = null;
    try { ex = holder.querySelector('style#' + STYLE_ID); } catch (e2) { ex = null; }
    if (ex) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = STYLE_CSS;
    holder.appendChild(st);
  }

  function restoreRowPos() {
    if (!posPatched) return;
    try {
      if (posBackup) posPatched.style.position = posBackup;
      else posPatched.style.removeProperty('position');
    } catch (e) { /* 节点已被换掉 */ }
    posPatched = null;
    posBackup = '';
  }

  function glowOff() {
    if (glowTimer) { try { clearTimeout(glowTimer); } catch (e) { /* 忽略 */ } glowTimer = 0; }
    if (glowEl && glowEl.parentNode) {
      try { glowEl.parentNode.removeChild(glowEl); } catch (e2) { /* 忽略 */ }
    }
    glowEl = null;
    restoreRowPos();
  }

  function glowOn(row) {
    glowOff();
    if (!row || !row.isConnected) return;
    var rowRoot = rootOf(row);
    ensureStyle(rowRoot);
    var g = document.createElement('div');
    g.id = GLOW_ID;
    g.setAttribute(SKIP_ATTR, '1');
    try {
      var r = getComputedStyle(row).borderRadius;
      g.style.borderRadius = (r && r !== '0px') ? r : '8px';
    } catch (e) { g.style.borderRadius = '8px'; }
    try {
      if (getComputedStyle(row).position === 'static') {
        posBackup = row.style.position || '';
        row.style.position = 'relative';
        posPatched = row;
      }
    } catch (e2) { /* 读不到就赌 inset:0 */ }
    try {
      row.appendChild(g);
    } catch (e3) {
      g.style.position = 'fixed';
      try {
        var cr = row.getBoundingClientRect();
        g.style.left = cr.left + 'px';
        g.style.top = cr.top + 'px';
        g.style.width = cr.width + 'px';
        g.style.height = cr.height + 'px';
      } catch (e4) { /* 忽略 */ }
      var holder2 = (rowRoot && rowRoot.nodeType === 9) ? (rowRoot.body || rowRoot.documentElement) : rowRoot;
      if (holder2) { try { holder2.appendChild(g); } catch (e5) { /* 放弃 */ } }
    }
    glowEl = g;
    glowTimer = setTimeout(glowOff, GLOW_MS);
  }

  /* ---------- 关键词涂底 ----------
   * 文档树里走 CSS Custom Highlight（DOM 零改动）；
   * 但 ::highlight() 不跨 shadow 边界，商品行在 wujie 的 shadowRoot 里，
   * 那里只能插 <mark>（3 秒后自动拆掉，抖店早期同款做法）。
   */
  function canHighlight() {
    return !!(window.CSS && window.CSS.highlights && typeof window.Highlight === 'function');
  }

  function clearKw() {
    if (canHighlight()) {
      try { window.CSS.highlights.delete(HL_NAME); } catch (e) { /* 忽略 */ }
    }
    var marks = deepAll('mark.' + MARK_CLASS);
    for (var i = 0; i < marks.length; i++) {
      var m = marks[i];
      var p = m.parentNode;
      if (!p) continue;
      try {
        p.replaceChild(document.createTextNode(m.textContent || ''), m);
        if (p.normalize) p.normalize();
      } catch (e2) { /* 节点已被平台换掉 */ }
    }
  }

  /** 按文本节点切段插 <mark>：只在 shadow 里用 */
  function wrapNode(node, kw) {
    var t = node.nodeValue || '';
    if (!t) return 0;
    var low = t.toLowerCase(), kwLow = kw.toLowerCase();
    var idx = 0, at;
    var frag = document.createDocumentFragment();
    var count = 0;
    while ((at = low.indexOf(kwLow, idx)) > -1) {
      if (at > idx) frag.appendChild(document.createTextNode(t.slice(idx, at)));
      var m = document.createElement('mark');
      m.className = MARK_CLASS;
      m.setAttribute(SKIP_ATTR, '1');
      m.textContent = t.slice(at, at + kw.length);
      frag.appendChild(m);
      count++;
      idx = at + kw.length;
    }
    if (!count) return 0;
    if (idx < t.length) frag.appendChild(document.createTextNode(t.slice(idx)));
    try { node.parentNode.replaceChild(frag, node); } catch (e) { return 0; }
    return count;
  }

  function textNodesOf(row) {
    var out = [];
    try {
      var walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          var p = n.parentElement;
          if (p && (isOwn(p) || p.tagName === 'SCRIPT' || p.tagName === 'STYLE')) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      var node;
      while ((node = walker.nextNode())) out.push(node);
    } catch (e) { /* 空表 */ }
    return out;
  }

  function markKw(row, kw) {
    if (!row || !kw) return 0;
    var nodes = textNodesOf(row);
    var low = kw.toLowerCase();

    if (inShadow(row)) {
      var marked = 0;
      for (var i = 0; i < nodes.length; i++) {
        if ((nodes[i].nodeValue || '').toLowerCase().indexOf(low) === -1) continue;
        marked += wrapNode(nodes[i], kw);
      }
      return marked;
    }

    if (!canHighlight()) return 0;
    var ranges = [];
    for (var j = 0; j < nodes.length; j++) {
      var t = nodes[j].nodeValue || '';
      var lt = t.toLowerCase();
      var from = 0, at;
      while ((at = lt.indexOf(low, from)) > -1) {
        var r = document.createRange();
        r.setStart(nodes[j], at);
        r.setEnd(nodes[j], at + kw.length);
        ranges.push(r);
        from = at + kw.length;
      }
    }
    if (!ranges.length) return 0;
    try {
      var hl = new window.Highlight();
      for (var k = 0; k < ranges.length; k++) hl.add(ranges[k]);
      window.CSS.highlights.set(HL_NAME, hl);
    } catch (e2) { return 0; }
    return ranges.length;
  }

  /** 涂色还活着吗（Highlight 注册表 or shadow 里的 <mark>） */
  function kwAlive(row) {
    if (row && inShadow(row)) {
      try { return !!row.querySelector('mark.' + MARK_CLASS); } catch (e) { return false; }
    }
    try {
      var hl = window.CSS.highlights.get(HL_NAME);
      return !!(hl && hl.size);
    } catch (e2) { return false; }
  }

  function canPaint(row) {
    return inShadow(row) ? true : canHighlight();
  }

  /* ---------- 滚动 ---------- */
  function cancelAnims() {
    for (var i = 0; i < animRafs.length; i++) {
      try { cancelAnimationFrame(animRafs[i]); } catch (e) { /* 忽略 */ }
    }
    animRafs = [];
  }

  function maxTop(el) { return Math.max(0, el.scrollHeight - el.clientHeight); }

  function animateTo(el, target) {
    var start = el.scrollTop;
    if (Math.abs(target - start) < 1) {
      try { el.scrollTop = target; } catch (e0) { /* 忽略 */ }
      return;
    }
    var span = target - start;
    var t0 = 0;
    function step(ts) {
      if (!el.isConnected) return;
      if (!t0) t0 = ts;
      var p = Math.min(1, (ts - t0) / 300);
      var ease = 1 - Math.pow(1 - p, 3);
      try { el.scrollTop = start + span * ease; } catch (e) { return; }
      if (p < 1) { animRafs.push(requestAnimationFrame(step)); return; }
      try { el.scrollTop = target; } catch (e2) { /* 忽略 */ }
    }
    animRafs.push(requestAnimationFrame(step));
  }

  function scrollerOf(row) {
    if (typeof window.dycWxScrollableOf === 'function') {
      var s = window.dycWxScrollableOf(row);
      if (s) return s;
    }
    var node = row;
    for (var i = 0; i < 8 && node && node !== document.body; i++) {
      if (node.scrollHeight - node.clientHeight > 4) return node;
      node = node.parentElement;
    }
    return null;
  }

  /** 行不在可见区就补一次滚动（闪在屏幕外等于没闪） */
  function ensureVisible(row) {
    var sc = scrollerOf(row);
    if (!sc) {
      try {
        var r0 = row.getBoundingClientRect();
        if (r0.top < 0 || r0.bottom > window.innerHeight) {
          row.scrollIntoView({ block: 'center', behavior: 'smooth' });
        }
      } catch (e) { /* 忽略 */ }
      return;
    }
    var cr, sr;
    try { cr = row.getBoundingClientRect(); sr = sc.getBoundingClientRect(); } catch (e2) { return; }
    if (cr.top >= sr.top - 1 && cr.bottom <= sr.bottom + 1) return;
    var offset = cr.top - sr.top + sc.scrollTop;
    var target = offset - (sc.clientHeight - cr.height) / 2;
    target = Math.max(0, Math.min(target, maxTop(sc)));
    cancelAnims();
    animateTo(sc, target);
  }

  /* ---------- 认哪一行 ---------- */
  function platformRow() {
    var list = rows();
    /* ① 行自身带「高亮 / 当前」语义的类（抖店那边平台会给命中行加高亮类） */
    for (var i = 0; i < list.length; i++) {
      var cls = (typeof list[i].className === 'string') ? list[i].className : '';
      if (/highlight|current|checked|is-select/i.test(cls)) return list[i];
    }
    /* ② 行内部有高亮 / 选中标记 */
    for (var j = 0; j < list.length; j++) {
      var m = list[j].querySelector('[class*="highlight"],[class*="selected"]');
      if (m) return list[j];
    }
    return null;
  }

  function textRow(kw) {
    var list = rows();
    var low = kw.toLowerCase();
    for (var i = 0; i < list.length; i++) {
      if (nameOf(list[i]).toLowerCase().indexOf(low) > -1) return list[i];
    }
    return null;
  }

  function firstVisibleRow() {
    var list = rows();
    for (var i = 0; i < list.length; i++) {
      var r;
      try { r = list[i].getBoundingClientRect(); } catch (e) { continue; }
      if (r.height > 0 && r.bottom > 0 && r.top < window.innerHeight) return list[i];
    }
    return list.length ? list[0] : null;
  }

  /* ---------- 主流程 ---------- */
  function flash(kw, why) {
    if (!onPage()) return;
    var now = Date.now();
    if (now - lastShot < 600) return;     // 回车与按钮点击常成对触发，去抖
    lastShot = now;

    var word = clean(kw);
    var expired = false, done = false, timer = null, stopped = false;

    function finish(row, how) {
      if (expired || done) return;
      done = true;
      if (timer) { clearInterval(timer); timer = null; }
      if (!row) {
        sayQuiet('搜索后没找到商品行', 'warning');
        noteDiag((word || '空关键词') + '｜' + why, '未找到行');
        return;
      }
      ensureVisible(row);
      glowOn(row);
      if (!word) {
        say(nameOf(row) || '第一个商品', 'success', {
          count: '已闪', standalone: true, keepHistory: false
        });
        noteDiag(why + '｜空关键词', '闪第一个可见行（' + how + '）');
        return;
      }
      var hits = markKw(row, word);
      if (!hits && !canPaint(row)) {
        say('“' + word + '”', 'success', {
          count: '已闪', standalone: true,
          full: '当前内核不支持关键词涂底（CSS Custom Highlight），只做了闪烁。'
        });
      } else {
        say('“' + word + '”', 'success', {
          count: '已闪 ' + (hits ? '+ 涂色' : ''),
          standalone: true,
          full: hits ? undefined : '没在这行文字里找到关键词，只做了闪烁。'
        });
      }
      noteDiag(why + '｜' + word, '闪 ' + how + '｜涂色 ' + hits + ' 段');

      /* 涂色复查：平台重绘会把 Range 冲掉，1.5 秒内盯两次 */
      if (hits) {
        var checks = 0;
        if (remarkTimer) { clearTimeout(remarkTimer); remarkTimer = null; }
        /* shadow 里涂的是我们自己插的 <mark>（改了 DOM），最多留 3 秒就拆掉；
           拆完就把复查停掉，否则复查又会把刚拆的 <mark> 补回去 */
        setTimeout(function () { stopped = true; clearKw(); }, GLOW_MS);
        remarkTimer = setTimeout(function tick() {
          remarkTimer = null;
          if (stopped || !row.isConnected) { clearKw(); return; }
          if (!kwAlive(row)) markKw(row, word);
          if (++checks < 2) remarkTimer = setTimeout(tick, REMARK_MS);
          else setTimeout(clearKw, GLOW_MS);
        }, REMARK_MS);
      } else {
        setTimeout(clearKw, GLOW_MS);
      }
    }

    function tryFind() {
      if (expired || done) return;
      var list = rows();
      if (!list.length) return;                 // 列表还没渲染，继续等
      var hit = platformRow();
      if (hit) { finish(hit, '平台高亮行'); return; }
      if (word) {
        var t = textRow(word);
        if (t) { finish(t, '标题命中'); return; }
      }
      /* 文本也还没命中：可能平台是服务端过滤、结果稍后才到 —— 等到超时再兜底 */
    }

    timer = setInterval(tryFind, POLL_MS);
    tryFind();
    setTimeout(function () {
      if (expired) return;
      var list = rows();
      if (!list.length) {
        expired = true;
        if (timer) { clearInterval(timer); timer = null; }
        sayQuiet('搜索后没读到商品行', 'warning');
        noteDiag((word || '空关键词') + '｜' + why, '没有商品行');
        return;
      }
      var p = platformRow();
      if (p) { finish(p, '平台高亮行（超时兜底）'); return; }
      finish(firstVisibleRow(), '第一个可见行');
    }, POLL_MAX);
  }

  /* ---------- 事件 ---------- */
  function triggerWord() {
    var el = findAnchor();
    if (!el) return '';
    return el.value || '';
  }

  function looksLikeSearchButton(el) {
    if (!el || el.nodeType !== 1) return false;
    var t = clean(el.textContent);
    if (!t || t.length > 6) return false;      // 「搜索」「搜索商品」这种短文案
    if (t.indexOf('搜索') === -1) return false;
    var r;
    try { r = el.getBoundingClientRect(); } catch (e) { return false; }
    if (!r.width || r.height > 64) return false;
    var a = findAnchor();
    if (!a) return false;
    var ra;
    try { ra = a.getBoundingClientRect(); } catch (e2) { return false; }
    var overlap = Math.min(ra.bottom, r.bottom) - Math.max(ra.top, r.top);
    return overlap > Math.min(ra.height, r.height) * 0.5;   // 与搜索框同一行
  }

  /** 事件在 shadow 里会「重定向」到宿主，靠 composedPath 才看得到真实节点 */
  function pathOf(e) {
    try { return (e.composedPath && e.composedPath()) || [e.target]; } catch (err) { return [e.target]; }
  }

  function onKeydown(e) {
    if (e.key !== 'Enter') return;
    var a = findAnchor();
    if (!a) return;
    var path = pathOf(e);
    if (path.indexOf(a) === -1 && e.target !== a) return;
    var w = a.value || '';
    setTimeout(function () { flash(w, '回车'); }, 60);
  }

  function onClick(e) {
    var path = pathOf(e);
    var hit = null;
    for (var i = 0; i < path.length && i < 8; i++) {
      var node = path[i];
      if (!node || node.nodeType !== 1) continue;
      if (isOwn(node)) return;                     // 点的是扩展自己的控件
      if (!hit && looksLikeSearchButton(node)) hit = node;
    }
    if (!hit) return;
    setTimeout(function () { flash(triggerWord(), '点搜索'); }, 120);
  }

  function bind() {
    if (bound) return;
    bound = true;
    document.addEventListener('keydown', onKeydown, true);
    document.addEventListener('click', onClick, true);
  }

  function unbind() {
    if (!bound) return;
    bound = false;
    document.removeEventListener('keydown', onKeydown, true);
    document.removeEventListener('click', onClick, true);
    glowOff();
    clearKw();
  }

  function apply() {
    var shouldRun = flagsReady && onPage() && flags.wxSearchFlash !== false;
    if (shouldRun) bind();
    else unbind();
  }

  function start() {
    if (started) return;
    started = true;
    dycReadFlags().then(function (f) {
      flags = f || {};
      flagsReady = true;
      apply();
    }, function () { /* 读不到就等 onChanged 救场 */ });

    if (typeof dycWatchFlags === 'function') {
      dycWatchFlags(function (f) { flags = f || {}; flagsReady = true; apply(); });
    }
    window.addEventListener('dyc:pagechange', apply);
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
