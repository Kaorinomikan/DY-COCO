/**
 * 视频号 · 商品名完整显示（在售页 + 中控台 liveBuild）
 * ============================================================
 * 【需求】(2026-12-11 用户令)
 *   「还有复制货号和复制ID的功能，以及展示商品全名也兼容一下，到直播界面
 *    （就是那个我在研究布局的那个页面）」
 *   ⇒ 复制货号 / 商品ID 由 wx-onsale-copy.js 放开页面判定即可；本文件只补
 *     「商品名不被省略号截掉」这一件。
 *
 * 【结构依据】2026-12-11 诊断报告（在售页 v26.12.10.5 / 中控台 v26.12.11.1）
 *   行：div.table-row-wrap（在售页 1299×137；中控台同为该类名，报告实测 124 行）
 *     └ div.commodity-abstract
 *         ├ div.textoverflow-popover-wrap.title（450×20，商品名 31 字，截断源）
 *         ├ div.commodity-meta-line（商品ID / 库存）
 *         └ div.commodity-interact-line（讲解 / 更多）
 *   截断来源是**单行** `white-space: nowrap + text-overflow: ellipsis`，
 *   没有纵向行数钳制 ⇒ 解除 nowrap 名字自然折行，不需要动列宽。
 *
 * 【只动商品名自己，绝不碰表格】
 *   白名单属性（关开关按备份逐个还原）：white-space / word-break /
 *   overflow-wrap / text-overflow / overflow / height / max-height /
 *   display + -webkit-line-clamp（仅平台用 -webkit-box 钳行数时才写）。
 *   折成两行以上再加三项留白：line-height 1.55、text-wrap balance、
 *   padding-bottom 2px；单行名字保持平台原样。
 *   **不设宽高、不改行列宽、不删节点**。行高会跟着名字变高 —— 这是
 *   「完整显示」必须付的代价，开关 note 已如实写明。
 *
 * 【怎么找商品名 —— 语义类名优先，行为特征兜底】
 *   ① `.textoverflow-popover-wrap.title`（报告实测，在售页与中控台同款）；
 *   ② 退回 `.commodity-abstract .textoverflow-popover-wrap`；
 *   ③ 再退回行内任意 `.textoverflow-popover-wrap`；
 *   ④ 类名全失效时扫：行内有直接文本 + 真横向截断 + 像名称的最靠左元素。
 *   只在 `.table-row-wrap` 行里找 —— 页面别处的省略号文本（侧边菜单、
 *   讲解区）一律不碰。
 *
 * 【幂等 = 标记 + 计算值双条件】(沿用 wx-goods-title.js 2026-10-31 的教训)
 *   平台重渲染会重写 style 属性但留下陌生标记 ⇒ 只看标记会「永不补涂」；
 *   所以复核计算值：仍是 nowrap 或仍横向溢出 ⇒ 视为没处理过，重写一遍。
 *   重写不重复备份（否则备份里会存进我们自己写的值）。
 *
 * 【中控台的额外顾虑】
 *   中控台中间是小黄车卡片（681 宽）包着同一张商品表，行更窄 ⇒ 名字折行
 *   行数更多、行更高。中控台布局（wx-live-layout）锁的是**列**的行高
 *   （725px），不锁商品行，两者不打架；虚拟滚动换行时按新行高重算，
 *   旧节点被换掉后由 cleanup 逻辑（标记在节点上，随节点一起消失）自然跟上。
 *   本文件不写任何固定高度，也不碰滚动容器。
 *
 * 【消息口径】
 *   · 开关切换报一声「已开启 / 已关闭」（source: 商品全名）；
 *   · 展开成功**不报**（纯视觉，名字变全了一眼看得到 —— 与微信小店同口径）。
 *
 * 【开关】wxOnsaleNameWrap「商品名完整显示」，pages: wxChannelsPlatform，默认开。
 *   与 wxGoodsFullTitle（微信小店商品列表）、wxWindowNameWrap（橱窗）分开：
 *   开关文案各说各的页，用户在弹窗里一眼知道哪个管哪儿。
 *   关掉 / 离开作用页都按备份还原成平台原样。
 * ============================================================
 */

(function dycWxOnsaleNameWrap() {
  'use strict';

  // 防重复注入（SPA 路由回切、脚本意外重跑时不会叠出多个观察器）
  if (window.__DYC_WX_ONSALE_NAME_WRAP__) return;
  window.__DYC_WX_ONSALE_NAME_WRAP__ = true;

  var MARK = 'data-dyc-wxname';
  var MARK_ORIG = 'data-dyc-wxname-orig';
  var MARK_VER = '1';

  var PROPS = ['whiteSpace', 'wordBreak', 'overflowWrap', 'textOverflow',
               'overflow', 'display', 'height', 'maxHeight', 'webkitLineClamp',
               'lineHeight', 'textWrap', 'paddingBottom'];

  var PAGE_RE = /^\/platform\/live\/(?:commodity\/onsale|liveBuild)(?:\/|[?#]|$)/;
  var ROW_SEL = '.table-row-wrap';
  var NAME_SELS = ['.textoverflow-popover-wrap.title',
                   '.commodity-abstract .textoverflow-popover-wrap',
                   '.textoverflow-popover-wrap'];

  var MAX_DEPTH = 6;
  var NODE_BUDGET = 20000;

  // 平台标签/价格特征：命中的文本不是商品名称（特征兜底时才用）
  var NOT_NAME = /^(到手价|售出|已售|库存|货号|规格|商品ID|ID|时间|销量|佣金|讲解|更多)/;
  var ONLY_NUM = /^[\d\s.,:%\-+()（）#¥￥]+$/;

  var flags = null;
  var observers = [];
  var observedRoots = [];
  var rootsCache = null;
  var rootsAt = 0;
  var pending = false;
  var tailTimer = null;
  var lastHref = '';
  var prevOn = null;
  var pendingRelayout = false;

  /** 开关 wxOnsaleNameWrap「商品名完整显示」（默认开，可在弹窗里关） */
  function enabled() {
    return !!flags && flags.wxOnsaleNameWrap !== false;
  }

  function isPage() {
    try { return PAGE_RE.test(location.pathname); } catch (e) { return false; }
  }

  /* ---------- 跨 realm 取样式 ---------- */

  /** iframe 内元素属于另一个 realm，必须用元素自己文档的 window 取计算样式 */
  function csOf(el) {
    try {
      var doc = el.ownerDocument;
      var win = (doc && doc.defaultView) || window;
      return win.getComputedStyle(el);
    } catch (e) { return null; }
  }

  /** 扩展自己注入的节点一律不碰（铁律 23） */
  function isExtNode(el) {
    if (!el || !el.getAttribute) return false;
    if (el.id && (el.id.indexOf('dyb-') === 0 || el.id.indexOf('dyc-') === 0)) return true;
    var attrs = ['data-dyc-wx-onsale-group', 'data-dyc-wx-onsale-btn',
                 'data-dyc-wx-btn', 'data-dyc-wx-btnwrap'];
    for (var i = 0; i < attrs.length; i++) {
      if (el.getAttribute(attrs[i]) !== null) return true;
    }
    return false;
  }

  /* ---------- 穿透查找 ---------- */

  function iframeDocOf(el) {
    try {
      var d = el.contentDocument;
      return d && d.documentElement ? d : null;   // 跨域会抛异常
    } catch (e) { return null; }
  }

  /** document + open shadowRoot + 同源 iframe，带深度与节点预算 */
  function collectRoots() {
    var out = [];
    var queue = [{ root: document, depth: 0 }];
    var budget = NODE_BUDGET;

    while (queue.length > 0 && budget > 0) {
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

  /** 根缓存：滚动/重绘时不每拍全页深扫，2 秒刷新一次 */
  function roots(force) {
    var now = Date.now();
    if (force || !rootsCache || now - rootsAt > 2000) {
      rootsCache = collectRoots();
      rootsAt = now;
    }
    return rootsCache;
  }

  function rows() {
    var list = roots(false);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var found;
      try { found = list[i].querySelectorAll(ROW_SEL); } catch (e) { continue; }
      for (var j = 0; j < found.length; j++) out.push(found[j]);
    }
    return out;
  }

  /* ---------- 商品名识别 ---------- */

  function hasDirectText(el) {
    var nodes = el.childNodes;
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.nodeType === 3 && String(n.nodeValue || '').trim()) return true;
    }
    return false;
  }

  function looksLikeName(text) {
    var t = String(text || '').trim();
    if (t.length < 4 || t.length > 200) return false;
    if (ONLY_NUM.test(t)) return false;
    if (NOT_NAME.test(t)) return false;
    return true;
  }

  /** 行内挑商品名：类名白名单优先，全失效才走行为特征（见文件头 ④） */
  function pickNameEl(row) {
    var i;
    for (i = 0; i < NAME_SELS.length; i++) {
      var byClass = null;
      try { byClass = row.querySelector(NAME_SELS[i]); } catch (e) { byClass = null; }
      if (byClass && !isExtNode(byClass) && String(byClass.textContent || '').trim()) return byClass;
    }

    var walker;
    try {
      walker = row.ownerDocument.createTreeWalker(row, NodeFilter.SHOW_ELEMENT, null);
    } catch (e2) { return null; }
    var el;
    while ((el = walker.nextNode())) {
      if (isExtNode(el)) continue;
      if (!hasDirectText(el)) continue;
      if (el.clientWidth < 10 || el.clientHeight < 8) continue;
      // 真截断：横向溢出（单行省略号）。纵向不判 —— 名称区本来就只有一行高。
      if (el.scrollWidth - el.clientWidth <= 0) continue;
      if (!looksLikeName(el.textContent)) continue;
      return el;
    }
    return null;
  }

  /** 已处理过？看计算值而不是只看标记（理由见文件头「幂等」） */
  function stillUnwrapped(el) {
    var cs = csOf(el);
    if (!cs) return false;
    if (cs.whiteSpace !== 'normal') return false;               // 被压回 nowrap
    if (el.scrollWidth - el.clientWidth > 2) return false;      // 仍横向溢出
    if (el.style.height !== 'auto') return false;               // 内联被抹
    if (!el.style.lineHeight && countLines(el) >= 2) return false;  // 两行没行距
    return true;
  }

  /* ---------- 展开 / 还原 ---------- */

  function unwrapBase(el) {
    var cs = csOf(el);
    var backed = el.getAttribute(MARK_ORIG) !== null;
    if (!backed) {
      var orig = {};
      for (var i = 0; i < PROPS.length; i++) {
        var v = el.style[PROPS[i]];
        if (v) orig[PROPS[i]] = v;
      }
      try { el.setAttribute(MARK_ORIG, JSON.stringify(orig)); } catch (e) { /* 备份失败就不备份 */ }
    }

    el.style.whiteSpace = 'normal';
    el.style.wordBreak = 'normal';          // 款号整体参与折行，不腰斩
    el.style.overflowWrap = 'break-word';   // 整串放不下才允许内部折断
    el.style.textOverflow = 'clip';
    el.style.overflow = 'visible';
    // 仅当平台用 -webkit-box 钳行数时才换 display 逃离；其余 display 一律不动
    if (cs && (cs.display === '-webkit-box' || cs.display === '-webkit-inline-box')) {
      el.style.display = 'block';
      el.style.webkitLineClamp = 'none';
    }
    el.style.height = 'auto';
    el.style.maxHeight = 'none';
    el.setAttribute(MARK, MARK_VER);
  }

  /**
   * 数名字现在折了几行：scrollHeight ÷ line-height 估算。
   * 只需要「是不是 2 行以上」这个粗判，不必对每个元素建 Range。
   */
  function countLines(el) {
    var cs = csOf(el);
    var lh = 0;
    var fs = 0;
    try {
      lh = parseFloat(cs && cs.lineHeight);
      fs = parseFloat(cs && cs.fontSize);
    } catch (e) { lh = 0; fs = 0; }
    if (!lh || isNaN(lh)) lh = (fs || 14) * 1.2;
    else if (lh < 5) lh = lh * (fs || 14);   // 少数环境返回无单位倍数（含 jsdom）
    var h = el.scrollHeight || 0;
    if (!h) return 1;
    return Math.max(1, Math.round(h / lh));
  }

  /** 只给真折成两行以上的名字加留白；单行保持平台原样 */
  function addBreathing(el) {
    el.style.lineHeight = '1.55';
    try { el.style.setProperty('text-wrap', 'balance'); } catch (e) { /* 老内核忽略 */ }
    el.style.paddingBottom = '2px';
  }

  function restoreEl(el) {
    var orig = {};
    try { orig = JSON.parse(el.getAttribute(MARK_ORIG) || '{}') || {}; } catch (e) { orig = {}; }
    for (var i = 0; i < PROPS.length; i++) {
      el.style[PROPS[i]] = orig[PROPS[i]] || '';
    }
    el.removeAttribute(MARK);
    el.removeAttribute(MARK_ORIG);
  }

  function restoreAll() {
    var list = roots(true);
    for (var i = 0; i < list.length; i++) {
      var found;
      try { found = list[i].querySelectorAll('[' + MARK + ']'); } catch (e) { continue; }
      for (var j = 0; j < found.length; j++) restoreEl(found[j]);
    }
  }

  /** 窗口拖宽后两行变回一行：清掉残留留白，免得这一行比别人高 2px */
  function clearStaleBreathing() {
    var list = rows();
    for (var i = 0; i < list.length; i++) {
      var el = pickNameEl(list[i]);
      if (!el || !el.style.lineHeight) continue;
      if (countLines(el) > 1) continue;
      el.style.lineHeight = '';
      el.style.paddingBottom = '';
      try { el.style.removeProperty('text-wrap'); } catch (e2) { /* 老内核无此属性 */ }
    }
  }

  /* ---------- 补涂主流程 ---------- */

  function applyAll() {
    if (!enabled() || !isPage()) return;

    if (pendingRelayout) {
      pendingRelayout = false;
      clearStaleBreathing();
    }

    var list = rows();
    var todo = [];
    for (var i = 0; i < list.length; i++) {
      var el = null;
      try { el = pickNameEl(list[i]); } catch (e) { el = null; }
      if (!el) continue;
      if (el.getAttribute(MARK) === MARK_VER && stillUnwrapped(el)) continue;   // 幂等双条件
      todo.push(el);
    }

    // 读-写分离：先统一写基础展开，再统一测量行数（避免读一行写一行强制重排）
    for (var k = 0; k < todo.length; k++) {
      try { unwrapBase(todo[k]); } catch (e2) { /* 单行失败不影响其他行 */ }
    }
    for (var m = 0; m < todo.length; m++) {
      if (countLines(todo[m]) >= 2) addBreathing(todo[m]);
    }

    var rs = roots(false);
    for (var j = 0; j < rs.length; j++) watchRoot(rs[j]);
  }

  /* ---------- 观察器 ---------- */

  function watchRoot(root) {
    if (!root || !root.nodeType) return;
    for (var i = 0; i < observedRoots.length; i++) {
      if (observedRoots[i] === root) return;
    }
    try {
      var ob = new MutationObserver(scheduleApply);
      // 只跟 childList：平台改 class 不重建节点的情况由 stillUnwrapped
      // 在 2 秒兜底轮询里发现，避免 self-write 触发无限补涂
      ob.observe(root, { childList: true, subtree: true });
      observers.push(ob);
      observedRoots.push(root);
    } catch (e) { /* 根已移除，心跳会再来 */ }
  }

  function dropObservers() {
    for (var i = 0; i < observers.length; i++) {
      try { observers[i].disconnect(); } catch (e) { /* 已断开 */ }
    }
    observers = [];
    observedRoots = [];
  }

  /** 当帧补涂 + 300ms 尾扫（平台有时下一任务才补齐结构） */
  function scheduleApply() {
    if (!pending) {
      pending = true;
      var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
      raf(function () { pending = false; applyAll(); });
    }
    if (tailTimer === null) {
      tailTimer = setTimeout(function () {
        tailTimer = null;
        applyAll();
      }, 300);
    }
  }

  function start() {
    if (!isPage()) return;
    watchRoot(document.body);
    var rs = roots(true);
    for (var i = 0; i < rs.length; i++) watchRoot(rs[i]);
    applyAll();
  }

  function stop() {
    dropObservers();
    if (tailTimer !== null) { clearTimeout(tailTimer); tailTimer = null; }
    pending = false;
    rootsCache = null;
    rootsAt = 0;
    restoreAll();
  }

  /* ---------- 启停与订阅 ---------- */

  // 窗口宽度变化会改变折行数：变窄多折一行要补留白，变宽变回单行要清留白
  window.addEventListener('resize', function () {
    pendingRelayout = true;
    scheduleApply();
  });

  // 开关层就位后启动；关了开关就什么都不做（还原交给 stop）
  dycReadFlags().then(function (f) {
    flags = f;
    prevOn = enabled();
    if (prevOn) start();
  });

  if (typeof dycWatchFlags === 'function') {
    dycWatchFlags(function (f) {
      flags = f;
      var now = enabled();
      if (prevOn !== null && now !== prevOn && typeof toast === 'function') {
        toast(now ? '已开启' : '已关闭', 'info', { source: '商品全名' });
      }
      prevOn = now;
      if (now) start();
      else stop();
    });
  }

  // 2 秒兜底：SPA 换页、微前端整体重建、shadow 根被换掉
  setInterval(function () {
    if (!enabled()) return;
    var href = '';
    try { href = location.href; } catch (e) { return; }
    if (href !== lastHref) {
      lastHref = href;
      rootsCache = null;
      rootsAt = 0;
      // 离开作用页就把名字还原成平台原样，不在别的视频号页留我们写过的内联样式
      if (isPage()) start();
      else if (observedRoots.length) stop();
      return;
    }
    if (isPage()) {
      watchRoot(document.body);
      applyAll();
    }
  }, 2000);

  // 首屏兜底：微前端渲染得晚
  [800, 2000, 4000].forEach(function (ms) {
    setTimeout(function () {
      if (enabled()) applyAll();
    }, ms);
  });

  // 自查出口（诊断报告用）
  try {
    window.dycWxOnsaleNameDiag = function () {
      var list = rows();
      var marked = 0;
      for (var i = 0; i < list.length; i++) {
        var el = pickNameEl(list[i]);
        if (el && el.getAttribute(MARK)) marked++;
      }
      return { page: isPage(), on: enabled(), rows: list.length, marked: marked };
    };
  } catch (e) { /* 暴露不了只影响诊断 */ }
})();
