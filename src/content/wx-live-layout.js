/**
 * 视频号助手中控台 · 中控台布局设置（2026-12-10 用户定稿）
 * ============================================================
 * 【解决什么问题】
 *
 *   视频号助手中控台（channels.weixin.qq.com/platform/live/liveBuild）是
 *   「侧边栏 + 三列」固定结构：左列在线观众/工具、中列核心数据 + 小黄车、
 *   右列送礼记录 + 评论。实测 1707×929 下小黄车只有 670×434（诊断报告
 *   2026-12-10），开播讲品时一屏只能看两行商品，太小。
 *
 *   用户原话：「小黄车的布局太小了，我想做这个页面包括侧边栏在内，有一个
 *   布局开关……菜单栏只显示这个功能开不开，在页面当中右上角有一个这个
 *   功能，可以选择开什么布局。」功能名定为「中控台布局设置」。
 *
 * 【两档预设 + 原生（2026-12-10 用户重定，此前四档全部作废）】
 *
 *   A 原生模式      平台原样，什么都不动（默认，兜底）
 *   B 常规中控台布局  评论区和观众区互换（评论到左手边，观众到右边）、
 *                   侧边栏隐藏、核心数据收起 → 小黄车向上延伸
 *   C 极简模式      和 B 一样互换 + 侧栏隐藏 + 核心数据收起，
 *                   再收掉观众列与送礼记录 → 小黄车向上、向右都占满
 *
 *   换位只改列容器的 order（flex 与 grid 都认），不动 DOM 顺序 ——
 *   平台若按 DOM 顺序做键盘 tab 或内部状态，改 DOM 会把交互拆坏。
 *   选中档位存 dybWxLayout，下次进页面自动回到这一档（记忆）。
 *
 *   侧边栏只有两种形态（2026-12-10 用户定）：原模原样（A）或直接隐藏（B/C）。
 *   原来设想的 64px 图标条已废弃 —— 平台子菜单和标题同在一棵子树里，
 *   压窄会连悬停弹出的子菜单一起挤坏，不如整条隐藏干净。
 *   旧存档里的旧档位（'D' 等）一律按 'A' 处理。
 *
 * 【为什么用「属性标记 + 样式表」，不写内联样式】
 *
 *   平台是 wujie 微前端（实测 5000/6450 个元素在 shadow 内），React 重渲染
 *   会把元素的内联 style 整段抹掉 —— 名称换行那次已经踩过（标记还在、
 *   样式被清，永久失效）。这里改成：
 *     · 只在容器上打 data-dyc-wxl-* 标记；
 *     · 视觉改动全部写在注入的 <style> 里，全部 !important；
 *     · 重渲染后标记丢了 ⇒ 观察器重新定位再打一次，样式表不用动。
 *   好处是「关开关」= 清标记 + 删样式表，天然还原，不需要备份内联样式。
 *
 * 【第一轮真机教训（2026-12-10）：样式表必须注入到**元素所在的样式根**】
 *
 *   第一版把 <style> 塞进 document.head、属性挂在 html 上，结果只有侧边栏
 *   听话，三列纹丝不动 —— 因为三列在 shadow 根里，主文档的样式表根本管不进
 *   影子内部（选择器不跨影子边界）。现在按 el.getRootNode() 分别处理：
 *     · Document   → 选择器 html[preset] …   属性挂 documentElement；
 *     · ShadowRoot → 选择器 :host([preset]) … 属性挂 shadowRoot.host。
 *   外加第二层保险：落盘后量中列宽度，没变宽就给行容器加
 *   data-dyc-wxl-row 强制横排（防平台用 grid/块级排版，flex 属性不生效）。
 *
 * 【怎么找三列 —— 几何判据，不写死列宽类名】
 *
 *   平台类名带构建哈希、会改版（踩坑记录第 4 条：不依赖具体 class）。
 *   所以只认两件稳定事实：
 *     ① 小黄车卡片有 `live-ec` 语义类名（报告实测 `.live-ec__card`）；
 *     ② 它上面某一层祖先的父节点，恰好有三个左右并排、等高的大块。
 *   从卡片向上最多爬 8 层，找到第一处「父节点 ≥3 个横向大块」即为列行，
 *   含小黄车的那块是中列，最左/最右分别是左右列。
 *   找不到就**保持原样**并进诊断轨迹，绝不乱改页面。
 *
 * 【侧边栏】
 *
 *   认 `#menuBar`（报告实测 `ul#menuBar`，272×657），向上找到
 *   `.finder-ui-desktop-menu__wrp` 包裹层，B/C 整条 display:none。
 *   不缩宽、不逐条藏 —— 用户只要「原样」和「隐藏」两种，压窄会把悬停
 *   子菜单挤坏（子菜单和文字同在一棵子树里）。
 *
 * 【边界（如实记录）】
 *
 *   1. 平台若把列宽写成高频重写的内联样式，属性标记会被一起换掉 ——
 *      观察器 300ms 防抖后补标记；极端抖动会表现为偶尔回弹一次。
 *   2. 侧边栏被整条隐藏后，平台若有依赖它的悬浮层定位可能偏一点；
 *      一切换到 A 就完全复原（样式表整张摘掉）。
 *   3. 小黄车虚拟滚动按可视高度渲染，拉高后同时渲染的商品变多，
 *      长列表滚动性能需真机复核。
 *   4. 只在 /platform/live/liveBuild 生效；直播商品管理、回放等页不出现。
 *
 * 【持久化】
 *
 *   开关在 dybFeatures.wxLiveLayout（弹窗里只管开/关）；
 *   选中的预设单独存 dybWxLayout（A/B/C），本功能自己的界面里改。
 * ============================================================
 */

(function dycWxLiveLayout() {
  'use strict';

  // 防重复注入（SPA 路由回切时 content script 不会重跑，但保险）
  if (window.__DYC_WX_LAYOUT__) return;
  window.__DYC_WX_LAYOUT__ = true;

  // flags.js / dialog.js 未就位就静默退出，绝不半途乱猜结构
  if (typeof dycReadFlags !== 'function') return;

  var FLAG = 'wxLiveLayout';
  var STORE_KEY = 'dybWxLayout';
  var PAGE_RE = /^\/platform\/live\/liveBuild(?:\/|[?#]|$)/;

  var A_PRESET = 'data-dyc-wxl-preset';
  var A_COL = 'data-dyc-wxl-col';
  var A_ROLE = 'data-dyc-wxl-role';
  var A_SIDE = 'data-dyc-wxl-side';
  var A_ROW = 'data-dyc-wxl-row';   // 宽度没变时的兜底：强制行容器横排
  var STYLE_ID = 'dyb-wxl-style';
  var HOST_ID = 'dyb-wxl-switch';

  var LABEL = { A: '原生模式', B: '常规中控台布局', C: '极简模式' };
  var HINT = { A: '平台原样', B: '评论靠左', C: '只留小黄车' };

  var flags = null;
  var preset = 'A';
  var active = false;          // 已接管（有样式表 / 控件）
  var wasOn = null;            // 开关上一拍，用于「只在真切换时报一声」
  var cartDoc = null;          // 小黄车所在文档（document / iframe doc）
  var styleRefs = [];          // [{root, el}] 每个样式根一张样式表
  var row = null, colLeft = null, colMid = null, colRight = null;
  var cartEl = null, cartWrap = null, coreEl = null, giftEl = null, sideEl = null;
  var audienceEl = null, commentEl = null;      // 要互换位置的两张卡
  var audienceHome = null, commentHome = null; // 它们的老家，用于还原
  var host = null, shadow = null, wrapEl = null, nameEl = null, menuEl = null, opened = false;
  var obs = null, churnTimer = 0, routeTimer = 0, lastHref = '';
  var lastNote = '';
  var midBase = 0;             // 原生态中列宽度，用来判断「到底有没有变宽」
  var widthTimer = 0;

  /* ---------- 存储 ---------- */

  function readPreset(cb) {
    try {
      chrome.storage.local.get(STORE_KEY, function (r) {
        var v = (r && r[STORE_KEY]) || 'A';
        cb(LABEL[v] ? v : 'A');
      });
    } catch (e) { cb('A'); }
  }

  function writePreset(v) {
    try {
      var o = {};
      o[STORE_KEY] = v;
      chrome.storage.local.set(o);
    } catch (e) { /* 存不上不影响本次生效 */ }
  }

  /* ---------- 小工具 ---------- */

  function isPage() {
    try { return PAGE_RE.test(location.pathname); } catch (e) { return false; }
  }

  function rectOf(el) {
    try { return el.getBoundingClientRect(); } catch (e) { return null; }
  }

  function isExtNode(el) {
    if (!el || !el.getAttribute) return false;
    if (el.id && el.id.indexOf('dyb-') === 0) return true;
    return false;
  }

  function note(detail, result) {
    var k = detail + '|' + (result || '');
    if (k === lastNote) return;      // 同一条不重复刷屏
    lastNote = k;
    try {
      if (window.__dycDiag && window.__dycDiag.note) {
        window.__dycDiag.note('中控台布局', detail, result || '');
      }
    } catch (e) { /* 记轨迹失败不影响主流程 */ }
  }

  function say(text, type, extra) {
    try {
      if (typeof toast === 'function') toast(text, type || 'info', extra || {});
    } catch (e) { /* 没有 toast 层就静默 */ }
  }

  /* ---------- 穿透 shadow / iframe ---------- */

  function iframeDocOf(el) {
    try {
      var d = el.contentDocument;
      return d && d.documentElement ? d : null;
    } catch (e) { return null; }
  }

  function collectRoots() {
    var roots = [];
    var queue = [{ root: document, depth: 0 }];
    var budget = 15000;

    while (queue.length > 0 && budget > 0) {
      var item = queue.shift();
      if (!item || !item.root) continue;
      roots.push(item.root);
      if (item.depth >= 5) continue;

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
    return roots;
  }

  /* ---------- 定位 ---------- */

  /** 找小黄车卡片：语义类名优先，退回列表容器 */
  function findCart() {
    var roots = collectRoots();
    var i, list, j, el, r;

    for (i = 0; i < roots.length; i++) {
      try { list = roots[i].querySelectorAll('.live-ec__card'); } catch (e) { continue; }
      for (j = 0; j < list.length; j++) {
        el = list[j];
        r = rectOf(el);
        if (r && r.width > 200 && r.height > 120) {
          return { el: el, doc: el.ownerDocument };
        }
      }
    }
    // 逃生口：类名改版时认列表容器
    for (i = 0; i < roots.length; i++) {
      try { list = roots[i].querySelectorAll('.commodity-list-wrap'); } catch (e) { continue; }
      for (j = 0; j < list.length; j++) {
        el = list[j];
        r = rectOf(el);
        if (r && r.width > 200) return { el: el, doc: el.ownerDocument };
      }
    }
    return null;
  }

  /**
   * 从小黄车向上爬，找到「父节点有三个左右并排大块」的那一层。
   * @returns {{row:Element, left:Element, mid:Element, right:Element}|null}
   */
  function findColumns(cart) {
    var el = cart;
    for (var hop = 0; hop < 8 && el && el.parentElement; hop++) {
      var p = el.parentElement;
      var kids = [];
      var i, k, r;
      for (i = 0; i < p.children.length; i++) {
        k = p.children[i];
        if (isExtNode(k)) continue;
        r = rectOf(k);
        if (!r || r.width < 120 || r.height < 200) continue;
        kids.push(k);
      }

      if (kids.length >= 3 && kids.length <= 5) {
        var tops = [];
        for (i = 0; i < kids.length; i++) tops.push(Math.round(rectOf(kids[i]).top));
        if (Math.max.apply(null, tops) - Math.min.apply(null, tops) < 60) {
          var idx = -1;
          for (i = 0; i < kids.length; i++) {
            if (kids[i] === el || (kids[i].contains && kids[i].contains(cart))) idx = i;
          }
          if (idx > 0 && idx < kids.length - 1) {
            return { row: p, left: kids[0], mid: kids[idx], right: kids[kids.length - 1] };
          }
        }
      }
      el = p;
    }
    return null;
  }

  /**
   * 在某一列里按标题文字找卡片外壳：从文字节点向上爬到「该列的直接子节点」。
   * @param {Element} col
   * @param {string} text 标题文字（核心数据 / 送礼记录）
   * @param {Element} [avoid] 命中包含它的容器时放弃（防止把整列当成卡片）
   */
  function cardInColumn(col, text, avoid) {
    if (!col) return null;
    var walker;
    try {
      walker = col.ownerDocument.createTreeWalker(col, NodeFilter.SHOW_TEXT, null);
    } catch (e) { return null; }

    var n;
    while ((n = walker.nextNode())) {
      var t = String(n.nodeValue || '').trim();
      if (!t || t.length > 8 || t.indexOf(text) < 0) continue;
      var el = n.parentElement;
      var guard = 0;
      while (el && el.parentElement !== col && guard < 10) { el = el.parentElement; guard++; }
      if (!el || el.parentElement !== col) continue;
      if (avoid && el.contains && el.contains(avoid)) continue;
      return el;
    }
    return null;
  }

  /** 找左侧菜单栏包裹层 */
  function findSidebar(roots) {
    for (var i = 0; i < roots.length; i++) {
      var menu = null;
      try { menu = roots[i].querySelector('#menuBar'); } catch (e) { continue; }
      if (!menu) continue;

      var el = menu;
      for (var hop = 0; hop < 6 && el; hop++) {
        var cls = (el.className && String(el.className)) || '';
        if (cls.indexOf('finder-ui-desktop-menu__wrp') >= 0) return el;
        el = el.parentElement;
      }
      // 退路：向上找到占据大半个视口高的那一层
      el = menu;
      var vh = window.innerHeight || 900;
      for (var h2 = 0; h2 < 6 && el; h2++) {
        var r = rectOf(el);
        if (r && r.height >= vh * 0.7 && r.width >= 120) return el;
        el = el.parentElement;
      }
    }
    return null;
  }

  /* ---------- 样式（按「样式根」分别注入） ---------- */

  /* 2026-12-10 真机第一轮：标记全打上了、宽度一点没动，侧边栏却听话 ——
   * 原因是平台是 wujie 微前端，中控台三列在 **shadow 根**里，主文档注入的
   * <style> 管不到影子内部（选择器不跨影子边界），侧边栏在主文档所以正常。
   *
   * 现在按 el.getRootNode() 给每个标记元素找自己的样式根，各注入一张：
   *   · Document   → 选择器 html[preset] …    属性挂在 documentElement
   *   · ShadowRoot → 选择器 :host([preset]) … 属性挂在 shadowRoot.host
   * 侧栏与三列不在同一个根里也各管各的，互不牵连。
   *
   * 还有第二层保险：万一平台用 grid/块级排版，flex 属性不生效（宽度照旧），
   * 就由 verifyWidth() 给行容器加 data-dyc-wxl-row 强制横排再验一次。 */

  function scopeOf(el) {
    if (!el) return null;
    var root = null;
    try { root = el.getRootNode ? el.getRootNode() : null; } catch (e) { root = null; }
    if (!root) root = el.ownerDocument || null;
    if (!root) return null;
    if (root.host || root.nodeType === 9) return root;   // ShadowRoot / Document
    return el.ownerDocument || null;
  }

  function anchorOf(root) {
    if (!root) return null;
    return root.host || root.documentElement || null;
  }

  function cssFor(root) {
    var inShadow = !!(root && root.host);
    function P(v) {
      var q = '[' + A_PRESET + (v ? '="' + v + '"' : '') + ']';
      return inShadow ? ':host(' + q + ')' : 'html' + q;
    }
    var left = '[' + A_COL + '="left"]';
    var mid = '[' + A_COL + '="mid"]';
    var right = '[' + A_COL + '="right"]';
    return [
      /* ── 1. 中列吃宽度（B/C 共用：侧栏一藏，行就变宽）── */
      P('B') + ' ' + mid + ',' + P('C') + ' ' + mid +
        '{flex:1 1 0%!important;width:auto!important;max-width:none!important;min-width:0!important}',

      /* ── 2. 中列改竖向流 + 小黄车吃掉腾出来的高度 ──────────────
       * 「小黄车向上延伸」不是靠负 margin，而是核心数据一撤，
       * 中列腾出的高度让车自己长上去：中列竖排、车 flex:1。 */
      P('B') + ' ' + mid + ',' + P('C') + ' ' + mid +
        '{display:flex!important;flex-direction:column!important;min-height:0!important}',
      P('B') + ' [' + A_ROLE + '="cart"],' + P('C') + ' [' + A_ROLE + '="cart"]' +
        '{flex:1 1 auto!important;height:auto!important;min-height:0!important}',
      P('B') + ' [' + A_ROLE + '="cartwrap"],' + P('C') + ' [' + A_ROLE + '="cartwrap"]' +
        '{flex:1 1 auto!important;height:auto!important;min-height:0!important;' +
        'display:flex!important;flex-direction:column!important}',

      /* ── 3. 核心数据：B/C 都收起（收起后车才有高度）── */
      P('B') + ' [' + A_ROLE + '="core"],' + P('C') + ' [' + A_ROLE + '="core"]{display:none!important}',

      /* ── 4. 极简：右列整个撤掉 ────────────────────────────────
       * 观众卡已经搬到右列、送礼记录也在右列，极简两样都不要；
       * 整列一撤，中列右边再无遮挡，小黄车往右铺满。 */
      P('C') + ' ' + right + '{display:none!important}',

      /* ── 5. 侧边栏（2026-12-10 用户定：只有「原模原样」和「直接隐藏」
       * 两种形态，不做 64px 图标条 —— 图标条会连悬停子菜单一起挤坏）── */
      P('B') + ' [' + A_SIDE + '],' + P('C') + ' [' + A_SIDE + ']' +
        '{display:none!important}',

      /* 行容器兜底：只有 verifyWidth 判定宽度没变时才给行加这个标记 */
      '[' + A_ROW + '="1"]{display:flex!important;flex-wrap:nowrap!important;align-items:stretch!important}'
    ].join('\n');
  }

  function ensureStyle(root) {
    if (!root) return;
    for (var i = 0; i < styleRefs.length; i++) {
      if (styleRefs[i].root === root && styleRefs[i].el && styleRefs[i].el.isConnected) return;
    }
    var el = null;
    try {
      if (root.host) {
        el = (root.ownerDocument || document).createElement('style');
        root.appendChild(el);
      } else {
        var head = root.head || root.documentElement;
        if (!head) return;
        el = root.createElement('style');
        head.appendChild(el);
      }
    } catch (e) { return; }
    el.id = STYLE_ID + (root.host ? '-shadow' : '');
    el.textContent = cssFor(root);
    styleRefs.push({ root: root, el: el });

    // 观察器已经开了的话，新出现的影子根也要盯上（后建/后补的都要管）
    if (obs && root.host) {
      try { obs.observe(root, { childList: true, subtree: true }); } catch (e) { /* ignore */ }
    }
  }

  /** 所有已注入样式根的锚点（Document→html，ShadowRoot→host），属性挂这上面 */
  function presetAnchors() {
    var out = [];
    styleRefs.forEach(function (s) {
      var a = anchorOf(s.root);
      if (a && out.indexOf(a) < 0) out.push(a);
    });
    return out;
  }

  function setPresetAttr(v) {
    presetAnchors().forEach(function (a) {
      try {
        if (v) a.setAttribute(A_PRESET, v);
        else a.removeAttribute(A_PRESET);
      } catch (e) { /* 节点已销毁 */ }
    });
  }

  function dropStyles() {
    styleRefs.forEach(function (s) {
      try { if (s.el && s.el.parentNode) s.el.parentNode.removeChild(s.el); } catch (e) { /* 已随重建消失 */ }
    });
    styleRefs = [];
  }

  /* ---------- 打标记 / 清标记 ---------- */

  function clearMarks() {
    // 互换过的两张卡先放回原位，再摘标记 —— 顺序反了会找不到老家
    unswapCards();
    var all = [row, colLeft, colMid, colRight, coreEl, giftEl, sideEl, cartEl, cartWrap];
    all.forEach(function (el) {
      if (!el || !el.removeAttribute) return;
      try {
        el.removeAttribute(A_COL);
        el.removeAttribute(A_ROLE);
        el.removeAttribute(A_SIDE);
        el.removeAttribute(A_ROW);
      } catch (e) { /* 节点已销毁 */ }
    });
    setPresetAttr(null);
    row = colLeft = colMid = colRight = coreEl = giftEl = sideEl = null;
    cartEl = null;
    cartWrap = null;
    audienceEl = null;
    commentEl = null;
  }

  /** 给所有标记元素所在的样式根各备一张样式表（跨 document / shadow 都覆盖） */
  function ensureStylesForMarks() {
    [row, colLeft, colMid, colRight, coreEl, giftEl, sideEl, cartEl, cartWrap, audienceEl, commentEl].forEach(function (el) {
      if (el) ensureStyle(scopeOf(el));
    });
  }

  /** 定位 + 打标记；成功返回 true */
  function ensureLayout() {
    var found = findCart();
    if (!found) {
      note('未找到小黄车卡片（live-ec__card / commodity-list-wrap）', 'restore');
      return false;
    }
    cartEl = found.el;
    cartDoc = found.doc;

    var cols = findColumns(cartEl);
    if (!cols) {
      note('没认出三列结构（小黄车向上 8 层没有三个并列大块）', 'restore');
      return false;
    }

    row = cols.row; colLeft = cols.left; colMid = cols.mid; colRight = cols.right;

    colLeft.setAttribute(A_COL, 'left');
    colMid.setAttribute(A_COL, 'mid');
    colRight.setAttribute(A_COL, 'right');

    cartEl.setAttribute(A_ROLE, 'cart');
    /* 车外面通常还套一层定了高度的容器：连它一起放开，车才真的「向上长」，
     * 否则光是卡自己 flex:1，外框仍按原高把它卡住。 */
    var wrap = cartEl;
    for (var hop = 0; hop < 4 && wrap && wrap.parentElement && wrap.parentElement !== colMid; hop++) {
      wrap = wrap.parentElement;
    }
    cartWrap = (wrap && wrap !== cartEl && wrap.parentElement === colMid) ? wrap : null;
    if (cartWrap) cartWrap.setAttribute(A_ROLE, 'cartwrap');

    coreEl = cardInColumn(colMid, '核心数据', cartEl);
    if (coreEl) coreEl.setAttribute(A_ROLE, 'core');

    giftEl = cardInColumn(colRight, '送礼记录', null);
    if (giftEl) giftEl.setAttribute(A_ROLE, 'gift');

    /* 互换的两张卡（2026-12-10）：左列顶部是「在线观众」，右列底部是
     * 「评论 / 敏感词」。工具卡不去动它，它就在左列底部待着。 */
    audienceEl = cardInColumn(colLeft, '在线观众', null);
    commentEl = cardInColumn(colRight, '评论', giftEl);

    var roots = collectRoots();
    sideEl = findSidebar(roots);
    if (sideEl) sideEl.setAttribute(A_SIDE, '1');

    ensureStylesForMarks();
    return true;
  }

  /* ---------- 应用预设 ---------- */

  function measureMid() {
    var r = rectOf(colMid);
    return r ? Math.round(r.width) : 0;
  }

  /**
   * 观众卡 ↔ 评论卡 对调（工具卡原地不动）。
   *
   * 2026-12-10 用户改口：「工具一直保持在原来位置不变的」。
   * 上一版用整列 order 互换，会把左列里的「工具」一起搬到右边 —— 不对。
   * 现在只搬两张卡：
   *   评论卡 → 左列最上（顶掉观众原来的位置）
   *   观众卡 → 右列最下（顶掉评论原来的位置）
   * 工具卡留在左列底部，尺寸位置都不变。
   * 两列各自的宽度不动，所以搬过去的卡自动按目标槽位收放。
   */
  function swapCards() {
    if (!audienceEl || !commentEl || !colLeft || !colRight) return false;
    if (!audienceEl.isConnected || !commentEl.isConnected) return false;
    if (commentEl.parentElement === colLeft && audienceEl.parentElement === colRight) return true;

    // 记老家（还原时按原位放回）；平台重渲染换了节点就重记
    if (!audienceHome || !audienceHome.parent || !audienceHome.parent.isConnected) {
      audienceHome = { parent: audienceEl.parentElement, next: audienceEl.nextSibling };
    }
    if (!commentHome || !commentHome.parent || !commentHome.parent.isConnected) {
      commentHome = { parent: commentEl.parentElement, next: commentEl.nextSibling };
    }
    try {
      colLeft.insertBefore(commentEl, colLeft.firstChild);
      colRight.appendChild(audienceEl);
    } catch (e) { return false; }
    return true;
  }

  /**
   * 便宜的健康检查：平台一重渲染，卡就可能被搬回老位置（React 只认自己的树）。
   * 这里只比对「评论是否在左列、观众是否在右列」，不对就再换一次；
   * 节点被整块换掉时按文案重新找卡，找不到就等下一轮，不做大动作。
   */
  function ensureSwap() {
    if (preset === 'A') return;
    if (!colLeft || !colRight) return;
    if (!commentEl || !commentEl.isConnected) {
      commentEl = cardInColumn(colLeft, '评论', null) || cardInColumn(colRight, '评论', giftEl);
    }
    if (!audienceEl || !audienceEl.isConnected) {
      audienceEl = cardInColumn(colRight, '在线观众', null) || cardInColumn(colLeft, '在线观众', null);
    }
    if (!commentEl || !audienceEl) return;
    if (commentEl.parentElement === colLeft && audienceEl.parentElement === colRight) return;
    swapCards();
  }

  /** 把两张卡放回原位（关开关 / 切回原生 / 页面重建前） */
  function unswapCards() {
    function putBack(el, home) {
      if (!el || !home || !home.parent) return;
      try {
        if (home.next && home.next.parentNode === home.parent) home.parent.insertBefore(el, home.next);
        else home.parent.appendChild(el);
      } catch (e) { /* 老家已销毁就别硬塞 */ }
    }
    putBack(commentEl, commentHome);
    putBack(audienceEl, audienceHome);
    audienceHome = null;
    commentHome = null;
  }

  /**
   * 落盘后 350ms 量一次中列宽度：真变宽才算生效。
   * 没变宽 ⇒ 行容器多半不是 flex（grid/块级），加 data-dyc-wxl-row 强制横排
   * 再来一次，并把两次结果都写进操作轨迹，真机一眼能看出卡在哪一步。
   */
  function verifyWidth() {
    if (widthTimer) { clearTimeout(widthTimer); widthTimer = 0; }
    widthTimer = setTimeout(function () {
      widthTimer = 0;
      if (!active || preset === 'A' || !colMid) return;
      var w = measureMid();
      if (!midBase) midBase = w;
      if (w > midBase + 8) {
        note('预设 ' + preset + ' · 中列 ' + midBase + '→' + w, 'ok');
        return;
      }
      if (row && row.getAttribute(A_ROW) !== '1') {
        try { row.setAttribute(A_ROW, '1'); } catch (e) { /* 节点已销毁 */ }
        setTimeout(function () {
          if (!active || preset === 'A') return;
          var w2 = measureMid();
          note('中列 ' + midBase + '→' + w2 + '（已补强制横排）', w2 > midBase + 8 ? 'ok' : 'fail');
        }, 220);
        return;
      }
      note('中列 ' + w + ' 未变宽（基准 ' + midBase + '），强制横排也无效', 'fail');
    }, 350);
  }

  function applyPreset(key) {
    preset = LABEL[key] ? key : 'A';
    if (!active) return;

    if (preset === 'A') {
      // 原生 = 完全交还平台：先摘预设属性，把互换过的卡放回原位，再清标记、摘样式
      setPresetAttr(null);
      unswapCards();
      clearMarks();
      dropStyles();
      refreshUI();
      setTimeout(function () {
        if (!active || preset !== 'A') return;
        midBase = measureMid();
      }, 60);
      return;
    }

    if (!row || !row.isConnected) {
      clearMarks();
      if (!ensureLayout()) { refreshUI(); return; }
    }

    // 换档先撤掉上一档的兜底横排，按当前档重新判断
    if (row) { try { row.removeAttribute(A_ROW); } catch (e) { /* ignore */ } }

    ensureStylesForMarks();
    setPresetAttr(preset);
    swapCards();      // 评论 → 左列最上，观众 → 右列最下，工具原地不动
    verifyWidth();
    refreshUI();
  }

  /* ---------- 控件（页面右上角） ---------- */

  /** 文档级关闭手势只绑一次：stop/start 反复循环时不会越绑越多 */
  function bindGlobalOnce() {
    if (window.__DYC_WXL_UI_BOUND__) return;
    window.__DYC_WXL_UI_BOUND__ = true;

    document.addEventListener('click', function (e) {
      if (!opened) return;
      var path = (e.composedPath && e.composedPath()) || [];
      if (host && path.indexOf(host) >= 0) return;
      opened = false;
      if (wrapEl) wrapEl.classList.remove('open');
    }, true);

    document.addEventListener('keydown', function (e) {
      if (!opened || e.key !== 'Escape') return;
      opened = false;
      if (wrapEl) wrapEl.classList.remove('open');
    }, true);
  }

  function buildUI() {
    if (host && host.isConnected) return;

    host = document.createElement('div');
    host.id = HOST_ID;
    // 铁律 15：注入控件尺寸固定 px、不随页面缩放；Shadow DOM 隔离平台样式
    host.style.cssText = 'position:fixed;top:8px;right:12px;z-index:2147483641;';
    shadow = host.attachShadow({ mode: 'open' });

    var items = ['A', 'B', 'C'].map(function (k) {
      return '<div class="it" data-k="' + k + '"><span class="tick"></span>' +
        '<span class="nm">' + LABEL[k] + '</span>' +
        '<span class="dsc">' + HINT[k] + '</span></div>';
    }).join('');

    shadow.innerHTML = [
      '<style>',
      ':host{all:initial}',
      '.wrap{position:relative;font:12px/1.4 -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif;color:#1f2329}',
      '.pill{display:flex;align-items:center;gap:6px;height:32px;padding:0 11px;background:#fff;',
      'border:1px solid #e2e6ec;border-radius:9px;box-shadow:0 4px 14px rgba(20,25,35,.10);',
      'cursor:pointer;user-select:none;box-sizing:border-box}',
      '.pill:hover{border-color:#cfd6df}',
      '.dot{width:6px;height:6px;border-radius:50%;background:#e8442e;flex:none}',
      '.name{font-weight:600;white-space:nowrap}',
      '.caret{color:#9aa3af;font-size:9px;transition:transform .18s;flex:none}',
      '.wrap.open .caret{transform:rotate(180deg)}',
      '.menu{position:absolute;top:38px;right:0;width:212px;background:#fff;border:1px solid #e6e9ee;',
      'border-radius:11px;padding:5px;box-shadow:0 16px 36px rgba(20,25,35,.16);display:none;box-sizing:border-box}',
      '.wrap.open .menu{display:block}',
      '.it{display:flex;align-items:center;gap:7px;padding:7px 8px;border-radius:7px;cursor:pointer}',
      '.it:hover{background:#f5f7fa}',
      '.it.on{background:#fff2ef}',
      '.tick{width:12px;flex:none;color:#e8442e;font-weight:700}',
      '.nm{font-size:12.5px}',
      '.dsc{margin-left:auto;font-size:10px;color:#a0a8b4;flex:none}',
      '</style>',
      '<div class="wrap" id="wrap">',
      '  <div class="pill" id="pill"><span class="dot"></span><span class="name" id="name">布局设置 · 原生</span><span class="caret">▾</span></div>',
      '  <div class="menu" id="menu">' + items + '</div>',
      '</div>'
    ].join('');

    nameEl = shadow.getElementById('name');
    menuEl = shadow.getElementById('menu');

    var wrap = shadow.getElementById('wrap');
    var pill = shadow.getElementById('pill');
    wrapEl = wrap;   // 文档级「点外面收起」要靠它摘 open 类，少了这行菜单收不回去

    function toggle(e) {
      e.stopPropagation();
      opened = !opened;
      wrap.classList.toggle('open', opened);
    }

    pill.addEventListener('click', toggle);
    pill.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(e); }
    });
    pill.setAttribute('tabindex', '0');

    menuEl.addEventListener('click', function (e) {
      var it = e.target && e.target.closest ? e.target.closest('.it') : null;
      if (!it) return;
      var k = it.getAttribute('data-k');
      if (!LABEL[k]) return;
      applyPreset(k);
      writePreset(k);
      say('已切到「' + LABEL[k] + '」', 'success', { source: '中控台布局' });
      opened = false;
      wrap.classList.remove('open');
    });

    bindGlobalOnce();

    document.body.appendChild(host);
    refreshUI();
  }

  function refreshUI() {
    if (!nameEl) return;
    var title = colMid ? LABEL[preset] : (preset === 'A' ? LABEL.A : '未就绪');
    nameEl.textContent = '布局设置 · ' + title;
    if (menuEl) {
      var list = menuEl.querySelectorAll('.it');
      for (var i = 0; i < list.length; i++) {
        var on = list[i].getAttribute('data-k') === preset;
        list[i].classList.toggle('on', on);
        var tick = list[i].querySelector('.tick');
        if (tick) tick.textContent = on ? '✓' : '';
      }
    }
  }

  function removeUI() {
    try { if (host && host.parentNode) host.parentNode.removeChild(host); } catch (e) { /* ignore */ }
    host = null; shadow = null; wrapEl = null; nameEl = null; menuEl = null; opened = false;
  }

  /* ---------- 观察与路由 ---------- */

  /** 当前档的预设属性是否还挂在所有锚点上（React 重渲染会顺手抹掉属性） */
  function presetApplied() {
    var anchors = presetAnchors();
    if (!anchors.length) return false;
    for (var i = 0; i < anchors.length; i++) {
      try {
        if (anchors[i].getAttribute(A_PRESET) !== preset) return false;
      } catch (e) { return false; }
    }
    return true;
  }

  function onChurn() {
    if (!active) return;
    if (churnTimer) return;
    churnTimer = setTimeout(function () {
      churnTimer = 0;
      if (!active) return;
      // 便宜的健康检查（直播页 DOM 一直在动，这里绝不整页重定位）
      if (preset === 'A') return;
      if (!row || !row.isConnected) { applyPreset(preset); return; }
      if (!presetApplied()) { ensureStylesForMarks(); setPresetAttr(preset); }
      ensureSwap();
    }, 300);
  }

  function watch() {
    if (obs) return;
    var target = cartDoc && (cartDoc.body || cartDoc.documentElement);
    if (!target) return;
    try {
      obs = new MutationObserver(onChurn);
      obs.observe(target, { childList: true, subtree: true });
      // 三列在 shadow 里：影子树的变动 document 观察器看不到，得单独盯
      styleRefs.forEach(function (s) {
        if (!s.root || !s.root.host) return;
        try { obs.observe(s.root, { childList: true, subtree: true }); } catch (e) { /* ignore */ }
      });
    } catch (e) { obs = null; }
  }

  function unwatch() {
    if (obs) { try { obs.disconnect(); } catch (e) { /* ignore */ } }
    obs = null;
    if (churnTimer) { clearTimeout(churnTimer); churnTimer = 0; }
  }

  function routeTick() {
    /* 2026-12-10 用户要求：「从别的页面切进来，或者切出去，要学会自动隐藏和显示」。
     * 视频号助手是 SPA，切页不重新加载内容脚本，所以只能自己盯路由：
     *   · 进到 liveBuild → 建控件、套预设；
     *   · 走出去（直播管理、回放、商品管理…）→ 控件与样式全部撤掉，页面上不留痕。
     * 轮询 400ms（比原先 1 秒跟手），另加 popstate/hashchange 瞬时响应。 */
    var on = !!flags && flags[FLAG] !== false;
    if (!isPage()) {
      if (active) stop(true);
      return;
    }
    if (!on) {
      if (active) stop(true);
      return;
    }
    if (!active) { start(); return; }
    var href = location.href;
    if (href !== lastHref) {
      lastHref = href;
      // 同页内跳转（开播/下播重建）只需重新定位一次
      if (!row || !row.isConnected) applyPreset(preset);
    }
  }

  /* ---------- 生命周期 ---------- */

  function start() {
    if (active || !isPage()) return;

    readPreset(function (v) {
      if (active || !isPage()) return;
      preset = v;
      active = true;
      buildUI();
      lastHref = location.href;
      if (!ensureLayout()) {
        // 结构还没渲染好：给三次延迟重试，仍失败就保持原样
        var tries = [1200, 3000, 6000];
        tries.forEach(function (ms) {
          setTimeout(function () {
            if (!active) return;
            if (ensureLayout()) {
              if (!midBase) midBase = measureMid();
              applyPreset(preset);
            }
          }, ms);
        });
      } else {
        // 什么都没改之前的自然宽度，作为「有没有真的变宽」的基准
        midBase = measureMid();
      }
      if (preset !== 'A') applyPreset(preset);
      watch();
      routeTimer = setInterval(routeTick, 400);
      note('已接管（预设 ' + preset + ' · 中列基准 ' + midBase + '）', 'ok');
    });
  }

  function stop(silent) {
    if (!active) return;
    active = false;
    unwatch();
    if (routeTimer) { clearInterval(routeTimer); routeTimer = 0; }
    if (widthTimer) { clearTimeout(widthTimer); widthTimer = 0; }
    setPresetAttr(null);
    clearMarks();
    dropStyles();
    removeUI();
    lastNote = '';
    if (!silent) note('已还原（关闭开关）', 'ok');
  }

  /* ---------- 开关 ---------- */

  function sync() {
    var on = !!flags && flags[FLAG] !== false;
    if (wasOn !== null && wasOn !== on) {
      say(on ? '已开启' : '已关闭', on ? 'success' : 'info', { source: '中控台布局' });
    }
    wasOn = on;

    if (on && isPage() && !active) start();
    if ((!on || !isPage()) && active) stop(false);
  }

  dycReadFlags().then(function (f) {
    flags = f;
    sync();
  });

  if (typeof dycWatchFlags === 'function') {
    dycWatchFlags(function (f) {
      flags = f;
      sync();
    });
  }

  // SPA：内容脚本只注入一次，进出 liveBuild 全靠轮询 + 浏览器前进后退事件。
  // 400ms 是「跟手」和「别白烧 CPU」的折中：只比一次路径字符串，代价可忽略。
  setInterval(function () {
    if (!active && flags && flags[FLAG] !== false && isPage()) start();
    if (active && !isPage()) stop(true);
  }, 400);

  // 前进/后退、地址里只换 hash 的跳转，立刻跟一拍，不必等轮询
  window.addEventListener('popstate', function () { routeTick(); });
  window.addEventListener('hashchange', function () { routeTick(); });

  // 页面被切到后台再切回来（有的内嵌页切走会把控件连根清掉），回来补一次
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    if (!active || !isPage()) return;
    if (!host || !host.isConnected) { buildUI(); }
    if (!row || !row.isConnected) applyPreset(preset);
  });
})();
