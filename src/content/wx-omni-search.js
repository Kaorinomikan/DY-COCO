/**
 * 视频号「直播商品 · 在售」· 全能搜索
 * ============================================================
 * 【需求（2026-12-10 用户定）】
 *   「视频号中控台的页面不一样，不是用微架构分层次加载页面的，他在整个
 *    页面就载入了整个小黄车的商品，所以搜索商品的时候不要走原生的搜索
 *    功能，直接用类似 ctrl+f 的搜索可以快速搜到对应的商品，帮我把全能
 *    搜索也搬过来，放在原生的搜索框的右边」。
 *   追问定稿：**点按钮弹出自己的搜索条**（不借用原生框里的词）。
 *   母版 = 抖店中控台的全能搜索（search.js）。这页没有虚拟列表，
 *   所以母版那套「滚一遍、边滚边登记」的扫描全部删掉，直接在已渲染的
 *   行里找。
 *
 * 【这页为什么必须自己搜】
 *   ① 平台原生搜索是服务端过滤：款号必须输全、不支持多关键词；
 *   ② 本页小黄车商品**全量在 DOM**，读文本就能一次找全；
 *   ③ 所以本功能**不点平台搜索、不派发合成事件、不改平台结果集**，
 *      只做「找 + 涂 + 跳 + 闪」—— Ctrl+F 的语义，不隐藏任何一行。
 *
 * 【wujie 微前端（2026-12-10 诊断实测）】
 *   商品区整块在 <wujie-app> 的 open shadowRoot 里，document 顶层查
 *   `.table-row-wrap` 一行都拿不到。于是：
 *     · 查询一律走「document + 所有 open shadowRoot」；
 *     · 样式**必须注入元素所在的那棵树** —— 只塞 document.head 的
 *       <style> 管不到 shadow 里的按钮，`::highlight()` 同理；
 *     · 搜索条是 fixed 浮层，挂 document.body，跟随按钮几何。
 *   同页另一个脚本（wx-scroll）会把同样的深查询挂成 window.dycWxDeep，
 *   有就借它的缓存，没有就用本文件自己的 —— 两边谁先合并都不影响。
 *
 * 【匹配口径（照抖店定过的三条）】
 *   范围 = 商品名 + 商品ID + 价格，三组取并集；多个关键词空格分隔、AND；
 *   子串匹配（款号 NE1C0021 能命中 NE1C0021W）；¥/￥/千分位归一；
 *   价格按**完整数字段**比对（搜 136 命中 ¥136.00，搜 0 不会把所有含 0
 *   的价格都捞出来）。库存 / 销量这类数字**不进**匹配范围。
 *
 * 【交互（2026-12-10 第四轮定形态，第六轮改内嵌）】
 *   ① 常驻条【输入框(内含清空)】【全能搜索】：**内嵌**进平台工具栏，紧跟
 *      搜索框那一格之后（同容器、同排），随页面滚动由浏览器排版接管；
 *      **加载即显示、永不收拢**（没有 ×，不自动隐藏）。Esc 只清词与
 *      高亮，条本身留着。第七轮用户报「滚动出残影」→ 这里从 fixed 跟随
 *      改回内嵌，见下面「落点」一节。
 *   ② 浮岛（搬抖店那条）：52.8px 白圆，**与页面右侧「下滑到底」圆钮同一
 *      水平线、摆在它左边**（2026-12-10 用户定），点开从圆心撑成 520px
 *      胶囊；内部顺序照抖店 `[‹][›] 计数 [输入框 内含清空] [全能搜索]`，
 *      **右端没有 × 关闭键**（2026-12-10 用户定：不需要），点胶囊外面 /
 *      Esc / 15 秒无操作收起。**圆钮上不挂任何数字**（2026-12-11 用户：
 *      「不要有数字的标号，就像那种未读提醒一样，不要有」）。
 *      展开与收起是**一条时间轴**：盒子宽高同刻起止，内容晚 100ms 淡入、
 *      收起时先淡出再缩盒，不会两条动画互相打断。
 *   ②.5 常驻条与原生搜索框之间留 10px，不粘成一个盒子；描边用更亮的半透明
 *      蓝（2026-12-10 用户：「不要连在一起」「蓝色太淡，要亮一点」）。
 *   ②.6 搜索与浮岛的开合（2026-12-10 用户对齐抖店，母版 src/live/search.js）：
 *      · 有命中 ⇒ 从常驻条搜完**自动展开浮岛**，且**不抢光标**（光标留在常驻框，
 *        接着按回车就能翻下一条；抖店 2026-10-15 定，见 showResults / expandPill）；
 *      · 0 命中 ⇒ 浮岛**当场收成圆钮**（抖店 hideSearchUi），不用等点框外；
 *      · 点胶囊外面：空词或 0 命中 → **立即收**；有词且有命中 → 15 秒宽限。
 *        （抖店 outsideActivity 只判「有词」，这里按用户 2026-12-10 的口径
 *        把「有结果」也纳入 —— 关键差别只体现在「有词但没搜到」这一种情况。）
 *   ③ 两框**实时同步**：任一边打字另一边立刻同字；命中集合只算一份。
 *      打字 220ms 防抖后静默重算（只涂色 + 改计数，不滚不闪不报消息），
 *      回车 / 点【全能搜索】才走完整搜索（滚到第 1 个 + 呼吸灯 + 三段式）。
 *   ④ 按钮点击 400ms 去抖 + mousedown 拦默认（上一轮「连点两次把剪贴板
 *      内容搜了」的对策，仍保留）。
 *   ⑤ 平台弹二次窗（确认框 / 抽屉）时浮岛自动让位，关掉自己回来 ——
 *      不许压在人家的遮罩和按钮上。
 *
 * 【不许谎报】
 *   空关键词 ⇒ 提示，不搜；一行都没读到 ⇒ 说「没读到商品列表」，
 *   不冒充「0 个」；没命中 ⇒ 报 0 个并写明扫了多少行；
 *   内核无 CSS.highlights ⇒ 只跳 + 闪，并在消息里注明涂色不支持。
 *
 * 【开关】wxOmniSearch（视频号助手组，默认开，作用
 *   /platform/live/commodity/onsale 与 /platform/live/liveBuild）。
 *   ★ dycReadFlags() 返回 Promise。
 *
 * 2026-12-11 兼容 liveBuild 中控台：该页没有原生搜索输入框，常驻条改挂
 *   三布局恒定的顶部信息栏，插到「结束直播」按钮左边；浮岛（圆钮/胶囊）
 *   落点常量不变。行识别与匹配口径和在售页一致。
 * ============================================================
 */
(function dycWxOmniSearch() {
  'use strict';

  if (window.__DYC_WX_OMNI_SEARCH__) return;
  window.__DYC_WX_OMNI_SEARCH__ = true;

  var BTN_ID = 'dyc-wx-omni-btn';
  var BAR_ID = 'dyc-wx-omni-bar';
  var INP_ID = 'dyc-wx-omni-input';
  var FAB_ID = 'dyc-wx-omni-fab';
  var PILL_ID = 'dyc-wx-omni-pill';
  var PILL_INP_ID = 'dyc-wx-omni-pill-input';
  var PREV_ID = 'dyc-wx-omni-prev';
  var NEXT_ID = 'dyc-wx-omni-next';
  var COUNT_ID = 'dyc-wx-omni-count';
  var LOCATE_ID = 'dyc-wx-locate';             // 序号定位控件（另一个脚本挂的）
  var CLR_ID = 'dyc-wx-omni-clear';            // 常驻条「清空」
  var PCLR_ID = 'dyc-wx-omni-pill-clear';      // 浮岛胶囊「清空」
  var PGO_ID = 'dyc-wx-omni-pill-go';          // 浮岛胶囊「全能搜索」（照抖店右端那颗）
  var STYLE_ID = 'dyc-wx-omni-style';
  var BAR_STYLE_ID = 'dyc-wx-omni-bar-style';
  var HL_NAME = 'dyc-wx-omni-kw';
  var GLOW_ID = 'dyc-wx-omni-glow';
  var SKIP = 'data-dyc-skip';
  /* 中控台顶栏模式标记：紧凑尺寸 + 垂直居中（在售页不挂这个类，保持原样） */
  var TB_CLASS = 'dyc-wx-tb';
  /* 顶栏兄弟控件 id：集群顺序 搜索条 → 定位盒 → 粘贴加车 → 结束直播 */
  var PASTE_BTN_ID = 'dyc-wxcartpaste-btn';
  /* 三控件共享的顶栏集群容器（靠左排，结束直播按钮留在最右） */
  var CLUSTER_ID = 'dyc-wx-tb-cluster';
  /* 在售页头部筛选栏（.body-action-area）的护栏标记（2026-12-16 真机诊断）：
   * 该栏 .body-action-area > .title + .action 是 flex；.action 吃掉 95% 宽后
   * .title 里的「在架商品 / 展示待播商品」被压成竖排，.action 里「设置 / 批量删除」
   * 又被压成单字竖排、整张卡片被撑到 1526（视口只有 1707−272=1435，右侧按钮被切）。
   * 我们的「粘贴加车」也在这条 .action 里。这里只打一个属性标记，样式全写进
   * 注入的 <style>：标题与文字链接禁止收缩折行、.action 回到流动布局并允许换行。 */
  var HEAD_ATTR = 'data-dyc-wx-head';
  var markedHead = null;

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

  /* 头部筛选栏护栏：只给 .body-action-area 打标记，样式见 barStyleText */
  function syncHeadGuard() {
    try {
      /* 顶栏模式（中控台 / 在售页表头槽位）没有 .body-action-area 护栏可打：
       * 直接返回，别让心跳每 800ms 做一次全页深查（2026-12-16 修卡）。 */
      if (!isOnsaleNow()) { releaseHeadGuard(); return; }
      /* 旧标记若已脱离页面（平台整块重渲染换了节点）就忘掉 */
      if (markedHead && (!markedHead.isConnected || !markedHead.hasAttribute(HEAD_ATTR))) {
        markedHead = null;
      }
      var head = null;
      var row = bar && bar.isConnected ? bar.parentElement : null;
      var cont = row && row.parentElement;
      var kids = cont && cont.children ? cont.children : [];
      for (var i = 0; i < kids.length; i++) {
        var c = kids[i];
        if (c && c.classList && c.classList.contains('body-action-area')) { head = c; break; }
      }
      /* 搜索条搬进表头槽位后，bar 已不在 .body-action-area 的兄弟链上：
         全页补找那一栏（排除自家节点） */
      if (!head) {
        var cands = cachedQueryAll('.body-action-area');
        for (var j = 0; j < cands.length; j++) {
          if (cands[j] && visible(cands[j]) && !isOwn(cands[j])) { head = cands[j]; break; }
        }
      }
      if (!head) return;
      if (head.getAttribute(HEAD_ATTR) !== '1') head.setAttribute(HEAD_ATTR, '1');
      markedHead = head;
    } catch (e) { /* 护栏失败只影响观感，不拦功能 */ }
  }

  function releaseHeadGuard() {
    try {
      if (markedHead && markedHead.removeAttribute) markedHead.removeAttribute(HEAD_ATTR);
    } catch (e) { /* 忽略 */ }
    markedHead = null;
  }
  var BAR_PLACEHOLDER = '款号/商品ID/关键词';
  var TB_PLACEHOLDER = '款号/商品ID/关键词';

  var ROW_SEL = '.table-row-wrap';
  var TITLE_SEL = '.textoverflow-popover-wrap';

  /* 平台搜索框的占位文案片段。不写全等 —— 平台随时改标点与顺序。 */
  var ANCHOR_WORDS = ['搜索商品', '商品名称', '商品ID', '请输入'];

  /* 浮层：里面的输入框不是这页的商品搜索框，锚点不许落进去 */
  var OVERLAY_SEL = '[class*="modal"],[class*="dialog"],[class*="drawer"],'
    + '[class*="popover"],[class*="popup"],[role="dialog"],[role="drawer"]';

  var HEARTBEAT_MS = 800;
  var TYPING_MS = 220;
  var PILL_W = '520px';     // 胶囊展开宽度（抖店是 576，这页留一点余地）
  /* 浮岛落点 = **按固定几何算**，不去量右侧那颗按钮（2026-12-11 用户定）。
   * 那对滚动钮是 wx-scroll.js 自己摆的 fixed 元素：right 32 / bottom 56 /
   * 直径 52.8。既然位置是我们自己定的常量，浮岛直接照同一个常量摆就行。
   * 旧做法（量「下滑到底」的 rect，量不到就退回 bottom:18）有两个病：
   *   ① 滚钮脚本比浮岛晚挂载时，浮岛先落在 18px，等下一拍量到才往上跳 38px
   *      —— 用户看到的就是「刷新之后才对齐」；
   *   ② 平台上只要有一次量歪（过渡中 / 缩放中 / 被隐藏），浮岛就跟着歪。
   * ⚠ 下面两个常量必须与 wx-scroll.js 的 BOTTOM_DOWN / BTN 同源，自测会盯。
   */
  var ROLL_BOTTOM = 56;     // = wx-scroll.js 的 BOTTOM_DOWN（下滑到底底边距视口底）
  var FAB_R = 26.4;         // 浮岛半径 = 52.8 / 2（圆心与下滑到底圆心齐平）
  var FAB_CENTER_BOTTOM = ROLL_BOTTOM + FAB_R;   // 视口底 → 圆心 = 82.4px
  var IDLE_MS = 15000;      // 抖店口径：有词时点外部 → 15 秒无操作才收纳
  var GLOW_MS = 3000;
  var SCROLL_MS = 300;
  var ROOTS_TTL = 3000;

  var flags = {};
  var flagsReady = false;
  var started = false;
  var beat = null;

  var btn = null;          // 常驻条里的【全能搜索】按钮
  var bar = null;          // 常驻条（页面加载即显示，不可收拢）
  var inputEl = null;      // 常驻条输入框（主输入）
  var fab = null;          // 浮岛圆钮
  var pill = null;         // 浮岛胶囊
  var pillInput = null;    // 浮岛输入框
  var syncing = false;     // 两框互写时的锁，防止来回触发
  var typingTimer = 0;     // 边打字边算的防抖
  var idleTimer = 0;       // 有词时点外部后的收纳计时（抖店同款 15s）
  var barClr = null;       // 常驻条「清空」键（有词才显示）
  var pillClr = null;      // 浮岛「清空」键
  var boundOutside = false; // 界外点击监听是否已挂
  var mutObs = null;        // 盯 body 变化，弹窗出现即让位
  var resizeBound = false;  // 窗口尺寸变了要重新对齐滚钮
  var countEl = null;
  var prevEl = null;
  var nextEl = null;

  var matches = [];
  var cur = -1;
  var lastTerms = [];

  var glowEl = null;
  var glowTimer = 0;
  var posRow = null;
  var posBackup = '';
  var animRafs = [];

  var missCount = 0;
  var warned = false;
  var anchorEl = null;        // 平台搜索框 / 顶栏容器（条的锚点）
  var anchorInput = null;     // 同一个元素的缓存，避开每拍重扫
  var anchorBtn = null;       // 中控台顶栏里的参照按钮（结束直播）；在售页为 null
  var anchorChain = null;      // 顶栏祖先链（诊断出口用）
  var lastHow = null;         // 最近一次落点结论（诊断出口用）
  var lastShot = 0;           // 按钮点击去抖（双击 = 一次动作）
  var styledRoots = [];
  var barStyledRoots = [];    // 注入过条样式的树（条内嵌进 shadow 时是那棵树）

  /* ---------- 页面判定 ---------- */
  var ONSALE_RE = /^\/platform\/live\/commodity\/onsale(?:\/|[?#]|$)/;
  var LIVE_BUILD_RE = /^\/platform\/live\/liveBuild(?:\/|[?#]|$)/;
  function isLiveBuild() {
    try { return LIVE_BUILD_RE.test(location.pathname); } catch (e) { return false; }
  }
  function isOnsaleNow() {
    try { return ONSALE_RE.test(location.pathname); } catch (e) { return false; }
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

  /* 自家根 id（含公共 UI：消息盒子长在状态条里、调试面板、确认弹窗） */
  var OWN_ROOT_IDS = [BTN_ID, BAR_ID, GLOW_ID,
    'dyb-status-bar', 'dyb-debug-panel', 'dyb-dialog-root'];

  /** 自家判定：沿祖先链找 data-dyc-skip / 自家根 id。
   *  2026-12-11 消息盒子事故：旧版只查 el 自身的 SKIP 属性 + 三个自家 id 的
   *  closest，认不出「消息盒子里的消息行」—— 文本在自家根**内部**，自身没标记；
   *  开机瞬间平台搜索框还没渲染，第三路兜底扫全页文本就把消息行认成了锚点。
   *  另：closest 不跨 shadow 边界（调试面板整棵在 shadow 里），所以不用 closest，
   *  手写祖先链爬升：ShadowRoot(nodeType 11) 经 .host 回到主文档继续往上。 */
  function isOwn(el) {
    if (!el || el.nodeType !== 1) return true;
    var node = el, guard = 0;
    try {
      while (node && guard++ < 40) {
        if (node.nodeType === 1) {
          if (node.getAttribute && node.getAttribute(SKIP) !== null) return true;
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
        setStatus(message, type, Object.assign({ source: '全能搜索' }, opts || {}));
      }
    } catch (e) { /* 消息盒子不可用不影响搜索 */ }
  }

  function sayQuiet(message, type) {
    say(message, type, { keepHistory: false });
  }

  function noteDiag(detail, result) {
    try {
      var d = window.__dycDiag;
      if (d && typeof d.note === 'function') d.note('全能搜索', detail, result);
    } catch (e) { /* 诊断失败不许影响搜索 */ }
  }

  /* ==========================================================
   * 深查询：document + 所有 open shadowRoot
   * ========================================================== */
  var rootsCache = null;
  var rootsAt = 0;

  function collectRoots() {
    var out = [document];
    var queue = [document];
    var guard = 0;
    while (queue.length && guard++ < 40) {
      var root = queue.shift();
      var els;
      try { els = root.querySelectorAll('*'); } catch (e) { continue; }
      for (var i = 0; i < els.length; i++) {
        var sr = null;
        try { sr = els[i].shadowRoot; } catch (e2) { sr = null; }
        if (sr) { out.push(sr); queue.push(sr); }
      }
    }
    return out;
  }

  function roots(force) {
    var now = Date.now();
    if (!force && rootsCache && now - rootsAt < ROOTS_TTL) return rootsCache;
    rootsCache = collectRoots();
    rootsAt = now;
    return rootsCache;
  }

  function deepQueryAll(sel, force) {
    if (window.dycWxDeep && typeof window.dycWxDeep.queryAll === 'function') {
      try {
        var viaShared = window.dycWxDeep.queryAll(sel, !!force);
        if (viaShared && viaShared.length) return viaShared;
      } catch (e) { /* 借不到就自己查 */ }
    }
    var out = [];
    var list = roots(force);
    for (var i = 0; i < list.length; i++) {
      var got;
      try { got = list[i].querySelectorAll(sel); } catch (e2) { continue; }
      for (var j = 0; j < got.length; j++) out.push(got[j]);
    }
    return out;
  }

  /** 只查本地缓存的根，绝不因「没命中」触发全页重收根：
   *  心跳 800ms 跑一次「有没有弹窗 / 有没有表头护栏」时用它。
   *  （2026-12-16 修卡：此前 modalOpen 传 force=true，每拍全量扫 7000 节点两次。） */
  function cachedQueryAll(sel) {
    var out = [];
    var list = roots(false);
    for (var i = 0; i < list.length; i++) {
      var got;
      try { got = list[i].querySelectorAll(sel); } catch (e2) { continue; }
      for (var j = 0; j < got.length; j++) out.push(got[j]);
    }
    return out;
  }

  function rootOf(el) {
    if (window.dycWxDeep && typeof window.dycWxDeep.rootOf === 'function') {
      try {
        var r = window.dycWxDeep.rootOf(el);
        if (r) return r;
      } catch (e) { /* 退回 getRootNode */ }
    }
    try {
      var own = el.getRootNode ? el.getRootNode() : document;
      return (own && (own.nodeType === 9 || own.nodeType === 11)) ? own : document;
    } catch (e2) { return document; }
  }

  function holderOf(root) {
    if (!root) return null;
    return (root.nodeType === 9) ? (root.head || root.documentElement) : root;
  }

  /* ==========================================================
   * 样式：注入元素所在的那棵树
   * ========================================================== */
  function styleText() {
    return [
      '#' + BTN_ID + '{',
      '  all: initial; box-sizing: border-box; display: inline-flex;',
      '  align-items: center; gap: 4px; height: 40px; padding: 0 14px;',
      '  margin: 0; border: 1px solid #e5e6eb;',
      '  border-radius: 8px; background: #fff; color: #1f2329;',
      '  font: 13.5px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '  cursor: pointer; white-space: nowrap; user-select: none;',
      '  -webkit-user-select: none;',
      '}',
      '#' + BTN_ID + ':hover{ border-color: #c9cdd4; }',
      '#' + BTN_ID + ':active{ background: #f7f8fa; }',
      '/* 浮层：left / top 由 JS 按搜索框 rect 逐拍写死，绝不塞进平台 DOM */',
      '#' + BTN_ID + '.dyc-wx-omni-fixed{',
      '  position: fixed; z-index: 2147482001; margin: 0;',
      '  box-shadow: 0 2px 10px rgba(0,0,0,.10);',
      '}',
      '#' + GLOW_ID + '{',
      '  position: absolute; inset: 0; pointer-events: none;',
      '  z-index: 2147482000; box-sizing: border-box; border-radius: 8px;',
      '  background: rgba(255,160,60,.22);',
      '  box-shadow: 0 0 0 2px rgba(255,150,40,.55) inset;',
      '  animation: dyc-wx-omni-breathe 1s ease-in-out 3;',
      '}',
      '@keyframes dyc-wx-omni-breathe{ 0%,100%{ opacity: .15; } 50%{ opacity: 1; } }',
      '::highlight(' + HL_NAME + '){ background-color: #ffe58f; color: inherit; }'
    ].join('\n');
  }

  function ensureStyle(root) {
    var holder = holderOf(root);
    if (!holder) return;
    var mark = null;
    for (var i = 0; i < styledRoots.length; i++) {
      if (styledRoots[i].root === holder) { mark = styledRoots[i]; break; }
    }
    if (mark) {
      var alive = null;
      try { alive = holder.querySelector('style#' + STYLE_ID); } catch (e) { alive = null; }
      if (alive) return;
    }
    var st = null;
    try { st = holder.querySelector('style#' + STYLE_ID); } catch (e2) { st = null; }
    if (!st) {
      st = document.createElement('style');
      st.id = STYLE_ID;
      st.setAttribute(SKIP, '1');
      st.textContent = styleText();
      try { holder.appendChild(st); } catch (e3) { return; }
    }
    if (!mark) styledRoots.push({ root: holder });
    else mark.root = holder;
  }

  function barStyleText() {
    return [
      /* ---------- 常驻条：内嵌在平台工具栏里，永不收拢 ----------
       * 2026-12-10 用户定「定位按钮和搜索框要做内嵌式，不做浮动式，
       * 不要滚动时出现残影」：原来是 position:fixed 每 250ms 量一次
       * 几何去追搜索框，滚动瞬间两边不同步 = 残影。改成真插进 DOM 的
       * flex 项，天然跟页面滚动，一次都不用量。 */
      '#' + BAR_ID + '{',
      '  position: static; box-sizing: border-box; height: 40px;',
      '  display: inline-flex; align-items: center; gap: 8px;',
      '  flex: 0 0 auto; vertical-align: middle; padding: 0;',
      /* 左边留 10px：这框是我们自建的，不能跟平台原生搜索框贴成同一个盒子
       * （2026-12-10 用户：「输入框不要跟系统原始输入框连在一起」）。
       * 右侧不再写 auto —— 空白交给 ensureGap() 插的弹性垫片，
       * 垫片落在「序号定位」之后，于是「全能搜索 → 序号定位」永远紧贴。 */
      '  margin: 0 0 0 10px;',
      '  font: 12px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '}',
      /* 输入框 + 清空包一层圆框（2026-12-11 用户定：清空放进输入框内部右侧，
       * 与浮岛同款包装；不再像旧版那样摆在框外侧兄弟节点） */
      '.' + 'dyc-wx-omni-strip-wrap{',
      '  position: relative; flex: 0 0 auto; height: 40px; box-sizing: border-box;',
      /* 宽度写死不随内容收缩：外层条是内嵌随内容收缩的格子，wrap 若按 max-content
       * 反推，输入/清空切换清空键时会被顶宽又缩回（2026-12-12 用户报 bug）。 */
      '  width: 320px; max-width: 32vw;',
      '  display: flex; align-items: center; gap: 2px;',
      '  padding: 0 10px 0 12px;',
      '  border: 1px solid rgba(47,107,255,.55); border-radius: 8px; background: #fff;',
      /* 自建框的描边：浅蓝但够亮（2026-12-10 用户：「边框的蓝色太淡了，
       * 要亮一点」）。2px 外发光 + 半透明蓝边，不抢眼又能一眼认出是自己的框。 */
      '  box-shadow: 0 0 0 2px rgba(47,107,255,.30);',
      '}',
      '.' + 'dyc-wx-omni-strip-wrap:focus-within{',
      '  border-color: #2f6bff; box-shadow: 0 0 0 2px rgba(47,107,255,.45);',
      '}',
      /* 放大镜图标挂在包装层左侧 12px（输入本体左对齐在图标右侧，
       * 若把 background 写在 input 上，输入伸缩时图标会跟着字走） */
      '.' + 'dyc-wx-omni-strip-wrap::before{',
      '  content: ""; flex: 0 0 16px; width: 16px; height: 16px; align-self: center;',
      '  background-image: url("data:image/svg+xml;charset=utf8,'
        + "%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 16 16'%3E"
        + "%3Ccircle cx='7' cy='7' r='4.6' fill='none' stroke='%239aa1ab' stroke-width='1.6'/%3E"
        + "%3Cpath d='M10.4 10.4 14 14' stroke='%239aa1ab' stroke-width='1.6' stroke-linecap='round'/%3E"
        + '%3C/svg%3E");',
      '  background-repeat: no-repeat; background-position: 0 center;',
      '}',
      '#' + INP_ID + '{',
      /* 2026-12-12：宽度由外层 wrap 固定，输入框只在盒内自适应（flex:1、min-width:0），
       * 不再自己锁 basis 宽度；右侧留 38px 给悬浮的清空键，文字不压到按钮上。 */
      '  flex: 1 1 auto; min-width: 0; width: auto; height: 38px;',
      '  box-sizing: border-box; padding: 0 38px 0 0; border: 0; outline: none; margin: 0;',
      '  font: 13.5px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '  color: #1f2329; background-color: transparent;',
      '}',
      '#' + INP_ID + '::placeholder{ color: #9aa1ab; }',
      /* 三控件共享集群：靠左排，结束直播按钮留在最右。
         右侧 12px 内边距是固定「断口」：集群靠 margin-right:auto 顶开结束直播，
         行里一挤时 auto 会缩成 0，内边距不随 auto 消失，最少留 12px（2026-12-16）。 */
      '#' + CLUSTER_ID + '{',
      '  display: inline-flex; align-items: center; gap: 8px; margin-right: auto; flex: 0 0 auto;',
      '  padding-right: 12px;',
      '}',
      /* 在售页头部筛选栏护栏（2026-12-16 真机诊断）：.body-action-area 的
       * .title / .action 被平台样式吃成 min-content 导致汉字逐字竖排、卡片被撑宽。
       * 只作用于打了 HEAD_ATTR 的容器（由 syncHeadGuard 按结构打标）：
       * 标题与「设置 / 批量删除」这类文字链接恢复自然宽、禁止折行；
       * .action 回到可流动布局并允许整组换行，宁可变两行也不把字压竖。 */
      '[' + HEAD_ATTR + ']{',
      '  flex-wrap: wrap !important; row-gap: 8px !important;',
      '}',
      '[' + HEAD_ATTR + '] > .title{',
      '  flex: 0 0 auto !important; width: auto !important; max-width: none !important;',
      '}',
      '[' + HEAD_ATTR + '] > .title > *{',
      '  flex: 0 0 auto !important; width: auto !important; max-width: none !important;',
      '  white-space: nowrap !important; word-break: keep-all !important;',
      '}',
      '[' + HEAD_ATTR + '] > .action{',
      '  flex: 1 1 auto !important; width: auto !important; min-width: 0 !important;',
      '  padding-left: 0 !important; padding-right: 0 !important;',
      '  justify-content: flex-end !important; flex-wrap: wrap !important; row-gap: 8px !important;',
      '}',
      '[' + HEAD_ATTR + '] > .action > .action-link{',
      '  flex: 0 0 auto !important; width: auto !important; max-width: none !important;',
      '  white-space: nowrap !important; word-break: keep-all !important;',
      '}',
      /* 中控台顶栏模式：收窄输入框与按钮高度，跟结束直播按钮同一行居中 */
      '#' + BAR_ID + '.' + TB_CLASS + '{',
      '  height: 36px; gap: 6px; margin: 0; align-self: center;',
      '}',
      '#' + BAR_ID + ' .dyc-wx-omni-strip-wrap{ height: 36px; width: 200px; }',
      '.' + TB_CLASS + ' #' + INP_ID + '{',
      '  flex: 1 1 auto; width: auto; height: 34px; font-size: 13px;',
      '}',
      '.' + TB_CLASS + ' #' + BTN_ID + '{',
      '  height: 36px; padding: 0 12px; font-size: 13px;',
      '}',
      /* ---------- 浮岛圆钮（抖店同款 52.8px） ----------
       * 2026-12-10 用户定：浮岛与页面右侧「下滑到底」圆钮同一水平线，
       * 横向水平居中（不贴钮）。
       * 2026-12-11：**默认站位直接写在样式表里**（top = 100vh − 82.4px，
       * 就是下滑到底的圆心），JS 的 syncFabPos() 只负责把同一个值补成内联
       * —— 不再「先落在别处、刷新/量到按钮后再挪过去」。
       * 圆态 / 展开态都用 translate(-50%,-50%)，中心点不变、只改宽高。 */
      '#' + FAB_ID + '{',
      '  position: fixed; left: 50%; top: calc(100vh - ' + FAB_CENTER_BOTTOM + 'px);',
      '  transform: translate(-50%,-50%);',
      '  width: 52.8px; height: 52.8px; padding: 0; border: 0; border-radius: 50%;',
      '  background: #fff; box-shadow: 0 2px 8px rgba(0,0,0,.18);',
      '  display: flex; align-items: center; justify-content: center;',
      '  cursor: pointer; z-index: 2147482003;',
      /* 展开时圆钮不 display:none（那样收起来会「啪」地冒出一个新圆），
       * 改成淡出：52.8 的圆比 46 高的胶囊上下各高出 3.4px，
       * 淡出后不会露出白边，收起时又是同一个圆淡回来。 */
      '  transition: opacity .18s ease;',
      '}',
      '#' + FAB_ID + '.dyc-wx-omni-gone{ opacity: 0; pointer-events: none; }',
      '#' + FAB_ID + ':hover{ box-shadow: 0 4px 14px rgba(0,0,0,.22); }',
      /* ---------- 悬停气泡（照右侧滚动钮 .dyc-wx-tip 的黑底款） ----------
       * 2026-12-10 用户：「鼠标指向浮动按钮的时候，也要一个黑色说明，
       * 就叫全能搜索」。气泡朝上，小三角指向圆钮。
       * **整段写在样式表里**：opacity:0 一旦写成内联，样式表的 :hover{opacity:1}
       * 永远压不过内联 —— 滚动钮那边就是这么踩过坑的。 */
      '.dyc-wx-omni-tip{',
      '  position: absolute; left: 50%; transform: translateX(-50%);',
      '  bottom: calc(100% + 10px);',
      '  background: rgba(20,20,20,.92); color: #fff; font-size: 12.5px;',
      '  font-family: "PingFang SC","Microsoft YaHei",sans-serif;',
      '  line-height: 1.4; padding: 6px 10px; border-radius: 6px;',
      '  white-space: nowrap; opacity: 0; pointer-events: none;',
      '  transition: opacity .15s ease; z-index: 1;',
      '}',
      '.dyc-wx-omni-tip::after{',
      '  content: ""; position: absolute; left: 50%; margin-left: -4px; top: 100%;',
      '  border: 4px solid transparent; border-top-color: rgba(20,20,20,.92);',
      '}',
      '#' + FAB_ID + ':hover .dyc-wx-omni-tip{ opacity: 1; }',
      /* ---------- 浮岛胶囊：52.8 圆 → 520 胶囊（布局照抖店） ----------
       * 抖店那条的顺序（src/live/search.js buildPill）：
       *   [‹][›] 计数 [输入框 内含「清空」] [🔍 全能搜索]
       * 这里照搬，只多了最右的 ×（收起；抖店靠点界外收）。
       * 原「转发平台搜索」的 🔍 圆钮不搬 —— 本功能明确不走平台搜索。
       *
       * ★ 2026-12-16 用户报「展开和关闭都很卡」：旧版直接过渡 width / height，
       *   宽高是布局属性，每帧都要让这颗 fixed 胶囊重新布局 + 重绘；这页是
       *   wujie 阴影树里七千多节点的大中控台，260ms 过渡里掉帧非常明显。
       *   现在外盒始终保持 520×46（内容一次排好、不再逐帧重排），
       *   只让 ::before 背景层用 transform: scale() 从 52.8 圆撑成胶囊：
       *   transform / opacity 都由合成层完成，不再触发布局，展开收起都跟手。
       *   （scale 起点 = 52.8/520 与 52.8/46；外盒透明时不可见不可点。） */
      '#' + PILL_ID + '{',
      '  position: fixed; left: 50%; top: calc(100vh - ' + FAB_CENTER_BOTTOM + 'px);',
      '  transform: translate(-50%,-50%);',
      '  width: ' + PILL_W + '; max-width: calc(100vw - 24px); height: 46px;',
      '  box-sizing: border-box; padding: 0 14px; border-radius: 999px;',
      '  display: flex; align-items: center;',
      '  font: 12px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '  opacity: 0; pointer-events: none; z-index: 2147482004;',
      '  transition: opacity .16s ease-out;',
      '}',
      '#' + PILL_ID + '::before{',
      '  content: ""; position: absolute; inset: 0;',
      /* 起点圆角取 260px/23px（椭圆）而不是 23px：再经 scale(.1015,1.1478)
       * 压回去正好是 52.8×52.8 的正圆；展开时圆角同步过渡到 23px/23px，
       * 终点就是标准胶囊两端的半圆，不会中途变形成“竖筒”。 */
      '  border-radius: 260px / 23px;',
      '  background: #fff; border: .5px solid rgba(0,0,0,.25);',
      '  box-shadow: 0 2px 8px rgba(0,0,0,.18);',
      '  transform: scale(.1015,1.1478); transform-origin: 50% 50%;',
      '  transition: transform .26s cubic-bezier(.4,0,.2,1),',
      '    border-radius .26s cubic-bezier(.4,0,.2,1);',
      '  will-change: transform; pointer-events: none;',
      '}',
      '#' + PILL_ID + ' > *{ position: relative; z-index: 1; opacity: 0; transition: opacity .12s ease-out; }',
      '#' + PILL_ID + '.dyc-wx-omni-open{ opacity: 1; pointer-events: auto; }',
      '#' + PILL_ID + '.dyc-wx-omni-open::before{ transform: scale(1,1); border-radius: 23px / 23px; }',
      '#' + PILL_ID + '.dyc-wx-omni-open > *{ opacity: 1; transition: opacity .2s ease .10s; }',
      '.' + 'dyc-wx-omni-inner{',
      '  display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0;',
      '}',
      '.' + 'dyc-wx-omni-inputwrap{',
      '  flex: 1 1 auto; min-width: 0; height: 30px; box-sizing: border-box;',
      '  display: flex; align-items: center; gap: 2px;',
      /* 右边多留一点：胶囊两端是 999px 的圆弧，清空挤到弧线上就会看着「出框」
       * （2026-12-10 用户：「清空按钮是歪的」） */
      '  padding: 0 10px 0 12px;',
      '  border: 1px solid #e5e6eb; border-radius: 999px; background: #fff;',
      '}',
      '.' + 'dyc-wx-omni-inputwrap:focus-within{ border-color: #2f6bff; }',
      '#' + PILL_INP_ID + '{',
      '  flex: 1 1 auto; min-width: 0; height: 28px; box-sizing: border-box;',
      '  padding: 0; border: 0; outline: none; background: transparent;',
      '  font: 12.5px/1 "PingFang SC","Microsoft YaHei",sans-serif; color: #1f2329;',
      '}',
      '#' + PILL_INP_ID + '::placeholder{ color: #b6bbc4; }',
      '.' + 'dyc-wx-omni-nav{',
      '  width: 22px; height: 26px; padding: 0; border: 0; background: transparent;',
      '  color: #1d2129; cursor: pointer; display: flex;',
      '  align-items: center; justify-content: center; flex: 0 0 auto;',
      '}',
      '.' + 'dyc-wx-omni-nav:hover{ color: #2f6bff; }',
      '.' + 'dyc-wx-omni-nav[disabled]{ color: #c9cdd4; cursor: default; }',
      '#' + COUNT_ID + '{',
      '  min-width: 46px; text-align: center; color: #1d2129; flex: 0 0 auto;',
      /* 2026-12-10 用户：「展开之后，搜索结果的数字要再大一些」——
       * 11px 太细，抬到 14px 并加粗，扫一眼就看得出 1/12。 */
      '  font: 600 14px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '  letter-spacing: .2px;',
      '}',
      '#' + PGO_ID + '{',
      '  flex: 0 0 auto; height: 28px; padding: 0 10px; box-sizing: border-box;',
      '  display: inline-flex; align-items: center; gap: 5px;',
      '  border: 1px solid #e5e6eb; border-radius: 6px; background: #fff;',
      '  color: #1f2329; cursor: pointer; white-space: nowrap;',
      '  font: 12.5px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '}',
      '#' + PGO_ID + ':hover{ border-color: #2f6bff; color: #2f6bff; }',
      /* ---------- 清空（抖店口径：两个框都有，有词时才出现） ----------
       * 2026-12-10 用户报「清空按钮是歪的」：按钮被设成 inline-flex 后，
       * 里面的文字成了 flex 项、默认拉伸到 24px 高，字就顶在框上方。
       * 这里补 align-items / justify-content 居中，字才落在行中线上。
       * 2026-12-12 用户：裸灰字透明底不显眼 —— 加白底 + 浅灰细边框做成小钮，
       * 文字用深灰（不上彩色），只 hover 时边框与字转蓝。 */
      '.' + 'dyc-wx-omni-clear{',
      '  height: 24px; padding: 0 8px; margin: 0;',
      '  border: 0.5px solid rgba(0,0,0,.20); border-radius: 5px;',
      '  background: #fff; color: #1f2329; cursor: pointer;',
      '  font: 12px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '  display: none; align-items: center; justify-content: center;',
      '  white-space: nowrap; flex: 0 0 auto; align-self: center;',
      '  vertical-align: middle; line-height: 1;',
      '}',
      '.' + 'dyc-wx-omni-clear:hover{ color: #2f6bff; border-color: #2f6bff; background: #f2f6ff; }',
      /* 常驻条清空键：脱离 flex 流、悬浮在包装层右侧——出现/消失都不占布局位，
       * 条宽不随有无关键词变化。胶囊那颗仍是流内兄弟，保持上面的通用规则。 */
      '#' + CLR_ID + '{',
      '  position: absolute; right: 6px; top: 50%; transform: translateY(-50%);',
      '}',
      /* 平台弹二次窗（确认框 / 编辑抽屉）时浮岛让位，别压在人家身上 */
      '#' + FAB_ID + '.dyc-wx-omni-muted,',
      '#' + PILL_ID + '.dyc-wx-omni-muted{ display: none !important; }'
    ].join('\n');
  }

  /** 条样式注入到「条所在的树」——内嵌进 shadow 时 document.head 里的管不到 */
  function ensureBarStyle(holder) {
    var tree = holder || document;
    var into = holderOf(tree);
    if (!into) return;
    try { if (into.querySelector('style#' + BAR_STYLE_ID)) return; } catch (e) { /* 继续 */ }
    var st = document.createElement('style');
    st.id = BAR_STYLE_ID;
    st.setAttribute(SKIP, '1');
    st.textContent = barStyleText();
    try { into.appendChild(st); } catch (e2) { return; }
    if (tree !== document) barStyledRoots.push(tree);
  }

  /* ==========================================================
   * 找行 / 读文本
   * ========================================================== */
  function rows() {
    var list = deepQueryAll(ROW_SEL);
    if (!list.length) list = deepQueryAll(ROW_SEL, true);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      if (!isOwn(list[i])) out.push(list[i]);
    }
    return out;
  }

  /** 只读纯页面文本（跳过扩展自己注入的节点，AGENTS 第 23 条） */
  function ownText(root) {
    if (!root) return '';
    var parts = [];
    try {
      var walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          if (n.nodeType === 1) {
            if (n.getAttribute && n.getAttribute(SKIP) !== null) return NodeFilter.FILTER_REJECT;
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
    var el = null;
    try {
      el = row.querySelector(TITLE_SEL) || row.querySelector('.commodity-abstract');
    } catch (e) { el = null; }
    return el ? clean(ownText(el)) : clean(ownText(row));
  }

  function idsOf(row) {
    var text = clean(ownText(row));
    var out = [];
    var re = /\d{8,}/g;
    var m;
    while ((m = re.exec(text))) {
      if (out.indexOf(m[0]) < 0) out.push(m[0]);
    }
    return out;
  }

  function pricesOf(row) {
    var text = clean(ownText(row));
    var out = [];
    var re = /[¥￥]\s*([0-9][0-9,]*(?:\.[0-9]+)?)/g;
    var m;
    while ((m = re.exec(text))) {
      var v = m[1].replace(/,/g, '');
      if (out.indexOf(v) < 0) out.push(v);
    }
    return out;
  }

  /** 价格按完整数字段比对：整价 / 整数段 / 小数段，任一段**全等**才算中 */
  function priceHit(term, prices) {
    if (!/^\d+(?:\.\d+)?$/.test(term)) return false;
    for (var i = 0; i < prices.length; i++) {
      var p = prices[i];
      if (p === term) return true;
      var dot = p.indexOf('.');
      var intPart = dot > -1 ? p.slice(0, dot) : p;
      var decPart = dot > -1 ? p.slice(dot + 1) : '';
      if (intPart === term) return true;
      if (decPart && decPart === term) return true;
    }
    return false;
  }

  function matchRow(row, terms) {
    var name = nameOf(row).toLowerCase();
    var ids = idsOf(row);
    var prices = pricesOf(row);
    for (var i = 0; i < terms.length; i++) {
      var t = terms[i];
      var ok = name.indexOf(t) > -1;
      /* 1~3 位的纯数字不去撞商品ID：ID 里几乎处处有「0」「12」，
         那样搜个位数会把整页捞出来（抖店「输 0 全中」的老毛病）。 */
      var probeId = !(/^\d{1,3}$/.test(t));
      if (!ok && probeId) {
        for (var j = 0; j < ids.length; j++) {
          if (ids[j].indexOf(t) > -1) { ok = true; break; }
        }
      }
      if (!ok) ok = priceHit(t, prices);
      if (!ok) return false;
    }
    return true;
  }

  function parseTerms(raw) {
    var s = String(raw == null ? '' : raw)
      .replace(/[￥¥]/g, ' ')
      .replace(/[，,、;；]/g, ' ')
      .replace(/\u3000/g, ' ');
    var parts = s.split(/\s+/);
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var t = clean(parts[i]).toLowerCase();
      if (t && out.indexOf(t) < 0) out.push(t);
    }
    return out;
  }

  /* ==========================================================
   * 涂色（CSS Custom Highlight API，不改一个字节的 DOM）
   * ========================================================== */
  function canHighlight() {
    return !!(window.CSS && window.CSS.highlights && typeof window.Highlight === 'function');
  }

  function hlAlive() {
    if (!canHighlight()) return false;
    try {
      var hl = window.CSS.highlights.get(HL_NAME);
      return !!(hl && hl.size);
    } catch (e) { return false; }
  }

  function clearPaint() {
    if (!canHighlight()) return;
    try { window.CSS.highlights.delete(HL_NAME); } catch (e) { /* 忽略 */ }
  }

  function collectRanges(row, terms, out) {
    if (!row || !row.isConnected) return;
    try {
      var walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT, {
        acceptNode: function (n) {
          var p = n.parentElement;
          if (p && (isOwn(p) || p.tagName === 'SCRIPT' || p.tagName === 'STYLE')) {
            return NodeFilter.FILTER_REJECT;
          }
          return NodeFilter.FILTER_ACCEPT;
        }
      });
      var node;
      while ((node = walker.nextNode())) {
        var text = node.nodeValue || '';
        if (!text) continue;
        var low = text.toLowerCase();
        for (var t = 0; t < terms.length; t++) {
          var kw = terms[t];
          var from = 0;
          var at;
          while ((at = low.indexOf(kw, from)) > -1) {
            var r = document.createRange();
            r.setStart(node, at);
            r.setEnd(node, at + kw.length);
            out.push(r);
            from = at + kw.length;
          }
        }
      }
    } catch (e) { /* 单行读不到就跳过 */ }
  }

  function paint(list, terms) {
    clearPaint();
    if (!canHighlight() || !list.length || !terms.length) return 0;
    var ranges = [];
    for (var i = 0; i < list.length; i++) {
      var row = list[i];
      if (!row || !row.isConnected) continue;
      ensureStyle(rootOf(row));
      collectRanges(row, terms, ranges);
    }
    if (!ranges.length) return 0;
    try {
      var hl = new window.Highlight();
      for (var k = 0; k < ranges.length; k++) hl.add(ranges[k]);
      window.CSS.highlights.set(HL_NAME, hl);
    } catch (e) { return 0; }
    return ranges.length;
  }

  /* ==========================================================
   * 呼吸灯（行内 absolute + inset:0，与行同盒同层）
   * ========================================================== */
  function restoreRowPos() {
    if (!posRow) return;
    try {
      if (posBackup) posRow.style.position = posBackup;
      else posRow.style.removeProperty('position');
    } catch (e) { /* 节点已被换掉 */ }
    posRow = null;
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
    ensureStyle(rootOf(row));
    var g = document.createElement('div');
    g.id = GLOW_ID;
    g.setAttribute(SKIP, '1');
    try {
      var r = getComputedStyle(row).borderRadius;
      g.style.borderRadius = (r && r !== '0px') ? r : '8px';
    } catch (e) { g.style.borderRadius = '8px'; }
    try {
      if (getComputedStyle(row).position === 'static') {
        posBackup = row.style.position || '';
        row.style.position = 'relative';
        posRow = row;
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
      (document.body || document.documentElement).appendChild(g);
    }
    glowEl = g;
    glowTimer = setTimeout(glowOff, GLOW_MS);
  }

  /* ==========================================================
   * 滚动：把行滚到它所属容器的可见区中间
   * ========================================================== */
  function cancelAnims() {
    for (var i = 0; i < animRafs.length; i++) {
      try { cancelAnimationFrame(animRafs[i]); } catch (e) { /* 忽略 */ }
    }
    animRafs = [];
  }

  function animateTo(el, target, done) {
    var start = el.scrollTop;
    if (Math.abs(target - start) < 1) {
      try { el.scrollTop = target; } catch (e0) { /* 忽略 */ }
      if (typeof done === 'function') done();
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
      if (typeof done === 'function') done();
    }
    animRafs.push(requestAnimationFrame(step));
  }

  function scrollerOf(row) {
    if (typeof window.dycWxScrollableOf === 'function') {
      try {
        var s = window.dycWxScrollableOf(row);
        if (s) return s;
      } catch (e) { /* 退回本地判据 */ }
    }
    var node = row;
    for (var i = 0; i < 10 && node; i++) {
      if (node === document.body || node === document.documentElement) return null;
      if (node.scrollHeight - node.clientHeight > 4) return node;
      if (node.parentElement) { node = node.parentElement; continue; }
      var r = rootOf(node);
      node = (r && r.host) ? r.host : null;   // 跨 shadow 边界继续往上
    }
    return null;
  }

  function reveal(row, done) {
    if (!row || !row.isConnected) {
      if (typeof done === 'function') done(false);
      return;
    }
    cancelAnims();
    var sc = scrollerOf(row);
    if (!sc) {
      try { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { /* 忽略 */ }
      setTimeout(function () { if (typeof done === 'function') done(row.isConnected); }, 260);
      return;
    }
    var cr, sr;
    try { cr = row.getBoundingClientRect(); sr = sc.getBoundingClientRect(); } catch (e2) {
      if (typeof done === 'function') done(false);
      return;
    }
    if (cr.top >= sr.top - 1 && cr.bottom <= sr.bottom + 1) {
      if (typeof done === 'function') done(true);
      return;
    }
    var offset = cr.top - sr.top + sc.scrollTop;
    var target = offset - (sc.clientHeight - cr.height) / 2;
    target = Math.max(0, Math.min(target, Math.max(0, sc.scrollHeight - sc.clientHeight)));
    animateTo(sc, target, function () {
      if (typeof done === 'function') done(row.isConnected);
    });
  }

  /* ==========================================================
   * 结果导航
   * ========================================================== */
  function updateCount() {
    if (!countEl) return;
    if (!matches.length) { countEl.textContent = '—'; return; }
    countEl.textContent = (cur + 1) + '/' + matches.length;
    if (prevEl) prevEl.disabled = false;
    if (nextEl) nextEl.disabled = false;
  }

  function goto(i) {
    if (!matches.length) return;
    var n = matches.length;
    cur = ((i % n) + n) % n;
    updateCount();
    var row = matches[cur];
    if (!row || !row.isConnected) {
      reindex();
      return;
    }
    reveal(row, function () {
      if (!matches.length) return;
      var target = matches[cur];
      if (!target || !target.isConnected) return;
      glowOn(target);
    });
  }

  function clearAll() {
    clearPaint();
    glowOff();
    matches = [];
    cur = -1;
    lastTerms = [];
    updateCount();
  }

  /** 平台重渲染换掉行节点：按上一次的关键词重新登记（不滚、不闪） */
  function reindex() {
    if (!lastTerms.length) return;
    var list = rows();
    if (!list.length) return;
    var next = [];
    for (var i = 0; i < list.length; i++) {
      if (matchRow(list[i], lastTerms)) next.push(list[i]);
    }
    matches = next;
    if (cur >= matches.length) cur = 0;
    paint(matches, lastTerms);
    updateCount();
  }

  /* ==========================================================
   * 搜索主流程
   * ========================================================== */
  /** 边打字边算：只涂色 + 更新计数，不滚动、不闪、不报消息 */
  function silentSearch(raw) {
    var terms = parseTerms(raw);
    if (!terms.length) { clearAll(); return; }
    var list = rows();
    if (!list.length) { return; }
    var hits = [];
    for (var i = 0; i < list.length; i++) {
      if (matchRow(list[i], terms)) hits.push(list[i]);
    }
    matches = hits;
    lastTerms = terms;
    cur = hits.length ? 0 : -1;
    paint(matches, terms);
    updateCount();
  }

  function runSearch(src) {
    var box = src || inputEl;
    if (!box) return;
    var raw = clean(box.value);
    var terms = parseTerms(raw);
    if (!terms.length) {
      sayQuiet('请先输入关键词', 'warning');
      focusInput(box);
      return;
    }

    var list = rows();
    if (!list.length) {
      clearAll();
      noteDiag('关键词 ' + raw + '｜未读到行', '未搜索');
      say('没读到商品列表', 'error', {
        full: '这页的商品行还没渲染出来，或平台改了列表结构（.table-row-wrap）。'
          + '等列表出来再搜一次。'
      });
      return;
    }

    var hits = [];
    for (var i = 0; i < list.length; i++) {
      if (matchRow(list[i], terms)) hits.push(list[i]);
    }

    matches = hits;
    cur = -1;
    lastTerms = terms;
    var painted = paint(matches, terms);

    if (!matches.length) {
      updateCount();
      /* 0 命中：照抖店母版 —— 浮岛当场收成圆钮，不用等用户点框外
       * （2026-12-10 用户对齐口径：「无搜索结果：点击框外及时关闭成圆形按钮」）。
       * 词留着：圆钮角上挂 0，再点开还是这个词，改一下就能重搜。 */
      if (pillOpen()) closePill();
      noteDiag('关键词 ' + raw + '｜行 ' + list.length + ' 个', '0 命中');
      say('“' + raw + '”', 'success', {
        count: '0 个', standalone: true,
        full: '在本页已加载的 ' + list.length + ' 个商品里没找到。'
          + '搜索范围是商品名 / 商品ID / 价格；多个关键词要同时命中同一行。'
      });
      return;
    }

    /* 有命中：照抖店母版 —— 从常驻条搜完自动把浮岛展开，
     * 但**不抢光标**（光标留在常驻框，接着按回车就能翻下一条）。
     * 已展开就不重放动画，免得观感「关了又开」。 */
    if (!pillOpen()) openPill({ focus: false });
    goto(0);
    noteDiag('关键词 ' + raw + '｜行 ' + list.length + ' 个',
      '命中 ' + matches.length + ' 个｜涂色 ' + painted + ' 段');
    say('“' + raw + '”', 'success', {
      count: matches.length + ' 个', standalone: true,
      full: '已加载 ' + list.length + ' 个，命中 ' + matches.length + ' 个'
        + (painted ? '，关键词已涂黄底，用 ◀ ▶ 逐个看。'
          : '；本内核不支持关键词涂色，只做了跳转和闪烁。')
    });
  }

  /* ==========================================================
   * 两个控件：常驻条（页面常开）+ 浮岛（可开合）
   * ==========================================================
   * 2026-12-10 用户定稿（docs/design/视频号全能搜索-浮岛-评审稿.html）：
   *   ① 常驻条：【输入框】【全能搜索】水平并排，紧贴平台搜索框右缘 +8、
   *      竖直居中，随滚动跟随；**加载即显示、永不收拢**（没有 ×、不自动
   *      隐藏；Esc 只清词与高亮，条本身留着）。
   *   ② 浮岛搬抖店那条：52.8px 白圆（蓝放大镜）底部居中，点开从圆心向
   *      两侧撑成胶囊（输入框 + 搜索 + ◀ 1/12 ▶），点外面 / Esc 收回成圆；
   *      **圆钮上不挂数字徽标**（2026-12-11 用户：像未读提醒那样，不要）。
   *   ③ 两框内容**实时同步**：任一边打字另一边立刻同字；命中集合只算
   *      一份（matches），两边看到同一份结果。
   */
  function omniIcon(size) {
    return '<svg width="' + size + '" height="' + size + '" viewBox="0 0 16 16" aria-hidden="true">'
      + '<circle cx="7" cy="7" r="4.6" fill="none" stroke="#2f6bff" stroke-width="1.7"></circle>'
      + '<path d="M10.4 10.4 14 14" stroke="#2f6bff" stroke-width="1.7" stroke-linecap="round"></path>'
      + '</svg>';
  }

  function buildButton() {
    var b = document.createElement('button');
    b.type = 'button';
    b.id = BTN_ID;
    b.setAttribute(SKIP, '1');
    b.title = '全能搜索：在本页已加载的商品里找款号片段 / 多关键词 / 价格（不走平台搜索）';
    b.innerHTML = omniIcon(13) + '<span>全能搜索</span>';
    /* 双击 = 一次动作（2026-12-10 用户报「连点两次把剪贴板内容搜了」）：
       400ms 内的重复点击丢掉；mousedown 拦默认（不选字、不夺焦点）。 */
    b.addEventListener('mousedown', function (e) {
      if (e) e.preventDefault();
    });
    b.addEventListener('dblclick', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
    });
    b.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      var now = Date.now();
      if (now - lastShot < 400) return;
      lastShot = now;
      runSearch(inputEl);
    });
    return b;
  }

  function buildStrip() {
    var el = document.createElement('div');
    el.id = BAR_ID;
    el.setAttribute(SKIP, '1');

    /* 输入框 + 清空包一层圆框，清空在框内靠右（2026-12-11 用户定入框） */
    var wrap = document.createElement('div');
    wrap.className = 'dyc-wx-omni-strip-wrap';
    wrap.setAttribute(SKIP, '1');

    var inp = document.createElement('input');
    inp.id = INP_ID;
    inp.type = 'text';
    inp.setAttribute(SKIP, '1');
    inp.setAttribute('placeholder', BAR_PLACEHOLDER);
    inp.setAttribute('autocomplete', 'off');
    inp.addEventListener('input', function () { onTyping(inp); });
    inp.addEventListener('keydown', function (e) {
      var k = e.key || '';
      if (k === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        runSearch(inp);
        return;
      }
      if (k === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        clearTyping();          // 只清词与高亮，条不收拢
      }
    });

    var go = buildButton();
    var clr = buildClearKey(CLR_ID, '清空常驻条的关键词（不清涂色以外的任何东西）');
    wrap.appendChild(inp);
    wrap.appendChild(clr);
    el.appendChild(wrap);
    el.appendChild(go);
    /* 内嵌进平台工具栏后，点击会冒泡进平台的 React：
       那一行挂着平台自己的行内点击/排序/拖拽，别让它把我们的操作当页面操作 */
    ['click', 'mousedown', 'pointerdown', 'dblclick', 'keyup'].forEach(function (t) {
      el.addEventListener(t, function (e) { e.stopPropagation(); });
    });
    inputEl = inp;
    barClr = clr;
    btn = go;
    return el;
  }

  /** 抖店口径的「清空」键：两个框共用同一份词，清就是两边一起清 + 结果复位 */
  function buildClearKey(id, title) {
    var b = document.createElement('button');
    b.type = 'button';
    b.id = id;
    b.className = 'dyc-wx-omni-clear';
    b.setAttribute(SKIP, '1');
    b.textContent = '清空';
    b.title = title;
    b.addEventListener('mousedown', function (e) {
      if (e) e.preventDefault();
    });
    b.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      clearTyping();
    });
    return b;
  }

  function buildFab() {
    var b = document.createElement('button');
    b.type = 'button';
    b.id = FAB_ID;
    b.setAttribute(SKIP, '1');
    /* 不再挂原生 title：那样鼠标悬停会同时冒出浏览器灰框和我们的黑气泡，
     * 两层提示叠在一起（2026-12-10 用户要的是黑色那款）。 */
    b.setAttribute('aria-label', '全能搜索');
    b.innerHTML = omniIcon(24)
      + '<span class="dyc-wx-omni-tip">全能搜索</span>';
    b.addEventListener('mousedown', function (e) {
      if (e) e.preventDefault();
    });
    b.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      openPill();
    });
    return b;
  }

  /** 抖店那种 18px 粗箭头（文字符号太小，用户二十二轮定过） */
  function navArrow(dir) {
    return '<svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true" style="display:block">'
      + '<path d="' + (dir < 0 ? 'M11 3.5L5.5 9L11 14.5' : 'M7 3.5L12.5 9L7 14.5') + '"'
      + ' fill="none" stroke="currentColor" stroke-width="2.6"'
      + ' stroke-linecap="round" stroke-linejoin="round"/></svg>';
  }

  function buildPill() {
    var el = document.createElement('div');
    el.id = PILL_ID;
    el.setAttribute(SKIP, '1');

    var inner = document.createElement('div');
    inner.className = 'dyc-wx-omni-inner';

    var prev = document.createElement('button');
    prev.type = 'button';
    prev.id = PREV_ID;
    prev.className = 'dyc-wx-omni-nav';
    prev.setAttribute(SKIP, '1');
    prev.innerHTML = navArrow(-1);
    prev.title = '上一个命中';
    prev.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      if (!matches.length) { sayQuiet('先搜一次再切换结果', 'warning'); return; }
      goto(cur - 1);
      focusInput(pillInput);
    });

    var cnt = document.createElement('span');
    cnt.id = COUNT_ID;
    cnt.setAttribute(SKIP, '1');
    cnt.textContent = '—';

    var next = document.createElement('button');
    next.type = 'button';
    next.id = NEXT_ID;
    next.className = 'dyc-wx-omni-nav';
    next.setAttribute(SKIP, '1');
    next.innerHTML = navArrow(1);
    next.title = '下一个命中';
    next.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      if (!matches.length) { sayQuiet('先搜一次再切换结果', 'warning'); return; }
      goto(cur + 1);
      focusInput(pillInput);
    });

    /* 输入框 + 清空包一层圆框（抖店就是这么包的，清空在框里靠右） */
    var wrap = document.createElement('div');
    wrap.className = 'dyc-wx-omni-inputwrap';

    var inp = document.createElement('input');
    inp.id = PILL_INP_ID;
    inp.type = 'text';
    inp.setAttribute(SKIP, '1');
    inp.setAttribute('placeholder', '款号/商品ID/关键词');
    inp.setAttribute('autocomplete', 'off');
    inp.addEventListener('input', function () { onTyping(inp); });
    inp.addEventListener('keydown', function (e) {
      var k = e.key || '';
      if (k === 'Enter') {
        e.preventDefault();
        e.stopPropagation();
        runSearch(inp);
        return;
      }
      if (k === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        closePill();            // 只收起浮岛，词留着
      }
    });

    var pclr = buildClearKey(PCLR_ID, '清空两个搜索框（结果一并复位）');
    wrap.appendChild(inp);
    wrap.appendChild(pclr);

    /* 右端那颗「全能搜索」（抖店同位置；抖店的 🔍 是转发平台搜索，我们不搬） */
    var pgo = document.createElement('button');
    pgo.type = 'button';
    pgo.id = PGO_ID;
    pgo.setAttribute(SKIP, '1');
    pgo.title = '全能搜索：在本页已加载的商品里找（不走平台搜索）';
    pgo.innerHTML = omniIcon(12) + '<span>全能搜索</span>';
    pgo.addEventListener('mousedown', function (e) {
      if (e) e.preventDefault();
    });
    pgo.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      runSearch(pillInput);
    });

    /* 顺序照抖店：[‹][›] 计数 [输入框 内含清空] [全能搜索]
     * 2026-12-10 用户定：**不要 × 关闭键** —— 点胶囊外面 / Esc / 15 秒无操作
     * 都会收起，右端那颗 × 反而挤压输入框。 */
    inner.appendChild(prev);
    inner.appendChild(next);
    inner.appendChild(cnt);
    inner.appendChild(wrap);
    inner.appendChild(pgo);
    el.appendChild(inner);

    pillInput = inp;
    pillClr = pclr;
    countEl = cnt;
    prevEl = prev;
    nextEl = next;
    return el;
  }

  function focusInput(el) {
    if (!el) return;
    try { el.focus(); } catch (e) { /* 忽略 */ }
  }

  /** 两框互写：加锁，避免 input 事件互相触发成死循环 */
  function syncBoxes(from) {
    var to = (from === inputEl) ? pillInput : inputEl;
    if (!to || to === from) return;
    if (to.value === from.value) return;
    syncing = true;
    try { to.value = from.value; } catch (e) { /* 忽略 */ }
    syncing = false;
  }

  /** 任一边打字：同步另一边 → 防抖后静默重算（涂色 + 计数，不滚动不报消息） */
  function onTyping(from) {
    if (syncing) return;
    syncBoxes(from);
    syncClearKeys();
    if (idleTimer) startIdle();        // 还在打字就算「有操作」
    if (typingTimer) { clearTimeout(typingTimer); typingTimer = 0; }
    var raw = clean(from.value);
    if (!raw) { clearAll(); return; }
    typingTimer = setTimeout(function () {
      typingTimer = 0;
      silentSearch(raw);
    }, TYPING_MS);
  }

  /** Esc / 清空键：两框一起清，涂色与计数复位（条和浮岛都留着） */
  function clearTyping() {
    if (inputEl) { try { inputEl.value = ''; } catch (e) { /* 忽略 */ } }
    if (pillInput) { try { pillInput.value = ''; } catch (e2) { /* 忽略 */ } }
    if (typingTimer) { clearTimeout(typingTimer); typingTimer = 0; }
    stopIdle();
    clearAll();
    syncClearKeys();
  }

  /** 清空键只在有词时出现（抖店口径；空框上挂个「清空」是噪音） */
  function syncClearKeys() {
    var has = !!(inputEl && clean(inputEl.value));
    if (barClr) barClr.style.display = has ? 'inline-flex' : 'none';
    if (pillClr) pillClr.style.display = has ? 'inline-flex' : 'none';
  }

  /* ==========================================================
   * 界外收纳（照抖店 outsideActivity，2026-12-10 用户要求「学一下」）
   * ==========================================================
   * 抖店胶囊的裁决（src/live/search.js 第 4004 行起，用户二十轮定稿）：
   *   · 点胶囊**外面**都算界外（连点平台搜索框也算），一律走这个裁决；
   *   · 框里**没词** → 立即收成圆钮（没什么可留的）；
   *   · 框里**有词** → 起一个 15 秒计时，胶囊里任何操作都重置；到点
   *     无操作才收起（用户原话：「一直开着，直到下一次点击外部」）；
   *   · 扫描 / 计算进行中一律不动，免得刚出结果就被收掉。
   *   我们这页没有虚拟列表扫描，第二、三条照搬，第四条的 busy 用
   *   typingTimer 代替（还在算的那一拍不收）。
   */
  function pillOpen() {
    return !!(pill && pill.classList.contains('dyc-wx-omni-open'));
  }

  function stopIdle() {
    if (idleTimer) { clearTimeout(idleTimer); idleTimer = 0; }
  }

  function startIdle() {
    stopIdle();
    idleTimer = setTimeout(function () {
      idleTimer = 0;
      if (!pillOpen()) return;
      if (typingTimer) return;                 // 还在算：等这一拍完，下次点外部再说
      closePill();                            // 15 秒无操作：自动收纳
    }, IDLE_MS);
  }

  function pillTouched() {
    if (idleTimer) startIdle();
  }

  /** 点在胶囊外面：空词或 0 命中立即收；有词且有命中才给 15 秒宽限
   *  （2026-12-10 用户对齐抖店口径：「有结果 → 15 秒内关；无结果 → 及时关」） */
  function outsidePill() {
    if (!pillOpen()) return;
    var has = !!(clean(inputEl && inputEl.value) || clean(pillInput && pillInput.value));
    if (!has || !matches.length) { closePill(); return; }
    startIdle();
  }

  /** capture 阶段挂一次：胶囊里算操作，其余都算界外 */
  function bindOutside() {
    if (boundOutside) return;
    boundOutside = true;
    document.addEventListener('click', function (e) {
      if (!pillOpen()) return;
      var t = e && e.target;
      if (!t) return;
      if (pill && pill.contains(t)) { pillTouched(); return; }
      if (fab && fab.contains(t)) return;      // 圆钮自己不算界外
      outsidePill();
    }, true);
  }

  /* ==========================================================
   * 落点：内嵌进平台工具栏（2026-12-10 用户改口）
   * ==========================================================
   * 历史：第二轮插文档流被 space-between 那行摊到最右边（「按钮歪了」），
   * 于是改成 fixed 浮层每 250ms 追搜索框；第四轮起就成了「滚动出残影」
   * 的根 —— fixed 与页面滚动是两个时钟，永远差半拍。
   *
   * 现在按用户要求回到内嵌：把条当普通 flex 项插进 DOM，
   *   · 与搜索框同一个父容器、紧跟其外壳之后 ⇒ 天然同排、天然跟滚；
   *   · 插完立即量几何验收（同排 + 确实在外壳右侧），不合格就换位置重试；
   *   · 三处都排不下才放弃显示并记诊断 —— **不退回 fixed**（用户明确不要浮动）。
   * 平台重渲染把条搬走 / 丢掉时，心跳会把它重新插回去。
   */
  function sameRow(a, b) {
    if (!a || !b) return false;
    var ra, rb;
    try { ra = a.getBoundingClientRect(); rb = b.getBoundingClientRect(); } catch (e) { return false; }
    if (!rb.width || !rb.height) return false;
    var overlap = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
    var minH = Math.min(ra.height, rb.height);
    return minH > 0 && overlap >= minH * 0.5;
  }

  /** 往上爬到「搜索框外壳」（放大镜 + 输入框那一整块），条要落在它右边而不是框里 */
  function shellOf(anchor) {
    var node = anchor, guard = 0;
    while (guard++ < 4) {
      var p = node.parentElement;
      if (!p || p === document.body || p === document.documentElement) break;
      var pr, nr;
      try { pr = p.getBoundingClientRect(); nr = node.getBoundingClientRect(); } catch (e) { break; }
      if (!pr.width || !nr.width) break;
      if (pr.width > nr.width * 1.6 || pr.height > nr.height * 1.6) break;  // 这层已经是一整行了
      var ins = 0;
      try { ins = p.querySelectorAll('input,textarea').length; } catch (e2) { ins = 0; }
      if (ins > 1) break;
      node = p;
    }
    return node;
  }

  /** 内嵌合格判据：跟搜索框同一排、整体在外壳右缘之右、高度没被裁 */
  function inlineOk(anchor, shell) {
    if (!bar || !bar.isConnected) return false;
    if (!sameRow(anchor, bar)) return false;
    var sr, br;
    try { sr = shell.getBoundingClientRect(); br = bar.getBoundingClientRect(); } catch (e) { return false; }
    if (!br.height || br.height < 22) return false;         // overflow 裁掉了半截
    return br.left >= sr.right - 1;                          // 压在外壳上 / 跑到左边都不算
  }

  /** 顶栏落点合格判据：跟「结束直播」按钮同一横排、高度没被裁 */
  function inlineBarOk() {
    if (!bar || !bar.isConnected || !anchorBtn || !anchorBtn.isConnected) return false;
    if (!sameRow(anchorBtn, bar)) return false;
    var br;
    try { br = bar.getBoundingClientRect(); } catch (e) { return false; }
    return !!br.height && br.height >= 22;
  }

  /* ---------- 把空白挂到「我们这条链之后」的左边 ----------
   * 这一行是 justify-content: space-between。只给条自己 margin-right:auto 时，
   * 空白全堆在条右边，**后面插进来的序号定位会被一路推到行尾**
   * （2026-12-10 用户截图：定位跑到「共 120 个商品」旁边，离全能搜索老远）。
   * 现在改为：先找到我们这条链的最后一项（序号定位紧跟在后面时就是它），
   * 再把它的**下一个兄弟**的 margin-left 设成 auto —— 空白全归那一段，
   * 于是「搜索框 → 全能搜索 → 序号定位」永远紧挨着靠左排，
   * 后面平台自己的「共 N 个商品」「消息」继续靠行尾。
   * 只动兄弟的 margin-left，不动内容；撤掉时原样还回去。
   */
  var pushedSib = null;

  /** 我们这条内嵌链的最后一项（序号定位紧跟其后时，以它为尾） */
  function chainTail() {
    var last = bar;
    var guard = 0;
    try {
      var nx = bar ? bar.nextElementSibling : null;
      while (nx && guard++ < 4) {
        if (nx.id === LOCATE_ID) { last = nx; nx = nx.nextElementSibling; continue; }
        break;
      }
    } catch (e) { /* 忽略 */ }
    return last;
  }

  function releaseNeighbor() {
    if (pushedSib) {
      try {
        /* 还回平台原来的行内值（不是一律清空 —— 人家本来写了边距的别吞掉） */
        pushedSib.style.marginLeft = pushedSib.__dycMl || '';
        pushedSib.__dycMl = '';
      } catch (e) { /* 忽略 */ }
      pushedSib = null;
    }
    if (bar && bar.style.marginRight) bar.style.marginRight = '';
  }

  function settleRow() {
    if (!bar || !bar.isConnected) return false;
    /* 顶栏落点：右边那颗是平台「结束直播」按钮，不许把 margin-left:auto 推到它身上 */
    if (anchorBtn && anchorBtn.isConnected) { releaseNeighbor(); return true; }
    var tail = chainTail() || bar;
    var next = tail.nextElementSibling;
    if (!next) { releaseNeighbor(); return true; }     // 我们已在行尾，天然靠左
    if (pushedSib === next && next.style.marginLeft === 'auto') return true;
    releaseNeighbor();
    try {
      next.__dycMl = next.style.marginLeft || '';
      next.style.marginLeft = 'auto';
    } catch (e) { return false; }
    pushedSib = next;
    return true;
  }

  /* 在售页表头槽位（2026-12-16 用户定：这一排控件放到表头中间空白区）。
     槽位由定位脚本暴露的 window.dycWxHeadRail 建/更新；这里只负责把搜索条
     放进槽位最左（定位盒在它后面，循环讲解贴片绝对定位跟定位盒右缘 +12）。
     表头还没渲染或宽度排不下 → 返回 false，照旧走搜索框右侧内嵌。 */
  function placeInHeadRail() {
    if (!isOnsaleNow()) return false;
    var H = window.dycWxHeadRail;
    if (!H || typeof H.ensure !== 'function') return false;
    var rail = null;
    try { rail = H.ensure(); } catch (e0) { rail = null; }
    if (!rail) return false;
    bar.classList.remove(TB_CLASS);
    if (inputEl) inputEl.placeholder = BAR_PLACEHOLDER;
    bar.style.display = 'inline-flex';
    bar.style.verticalAlign = 'middle';
    bar.style.margin = '0';
    bar.style.pointerEvents = 'auto';
    if (bar.parentNode !== rail) {
      releaseNeighbor();                    // 旧行里给兄弟加的 margin-left:auto 先还回去
      var loc = null;
      try { loc = rail.querySelector('#' + LOCATE_ID); } catch (e1) { loc = null; }
      try { rail.insertBefore(bar, (loc && loc.parentNode === rail) ? loc : null); } catch (e2) { return false; }
    }
    ensureBarStyle(rootOf(rail));
    return true;
  }

  function placeInline() {
    if (!bar) return false;

    /* 在售页：优先进表头中间空白区（不依赖原生搜索框还在不在） */
    if (placeInHeadRail()) return true;

    if (!anchorEl || !anchorEl.isConnected) return false;
    /* 从表头槽位退回旧行时，把槽位模式写的行内样式还原，交还给样式表 */
    bar.style.margin = '';
    bar.style.pointerEvents = '';

    /* 顶栏模式标记：紧凑尺寸 + 短占位；在售页摘掉标记、恢复原占位 */
    var tbMode = !!(anchorBtn && anchorBtn.isConnected);
    bar.classList.toggle(TB_CLASS, tbMode);
    if (inputEl) inputEl.placeholder = tbMode ? TB_PLACEHOLDER : BAR_PLACEHOLDER;

    /* 顶栏落点：插到「结束直播」按钮左边，同横排即可（没有外壳右缘那道判据）。
       顶栏分组不一定是 flex，插入前先把条固定为 inline-flex 并备好条样式，
       免得 unstyled 块级盒子掉到按钮下一行；排不下就撤出等下一拍。 */
    if (anchorBtn && anchorBtn.isConnected) {
      var host = anchorBtn.parentElement;
      if (!host || !host.contains(anchorBtn)) {
        lastHow = 'none';
        noteDiag('顶栏排不下｜搜索条暂不显示', '未内嵌');
        return false;
      }
      var cluster = ensureCluster(host, anchorBtn);
      if (!cluster) {
        lastHow = 'none';
        noteDiag('顶栏排不下｜搜索条暂不显示', '未内嵌');
        return false;
      }
      /* 旧版可能还直接挂在 host 上：已在集群里且同行才跳过重排 */
      var inCluster = bar.parentNode === cluster;
      if (inlineBarOk() && inCluster) { lastHow = 'basic-bar'; settleRow(); return true; }
      /* 顺序：搜索条排最左，依次插在定位盒 / 粘贴加车之前 */
      var ref = null;
      var locate = null, paste = null;
      try { locate = cluster.querySelector('#' + LOCATE_ID); } catch (e0) { locate = null; }
      try { paste = cluster.querySelector('#' + PASTE_BTN_ID); } catch (e1) { paste = null; }
      if (locate && cluster.contains(locate)) ref = locate;
      else if (paste && cluster.contains(paste)) ref = paste;
      bar.style.display = 'inline-flex';
      bar.style.verticalAlign = 'middle';
      ensureBarStyle(rootOf(anchorEl));
      try { cluster.insertBefore(bar, ref); } catch (e) {
        dropClusterIfEmpty(cluster);
        lastHow = 'none';
        noteDiag('顶栏排不下｜搜索条暂不显示', '未内嵌');
        return false;
      }
      if (inlineBarOk()) {
        lastHow = 'basic-bar';
        settleRow();
        return true;
      }
      try { cluster.removeChild(bar); } catch (e2) { /* 忽略 */ }
      dropClusterIfEmpty(cluster);
      lastHow = 'none';
      noteDiag('顶栏排不下｜搜索条暂不显示', '未内嵌');
      return false;
    }

    var shell = shellOf(anchorEl);
    if (!shell || !shell.parentElement) return false;
    if (inlineOk(anchorEl, shell)) { settleRow(); return true; }   // 已就位，只顺手拉紧

    var home = shell.parentElement;
    var up = home.parentElement;
    var tries = [
      { parent: home, ref: shell, after: true },             // ① 紧贴外壳右边（最常见）
      { parent: home, ref: shell, after: false },            // ② 外壳左边（右边被挤爆时）
      { parent: up, ref: home, after: true }                 // ③ 整行之后
    ];
    for (var i = 0; i < tries.length; i++) {
      var t = tries[i];
      if (!t.parent || t.parent === document.body || t.parent === document.documentElement) continue;
      try {
        if (t.after) t.parent.insertBefore(bar, t.ref.nextSibling);
        else t.parent.insertBefore(bar, t.ref);
      } catch (e) { continue; }
      if (inlineOk(anchorEl, shell)) {
        ensureBarStyle(rootOf(bar));       // 插进 shadow 就把条样式也送进那棵树
        settleRow();                       // 空白挂到我们这条链之后
        if (i > 0) noteDiag('搜索条落在第 ' + (i + 1) + ' 候选位｜' + home.tagName, '已内嵌');
        return true;
      }
      try { t.parent.removeChild(bar); } catch (e2) { /* 忽略 */ }
    }
    noteDiag('搜索框旁边排不下｜搜索条暂不显示（不做浮动，避免滚动残影）', '未内嵌');
    return false;
  }

  /* ==========================================================
   * 浮岛落点：与右侧「下滑到底」圆钮同一水平线，水平居中
   * ==========================================================
   * 2026-12-10 用户定：「保持同一个水平线的高度，但是必须居中」——
   * 只借滚钮的**纵向**位置（与它齐平），横向一律视口居中，
   * 不靠到右边去挤那颗钮（早前版本贴在钮左边 12px，用户明确不要）。
   *
   * 2026-12-11 用户改口径：**默认就该在同一高度**，别再「刷新之后再量真
   * 按钮去对齐」。于是这里不再查 DOM、不再 getBoundingClientRect：
   *   x = 视口中心；y = 视口底 − 82.4px（= 下滑到底的圆心）
   * 滚钮开没开、挂没挂上都不影响 —— 同一个常量摆出来的就是同一条线。
   * 样式表里也写了同一个 calc()，JS 只补内联值，首帧就已经对齐。
   */
  function syncFabPos() {
    if (!fab && !pill) return;
    var vw = window.innerWidth || 0;
    var vh = window.innerHeight || 0;
    if (!vw || !vh) return;
    var cy = vh - FAB_CENTER_BOTTOM;          // 与「下滑到底」圆心齐平
    cy = Math.max(40, Math.min(cy, vh - 40)); // 极端矮窗口不至于跑出屏幕
    var left = Math.round(vw / 2) + 'px';     // 横向：视口居中，不贴右边那颗钮
    var top = Math.round(cy) + 'px';
    /* 值没变就不写 style：心跳每 800ms 写一次相同的 left/top 会让两颗
     * fixed 节点反复标脏，正好叠在展开 / 收起动画上抢帧（2026-12-16 修卡）。 */
    function place(el) {
      if (!el) return;
      if (el.style.left !== left) el.style.left = left;
      if (el.style.top !== top) el.style.top = top;
    }
    place(fab);
    place(pill);
  }

  /** 展开胶囊。opt.focus === false 时**不抢光标**（搜索后自动展开用：
   *  光标留在原生/常驻框，接着按回车就能翻下一条 —— 抖店 2026-10-15 定） */
  function openPill(opt) {
    var noFocus = !!(opt && opt.focus === false);
    /* 平台二次弹窗正开着：圆钮已让位（display:none），别再弹出来压人 */
    if (fab && fab.classList.contains('dyc-wx-omni-muted')) return;
    ensureBarStyle();
    bindOutside();
    if (!pill) pill = buildPill();
    if (!pill.parentNode) (document.body || document.documentElement).appendChild(pill);
    pill.classList.add('dyc-wx-omni-open');
    stopIdle();                        // 刚展开不算「界外无操作」
    if (fab) fab.classList.add('dyc-wx-omni-gone');   // 淡出，不做 display 切换
    if (pillInput) {
      try { pillInput.value = inputEl ? inputEl.value : pillInput.value; } catch (e) { /* 忽略 */ }
      if (!noFocus) {
        try {
          pillInput.focus();
          pillInput.select();
        } catch (e2) { /* 忽略 */ }
      }
    }
    syncClearKeys();
  }

  function closePill() {
    stopIdle();
    if (pill) pill.classList.remove('dyc-wx-omni-open');
    if (fab) fab.classList.remove('dyc-wx-omni-gone');
  }

  /* ==========================================================
   * 二次弹窗让位（2026-12-10 用户：「出现其他二次弹窗时不要遮挡」）
   * ==========================================================
   * 平台弹确认框 / 编辑抽屉时，浮岛挂在 body 上是 fixed + 高 z-index，
   * 会压在遮罩和弹窗上挡按钮。所以只要检出「真的模态」就把浮岛收掉并
   * 藏起来，弹窗关掉自动回来。
   *   判据只认模态语义（role=dialog / aria-modal / class 含 modal、
   *   dialog、drawer），**不用 popover / popup** —— 这页每行商品名都带
   *   `.textoverflow-popover-wrap`，拿 popover 当判据会永远判定「有弹窗」。
   *   还要够大（≥ 280 宽或 ≥ 160 高），免得把页面上常驻的小气泡当弹窗。
   */
  var MODAL_SEL = '[role="dialog"],[aria-modal="true"],'
    + '[class*="modal"],[class*="Modal"],[class*="drawer"],[class*="Drawer"]';

  function modalOpen() {
    var list;
    try { list = cachedQueryAll(MODAL_SEL); } catch (e) { return false; }
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (!el || isOwn(el)) continue;
      if (!visible(el)) continue;
      var r;
      try { r = el.getBoundingClientRect(); } catch (e2) { continue; }
      if (r.width >= 280 || r.height >= 160) return true;
    }
    return false;
  }

  /** 有模态就把浮岛藏起来并收拢胶囊；没有就恢复 */
  function syncOverlay() {
    var hit = modalOpen();
    if (hit && pillOpen()) closePill();
    if (fab) fab.classList.toggle('dyc-wx-omni-muted', hit);
    if (pill) pill.classList.toggle('dyc-wx-omni-muted', hit);
    return hit;
  }

  /** 页面随时可能弹窗：盯 body 的增删（防抖 150ms 后再判），心跳兜底 */
  function bindMutation() {
    if (mutObs || typeof MutationObserver !== 'function') return;
    var t = 0;
    try {
      mutObs = new MutationObserver(function () {
        if (t) return;
        t = setTimeout(function () { t = 0; syncOverlay(); }, 150);
      });
      mutObs.observe(document.body || document.documentElement, { childList: true, subtree: true });
    } catch (e) { mutObs = null; }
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
   * 这条横栏在 A/B/C 三套布局里都不变，常驻条插到这颗按钮左边。 */
  function findTopBar() {
    var btns = deepQueryAll('button[class*="lc-basic-info__btn"]');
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

  /* ==========================================================
   * 找搜索框（锚点）：占位文案 → aria/title → 独立占位元素后的输入框
   * ========================================================== */
  function findAnchor() {
    if (anchorInput && anchorInput.isConnected && visible(anchorInput)
      && !inOverlay(anchorInput) && !isOwn(anchorInput)) {
      return { el: anchorInput, via: 'cache' };
    }
    anchorInput = null;
    anchorBtn = null;
    anchorChain = null;

    var i, el, w;
    var ins = deepQueryAll('input[placeholder]');
    for (i = 0; i < ins.length; i++) {
      el = ins[i];
      var ph = el.getAttribute('placeholder') || '';
      var hit = false;
      for (w = 0; w < ANCHOR_WORDS.length; w++) {
        if (ph.indexOf(ANCHOR_WORDS[w]) > -1) { hit = true; break; }
      }
      if (!hit) continue;
      if (!visible(el) || inOverlay(el) || isOwn(el)) continue;
      anchorInput = el;
      return { el: el, via: 'placeholder' };
    }

    ins = deepQueryAll('input');
    for (i = 0; i < ins.length; i++) {
      el = ins[i];
      var lab = (el.getAttribute('aria-label') || '') + '|' + (el.getAttribute('title') || '');
      var hit2 = false;
      for (w = 0; w < ANCHOR_WORDS.length; w++) {
        if (lab.indexOf(ANCHOR_WORDS[w]) > -1) { hit2 = true; break; }
      }
      if (!hit2) continue;
      if (!visible(el) || inOverlay(el) || isOwn(el)) continue;
      anchorInput = el;
      return { el: el, via: 'label' };
    }

    /* 第三路：占位文案是独立元素（div 画占位、input 不带 placeholder） */
    var nodes = deepQueryAll('div,span,p,label');
    for (i = 0; i < nodes.length; i++) {
      el = nodes[i];
      if (el.children && el.children.length > 0) continue;
      var t = clean(el.textContent);
      if (!t || t.length > 20) continue;
      var hit3 = false;
      for (w = 0; w < ANCHOR_WORDS.length; w++) {
        if (t.indexOf(ANCHOR_WORDS[w]) > -1) { hit3 = true; break; }
      }
      if (!hit3) continue;
      if (!visible(el) || inOverlay(el) || isOwn(el)) continue;
      /* 附近（最多往上爬 3 层，且不跳进明显更宽的整块）必须有一个真输入框才认锚。
         纯文本不是搜索锚点 —— 锚上去就会把搜索条塞进那行字里
         （2026-12-11 消息盒子事故就是这里认了消息行文本）。 */
      var box = el.parentElement;
      var near = null;
      var guard3 = 0;
      while (box && guard3++ < 3 && !near) {
        try { near = box.querySelector('input'); } catch (e) { near = null; }
        if (near) break;
        var wr, er;
        try {
          wr = box.getBoundingClientRect();
          er = el.getBoundingClientRect();
        } catch (e2) { break; }
        if (!wr || !er || !wr.width || !er.width) break;
        if (wr.width > er.width * 2.2 || wr.height > er.height * 2.2) break;  // 这层已是整块
        box = box.parentElement;
      }
      if (near && visible(near) && !inOverlay(near) && !isOwn(near)) {
        anchorInput = near;
        return { el: near, via: 'text-input' };
      }
      continue;   // 附近没有输入框的纯文本不认锚，换下一个候选
    }

    /* liveBuild 中控台没有原生搜索框：退到顶部信息栏（结束直播按钮左边） */
    if (isLiveBuild()) {
      var tb = findTopBar();
      if (tb) {
        anchorBtn = tb.btn;
        anchorChain = tb.chain;
        return { el: tb.el, btn: tb.btn, via: 'basic-bar', chain: tb.chain };
      }
    }
    return null;
  }

  function anchorRect() {
    if (!anchorEl || !anchorEl.isConnected) return null;
    var r;
    try { r = anchorEl.getBoundingClientRect(); } catch (e) { return null; }
    if (!r || !r.width || !r.height) return null;
    return r;
  }

  function mount() {
    if (bar && bar.isConnected) { placeInline(); syncHeadGuard(); return true; }
    if (!anchorEl || !anchorEl.isConnected) {
      var found = findAnchor();
      if (!found) return false;
      anchorEl = found.el;
    }
    ensureBarStyle(document);                 // 常驻条 / 浮岛的样式（文档层先备好）
    ensureStyle(document);                    // 按钮、呼吸灯
    ensureStyle(rootOf(anchorEl));            // 涂色 / 呼吸灯要进行所在的那棵树
    if (!bar) bar = buildStrip();
    if (!placeInline()) {                     // 内嵌成功才算挂上
      if (bar.parentNode) { try { bar.parentNode.removeChild(bar); } catch (e) { /* 忽略 */ } }
      bar = null; inputEl = null; btn = null; barClr = null;
      return false;
    }
    syncHeadGuard();
    /* 浮岛与胶囊一次建好挂上：胶囊默认 opacity:0 + pointer-events:none，
       不占位、不吃点击；计数元素也就一直存在，随时能更新。 */
    if (!pill) pill = buildPill();
    if (!pill.parentNode) (document.body || document.documentElement).appendChild(pill);
    if (!fab) fab = buildFab();
    if (!fab.parentNode) (document.body || document.documentElement).appendChild(fab);
    bindOutside();
    bindMutation();
    syncFabPos();                            // 常量直接落位：与「下滑到底」同高、水平居中
    syncClearKeys();
    syncOverlay();
    if (!resizeBound) {
      resizeBound = true;
      window.addEventListener('resize', syncFabPos);
    }
    return true;
  }

  function unmount() {
    closePill();
    clearAll();
    releaseHeadGuard();
    releaseNeighbor();        // 把给平台兄弟加的 margin-left 还回去
    if (typingTimer) { clearTimeout(typingTimer); typingTimer = 0; }
    if (mutObs) { try { mutObs.disconnect(); } catch (e) { /* 忽略 */ } mutObs = null; }
    if (bar && bar.parentNode) {
      var cluster = bar.parentNode;
      try { bar.parentNode.removeChild(bar); } catch (e) { /* 忽略 */ }
      dropClusterIfEmpty(cluster);
      try { if (window.dycWxHeadRail && window.dycWxHeadRail.sweep) window.dycWxHeadRail.sweep(); } catch (eSw) { /* 忽略 */ }
    }
    bar = null; inputEl = null;
    if (pill && pill.parentNode) pill.parentNode.removeChild(pill);
    pill = null; pillInput = null;
    if (fab && fab.parentNode) fab.parentNode.removeChild(fab);
    fab = null;
    countEl = null; prevEl = null; nextEl = null;
    btn = null;
    anchorEl = null;
    anchorBtn = null;
    anchorChain = null;
    for (var i = 0; i < styledRoots.length; i++) {
      try {
        var st = styledRoots[i].root.querySelector('style#' + STYLE_ID);
        if (st && st.parentNode) st.parentNode.removeChild(st);
      } catch (e) { /* 忽略 */ }
    }
    styledRoots = [];
    var barStyle = document.getElementById(BAR_STYLE_ID);
    if (barStyle && barStyle.parentNode) barStyle.parentNode.removeChild(barStyle);
    for (var j = 0; j < barStyledRoots.length; j++) {
      try {
        var bs = barStyledRoots[j].querySelector('style#' + BAR_STYLE_ID);
        if (bs && bs.parentNode) bs.parentNode.removeChild(bs);
      } catch (e2) { /* 忽略 */ }
    }
    barStyledRoots = [];
    missCount = 0;
    warned = false;
  }

  /* ==========================================================
   * 心跳：锚点丢了重认 / 补挂 / 行被换掉后重登记
   * ========================================================== */
  function heartbeat() {
    if (!onPage()) return;

    if (bar && !bar.isConnected) { bar = null; inputEl = null; btn = null; releaseNeighbor(); }
    if (pill && !pill.isConnected) { pill = null; pillInput = null; countEl = null; }
    if (fab && !fab.isConnected) { fab = null; }

    if (!anchorEl || !anchorEl.isConnected) {
      anchorEl = null;
      anchorBtn = null;
      anchorChain = null;
      var found = findAnchor();
      if (found) {
        anchorEl = found.el;
        missCount = 0;
        warned = false;
      }
    }

    if (!bar) {
      if (anchorEl) mount();
      if (!bar) {
        missCount++;
        if (missCount === 8 && !warned) {
          warned = true;
          noteDiag('没找到搜索框｜搜索条未出现', '未挂载');
        }
      }
    } else {
      placeInline();
      syncHeadGuard();
      syncFabPos();                          // 只跟视口尺寸走（缩窗口 / 内嵌条重排），不看滚钮
      syncOverlay();
    }

    /* 行被平台重渲染换掉 ⇒ 按上次关键词重新登记，别让计数指向死节点 */
    if (matches.length) {
      var lost = false;
      for (var i = 0; i < matches.length; i++) {
        if (!matches[i].isConnected) { lost = true; break; }
      }
      if (lost) reindex();
      else if (canHighlight() && !hlAlive() && lastTerms.length) paint(matches, lastTerms);
    }
  }

  /* ==========================================================
   * 启停
   * ========================================================== */
  function shouldRun() {
    return flagsReady && onPage() && flags.wxOmniSearch !== false;
  }

  function apply() {
    if (!shouldRun()) {
      if (beat) { clearInterval(beat); beat = null; }
      unmount();
      return;
    }
    missCount = 0; warned = false;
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

  /* 自查出口：诊断报告读它，回答「搜索条挂上没 / 锚点认到哪一层」 */
  window.dycWxOmniDiag = function () {
    var info = { at: Date.now(), mounted: !!(bar && bar.isConnected) };
    try {
      var a = (anchorEl && anchorEl.isConnected)
        ? { el: anchorEl, btn: anchorBtn, via: anchorBtn ? 'basic-bar' : 'input' }
        : findAnchor();
      info.anchor = a ? a.via : null;
      info.how = lastHow;
      info.barRect = bar && bar.isConnected ? rectOf(bar) : null;
      info.headGuard = !!(markedHead && markedHead.isConnected);
      if (a && a.btn) info.btnRect = rectOf(a.btn);
      var chain = (a && a.chain) || anchorChain;
      if (chain) {
        info.chain = chain.map(function (c) {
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
