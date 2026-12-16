/**
 * 视频号助手中控台 · 顶栏控件排版（2026-12-16 第二版）
 * ============================================================
 * 【为什么】
 *   中控台顶栏 .lc-basic-info 左侧是标题 + 时间两行，右侧原生操作区
 *   .lc-basic-info__actions（1707 视口宽 734px）里放着平台的「结束直播」按钮。
 *   我们自己的四件控件（全能搜索条 300 + 序号定位 189 + 循环讲解贴片 200 +
 *   粘贴加车 96 + 间距 ≈ 815px）原来全挤在操作区流内，循环讲解贴片被挤得
 *   盖住序号定位（用户 2026-12-16 截图：药丸压住「序号 / 定位 / 共 117 个商品」）。
 *   第一版把整条操作区（连原生「结束直播」）左移/下移，既动了平台按钮，操作区
 *   自身又被压着没真变宽，贴片照样叠压。
 *   ★ 用户 2026-12-16 定：**不操作原生「结束直播」按钮**，只排我们自己的控件。
 *
 * 【做法】
 *   · 平台节点零位移：.lc-basic-info__actions 与原生「结束直播」按钮的位置、
 *     尺寸一律不改；操作区仅在原为 static 时补 position:relative（不改布局），
 *     给贴片当绝对定位参照。
 *   · 只把共享集群 #dyc-wx-tb-cluster（我们四件控件的容器）改成绝对定位：
 *     左缘 = 左侧时间文字右缘 +16px，右缘 = 「结束直播」左缘 -12px；
 *     原流内位置补一个等宽不可见占位（#dyc-wx-row-spacer），保持操作区
 *     布局不变（原生按钮不会被挤动）。套用后现量操作区/原生按钮几何，
 *     动了就整拍撤回，绝不带病硬套。
 *   · 两种排法：
 *       单行（默认）—— 可用宽 ≥ 四件控件一行所需：与原生按钮同一水平中线
 *         （操作区中心，贴片默认 top:50% 跟随）；
 *       两行（窄窗降级）—— 可用宽不足单行但够「定位 + 贴片 + 加车」一行：
 *         第一行全能搜索条（左上），第二行序号定位 + 循环讲解贴片 + 粘贴加车
 *         （对齐时间行）。贴片纵向由操作区上的 --dyc-wx-loop-top 指定。
 *   · 认不出时间行 / 操作区几何异常 / 连两行都排不下 → 什么都不动，诊断写明原因。
 *   · 每 300ms 巡检 + resize / dyc:pagechange 自愈；集群消失、离页、平台重建
 *     节点 → 摘标记、还原集群内联样式、移除占位与变量。
 * ============================================================
 */
(function () {
  'use strict';

  if (window.__DYC_WX_TOP_ROW__) return;
  window.__DYC_WX_TOP_ROW__ = true;

  var PAGE_RE = /^\/platform\/live\/liveBuild(?:\/|[?#]|$)/;
  var CLUSTER_ID = 'dyc-wx-tb-cluster';
  var SPACER_ID = 'dyc-wx-row-spacer';
  var ATTR_CLUSTER = 'data-dyc-wx-rowcluster';
  var ATTR_BAR = 'data-dyc-wx-rowbar';
  var ATTR_TIME = 'data-dyc-wx-rowtime';
  var TIME_RSV_VAR = '--dyc-wx-rowtime-w';
  var TIME_MAX_TEXT = '23时59分59秒';   // 按最长常见时长量预留宽度（两位时/分/秒）
  var STYLE_ID = 'dyc-wx-toprow-style';

  var GAP_START = 16;        // 集群左缘 = 时间文字右缘 + 16
  var GAP_END = 12;          // 集群内容右缘 ≤ 结束直播左缘 - 12
  var ROW_H = 36;            // 控件行高
  var ROW_GAP = 4;           // 两行之间的竖向间距
  var PILL_W = 200;          // 循环讲解贴片满宽（与 wx-auto-loop 的 SLOT_W 同口径）
  var GAP_LOC_PILL = 12;     // 贴片左缘 = 定位盒右缘 + 12
  var GAP_PILL_PASTE = 8;    // 粘贴加车让到贴片右缘 + 8
  var GAP_ROW = 8;           // 集群 flex 间距
  var SAFE_W = 10;           // 宽度余量
  var DEF_OMNI_W = 300;
  var DEF_LOC_W = 189;
  var DEF_PASTE_W = 96;
  var DEF_FLOW_W = 624;      // 集群原流内宽度兜底（量不到时用）
  var TICK_MS = 300;
  var IDLE_SCAN_MS = 800;

  var TIME_RE = /(?:\d+\s*(?:小时|时)\s*)?\d+\s*分\s*\d+\s*秒|\d+\s*(?:小时|时)\s*\d+\s*分|\d{1,2}:\d{2}(?::\d{2})?/;
  var META_WORD_RE = /开播|直播时长|已播/;

  var CSS_TEXT = [
    '/* 中控台顶栏控件行（2026-12-16 第二版）：只排自有集群，原生结束直播不动 */',
    '[' + ATTR_CLUSTER + ']{',
    '  position: absolute !important;',
    '  display: flex !important;',
    '  align-items: center !important;',
    '  flex-wrap: nowrap !important;',
    '  gap: ' + GAP_ROW + 'px !important;',
    '  margin: 0 !important;',
    '  padding: 0 !important;',
    '  box-sizing: border-box !important;',
    '  height: ' + ROW_H + 'px !important;',
    '}',
    /* 间距统一归集群 gap：只清搜索条 / 定位盒自带的外边距；
       粘贴加车的 margin-left 留给 wx-auto-loop 的让位（贴片右侧让出 8px），不许覆盖 */
    '[' + ATTR_CLUSTER + '] > #dyc-wx-omni-bar,',
    '[' + ATTR_CLUSTER + '] > #dyc-wx-locate{',
    '  margin: 0 !important; flex: 0 0 auto !important;',
    '}',
    '[' + ATTR_CLUSTER + '] > #dyc-wxcartpaste-btn{ flex: 0 0 auto !important; }',
    /* 两行降级：全能搜索条抬到集群上方（第一行），其余留在第二行由 gap 排 */
    '[' + ATTR_CLUSTER + '="two"] > #dyc-wx-omni-bar{',
    '  position: absolute !important;',
    '  left: 0 !important;',
    '  top: var(--dyc-wx-omni-dy, -' + (ROW_H + ROW_GAP) + 'px) !important;',
    '}',
    '#' + SPACER_ID + '{',
    '  display: inline-block !important;',
    '  height: 0 !important;',
    '  padding: 0 !important;',
    '  margin: 0 !important;',
    '  border: 0 !important;',
    '  visibility: hidden !important;',
    '  pointer-events: none !important;',
    '  flex: 0 0 auto !important;',
    '  vertical-align: middle !important;',
    '}',
    /* 时间留白（2026-12-16 用户报）：开播时长每秒在变，文字宽度一变就把
     * 右边我们那一整行控件顶得左右晃。给时间叶子钉一个「最长时长」的
     * min-width：文字仍左对齐，多出来的宽度空在右边，时间区右缘固定，
     * 集群左缘（= 时间区右缘 + 16）就钉死了。只加 min-width，不改字号/行高。 */
    '[' + ATTR_TIME + ']{',
    '  display: inline-block !important;',
    '  min-width: var(' + TIME_RSV_VAR + ', 0px) !important;',
    '  box-sizing: border-box !important;',
    '  white-space: nowrap !important;',
    '}'
  ].join('\n');

  var state = {
    on: false, mode: '', block: null, bar: null, cluster: null, end: null,
    spacer: null, savedStyle: null, ownBarPos: false, barPosPrev: ''
  };
  var diag = { on: false };
  var lastDeep = 0;
  var timer = null;

  /* ---------- 小工具 ---------- */

  function onPage() {
    try { return PAGE_RE.test(String(location.pathname || '')); } catch (e) { return false; }
  }

  function clean(s) {
    return String(s == null ? '' : s).replace(/\u00a0/g, ' ').trim();
  }

  function rectOf(el) {
    try {
      var r = el.getBoundingClientRect();
      return (r && r.width > 0 && r.height > 0) ? r : null;
    } catch (e) { return null; }
  }

  /** 扩展自己注入的节点（不参与时间行判读 / 不当作原生按钮） */
  function isOwn(el) {
    try {
      if (!el || el.nodeType !== 1) return false;
      var id = el.id || '';
      if (/^(?:dyc-|dyb-)/.test(id)) return true;
      if (el.hasAttribute && (el.hasAttribute('data-dyc-skip') || el.hasAttribute('data-dyc-wx'))) return true;
    } catch (e) { /* 跨文档访问可能炸 */ }
    return false;
  }

  /* ---------- shadow DOM 穿透（wujie 微前端，与 wx-cart-paste 同款） ---------- */

  function collectRoots() {
    var out = [];
    var budget = 20000;
    var queue = [document];
    while (queue.length && out.length < budget) {
      var root = queue.shift();
      if (!root) continue;
      out.push(root);
      try {
        if (root.querySelectorAll) {
          var els = root.querySelectorAll('*');
          for (var i = 0; i < els.length && out.length < budget; i++) {
            var el = els[i];
            if (el.shadowRoot) queue.push(el.shadowRoot);
            if (el.tagName === 'IFRAME') {
              try {
                var d = el.contentDocument;
                if (d) queue.push(d);
              } catch (e) { /* 跨域 iframe 不看 */ }
            }
          }
        }
      } catch (e2) { /* 单根失败不影响其余 */ }
    }
    return out;
  }

  function deepQueryAll(sel) {
    var out = [];
    var roots = collectRoots();
    for (var r = 0; r < roots.length; r++) {
      try {
        var list = roots[r].querySelectorAll(sel);
        for (var i = 0; i < list.length; i++) out.push(list[i]);
      } catch (e) { /* 单根失败不影响其余 */ }
    }
    return out;
  }

  function findCluster() {
    var list = deepQueryAll('#' + CLUSTER_ID);
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (el && el.isConnected && el.parentElement) return el;
    }
    return null;
  }

  /** 操作区：集群的父节点，须是平台的 BEM 分组或含「结束直播」按钮 */
  function validBar(bar) {
    if (!bar || bar.nodeType !== 1) return false;
    var cls = String(bar.className || '');
    if (/(^|\s)lc-basic-info__/.test(cls)) return true;
    try {
      if (clean(bar.textContent).indexOf('结束直播') > -1) return true;
    } catch (e) { /* 忽略 */ }
    return false;
  }

  /** 头部块 .lc-basic-info（从操作区往上找，最多 6 层） */
  function blockOf(bar) {
    var node = bar ? bar.parentElement : null;
    var guard = 0;
    while (node && guard++ < 6) {
      var cls = String(node.className || '');
      if (/(^|\s)lc-basic-info(?:\s|$)/.test(cls)) return node;
      node = node.parentElement;
    }
    return null;
  }

  /** 原生「结束直播」按钮（只量不改）：文案精确匹配，其次 BEM 类名兜底 */
  function findEndBtn(bar) {
    if (!bar) return null;
    var list;
    try { list = bar.querySelectorAll('button,[role="button"],a'); } catch (e) { list = []; }
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (isOwn(el)) continue;
      if (clean(el.textContent) !== '结束直播') continue;
      var r = rectOf(el);
      if (r && r.height > 0 && r.height < 60) return el;
    }
    try {
      var c = bar.querySelector('.lc-basic-info__btn--danger');
      if (c && rectOf(c)) return c;
    } catch (e2) { /* 忽略 */ }
    return null;
  }

  /**
   * 时间行（左栏第二行）：块内、操作区之外的可见叶子文本里找。
   * 优先含时长的（2时27分23秒 / 1小时5分 / 12:30:05），其次含「开播 / 时长」的；
   * 都没有就取块里位置最低的那一行。返回 { cy, right, text }，找不到返回 null。
   */
  function findMetaLine(block, bar) {
    var all;
    try { all = block.querySelectorAll('*'); } catch (e) { return null; }
    var leaves = [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el === bar || (bar.contains && bar.contains(el)) || isOwn(el)) continue;
      if (el.children && el.children.length > 0) continue;     // 只认叶子
      var tag = String(el.tagName || '').toLowerCase();
      if (tag === 'style' || tag === 'script' || tag === 'svg' || tag === 'path' || tag === 'use') continue;
      var t = clean(el.textContent);
      if (!t || t.length > 24) continue;
      var r = rectOf(el);
      if (!r || r.height > 60) continue;
      leaves.push({ t: t, r: r, el: el });
    }
    if (!leaves.length) return null;

    var hits = [];
    for (i = 0; i < leaves.length; i++) {
      if (TIME_RE.test(leaves[i].t)) hits.push(leaves[i]);
    }
    if (!hits.length) {
      for (i = 0; i < leaves.length; i++) {
        if (META_WORD_RE.test(leaves[i].t)) hits.push(leaves[i]);
      }
    }
    if (!hits.length) {
      var low = -1e9;
      for (i = 0; i < leaves.length; i++) {
        var cy0 = leaves[i].r.top + leaves[i].r.height / 2;
        if (cy0 > low + 1) { low = cy0; hits = [leaves[i]]; }
        else if (Math.abs(cy0 - low) <= 1) hits.push(leaves[i]);
      }
    }
    if (!hits.length) return null;

    var ref = hits[0];
    for (i = 1; i < hits.length; i++) {
      if (hits[i].r.top > ref.r.top) ref = hits[i];
    }
    var cy = ref.r.top + ref.r.height / 2;
    var right = ref.r.right;
    for (i = 0; i < leaves.length; i++) {
      var q = leaves[i].r;
      if (Math.abs((q.top + q.height / 2) - cy) <= 10 && q.right > right) right = q.right;
    }
    return { cy: cy, right: right, text: ref.t, ref: ref.el, refLeft: ref.r.left };
  }

  function widthOf(el, fallback) {
    try {
      if (!el) return fallback;
      var r = el.getBoundingClientRect();
      if (r && r.width > 0 && r.width < 620) return r.width;
    } catch (e) { /* 忽略 */ }
    return fallback;
  }

  function ensureStyle(root) {
    try {
      if (!root) root = document;
      if (root.getElementById && root.getElementById(STYLE_ID)) return;
      if (root.querySelector && root.querySelector('#' + STYLE_ID)) return;
      var doc = root.ownerDocument || document;
      var st = doc.createElement('style');
      st.id = STYLE_ID;
      st.textContent = CSS_TEXT;
      if (root.nodeType === 9) (root.head || root.documentElement).appendChild(st);
      else root.appendChild(st);
    } catch (e) { /* 样式失败不影响几何校验 */ }
  }

  /* ---------- 时间留白（2026-12-16） ----------
   * 目标：开播时长每秒刷新，字形宽度变化会让「时间文字右缘」忽快忽慢地移，
   * 而集群左缘锚在它右缘 +16 ⇒ 整行控件跟着左右晃。
   * 做法：给时间叶子钉 min-width = 最长时长（23时59分59秒）的实测宽度：
   *   · 量一次按「字体签名」缓存；量不到（无布局环境）就不启用，绝不钉成 0；
   *   · 宽度经 CSS 变量下发（挂根节点 host / documentElement，React 重渲染
   *     换掉叶子节点也不会丢变量）；叶子只打 data 属性，属性被重渲染抹掉
   *     由 300ms 巡检补回；
   *   · 只改时间那一个叶子的显示宽度，不动它左边的「公众号身份 / 手机开播」，
   *     也不动平台任何节点的字号与位置。 */
  var timeWidthCache = {};
  var timeReserve = { root: null, target: null, el: null, width: 0 };

  function rootOfNode(el) {
    try {
      var r = el && el.getRootNode ? el.getRootNode() : document;
      return (r && (r.nodeType === 9 || r.nodeType === 11)) ? r : document;
    } catch (e) { return document; }
  }

  function timeWidthFor(ref) {
    var doc = ref.ownerDocument || document;
    var win = doc.defaultView || window;
    var cs = null;
    try { cs = win.getComputedStyle(ref); } catch (e) { cs = null; }
    var key = cs ? [cs.fontStyle, cs.fontWeight, cs.fontSize, cs.fontFamily,
      cs.letterSpacing, cs.fontStretch].join('|') : 'default';
    if (Object.prototype.hasOwnProperty.call(timeWidthCache, key)) return timeWidthCache[key];

    var w = 0;
    try {
      var probe = doc.createElement('span');
      probe.textContent = TIME_MAX_TEXT;
      probe.setAttribute('data-dyc-skip', '1');
      probe.style.cssText = 'position:absolute;left:-9999px;top:-9999px;'
        + 'visibility:hidden;pointer-events:none;white-space:nowrap;';
      if (cs) {
        probe.style.fontFamily = cs.fontFamily || '';
        probe.style.fontSize = cs.fontSize || '';
        probe.style.fontWeight = cs.fontWeight || '';
        probe.style.fontStyle = cs.fontStyle || '';
        probe.style.letterSpacing = cs.letterSpacing || 'normal';
        probe.style.fontVariantNumeric = cs.fontVariantNumeric || 'normal';
      }
      var host = doc.body || doc.documentElement || document.body;
      if (host) {
        host.appendChild(probe);
        var pr = probe.getBoundingClientRect();
        w = (pr && pr.width) ? pr.width : 0;
        if (probe.parentNode) probe.parentNode.removeChild(probe);
      }
    } catch (e2) { w = 0; }
    w = Math.ceil(w || 0);
    if (w > 0) timeWidthCache[key] = w;
    return w;
  }

  /** 给时间叶子打标记并写预留宽度；返回预留宽（0 = 量不到，不启用） */
  function ensureTimeReserve(ref) {
    if (!ref || ref.nodeType !== 1) return 0;
    if (timeReserve.el && timeReserve.el !== ref) {
      try { timeReserve.el.removeAttribute(ATTR_TIME); } catch (e0) { /* 节点已换 */ }
    }
    var w = timeWidthFor(ref);
    if (!(w > 0)) return 0;
    var root = rootOfNode(ref);
    ensureStyle(root);
    var target = root.nodeType === 9
      ? (root.documentElement || root.body || document.documentElement)
      : (root.host || document.documentElement);
    var val = w + 'px';
    try {
      if (target && target.style.getPropertyValue(TIME_RSV_VAR) !== val) {
        target.style.setProperty(TIME_RSV_VAR, val);
      }
    } catch (e1) { /* 变量写不上时退回自然宽度，不影响主链路 */ }
    try {
      if (ref.getAttribute(ATTR_TIME) !== '1') ref.setAttribute(ATTR_TIME, '1');
    } catch (e2) { /* 忽略 */ }
    timeReserve = { root: root, target: target, el: ref, width: w };
    return w;
  }

  function releaseTimeReserve() {
    if (!timeReserve.el && !timeReserve.root) return;
    try {
      if (timeReserve.el) timeReserve.el.removeAttribute(ATTR_TIME);
    } catch (e) { /* 节点可能已被换掉 */ }
    try {
      if (timeReserve.target) timeReserve.target.style.removeProperty(TIME_RSV_VAR);
    } catch (e2) { /* 忽略 */ }
    timeReserve = { root: null, target: null, el: null, width: 0 };
  }

  function setImp(el, prop, val) {
    try {
      if (el.style.getPropertyValue(prop) !== val) el.style.setProperty(prop, val, 'important');
    } catch (e) { /* 忽略 */ }
  }

  function setVar(el, name, val) {
    try {
      if (el.style.getPropertyValue(name) !== val) el.style.setProperty(name, val);
    } catch (e) { /* 忽略 */ }
  }

  /* ---------- 几何计算 ---------- */

  /**
   * 按当前现场算排法，返回几何对象；排不下返回 { reason }。
   * geo: { mode:'one'|'two', left, top, width, omniDy, loopTop, avail, ... }
   * 坐标一律相对操作区（bar）左上角 —— 集群绝对定位在操作区内。
   */
  function computePlace(bar, block, cluster, end) {
    var meta = findMetaLine(block, bar);
    if (!meta) return { reason: 'no-meta' };
    var blockRect = rectOf(block);
    var barRect = rectOf(bar);
    if (!blockRect || !barRect) return { reason: 'no-rect' };

    var ov = 'visible';
    try { ov = getComputedStyle(bar).overflow; } catch (eOv) { ov = 'visible'; }
    if (/(hidden|clip|auto|scroll)/.test(String(ov || ''))) return { reason: 'bar-clips' };

    /* 时间留白：先按「最长时长」的实测宽度算一个固定右缘（此时还没改 DOM，
     * 排不下 / 不接管不会动平台节点）；确定接管后才真把宽度钉到时间叶子上。
     * 之后时间每秒变化，右缘不动 ⇒ 集群左缘不跟着左右晃。 */
    var rsvW = (!meta.ref || !meta.refLeft) ? 0 : timeWidthFor(meta.ref);
    if (!(rsvW > 0)) rsvW = 0;
    var stableRight = meta.right;
    if (rsvW > 0) {
      var rleft = rectOf(meta.ref);
      var refLeft = rleft ? rleft.left : meta.refLeft;
      stableRight = Math.max(stableRight, refLeft + rsvW);
    }

    var endRect = end ? rectOf(end) : null;
    var endLeft = endRect ? endRect.left : (barRect.right - GAP_END);
    var startX = stableRight + GAP_START;
    var avail = Math.round(endLeft - GAP_END - startX);

    var omni = null, loc = null, paste = null;
    try { omni = cluster.querySelector('#dyc-wx-omni-bar'); } catch (e1) { omni = null; }
    try { loc = cluster.querySelector('#dyc-wx-locate'); } catch (e2) { loc = null; }
    try { paste = cluster.querySelector('#dyc-wxcartpaste-btn'); } catch (e3) { paste = null; }
    var omniW = Math.round(widthOf(omni, DEF_OMNI_W));
    var locW = Math.round(widthOf(loc, DEF_LOC_W));
    /* 粘贴加车 2026-12-16 起已搬到小黄车工具栏「添加商品」右边，不再属于顶栏集群
     * （只在旧页面/残留时还可能在这里）：集群里没有它就不占宽度、不占右侧断口。 */
    var hasPaste = !!(paste && cluster.contains && cluster.contains(paste));
    var pasteW = hasPaste ? Math.round(widthOf(paste, DEF_PASTE_W)) : 0;
    var pastePart = hasPaste ? (GAP_PILL_PASTE + pasteW) : 0;

    var needOne = omniW + GAP_ROW + locW + GAP_LOC_PILL + PILL_W + pastePart + SAFE_W;
    var needTwo = locW + GAP_LOC_PILL + PILL_W + pastePart + SAFE_W;
    var canTwoH = blockRect.height >= ROW_H * 2 + ROW_GAP + 8;

    var mode;
    if (avail >= needOne) {
      mode = 'one';
    } else if (canTwoH && avail >= Math.max(omniW, needTwo)) {
      mode = 'two';
    } else {
      return { reason: 'too-narrow', avail: avail, needOne: needOne, needTwo: needTwo };
    }

    /* 排法成立才落 DOM：给时间叶子钉宽度（属性 + CSS 变量），平台节点只改这一个。 */
    if (rsvW > 0) ensureTimeReserve(meta.ref);

    var left = Math.round(startX - barRect.left);
    var top, omniDy = null, loopTop = null;
    if (mode === 'one') {
      top = Math.round(barRect.height / 2 - ROW_H / 2);
    } else {
      var padTop = Math.max(4, Math.floor((blockRect.height - (ROW_H * 2 + ROW_GAP)) / 2));
      var row1TopAbs = blockRect.top + padTop;
      var row2TopAbs = row1TopAbs + ROW_H + ROW_GAP;
      top = Math.round(row2TopAbs - barRect.top);
      omniDy = -(ROW_H + ROW_GAP);
      loopTop = Math.round(row2TopAbs + ROW_H / 2 - barRect.top);
    }

    return {
      mode: mode, left: left, top: top, width: avail,
      omniDy: omniDy, loopTop: loopTop,
      avail: avail, startX: Math.round(startX), endLeft: Math.round(endLeft),
      metaText: meta.text, timeW: rsvW, omniW: omniW, locW: locW, pasteW: pasteW,
      barLeft: Math.round(barRect.left), barTop: Math.round(barRect.top),
      blockH: Math.round(blockRect.height)
    };
  }

  function applyGeometry(cluster, bar, geo) {
    setImp(cluster, 'left', geo.left + 'px');
    setImp(cluster, 'top', geo.top + 'px');
    setImp(cluster, 'width', geo.width + 'px');
    setImp(cluster, 'height', ROW_H + 'px');
    if (cluster.getAttribute(ATTR_CLUSTER) !== geo.mode) cluster.setAttribute(ATTR_CLUSTER, geo.mode);
    if (bar.getAttribute(ATTR_BAR) !== '1') bar.setAttribute(ATTR_BAR, '1');
    if (geo.mode === 'two') {
      setVar(cluster, '--dyc-wx-omni-dy', geo.omniDy + 'px');
      setVar(bar, '--dyc-wx-loop-top', geo.loopTop + 'px');
    } else {
      try {
        cluster.style.removeProperty('--dyc-wx-omni-dy');
        bar.style.removeProperty('--dyc-wx-loop-top');
      } catch (e) { /* 忽略 */ }
    }
  }

  function restoreClusterStyle(cluster, savedStyle) {
    if (!cluster) return;
    try {
      cluster.removeAttribute(ATTR_CLUSTER);
      if (savedStyle === null || savedStyle === undefined) cluster.removeAttribute('style');
      else cluster.setAttribute('style', savedStyle);
    } catch (e) { /* 节点可能已被平台换掉 */ }
  }

  function restoreBar(bar, ownBarPos, barPosPrev) {
    if (!bar) return;
    try {
      bar.removeAttribute(ATTR_BAR);
      bar.style.removeProperty('--dyc-wx-loop-top');
      if (ownBarPos) bar.style.position = barPosPrev || '';
    } catch (e) { /* 同上 */ }
  }

  function removeSpacer(spacer) {
    try {
      if (spacer && spacer.parentNode) spacer.parentNode.removeChild(spacer);
    } catch (e) { /* 已不在 */ }
  }

  /* ---------- 套用 / 撤回 ---------- */

  function geoNear(a, b, tol) {
    if (!a || !b) return true;
    return Math.abs(a.left - b.left) <= tol && Math.abs(a.top - b.top) <= tol
      && Math.abs(a.width - b.width) <= tol && Math.abs(a.height - b.height) <= tol;
  }

  function flowWidthOf(spacer) {
    try {
      var r = spacer && spacer.getBoundingClientRect();
      if (r && r.width > 0) return r.width;
    } catch (e) { /* 忽略 */ }
    var m = /width:\s*(\d+)px/.exec(String((spacer && spacer.style && spacer.style.cssText) || ''));
    return m ? Number(m[1]) : DEF_FLOW_W;
  }

  /**
   * 首次接管：留占位保持操作区流内宽度不变 → 集群绝对定位 → 现量校验原生按钮/操作区
   * 没被挤动。任何一步不过都原样撤回。
   */
  function takeover(block, bar, cluster, end) {
    var geo = computePlace(bar, block, cluster, end);
    if (!geo || !geo.mode) return geo || { reason: 'no-geo' };

    var preBar = rectOf(bar);
    var preEnd = end ? rectOf(end) : null;
    var cr = rectOf(cluster);
    var flowW = Math.max(0, Math.round(cr ? cr.width : 0)) || DEF_FLOW_W;
    var savedStyle = cluster.hasAttribute('style') ? cluster.getAttribute('style') : null;

    var ownBarPos = false;
    var barPosPrev = '';
    try {
      var barPos = getComputedStyle(bar).position;
      if (!barPos || barPos === 'static') {
        barPosPrev = bar.style.position || '';
        bar.style.position = 'relative';
        ownBarPos = true;
      }
    } catch (ePos) { /* 量不到就不补，绝对定位退到外层时下面的几何校验会拦住 */ }

    var spacer = document.createElement('div');
    spacer.id = SPACER_ID;
    spacer.setAttribute('data-dyc-skip', '1');
    spacer.style.cssText = 'display:inline-block;width:' + flowW + 'px;height:0;padding:0;margin:0;'
      + 'border:0;visibility:hidden;pointer-events:none;flex:0 0 auto;vertical-align:middle;';
    try { bar.insertBefore(spacer, cluster); } catch (eIns) {
      restoreBar(bar, ownBarPos, barPosPrev);
      return { reason: 'spacer-failed' };
    }

    ensureStyle(cluster.getRootNode ? cluster.getRootNode() : document);
    applyGeometry(cluster, bar, geo);

    var fail = '';
    var postBar = rectOf(bar);
    var postEnd = end ? rectOf(end) : null;
    if (preBar && postBar && !geoNear(preBar, postBar, 1.5)) fail = 'bar-moved';
    else if (preEnd && postEnd && !geoNear(preEnd, postEnd, 1.5)) fail = 'end-moved';
    else {
      var postCluster = rectOf(cluster);
      if (postCluster) {
        var wantLeft = (postBar || preBar || { left: 0 }).left + geo.left;
        if (Math.abs(postCluster.width - geo.width) > 2
          || Math.abs(postCluster.left - wantLeft) > 2
          || Math.abs(postCluster.height - ROW_H) > 2) {
          fail = 'cluster-misplaced';
        }
      }
    }

    if (fail) {
      removeSpacer(spacer);
      restoreClusterStyle(cluster, savedStyle);
      restoreBar(bar, ownBarPos, barPosPrev);
      releaseTimeReserve();
      return { reason: fail, avail: geo.avail };
    }

    return {
      ok: true, geo: geo, spacer: spacer, savedStyle: savedStyle,
      ownBarPos: ownBarPos, barPosPrev: barPosPrev, flowW: flowW
    };
  }

  function clearApplied(resetDiag) {
    var st = state;
    restoreClusterStyle(st.cluster, st.savedStyle);
    restoreBar(st.bar, st.ownBarPos, st.barPosPrev);
    removeSpacer(st.spacer);
    releaseTimeReserve();
    state = {
      on: false, mode: '', block: null, bar: null, cluster: null, end: null,
      spacer: null, savedStyle: null, ownBarPos: false, barPosPrev: ''
    };
    if (resetDiag !== false) diag = { on: false };
  }

  function diagOf(geo, extra) {
    var out = {
      on: true, mode: geo.mode, avail: geo.avail,
      left: geo.left, top: geo.top, width: geo.width,
      startX: geo.startX, endLeft: geo.endLeft,
      metaText: geo.metaText, metaRight: geo.startX - GAP_START, timeW: geo.timeW || 0,
      omniW: geo.omniW, locW: geo.locW, pasteW: geo.pasteW,
      barLeft: geo.barLeft, barTop: geo.barTop
    };
    if (extra) {
      for (var k in extra) {
        try { out[k] = extra[k]; } catch (e) { /* 忽略 */ }
      }
    }
    return out;
  }

  /* ---------- 巡检 / 自愈 ---------- */

  function sync(force) {
    if (!onPage()) {
      if (state.on) clearApplied();
      return;
    }

    /* 已接管：节点还在、标记没被平台重渲染抹掉 → 只按新几何更新 */
    if (state.on) {
      var alive = !!(state.cluster && state.bar && state.block
        && state.cluster.isConnected && state.bar.isConnected && state.block.isConnected
        && state.cluster.parentElement === state.bar
        && state.bar.getAttribute(ATTR_BAR) === '1'
        && state.cluster.getAttribute(ATTR_CLUSTER) === state.mode
        && state.spacer && state.spacer.parentNode === state.bar
        && (!state.end || (state.end.isConnected && state.bar.contains(state.end))));
      if (alive) {
        var geo = computePlace(state.bar, state.block, state.cluster, state.end);
        if (geo && geo.mode) {
          applyGeometry(state.cluster, state.bar, geo);
          diag = diagOf(geo, { spacerW: Math.round(flowWidthOf(state.spacer)) });
          return;
        }
        clearApplied(false);       // 空间不够等：还原平台原样，但保留失败原因进诊断
        if (geo && geo.reason) diag = { on: false, reason: geo.reason, avail: geo.avail };
        lastDeep = 0;
        return;
      }
      clearApplied(true);
      lastDeep = 0;
    }

    var now = Date.now();
    if (!force && now - lastDeep < IDLE_SCAN_MS) return;
    lastDeep = now;

    var cluster = findCluster();
    if (!cluster) return;
    var bar = cluster.parentElement;
    if (!bar || !validBar(bar)) return;
    var block = blockOf(bar);
    if (!block) return;
    var end = findEndBtn(bar);

    var res = takeover(block, bar, cluster, end);
    if (res && res.ok) {
      state = {
        on: true, mode: res.geo.mode, block: block, bar: bar, cluster: cluster, end: end,
        spacer: res.spacer, savedStyle: res.savedStyle,
        ownBarPos: res.ownBarPos, barPosPrev: res.barPosPrev
      };
      diag = diagOf(res.geo, { spacerW: Math.round(res.flowW) });
    } else if (res) {
      diag = { on: false, reason: res.reason || 'failed', avail: res.avail };
    }
  }

  function start() {
    if (timer) return;
    sync(true);
    timer = setInterval(function () { sync(false); }, TICK_MS);
    try {
      window.addEventListener('resize', function () {
        lastDeep = 0;
        sync(true);
      });
      window.addEventListener('dyc:pagechange', function () {
        lastDeep = 0;
        sync(true);
      });
    } catch (e) { /* 监听失败只影响自愈速度 */ }
  }

  try { start(); } catch (e) { /* 启动异常不拦页面 */ }

  /* 诊断出口（调试面板 / 自测用） */
  window.dycWxTopRowDiag = function () {
    var out = {};
    for (var k in diag) { try { out[k] = diag[k]; } catch (e) { /* 忽略 */ } }
    return out;
  };
})();
