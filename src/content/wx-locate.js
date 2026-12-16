/**
 * 视频号「直播商品 · 在售」· 商品序号定位
 * ============================================================
 * 【需求（2026-12-10 用户定）】
 *   「序号定位……都搬过来」，母版 = 抖店中控台的定位器（nav.js 控件 +
 *   locate.js 的行识别 / 呼吸灯），**不参照**小红书那版的取行方式。
 *
 * 【这页的序号是什么】
 *   诊断报告实测：每行左侧 div.cell-item.cell-prop-index 里有一个拖动柄
 *   （div.drag-icon-wrap）和一个 div.index-count-wrap，后者含
 *   input.index-input（0×0，隐藏）+ span.text-area（31×26，显示 1 个数字）。
 *   它就是**直播讲解顺序**：拖一下会重排。本功能只读不写。
 *
 * 【序号口径：只认序号框的值（抖店同一口径）】
 *   三源全属「序号框的值」，不是按位次猜：input.value → 输入框属性
 *   （value / title / data-*）→ 序号框容器的可见文本。
 *   三源都空 ⇒ 明说「没读到行序号」，**绝不退回去按位次瞎找** ——
 *   猜错会把「定位错了」伪装成「定位成功」，比不定位更糟。
 *
 * 【行识别：先稳后兜底】
 *   ① 首选 .table-row-wrap（报告实测，67 行）；
 *   ② 落空走抖店那套**语义 + 等高**判据（行内有价格 / 规格 / 库存字样、
 *      行高彼此接近、自上而下排列），不靠「子元素同 class 最多」——
 *      抖店踩过侧栏菜单被误判成商品行。
 *
 * 【为什么总数直接数行】
 *   抖店是虚拟列表，只能「内容高 ÷ 行距」推算；这页 67 行全量在文档里，
 *   直接数精确、无误差，也不用等渲染。
 *
 * 【控件落点】
 *   照抖店 nav.css 的视觉（80×30 输入框 + 实心蓝钮 + 11px 灰读数），
 *   插在**页面搜索框右侧同一行**。同一行的判据是几何（竖直区间重叠），
 *   插进去就量、量不对就退出来上一层再试。
 *   **锚点还没渲染出来就什么都不挂**（2026-12-10 用户报「一刷新就出现在
 *   屏幕上」——旧版会先挂到右上角兜底，微前端一慢就先看见它冒出来）；
 *   现在只等心跳重试，锚点一到立刻内嵌，排不下也不摆到屏幕边上。
 *
 * 【呼吸灯（照抖店 highlight()）】
 *   叠加层 appendChild 进行内部、absolute + inset:0、pointer-events:none，
 *   与行同盒同层，滚动时浏览器一起排版/合成 —— 不做 fixed 覆盖层
 *   （小红书那版 fixed 造成「滚动拖影」）。行若非定位元素就临时补
 *   relative、3 秒后写回原值。圆角跟随行卡实际 borderRadius。
 *
 * 【开关】wxLocate（默认开）。★ dycReadFlags() 返回 Promise。
 *
 * 2026-12-11 兼容：/platform/live/liveBuild 中控台没有原生搜索输入框，
 *   控件改挂三布局恒定的顶部信息栏（标题 / 头像 / 结束直播那条横栏），
 *   插到「结束直播」按钮左边；行识别、序号口径与在售页一致。
 * ============================================================
 */
(function dycWxLocate() {
  'use strict';

  if (window.__DYC_WX_LOCATE__) return;
  window.__DYC_WX_LOCATE__ = true;

  var BOX_ID = 'dyc-wx-locate';
  var INPUT_ID = 'dyc-wx-locate-input';
  var GO_ID = 'dyc-wx-locate-go';
  var COUNT_CLASS = 'dyc-wx-locate-count';
  var STYLE_ID = 'dyc-wx-locate-style';
  var GLOW_ID = 'dyc-wx-glow';
  var SKIP_ATTR = 'data-dyc-skip';
  /* 中控台顶栏模式标记：紧凑尺寸 + 垂直居中（在售页不挂这个类，保持原样） */
  var TB_CLASS = 'dyc-wx-tb';
  /* 顶栏兄弟控件 id：集群顺序 搜索条 → 定位盒 → 粘贴加车 → 结束直播 */
  var PASTE_BTN_ID = 'dyc-wxcartpaste-btn';
  /* 三控件共享的顶栏集群容器（靠左排，结束直播按钮留在最右） */
  var CLUSTER_ID = 'dyc-wx-tb-cluster';
  /* 在售页表头中间空白区（「商品信息」与「价格」之间）的共享控件槽位（2026-12-16 用户定）：
     全能搜索条 / 序号定位盒 / 循环讲解贴片整排搬进来，三个脚本共用一个 div。 */
  var HEAD_RAIL_ID = 'dyc-wx-onsale-rail';
  var HEAD_RAIL_MIN_W = 770;        // 排不下整排（搜索条 + 定位盒 + 贴片）就不搬，回旧行
  var HEAD_RAIL_H = 40;

  function ensureCluster(host, danger) {
    var w = null;
    try { w = host.querySelector('#' + CLUSTER_ID); } catch (e) { w = null; }
    if (!w) {
      w = document.createElement('div');
      w.id = CLUSTER_ID;
      w.className = 'dyc-wx-tb-cluster';
      try { host.insertBefore(w, danger); } catch (e0) { return null; }
    }
    return w;
  }

  function dropClusterIfEmpty(w) {
    if (w && w.parentNode && (!w.children || !w.children.length)) {
      try { w.parentNode.removeChild(w); } catch (e) { /* 忽略 */ }
    }
  }

  var ROW_SEL = '.table-row-wrap';
  var INDEX_SEL = '.index-count-wrap';
  var TITLE_SEL = '.textoverflow-popover-wrap';

  /* 平台搜索框的占位文案片段。不写全等 —— 平台随时会改标点与顺序。 */
  var ANCHOR_WORDS = ['搜索商品', '商品名称', '商品ID', '请输入'];

  /* 浮层：里面的搜索框不是工具栏那一枚，控件与锚点都不许落进去 */
  var OVERLAY_SEL = '[class*="modal"],[class*="dialog"],[class*="drawer"],'
    + '[class*="popover"],[class*="popup"],[role="dialog"],[role="drawer"]';

  var SCROLL_MS = 300;
  var GLOW_MS = 3000;
  var HEARTBEAT_MS = 1000;
  var WARN_AFTER = 6;          // 6 拍（≈6 秒）插不上就报一次
  var LOAD_WAIT_MS = 180000;   // 页面主体还没渲染出来时不记「挂不上」；与布局最长等 3 分钟同口径

  var host = null, inputEl = null, countEl = null;
  var flags = {};
  var flagsReady = false;
  var started = false;
  var beat = null;
  var missCount = 0;
  var warned = false;
  var runSince = 0;
  var misBeats = 0;
  var lastCount = -1;
  var lastHow = null;       // 最近一次落点结论（诊断出口用）
  var glowEl = null, glowTimer = 0;
  var posPatched = null, posBackup = '';
  var animRafs = [];

  /* ---------- 页面判定 ---------- */
  var ONSALE_RE = /^\/platform\/live\/commodity\/onsale(?:\/|[?#]|$)/;
  var LIVE_BUILD_RE = /^\/platform\/live\/liveBuild(?:\/|[?#]|$)/;
  function isLiveBuild() {
    try { return LIVE_BUILD_RE.test(location.pathname); } catch (e) { return false; }
  }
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

  /* 自家根 id（含公共 UI：消息盒子长在状态条里、调试面板、确认弹窗、全能搜索条） */
  var OWN_ROOT_IDS = [BOX_ID, INPUT_ID, GO_ID,
    'dyb-status-bar', 'dyb-debug-panel', 'dyb-dialog-root',
    'dyc-wx-omni-btn', 'dyc-wx-omni-bar'];

  /** 自家判定：沿祖先链找 data-dyc-skip / 自家根 id。
   *  2026-12-11 消息盒子事故（与 wx-omni-search 同源同修）：旧版只查 el 自身的
   *  SKIP 属性 + 自己 BOX_ID 的 closest，认不出「消息盒子里的消息行」——
   *  文本在自家根**内部**，自身没标记；开机瞬间平台搜索框还没渲染，
   *  第三路兜底扫全页文本就把消息行认成了锚点。
   *  另：closest 不跨 shadow 边界（调试面板整棵在 shadow 里），所以不用 closest，
   *  手写祖先链爬升：ShadowRoot(nodeType 11) 经 .host 回到主文档继续往上。 */
  function isOwn(el) {
    if (!el || el.nodeType !== 1) return true;
    var node = el, guard = 0;
    try {
      while (node && guard++ < 40) {
        if (node.nodeType === 1) {
          if (node.getAttribute && node.getAttribute(SKIP_ATTR) !== null) return true;
          var nid = node.id || '';
          for (var i = 0; i < OWN_ROOT_IDS.length; i++) {
            if (nid === OWN_ROOT_IDS[i]) return true;
          }
        }
        node = (node.nodeType === 11) ? node.host : node.parentNode;
      }
    } catch (e) { return false; }
    return false;
  }

  function say(message, type, opts) {
    try {
      if (typeof setStatus === 'function') {
        setStatus(message, type, Object.assign({ source: '序号定位' }, opts || {}));
      }
    } catch (e) { /* 消息盒子不可用不影响定位 */ }
  }

  function sayQuiet(message, type) {
    say(message, type, { keepHistory: false });
  }

  function noteDiag(detail, result) {
    try {
      var d = window.__dycDiag;
      if (d && typeof d.note === 'function') d.note('序号定位', detail, result);
    } catch (e) { /* 诊断失败不许影响定位 */ }
  }

  /* ---------- 深查询（这页商品区在 wujie 的 shadowRoot 里，document 查不到） ---------- */
  function deepAll(sel) {
    try {
      if (window.dycWxDeep && typeof window.dycWxDeep.queryAll === 'function') {
        return window.dycWxDeep.queryAll(sel);
      }
    } catch (e) { /* 退化到顶层文档 */ }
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

  /* ---------- 行与序号 ---------- */
  function rowsBySel() {
    var out = deepAll(ROW_SEL);
    var arr = [];
    for (var i = 0; i < out.length; i++) if (!isOwn(out[i])) arr.push(out[i]);
    return arr;
  }

  /* 语义兜底（抖店 locate.js 的判据）：行内有价格/规格/库存字样、行高接近、自上而下 */
  var HINTS = ['库存', '规格', '¥', '售价', '商品ID', '销量'];
  function rowsBySemantics() {
    var best = [], bestCount = 0;
    var all = deepAll('div,li');
    for (var i = 0; i < all.length; i++) {
      var box = all[i];
      if (isOwn(box) || box.children.length < 3) continue;
      var kids = box.children;
      var cand = [];
      for (var j = 0; j < kids.length; j++) {
        var k = kids[j];
        var t = k.innerText || '';
        if (t.length < 10 || t.length > 2000) continue;
        var hit = false;
        for (var h = 0; h < HINTS.length; h++) { if (t.indexOf(HINTS[h]) > -1) { hit = true; break; } }
        if (!hit) continue;
        if (!/¥\s*\d+|\d+\.\d{2}/.test(t)) continue;
        cand.push(k);
      }
      if (cand.length < 3) continue;
      if (cand.length > bestCount) { bestCount = cand.length; best = cand; }
    }
    return best;
  }

  function rows() {
    var list = rowsBySel();
    if (list.length >= 1) return list;
    return rowsBySemantics();
  }

  function total() { return rows().length; }

  /** 页面主体（商品行）是否已经渲染出来：视频号中控台是微前端，首屏
   *  十几秒才出商品行（2026-12-16 报告：开机 13 秒才认出 117 行）。
   *  行还没出来时锚点暂未挂上属正常加载，不能记成「控件挂不上」。 */
  function contentReady() {
    try { return rows().length > 0; } catch (e) { return false; }
  }

  function digitsOf(s) {
    var m = clean(s).match(/\d{1,4}/);
    return m ? parseInt(m[0], 10) : 0;
  }

  /** 只读纯页面文本（跳过扩展自己注入的节点，AGENTS 第 23 条） */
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

  function serialOf(row) {
    var box = row.querySelector(INDEX_SEL);
    var scope = box || row;

    var inp = scope.querySelector('input');
    if (inp) {
      var v = digitsOf(inp.value);
      if (v) return v;
      var attrs = ['value', 'title', 'data-index', 'data-sort', 'data-value', 'data-num'];
      for (var i = 0; i < attrs.length; i++) {
        var a = digitsOf(inp.getAttribute(attrs[i]));
        if (a) return a;
      }
    }

    var textNode = scope.querySelector('.text-area') || scope;
    var t = ownText(textNode);
    if (t) {
      var d = digitsOf(t);
      if (d) return d;
    }
    return 0;
  }

  function nameOf(row) {
    var el = row.querySelector(TITLE_SEL) || row.querySelector('.commodity-abstract');
    return el ? clean(ownText(el)).slice(0, 24) : '';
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
      var p = Math.min(1, (ts - t0) / SCROLL_MS);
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

  /** 把行滚到它所属容器的可见区中间；cb(ok) */
  function reveal(row, cb) {
    cancelAnims();
    var sc = scrollerOf(row);
    var target = 0;

    if (sc) {
      var cr = row.getBoundingClientRect();
      var sr = sc.getBoundingClientRect();
      var offset = cr.top - sr.top + sc.scrollTop;
      target = offset - (sc.clientHeight - cr.height) / 2;
      target = Math.max(0, Math.min(target, maxTop(sc)));
      animateTo(sc, target);
    } else {
      try { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* 忽略 */ }
    }

    setTimeout(function () {
      var ok = true;
      if (sc && sc.isConnected) {
        if (Math.abs(sc.scrollTop - target) > 8) {
          try { sc.scrollTop = target; } catch (e) { /* 忽略 */ }
          ok = Math.abs(sc.scrollTop - target) <= 8;
        }
      }
      if (typeof cb === 'function') cb(ok);
    }, SCROLL_MS + 80);
  }

  /* ---------- 呼吸灯 ---------- */
  /* 样式必须跟着元素走：行在 shadow 里，document 的 <style> 对它无效 */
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

  var STYLE_CSS = [
      '#' + GLOW_ID + '{',
      '  position: absolute; inset: 0; pointer-events: none; z-index: 2147482000;',
      '  box-sizing: border-box; border-radius: 8px;',
      '  background: rgba(255,160,60,.22);',
      '  box-shadow: 0 0 0 2px rgba(255,150,40,.55) inset;',
      '  animation: dyc-wx-breathe 1s ease-in-out 3;',
      '}',
      '@keyframes dyc-wx-breathe{ 0%,100%{ opacity: .15; } 50%{ opacity: 1; } }',
      '#' + BOX_ID + '{',
      '  display: inline-flex; align-items: center; gap: 6px; margin: 0 0 0 10px;',
      '  vertical-align: middle;',
      '}',
        '#' + INPUT_ID + '{',
      '  width: 80px; height: 30px; padding: 0 10px; box-sizing: border-box;',
      '  border: 1px solid #d9dce1; border-radius: 4px; background: #fff;',
      '  color: #1f2329; font-size: 13px; text-align: center; outline: none;',
      '  font-family: -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif;',
      '}',
      '#' + INPUT_ID + '::placeholder{ color: #a9aeb8; }',
      '#' + INPUT_ID + ':focus{ border-color: #0075ff; }',
      '#' + GO_ID + '{',
      '  height: 30px; padding: 0 14px; margin: 0; border: 1px solid #0075ff;',
      '  border-radius: 4px; background: #0075ff; color: #fff; font-size: 13px;',
      '  line-height: 28px; cursor: pointer; white-space: nowrap;',
      '  font-family: -apple-system, BlinkMacSystemFont, "Microsoft YaHei", sans-serif;',
      '}',
      '#' + GO_ID + ':hover{ background: #3a8cff; border-color: #3a8cff; }',
      '#' + GO_ID + ':active{ background: #0065d6; border-color: #0065d6; }',
      '#' + GO_ID + ':disabled{ background: #9dbfff; border-color: #9dbfff; cursor: default; }',
      '.' + COUNT_CLASS + '{',
      '  font-size: 11px; line-height: 1.4; color: #86909c; white-space: nowrap;',
      '  pointer-events: none; margin-left: 2px;',
      '}',
      /* 三控件共享集群：靠左排，结束直播按钮留在最右。
         右侧 12px 内边距是固定「断口」：集群靠 margin-right:auto 顶开结束直播，
         行里一挤时 auto 会缩成 0，内边距不随 auto 消失，最少留 12px（2026-12-16）。 */
      '#' + CLUSTER_ID + '{',
      '  display: inline-flex; align-items: center; gap: 8px; margin-right: auto; flex: 0 0 auto;',
      '  padding-right: 12px;',
      '}',
      /* 中控台顶栏模式：收窄框高与输入宽度，跟结束直播按钮同一行居中 */
      '.' + TB_CLASS + '{',
      '  height: 36px; gap: 6px; margin: 0; align-self: center;',
      '}',
      '.' + TB_CLASS + ' #' + INPUT_ID + '{',
      '  width: 56px; height: 34px; padding: 0 8px;',
      '}',
      '.' + TB_CLASS + ' #' + GO_ID + '{',
      '  height: 34px; padding: 0 12px; line-height: 32px;',
      '}',
      '.' + TB_CLASS + ' .' + COUNT_CLASS + '{',
      '  font-size: 11px; margin-left: 0;',
      '}'
  ].join('\n');

  function restoreRowPos() {
    if (!posPatched) return;
    try {
      if (posBackup) posPatched.style.position = posBackup;
      else posPatched.style.removeProperty('position');
    } catch (e) { /* 节点已被换掉，内联样式随之消失 */ }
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
      var cs = getComputedStyle(row);
      if (cs.position === 'static') {
        posBackup = row.style.position || '';
        row.style.position = 'relative';
        posPatched = row;
      }
    } catch (e2) { /* 读不到样式就赌 inset:0 对得上 padding box */ }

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
      } catch (e4) { /* 量不到就只闪一个小框 */ }
      var holder2 = (rowRoot && rowRoot.nodeType === 9) ? (rowRoot.body || rowRoot.documentElement) : rowRoot;
      if (holder2) { try { holder2.appendChild(g); } catch (e5) { /* 放弃 */ } }
    }
    glowEl = g;
    glowTimer = setTimeout(glowOff, GLOW_MS);
  }

  /* ---------- 控件 ---------- */
  function buildBox() {
    var box = document.createElement('div');
    box.id = BOX_ID;
    box.setAttribute(SKIP_ATTR, '1');
    box.title = '输入商品序号，滚动到那一行并闪烁（不改排序）';

    var inp = document.createElement('input');
    inp.id = INPUT_ID;
    inp.type = 'text';
    inp.setAttribute('inputmode', 'numeric');
    inp.setAttribute('autocomplete', 'off');
    inp.setAttribute('maxlength', '4');
    inp.placeholder = '序号';
    inp.title = '商品序号 —— 就是行左侧那个数字';

    var btn = document.createElement('button');
    btn.id = GO_ID;
    btn.type = 'button';
    btn.textContent = '定位';

    var cnt = document.createElement('span');
    cnt.className = COUNT_CLASS;
    cnt.textContent = '正在统计...';

    box.appendChild(inp);
    box.appendChild(btn);
    box.appendChild(cnt);

    btn.addEventListener('click', handleGo);
    inp.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') handleGo(e);
    });
    /* 工具栏这行挂了平台自己的点击/拖拽逻辑，别让我们的点击冒上去 */
    ['click', 'mousedown', 'pointerdown', 'dblclick'].forEach(function (t) {
      box.addEventListener(t, function (e) { e.stopPropagation(); });
    });
    return box;
  }

  function rectOf(el) {
    try {
      var r = el.getBoundingClientRect();
      return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
    } catch (e) { return null; }
  }

  /* 顶栏祖先链：BEM 块本体（lc-basic-info）优先于元素包装层
     （lc-basic-info__xxx）；链上各层随诊断上报，便于核对锚点落在哪一层。 */
  function infoChain(btn) {
    var chain = [], node = btn.parentElement, guard = 0;
    while (node && guard++ < 5) {
      var tokens = String(node.className || '').split(/\s+/).filter(Boolean);
      var block = tokens.indexOf('lc-basic-info') > -1;
      var elem = !block && tokens.some(function (t) { return /^lc-basic-info__/.test(t); });
      if (block || elem) chain.push({ el: node, kind: block ? 'block' : 'elem' });
      node = node.parentElement;
    }
    return chain;
  }

  function topBarBar(btn, chain) {
    for (var i = 0; i < chain.length; i++) if (chain[i].kind === 'block') return chain[i].el;
    if (chain.length) return chain[0].el;
    return btn.parentElement;
  }

  /* 中控台顶部信息栏锚点（2026-12-11 诊断实测）：
   * 「结束直播」按钮 = button.lc-basic-info__btn.lc-basic-info__btn--danger；
   * 这条横栏在 A/B/C 三套布局里都不变，控件插到这颗按钮左边。 */
  function findTopBar() {
    var btns = deepAll('button[class*="lc-basic-info__btn"]');
    for (var i = 0; i < btns.length; i++) {
      var btn = btns[i];
      if (!visible(btn) || inOverlay(btn) || isOwn(btn)) continue;
      var chain = infoChain(btn);
      var bar = topBarBar(btn, chain);
      if (!bar) continue;
      return { el: bar, btn: btn, via: 'basic-bar', chain: chain };
    }
    return null;
  }

  /** 找页面搜索框：三路，逐级放宽；浮层内的一律跳过 */
  function findAnchor() {
    var i, el, ins;

    try { ins = deepAll('input[placeholder]'); } catch (e) { ins = []; }
    for (i = 0; i < ins.length; i++) {
      el = ins[i];
      var ph = el.getAttribute('placeholder') || '';
      var hit = false;
      for (var w = 0; w < ANCHOR_WORDS.length; w++) {
        if (ph.indexOf(ANCHOR_WORDS[w]) > -1) { hit = true; break; }
      }
      if (!hit) continue;
      if (!visible(el) || inOverlay(el) || isOwn(el)) continue;
      return { el: el, via: 'placeholder' };
    }

    try { ins = deepAll('input'); } catch (e2) { ins = []; }
    for (i = 0; i < ins.length; i++) {
      el = ins[i];
      var lab = (el.getAttribute('aria-label') || '') + '|' + (el.getAttribute('title') || '');
      var hit2 = false;
      for (var w2 = 0; w2 < ANCHOR_WORDS.length; w2++) {
        if (lab.indexOf(ANCHOR_WORDS[w2]) > -1) { hit2 = true; break; }
      }
      if (!hit2) continue;
      if (!visible(el) || inOverlay(el) || isOwn(el)) continue;
      return { el: el, via: 'label' };
    }

    /* 第三路：占位文案是独立元素（div 画占位、input 不带 placeholder） */
    var nodes;
    try { nodes = deepAll('div,span,p,label'); } catch (e3) { nodes = []; }
    for (i = 0; i < nodes.length; i++) {
      el = nodes[i];
      if (el.children && el.children.length > 0) continue;
      var t = clean(el.textContent);
      if (!t || t.length > 20) continue;
      var hit3 = false;
      for (var w3 = 0; w3 < ANCHOR_WORDS.length; w3++) {
        if (t.indexOf(ANCHOR_WORDS[w3]) > -1) { hit3 = true; break; }
      }
      if (!hit3) continue;
      if (!visible(el) || inOverlay(el) || isOwn(el)) continue;
      /* 附近（最多往上爬 3 层，且不跳进明显更宽的整块）必须有一个真输入框才认锚。
         纯文本不是搜索锚点 —— 锚上去就会把控件塞进那行字里
         （2026-12-11 消息盒子事故就是这里认了消息行文本）。 */
      var box = el.parentElement;
      var near = null;
      var guard3 = 0;
      while (box && guard3++ < 3 && !near) {
        try { near = box.querySelector('input'); } catch (e4) { near = null; }
        if (near) break;
        var wr, er;
        try {
          wr = box.getBoundingClientRect();
          er = el.getBoundingClientRect();
        } catch (e5) { break; }
        if (!wr || !er || !wr.width || !er.width) break;
        if (wr.width > er.width * 2.2 || wr.height > er.height * 2.2) break;  // 这层已是整块
        box = box.parentElement;
      }
      if (near && visible(near) && !inOverlay(near) && !isOwn(near)) {
        return { el: near, via: 'text-input' };
      }
      continue;   // 附近没有输入框的纯文本不认锚，换下一个候选
    }

    /* liveBuild 中控台没有原生搜索框：退到顶部信息栏（结束直播按钮左边） */
    if (isLiveBuild()) {
      var tb = findTopBar();
      if (tb) return tb;
    }
    return null;
  }

  function sameRow(a, b) {
    if (!a || !b) return false;
    var ra, rb;
    try { ra = a.getBoundingClientRect(); rb = b.getBoundingClientRect(); } catch (e) { return false; }
    if (!rb.width || !rb.height) return false;
    var overlap = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
    var minH = Math.min(ra.height, rb.height);
    return minH > 0 && overlap >= minH * 0.5;
  }

  function alignCenter(anchor, el) {
    var a, b;
    try { a = anchor.getBoundingClientRect(); b = el.getBoundingClientRect(); } catch (e) { return; }
    if (!a.height || !b.height) return;
    var shift = (a.top + a.height / 2) - (b.top + b.height / 2);
    if (Math.abs(shift) >= 0.5) el.style.top = ((parseFloat(el.style.top) || 0) + shift) + 'px';
  }

  /** 往上爬到「搜索框外壳」（放大镜 + 输入框那一整块），控件要落在它右边而不是框里 */
  function shellOf(anchor) {
    var ins = anchor, guard = 0;
    while (guard++ < 3) {
      var p = ins.parentElement;
      if (!p || p === document.body || p === document.documentElement) break;
      var pr, ir;
      try { pr = p.getBoundingClientRect(); ir = ins.getBoundingClientRect(); } catch (e) { break; }
      if (!pr.width || !pr.height || !ir.width) break;
      if (pr.width > ir.width * 1.8 || pr.height > ir.height * 1.8) break;  // 这层已经是一整行了
      var more = 0;
      try { more = p.querySelectorAll('input').length; } catch (e2) { more = 0; }
      if (more > 1) break;
      ins = p;
    }
    return ins;
  }

  /** 插到锚点旁边：在售页 = 搜索框右侧；中控台 = 顶部信息栏结束直播按钮左边 */
  function placeNear(anchor, el) {
    el.style.top = '';
    el.style.display = '';
    el.classList.remove(TB_CLASS);

    /* 顶栏落点：插到「结束直播」按钮左边，同横排才算合格。
       顶栏分组不一定是 flex，插入前先把控件固定为 inline-flex，
       免得 unstyled 块级盒子掉到按钮下一行；排不下就撤出等下一拍。 */
    if (anchor.via === 'basic-bar') {
      var ref = anchor.btn;
      var host = ref ? ref.parentElement : null;
      if (!host || !ref || !host.contains(ref)) return 'none';
      var cluster = ensureCluster(host, ref);
      if (!cluster) return 'none';
      /* 顺序：定位盒要排在粘贴加车左边；粘贴加车还没挂上时落在集群末尾 */
      var paste = null;
      try { paste = cluster.querySelector('#' + PASTE_BTN_ID); } catch (e0) { paste = null; }
      var insertRef = (paste && cluster.contains(paste)) ? paste : null;
      el.classList.add(TB_CLASS);
      el.style.display = 'inline-flex';
      el.style.verticalAlign = 'middle';
      try { cluster.insertBefore(el, insertRef); } catch (e) { dropClusterIfEmpty(cluster); return 'none'; }
      if (sameRow(ref, el)) { alignCenter(ref, el); lastHow = 'basic-bar'; return 'basic-bar'; }
      try { cluster.removeChild(el); } catch (e2) { /* 忽略 */ }
      dropClusterIfEmpty(cluster);
      el.classList.remove(TB_CLASS);
      lastHow = 'none';
      return 'none';
    }

    /* 在售页：整排控件搬进商品表头中间空白区（2026-12-16 用户定）。
       表头还没渲染 / 窗口窄到排不下 → 槽位为空，照旧落搜索框右侧。 */
    if (window.dycWxHeadRail && typeof window.dycWxHeadRail.ensure === 'function') {
      var rail = null;
      try { rail = window.dycWxHeadRail.ensure(); } catch (eR) { rail = null; }
      if (rail) {
        el.style.top = '';
        el.style.margin = '0';
        el.style.display = 'inline-flex';
        el.style.verticalAlign = 'middle';
        el.style.pointerEvents = 'auto';
        try {
          var barInRail = rail.querySelector('#dyc-wx-omni-bar');
          rail.insertBefore(el, (barInRail && barInRail.parentNode === rail) ? barInRail.nextSibling : null);
        } catch (eR2) { /* 插不进就走旧路 */ }
        if (el.parentNode === rail) {
          ensureStyle(rootOf(el));
          if (railFits(rail, el)) { lastHow = 'head-rail'; return 'head-rail'; }
          try { rail.removeChild(el); } catch (eR3) { /* 忽略 */ }
        }
        el.style.margin = '';
        el.style.pointerEvents = '';
      }
    }

    var anchorEl = anchor && anchor.el;
    if (!anchorEl) return 'none';
    var start = shellOf(anchorEl);
    var nodes = [start];
    var node = start;
    for (var i = 0; i < 3; i++) {
      var p = node.parentElement;
      if (!p || p === document.body || p === document.documentElement) break;
      node = p;
      nodes.push(node);
    }

    var inserted = false;
    for (var k = 0; k < nodes.length; k++) {
      var n = nodes[k];
      var parent = n.parentElement;
      if (!parent) continue;
      /* 全能搜索条也内嵌在同一个位置（紧贴搜索框右缘）。它的脚本比我们后加载，
       * 但重插次数比我们多，谁后插谁就在前 —— 所以这里让一步：发现右边已经
       * 是全能搜索条，就排到它后面，保证「搜索框 → 全能搜索 → 序号+定位」。
       * 它还会在两颗之间塞一个弹性垫片（#dyc-wx-omni-gap，flex:1）；
       * 那是「这一行剩下的空白」的容器，必须排到垫片**前面**，
       * 否则我们会被垫片顶到行尾去（2026-12-10 用户：「定位错了」）。 */
      var ref = n.nextSibling;
      try {
        var sib = n.nextElementSibling;
        if (sib && sib.id === 'dyc-wx-omni-bar') {
          var after = sib.nextElementSibling;
          ref = (after && after.id === 'dyc-wx-omni-gap') ? after : sib.nextSibling;
        }
      } catch (eRef) { /* 忽略 */ }
      try { parent.insertBefore(el, ref); } catch (e) { continue; }
      inserted = true;
      if (!inOverlay(el) && sameRow(anchorEl, el)) {
        alignCenter(anchorEl, el);
        return k === 0 ? 'same-row' : ('same-row+' + k);
      }
      if (k < nodes.length - 1) {
        try { parent.removeChild(el); } catch (e2) { /* 忽略 */ }
        inserted = false;
      }
    }
    return inserted ? 'fallback' : 'none';
  }

  function boxEl() {
    var list = deepAll('#' + BOX_ID);
    for (var i = 0; i < list.length; i++) if (list[i].id === BOX_ID) return list[i];
    return null;
  }

  function refreshCount() {
    if (!countEl) return;
    var n = total();
    if (n === lastCount) return;
    lastCount = n;
    countEl.textContent = n > 0 ? ('共 ' + n + ' 个商品') : '未识别到商品';
  }

  /* 2026-12-10 用户报「定位按钮一刷新就出现在屏幕上」：
   * 旧版一进页面找不到搜索框就先挂右上角（placeFixed）兜底，微前端要几百
   * 毫秒才把搜索框渲染进 shadow，于是每次刷新都能先看到控件在右上角闪一下，
   * 3 秒后才搬回去 —— 那就是用户看到的「自己冒出来的按钮」。
   * 现在按「内嵌」口径改掉兜底：**找不到锚点就不挂**（连节点都不建），
   * 心跳每拍重试，锚点一出现立刻内嵌到搜索框右侧；排不下也不挂右上角。
   * 报不上时只记诊断，不再把控件摆到屏幕边上。 */
  function mount() {
    if (boxEl()) return true;
    var anchor = findAnchor();
    /* 在售页：表头槽位在就等于有落点（原生搜索框万一没渲染也不耽误挂） */
    var railReady = false;
    try { railReady = !!(window.dycWxHeadRail && window.dycWxHeadRail.ensure()); } catch (eRail) { railReady = false; }
    if (!anchor && !railReady) return false; // 锚点还没来：什么都不建，等下一拍

    var el = buildBox();
    var how = placeNear(anchor || { via: 'head-rail' }, el);
    lastHow = how;
    if (how === 'none') {                    // 搜框右边排不下：收掉，下一拍再试
      if (el.parentNode) {
        var gone = el.parentNode;
        try { el.parentNode.removeChild(el); } catch (e) { /* 忽略 */ }
        dropClusterIfEmpty(gone);
      }
      noteDiag('搜索框旁边排不下｜定位控件暂不显示', '未内嵌');
      return false;
    }
    if (how === 'fallback') noteDiag('落点 fallback｜锚点 ' + anchor.via, '放偏了');
    ensureStyle(rootOf(el));   // 插进 shadow 就把样式也送进那棵树
    host = el;
    inputEl = el.querySelector('#' + INPUT_ID);
    countEl = el.querySelector('.' + COUNT_CLASS);
    lastCount = -1;
    refreshCount();
    return true;
  }

  function unmount() {
    glowOff();
    if (host && host.parentNode) {
      var cluster = host.parentNode;
      try { host.parentNode.removeChild(host); } catch (e) { /* 忽略 */ }
      dropClusterIfEmpty(cluster);
    }
    host = null; inputEl = null; countEl = null;
    lastCount = -1;
    headRailSweep();
    var styles = deepAll('style#' + STYLE_ID);
    for (var i = 0; i < styles.length; i++) {
      try { if (styles[i].parentNode) styles[i].parentNode.removeChild(styles[i]); } catch (e) { /* 忽略 */ }
    }
  }

  /* ---------- 定位 ---------- */
  window.dycWxRevealRow = function (row, done) {
    if (!onPage() || !row || !row.isConnected) {
      if (typeof done === 'function') done(false);
      return;
    }
    reveal(row, function (ok) {
      if (!onPage() || !row.isConnected) {
        if (typeof done === 'function') done(false);
        return;
      }
      glowOn(row);
      if (typeof done === 'function') done(ok);
    });
  };

  function handleGo(e) {
    if (e) { e.preventDefault(); e.stopPropagation(); }
    if (!inputEl) return;

    var raw = (inputEl.value || '').trim();
    if (!/^\d+$/.test(raw)) {
      sayQuiet('请先输入商品序号', 'warning');
      inputEl.focus();
      inputEl.select();
      return;
    }

    var want = parseInt(raw, 10);
    var list = rows();
    var n = list.length;
    if (!n) {
      sayQuiet('未识别到商品列表', 'warning');
      return;
    }

    var hit = null, readable = 0;
    for (var i = 0; i < n; i++) {
      var s = serialOf(list[i]);
      if (!s) continue;
      readable++;
      if (s === want && !hit) hit = list[i];
    }

    if (!readable) {
      noteDiag('行 ' + n + ' 个｜读到序号 0 个', '未定位');
      say('没读到行序号', 'error', {
        full: '行左侧的序号框没有数值（列表可能还没渲染完，或平台改了显示方式）。'
          + '本功能按序号框的值定位，读不到就不猜。'
      });
      refreshCount();
      return;
    }

    if (!hit) {
      noteDiag('行 ' + n + ' 个｜读到序号 ' + readable + ' 个', '序号 ' + want + ' 未命中');
      sayQuiet('序号超出范围，当前共 ' + n + ' 个商品', 'warning');
      refreshCount();
      return;
    }

    var name = nameOf(hit);
    window.dycWxRevealRow(hit, function (ok) {
      refreshCount();
      if (!ok) {
        say(name || ('第 ' + want + ' 个商品'), 'warning', {
          count: want + '/' + n, keepHistory: false,
          full: '列表被平台回写，落点没站住（正在刷新或容器刚被换节点）。稍等再点一次。'
        });
        return;
      }
      noteDiag('行 ' + n + ' 个｜读到序号 ' + readable + ' 个', '序号 ' + want + ' → ' + (name || '已定位'));
      say(name || ('第 ' + want + ' 个商品'), 'success', {
        count: want + '/' + n, standalone: true
      });
    });
  }

  /* ---------- 心跳 ---------- */
  function heartbeat() {
    var cur = boxEl();
    if (cur && inOverlay(cur)) {
      try { cur.parentNode.removeChild(cur); } catch (e) { /* 忽略 */ }
      host = null; inputEl = null; countEl = null; lastCount = -1; misBeats = 0;
    }

    if (!boxEl()) {
      host = null; misBeats = 0;
      if (!mount()) {
        /* 页面主体还没出来 = 还在加载：不算失败、不记「挂不上」；兜底 3 分钟后再按真缺失计 */
        if (!contentReady() && runSince && Date.now() - runSince < LOAD_WAIT_MS) {
          missCount = 0;
          return;
        }
        missCount++;
        if (missCount === WARN_AFTER && !warned) {
          warned = true;
          noteDiag('控件挂不上', '未注入');
        }
        return;
      }
      missCount = 0;
      warned = false;
      refreshCount();
      return;
    }

    /* 落点自愈：平台重渲染会把控件挪走。连续两拍不在位才动手。
     * 在售页表头槽位模式（2026-12-16）：不按「跟搜索框同一行」判，改判
     * 「槽位还在、控件还在槽位里且没被裁」；表头重渲染或窗口窄到排不下 → 重放。 */
    var anchor = findAnchor();
    var refEl = anchor ? (anchor.via === 'basic-bar' ? anchor.btn : anchor.el) : null;
    if (host && host.parentNode && host.parentNode.id === HEAD_RAIL_ID) {
      var railNow = null;
      try { railNow = window.dycWxHeadRail ? window.dycWxHeadRail.ensure() : null; } catch (eRail) { railNow = null; }
      if (railNow && host.parentNode === railNow && railFits(railNow, host)) {
        misBeats = 0;
        refreshCount();
        return;
      }
      misBeats++;
      if (misBeats >= 2) {
        misBeats = 0;
        try { host.parentNode.removeChild(host); } catch (eRm) { /* 忽略 */ }
        var howR = placeNear(anchor || { via: 'head-rail' }, host);
        lastHow = howR;
        if (howR === 'none') {
          try { if (host.parentNode) host.parentNode.removeChild(host); } catch (eRm2) { /* 忽略 */ }
          host = null; inputEl = null; countEl = null; lastCount = -1;
        } else if (howR !== 'head-rail') noteDiag('落点重放 ' + howR, '已归位');
      }
      refreshCount();
      return;
    }
    if (anchor && !sameRow(refEl, host)) {
      misBeats++;
      if (misBeats >= 2) {
        misBeats = 0;
        try { host.parentNode.removeChild(host); } catch (e) { /* 忽略 */ }
        var how = placeNear(anchor, host);
        lastHow = how;
        if (how === 'none') {          // 排不下：宁可撤掉，也不摆到屏幕边上
          try { host.parentNode.removeChild(host); } catch (e2) { /* 忽略 */ }
          host = null; inputEl = null; countEl = null; lastCount = -1;
        } else if (how !== 'same-row' && how !== 'basic-bar') noteDiag('落点重放 ' + how, '已归位');
      }
    } else {
      misBeats = 0;
      if (anchor && !(host && host.parentNode && host.parentNode.id === HEAD_RAIL_ID)) alignCenter(refEl, host);
    }

    refreshCount();
  }

  /* ---------- 启停 ---------- */
  function shouldRun() {
    return flagsReady && onPage() && flags.wxLocate !== false;
  }

  function apply() {
    if (!shouldRun()) {
      if (beat) { clearInterval(beat); beat = null; }
      runSince = 0;
      unmount();
      return;
    }
    missCount = 0; warned = false;
    runSince = Date.now();
    mount();
    if (!beat) beat = setInterval(heartbeat, HEARTBEAT_MS);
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

  /* ==========================================================
   * 在售页表头控件槽位（2026-12-16 用户定：这一排控件放到表头中间空白区）
   * ==========================================================
   * 用文字锚点认表头行（不写死平台类名）：
   *   「商品信息」与「价格」同一横排、都在可见的表头行里；从「商品信息」
   *   往上爬到第一个同时含「价格」、宽 ≥400、高 20~90、不含商品行的祖先，
   *   它就是表头行。槽位 = 表头行里的绝对定位条（pointer-events:none，
   *   子控件各自 auto）：左缘 =「商品信息」文字右缘 + 16，右缘 =「价格」文字
   *   左缘 - 16 —— 不改平台列宽、不挪动任何原生节点。
   * 全能搜索（后加载）/ 定位盒 / 循环讲解 三个脚本都认这一个槽位。
   * ========================================================== */
  var railCache = null;

  /** 元素的「文字本身」矩形：表头列格可能占满整列宽，直接量元素会把右缘量到列尾；
      Range 只框文字/内容，才是「商品信息」「价格」这几个字的位置。量不到退回元素矩形。 */
  function railTextRect(el) {
    try {
      if (document.createRange && el && el.nodeType === 1) {
        var range = document.createRange();
        range.selectNodeContents(el);
        var rr = range.getBoundingClientRect ? range.getBoundingClientRect() : null;
        if (rr && rr.width > 0 && rr.height > 0) return rr;
      }
    } catch (e) { /* 退化到元素矩形 */ }
    try { return el.getBoundingClientRect(); } catch (e2) { return null; }
  }

  /** 页面上直属文案正好是 text 的可见叶子（排除自家节点与弹层内） */
  function railLeaves(text) {
    var out = [];
    var nodes;
    try { nodes = deepAll('div,span,p,td,th,dt,dd,a,label,b,strong,em,i,h1,h2,h3,h4'); } catch (e) { return out; }
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (!el || el.nodeType !== 1) continue;
      if (isOwn(el)) continue;
      var t = '';
      try { t = clean(el.textContent); } catch (e0) { continue; }
      var own = '';
      try {
        var cn = el.childNodes || [];
        for (var k = 0; k < cn.length; k++) {
          if (cn[k].nodeType === 3) own += cn[k].nodeValue || '';
        }
        own = clean(own);
      } catch (eOwn) { own = ''; }
      /* 整块文字正好是这句，或直属文本正好是这句（后面跟了个无字图标/箭头也算） */
      if (t !== text && own !== text) continue;
      if (t === text) {
        var kids = el.children || [];
        var innerSame = false;
        for (var j = 0; j < kids.length; j++) {
          try { if (clean(kids[j].textContent) === text) { innerSame = true; break; } } catch (e1) { /* 忽略 */ }
        }
        if (innerSame) continue;
      }
      if (!visible(el)) continue;
      if (inOverlay(el)) continue;
      out.push(el);
    }
    return out;
  }

  /** 找表头行：{ row, goods, price }（带缓存，表头节点还在就不重复扫全页） */
  function railFind() {
    try {
      var c = railCache;
      if (c && c.row && c.row.isConnected && c.goods && c.goods.isConnected
        && c.price && c.price.isConnected && visible(c.row)) return c;
    } catch (e0) { /* 缓存失效 */ }
    railCache = null;
    var goods = railLeaves('商品信息');
    if (!goods.length) return null;
    var prices = railLeaves('价格');
    if (!prices.length) return null;
    for (var i = 0; i < goods.length; i++) {
      var g = goods[i];
      var gr = railTextRect(g);
      if (!gr || !gr.width || !gr.height) continue;
      var p = g.parentElement;
      for (var up = 0; p && up < 8; up++, p = p.parentElement) {
        var pr;
        try { pr = p.getBoundingClientRect(); } catch (e2) { break; }
        if (!pr || pr.width < 400 || pr.height < 20 || pr.height > 90) continue;
        var matched = null;
        for (var j = 0; j < prices.length; j++) {
          var pe = prices[j];
          if (!p.contains || !p.contains(pe)) continue;
          var per = railTextRect(pe);
          if (!per || !per.width || per.left < gr.right + 80) continue;
          if (!sameRow(g, pe)) continue;
          matched = pe;
          break;
        }
        if (!matched) continue;
        try { if (p.querySelector && p.querySelector('.table-row-wrap')) continue; } catch (e4) { /* 忽略 */ }
        railCache = { row: p, goods: g, price: matched };
        return railCache;
      }
    }
    return null;
  }

  /** 控件在槽位里且没被裁（同排左右都不出槽位） */
  function railFits(rail, el) {
    if (!rail || !el) return false;
    var rr, er;
    try { rr = rail.getBoundingClientRect(); er = el.getBoundingClientRect(); } catch (e) { return false; }
    if (!(rr.width > 0 && rr.height > 0 && er.width > 0 && er.height > 0)) return false;
    if (er.left < rr.left - 2 || er.right > rr.right + 2) return false;
    if (er.top < rr.top - 8 || er.bottom > rr.bottom + 8) return false;
    return true;
  }

  /** 建/更新表头槽位；表头没渲染、已离开在售页或宽度排不下 → null */
  function headRailEnsure() {
    try {
      if (!ONSALE_RE.test(String(location.pathname || ''))) return null;
      var hit = railFind();
      if (!hit) return null;
      var row = hit.row;
      var rr, gr, pr;
      try {
        rr = row.getBoundingClientRect();
        gr = railTextRect(hit.goods);
        pr = railTextRect(hit.price);
      } catch (e1) { return null; }
      if (!(rr.width > 0 && rr.height > 0 && gr && gr.width > 0 && pr && pr.width > 0)) return null;
      var left = Math.round(gr.right - rr.left + 16);
      var width = Math.round(pr.left - gr.right - 32);
      if (width < HEAD_RAIL_MIN_W) return null;
      var railH = rr.height >= HEAD_RAIL_H ? HEAD_RAIL_H : Math.max(24, Math.floor(rr.height));
      var rail = null;
      try { rail = row.querySelector('#' + HEAD_RAIL_ID); } catch (e2) { rail = null; }
      if (!rail) {
        rail = document.createElement('div');
        rail.id = HEAD_RAIL_ID;
        rail.setAttribute(SKIP_ATTR, '1');
      }
      if (rail.parentNode !== row) {
        try { row.appendChild(rail); } catch (e3) { return null; }
      }
      try {
        var doc = row.ownerDocument || document;
        var cw = doc.defaultView || window;
        var pos = cw.getComputedStyle ? cw.getComputedStyle(row).position : '';
        if (!pos || pos === 'static') {
          if (row.__dycRailPos === undefined) row.__dycRailPos = row.style.position || '';
          row.style.position = 'relative';
        }
      } catch (e4) { /* 定位失败只影响槽位参照 */ }
      rail.style.cssText = 'position:absolute;display:flex;align-items:center;justify-content:flex-start;'
        + 'box-sizing:border-box;margin:0;padding:0;gap:8px;height:' + railH + 'px;'
        + 'top:50%;transform:translateY(-50%);left:' + left + 'px;width:' + width + 'px;'
        + 'z-index:20;pointer-events:none;';
      return rail;
    } catch (e) { return null; }
  }

  /** 空槽位顺手收掉（控件全撤了不在表头留空盒子）；表头行位置也还回去 */
  function headRailSweep() {
    try {
      var all = deepAll('#' + HEAD_RAIL_ID);
      for (var i = 0; i < all.length; i++) {
        var rail = all[i];
        if (!rail || !rail.parentNode) continue;
        if (rail.children && rail.children.length) continue;
        var row = rail.parentNode;
        try { row.removeChild(rail); } catch (e) { /* 已不在 */ }
        try {
          if (row.__dycRailPos !== undefined && row.style.position === 'relative') {
            row.style.position = row.__dycRailPos;
            row.__dycRailPos = undefined;
          }
        } catch (e2) { /* 忽略 */ }
      }
    } catch (e3) { /* 忽略 */ }
  }

  try {
    window.dycWxHeadRail = {
      id: HEAD_RAIL_ID,
      ensure: headRailEnsure,
      sweep: headRailSweep,
      fits: railFits
    };
  } catch (eExp) { /* 暴露失败只影响其它脚本借用 */ }

  /* 自查出口：诊断报告读它，回答「搜索框认没认到 / 控件挂上没 / 落在哪一层」 */
  window.dycWxLocateDiag = function () {
    var info = { at: Date.now(), beat: !!beat };
    try {
      info.mounted = !!boxEl();
      var a = findAnchor();
      info.anchor = a ? a.via : null;
      info.how = lastHow;
      var r = host ? host.getBoundingClientRect() : null;
      info.rect = r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null;
      info.elRect = info.rect;
      if (a && a.btn) info.btnRect = rectOf(a.btn);
      if (a && a.chain) {
        info.chain = a.chain.map(function (c) {
          return { tag: c.el.tagName.toLowerCase(), cls: String(c.el.className || '').trim(), kind: c.kind, rect: rectOf(c.el) };
        });
      }
      info.rows = rows().length;
    } catch (e) {
      info.err = (e && e.message ? e.message : String(e));
    }
    return info;
  };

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
