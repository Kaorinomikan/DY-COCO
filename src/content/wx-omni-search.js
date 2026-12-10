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
 *   ① 常驻条【输入框】【清空】【全能搜索】：**内嵌**进平台工具栏，紧跟
 *      搜索框那一格之后（同容器、同排），随页面滚动由浏览器排版接管；
 *      **加载即显示、永不收拢**（没有 ×，不自动隐藏）。Esc 只清词与
 *      高亮，条本身留着。第七轮用户报「滚动出残影」→ 这里从 fixed 跟随
 *      改回内嵌，见下面「落点」一节。
 *   ② 浮岛（搬抖店那条）：52.8px 白圆，**与页面右侧「下滑到底」圆钮同一
 *      水平线、摆在它左边**（2026-12-10 用户定），点开从圆心撑成 520px
 *      胶囊；内部顺序照抖店 `[‹][›] 计数 [输入框 内含清空] [全能搜索]`，
 *      末尾多一个 × 收起；圆钮右上角挂命中数徽标。
 *      点胶囊外面：空词立即收，有词 15 秒无操作才收。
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
 * 【开关】wxOmniSearch（视频号助手组，默认开，只作用
 *   /platform/live/commodity/onsale）。★ dycReadFlags() 返回 Promise。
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
  var BADGE_ID = 'dyc-wx-omni-badge';
  var PREV_ID = 'dyc-wx-omni-prev';
  var NEXT_ID = 'dyc-wx-omni-next';
  var COUNT_ID = 'dyc-wx-omni-count';
  var CLOSE_ID = 'dyc-wx-omni-close';
  var CLR_ID = 'dyc-wx-omni-clear';            // 常驻条「清空」
  var PCLR_ID = 'dyc-wx-omni-pill-clear';      // 浮岛胶囊「清空」
  var PGO_ID = 'dyc-wx-omni-pill-go';          // 浮岛胶囊「全能搜索」（照抖店右端那颗）
  var STYLE_ID = 'dyc-wx-omni-style';
  var BAR_STYLE_ID = 'dyc-wx-omni-bar-style';
  var HL_NAME = 'dyc-wx-omni-kw';
  var GLOW_ID = 'dyc-wx-omni-glow';
  var SKIP = 'data-dyc-skip';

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
  var ROLL_SEL = '#dyb-wx-scroll';                    // 右侧那对滚动钮的容器
  var ROLL_BTN_SEL = '.dyc-wx-sb[data-dir="down"]';   // 其中「下滑到底」那一颗
                                                      // （注意 .dyc-wx-ring 是钮里的 SVG 圆环，不是按钮）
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
  var badgeEl = null;      // 浮岛圆钮上的命中数徽标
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
  var anchorEl = null;        // 平台搜索框（按钮的锚点）
  var anchorInput = null;     // 同一个元素的缓存，避开每拍重扫
  var lastShot = 0;           // 按钮点击去抖（双击 = 一次动作）
  var styledRoots = [];
  var barStyledRoots = [];    // 注入过条样式的树（条内嵌进 shadow 时是那棵树）

  /* ---------- 页面判定 ---------- */
  function onPage() {
    try {
      return /^\/platform\/live\/commodity\/onsale(?:\/|[?#]|$)/.test(location.pathname);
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
      if (el.getAttribute && el.getAttribute(SKIP) !== null) return true;
      return !!(el.closest && (el.closest('#' + BTN_ID) || el.closest('#' + BAR_ID)
        || el.closest('#' + GLOW_ID)));
    } catch (e) { return false; }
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
      /* 关键：那一行是 justify-content: space-between，插进去会被摊到中间
       * 留一大段空白（2026-12-10 用户截图「中间空一大块」）。右外边距给
       * auto 让「剩余空间全归我右边」，条就永远紧贴搜索框，后面那几个
       * （序号 / 定位 / 共 N 个）继续被推到行尾 —— 跟没插我们时一样。 */
      '  margin: 0 auto 0 0;',
      '  font: 12px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '}',
      '#' + INP_ID + '{',
      '  width: 200px; height: 40px; box-sizing: border-box;',
      '  padding: 0 12px 0 34px; border: 1px solid #e5e6eb; border-radius: 8px;',
      '  font: 13.5px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '  color: #1f2329; background-color: #fff; outline: none; margin: 0;',
      /* 同款里唯一的区别：浅蓝描边，一眼看出这是我们自建的框 */
      '  box-shadow: 0 0 0 2px rgba(47,107,255,.18);',
      '  background-image: url("data:image/svg+xml;charset=utf8,'
        + "%3Csvg xmlns='http://www.w3.org/2000/svg' width='16' height='16' viewBox='0 0 16 16'%3E"
        + "%3Ccircle cx='7' cy='7' r='4.6' fill='none' stroke='%239aa1ab' stroke-width='1.6'/%3E"
        + "%3Cpath d='M10.4 10.4 14 14' stroke='%239aa1ab' stroke-width='1.6' stroke-linecap='round'/%3E"
        + '%3C/svg%3E");',
      '  background-repeat: no-repeat; background-position: 12px center;',
      '}',
      '#' + INP_ID + ':focus{',
      '  border-color: #2f6bff; box-shadow: 0 0 0 2px rgba(47,107,255,.28);',
      '}',
      '#' + INP_ID + '::placeholder{ color: #9aa1ab; }',
      /* ---------- 浮岛圆钮（抖店同款 52.8px） ----------
       * 2026-12-10 用户定：浮岛与页面右侧「下滑到底」圆钮同一水平线，
       * 横向水平居中（不贴钮）。位置由 syncFabPos() 算：x 取视口中心、
       * y 对齐滚钮中心，CSS 只留中心变换基准（圆态 / 展开态中心不动）。 */
      '#' + FAB_ID + '{',
      '  position: fixed; left: 50%; top: 50%; transform: translate(-50%,-50%);',
      '  width: 52.8px; height: 52.8px; padding: 0; border: 0; border-radius: 50%;',
      '  background: #fff; box-shadow: 0 2px 8px rgba(0,0,0,.18);',
      '  display: flex; align-items: center; justify-content: center;',
      '  cursor: pointer; z-index: 2147482003;',
      '}',
      '#' + FAB_ID + ':hover{ box-shadow: 0 4px 14px rgba(0,0,0,.22); }',
      '#' + BADGE_ID + '{',
      '  position: absolute; top: -2px; right: -2px; min-width: 16px; height: 16px;',
      '  padding: 0 4px; border-radius: 8px; background: #2f6bff; color: #fff;',
      '  font: 10px/16px "PingFang SC","Microsoft YaHei",sans-serif; text-align: center;',
      '  display: none;',
      '}',
      /* ---------- 浮岛胶囊：52.8 圆 → 520 胶囊（布局照抖店） ----------
       * 抖店那条的顺序（src/live/search.js buildPill）：
       *   [‹][›] 计数 [输入框 内含「清空」] [🔍 全能搜索]
       * 这里照搬，只多了最右的 ×（收起；抖店靠点界外收）。
       * 原「转发平台搜索」的 🔍 圆钮不搬 —— 本功能明确不走平台搜索。 */
      '#' + PILL_ID + '{',
      '  position: fixed; left: 50%; top: 50%; transform: translate(-50%,-50%);',
      '  width: 52.8px; height: 52.8px; box-sizing: border-box; padding: 0 14px;',
      '  border-radius: 999px; background: #fff; border: .5px solid rgba(0,0,0,.25);',
      '  box-shadow: 0 2px 8px rgba(0,0,0,.18); overflow: hidden;',
      '  display: flex; align-items: center;',
      '  font: 12px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '  opacity: 0; pointer-events: none; z-index: 2147482004;',
      '  transition: width .3s ease, height .3s ease, opacity .2s ease;',
      '}',
      '#' + PILL_ID + ' > *{ opacity: 0; transition: opacity .18s ease; }',
      '#' + PILL_ID + '.dyc-wx-omni-open{',
      '  width: ' + PILL_W + '; max-width: calc(100vw - 24px); height: 46px; opacity: 1; pointer-events: auto;',
      '}',
      '#' + PILL_ID + '.dyc-wx-omni-open > *{ opacity: 1; }',
      '.' + 'dyc-wx-omni-inner{',
      '  display: flex; align-items: center; gap: 8px; width: 100%; min-width: 0;',
      '}',
      '.' + 'dyc-wx-omni-inputwrap{',
      '  flex: 1 1 auto; min-width: 0; height: 30px; box-sizing: border-box;',
      '  display: flex; align-items: center; gap: 2px;',
      '  padding: 0 4px 0 12px;',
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
      '  min-width: 42px; text-align: center; color: #86909c; flex: 0 0 auto;',
      '  font: 11px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '}',
      '#' + PGO_ID + '{',
      '  flex: 0 0 auto; height: 28px; padding: 0 10px; box-sizing: border-box;',
      '  display: inline-flex; align-items: center; gap: 5px;',
      '  border: 1px solid #e5e6eb; border-radius: 6px; background: #fff;',
      '  color: #1f2329; cursor: pointer; white-space: nowrap;',
      '  font: 12.5px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '}',
      '#' + PGO_ID + ':hover{ border-color: #2f6bff; color: #2f6bff; }',
      '#' + CLOSE_ID + '{',
      '  width: 22px; height: 26px; padding: 0; border: 0; background: transparent;',
      '  color: #86909c; font: 14px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '  cursor: pointer; flex: 0 0 auto;',
      '}',
      '#' + CLOSE_ID + ':hover{ color: #f53f3f; }',
      /* ---------- 清空（抖店口径：两个框都有，有词时才出现） ---------- */
      '.' + 'dyc-wx-omni-clear{',
      '  height: 24px; padding: 0 6px; border: 0; border-radius: 5px;',
      '  background: transparent; color: #4e5969; cursor: pointer;',
      '  font: 12px/1 "PingFang SC","Microsoft YaHei",sans-serif;',
      '  display: none; white-space: nowrap; flex: 0 0 auto;',
      '}',
      '.' + 'dyc-wx-omni-clear:hover{ color: #2f6bff; background: #f2f6ff; }',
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
    /* 徽标：浮岛收成圆时也能看到命中数 */
    if (badgeEl) {
      var n = matches.length;
      if (n > 0) {
        badgeEl.textContent = n > 99 ? '99+' : String(n);
        badgeEl.style.display = 'block';
      } else {
        badgeEl.style.display = 'none';
      }
    }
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
      noteDiag('关键词 ' + raw + '｜行 ' + list.length + ' 个', '0 命中');
      say('“' + raw + '”', 'success', {
        count: '0 个', standalone: true,
        full: '在本页已加载的 ' + list.length + ' 个商品里没找到。'
          + '搜索范围是商品名 / 商品ID / 价格；多个关键词要同时命中同一行。'
      });
      return;
    }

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
   *      两侧撑成 400px 胶囊（输入框 + 搜索 + ◀ 1/12 ▶ + ×），× 收回
   *      成圆；圆钮右上角挂命中数徽标。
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

    var inp = document.createElement('input');
    inp.id = INP_ID;
    inp.type = 'text';
    inp.setAttribute(SKIP, '1');
    inp.setAttribute('placeholder', '款号片段 / 多个关键词 / 价格');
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
    el.appendChild(inp);
    el.appendChild(clr);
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
    b.title = '浮动全能搜索（与上方搜索框内容同步）';
    b.innerHTML = omniIcon(24) + '<span id="' + BADGE_ID + '"></span>';
    b.addEventListener('mousedown', function (e) {
      if (e) e.preventDefault();
    });
    b.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      openPill();
    });
    badgeEl = b.querySelector('#' + BADGE_ID);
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
    inp.setAttribute('placeholder', '款号 / 商品名 / 价格，支持多关键词');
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

    var close = document.createElement('button');
    close.type = 'button';
    close.id = CLOSE_ID;
    close.setAttribute(SKIP, '1');
    close.textContent = '×';
    close.title = '收起浮岛（词留着）';
    close.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      closePill();
    });

    /* 顺序照抖店：[‹][›] 计数 [输入框 内含清空] [全能搜索] —— 末尾多一个 × */
    inner.appendChild(prev);
    inner.appendChild(next);
    inner.appendChild(cnt);
    inner.appendChild(wrap);
    inner.appendChild(pgo);
    inner.appendChild(close);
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

  /** 点在胶囊外面：空词立即收；有词给 15 秒宽限 */
  function outsidePill() {
    if (!pillOpen()) return;
    var has = !!(clean(inputEl && inputEl.value) || clean(pillInput && pillInput.value));
    if (!has) { closePill(); return; }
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

  /* ---------- 贴紧右邻：space-between 会把条摊到中间 ----------
   * 样式里已经给了 `margin-right: auto`（flex 下足够）。但容器也可能不是
   * flex（或平台用了 flex:1 的垫片），那样 auto 会失效、中间留一大块白。
   * 于是插完量一次间隙：超过 40px 就把「下一个兄弟」的 margin-left 设成
   * auto —— 剩余空间改挂在它左边，条自然回到紧贴位，后面几个继续靠行尾。
   * 只动兄弟的 margin-left，不动内容；撤掉时原样还回去。
   */
  var pulledSib = null;

  function releaseNeighbor() {
    if (pulledSib) {
      try { pulledSib.style.marginLeft = ''; } catch (e) { /* 忽略 */ }
      pulledSib = null;
    }
    if (bar && bar.style.marginRight) bar.style.marginRight = '';
  }

  function pullNeighbor(shell) {
    if (!bar || !shell) return;
    var sr, br;
    try { sr = shell.getBoundingClientRect(); br = bar.getBoundingClientRect(); } catch (e) { return; }
    var gap = br.left - sr.right;
    if (gap <= 40) { releaseNeighbor(); return; }           // auto 已经生效，别多事
    var sib = bar.nextElementSibling;
    if (!sib) return;
    if (pulledSib === sib) return;                       // 已经拉过，别每拍刷诊断
    if (pulledSib && pulledSib !== sib) releaseNeighbor();
    bar.style.marginRight = '0';
    try { sib.style.marginLeft = 'auto'; } catch (e) { return; }
    pulledSib = sib;
    noteDiag('搜索条被撑开 ' + Math.round(gap) + 'px｜已改推下一个兄弟', '已贴紧');
  }

  function placeInline() {
    if (!bar || !anchorEl || !anchorEl.isConnected) return false;
    var shell = shellOf(anchorEl);
    if (!shell || !shell.parentElement) return false;
    if (inlineOk(anchorEl, shell)) { pullNeighbor(shell); return true; }   // 已就位，只顺手拉紧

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
        pullNeighbor(shell);               // 被 space-between 撑开就再拉紧一次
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
   * 那对滚动圆钮是另一个脚本（wx-scroll）挂 body 的 fixed 元素，容器
   * `#dyb-wx-scroll` 里两个按钮本体 `.dyc-wx-sb[data-dir="down"]`。
   * 圆态与展开态都用 translate(-50%,-50%)，中心点不变、只改宽高。
   * 滚钮本身是 fixed、不随页面滚，所以这里量它的位置不会产生残影；
   * 滚钮没了（用户关掉滚动开关）就退回底部居中。
   */
  function rollRect() {
    /* 先找「下滑到底」那颗按钮本体（wx-scroll 的 .dyc-wx-sb[data-dir=down]）；
     * 找不到就退回容器本身，再找不到就 null（调用方会退回底部居中）。 */
    var cand = [];
    try { cand = cand.concat(Array.prototype.slice.call(deepQueryAll(ROLL_BTN_SEL))); } catch (e0) { cand = []; }
    if (!cand.length) {
      try { cand = Array.prototype.slice.call(deepQueryAll(ROLL_SEL)); } catch (e1) { cand = []; }
    }
    for (var i = 0; i < cand.length; i++) {
      var w = cand[i];
      if (!w || isOwn(w)) continue;
      var r;
      try { r = w.getBoundingClientRect(); } catch (e2) { continue; }
      if (!r || !r.width || !r.height) continue;
      return r;
    }
    return null;
  }

  function syncFabPos() {
    if (!fab && !pill) return false;
    var vw = window.innerWidth || 0;
    var vh = window.innerHeight || 0;
    var cx = vw / 2;                   // 横向：视口居中，不贴右边那颗钮
    var cy;
    var r = rollRect();
    if (r) {
      cy = r.top + r.height / 2;       // 纵向：与「下滑到底」同一水平线
    } else {
      cy = vh - 18 - 26.4;
    }
    cy = Math.max(40, Math.min(cy, vh - 40));
    var left = Math.round(cx) + 'px';
    var top = Math.round(cy) + 'px';
    if (fab) { fab.style.left = left; fab.style.top = top; }
    if (pill) { pill.style.left = left; pill.style.top = top; }
    return !!r;
  }

  function openPill() {
    /* 平台二次弹窗正开着：圆钮已让位（display:none），别再弹出来压人 */
    if (fab && fab.classList.contains('dyc-wx-omni-muted')) return;
    ensureBarStyle();
    bindOutside();
    if (!pill) pill = buildPill();
    if (!pill.parentNode) (document.body || document.documentElement).appendChild(pill);
    pill.classList.add('dyc-wx-omni-open');
    stopIdle();                        // 刚展开不算「界外无操作」
    if (fab) fab.style.display = 'none';
    if (pillInput) {
      try { pillInput.value = inputEl ? inputEl.value : pillInput.value; } catch (e) { /* 忽略 */ }
      try {
        pillInput.focus();
        pillInput.select();
      } catch (e2) { /* 忽略 */ }
    }
    syncClearKeys();
  }

  function closePill() {
    stopIdle();
    if (pill) pill.classList.remove('dyc-wx-omni-open');
    if (fab) fab.style.display = 'flex';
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
    try { list = deepQueryAll(MODAL_SEL, true); } catch (e) { return false; }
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

  /* ==========================================================
   * 找搜索框（锚点）：占位文案 → aria/title → 独立占位元素后的输入框
   * ========================================================== */
  function findAnchor() {
    if (anchorInput && anchorInput.isConnected && visible(anchorInput)
      && !inOverlay(anchorInput) && !isOwn(anchorInput)) {
      return { el: anchorInput, via: 'cache' };
    }
    anchorInput = null;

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
      var box = el.parentElement;
      var near = null;
      try { near = box && box.querySelector('input'); } catch (e) { near = null; }
      if (near && visible(near)) {
        anchorInput = near;
        return { el: near, via: 'text-input' };
      }
      return { el: el, via: 'text' };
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
    if (bar && bar.isConnected) { placeInline(); return true; }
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
    /* 浮岛与胶囊一次建好挂上：胶囊默认 opacity:0 + pointer-events:none，
       不占位、不吃点击；计数元素也就一直存在，随时能更新。 */
    if (!pill) pill = buildPill();
    if (!pill.parentNode) (document.body || document.documentElement).appendChild(pill);
    if (!fab) fab = buildFab();
    if (!fab.parentNode) (document.body || document.documentElement).appendChild(fab);
    bindOutside();
    bindMutation();
    syncFabPos();                            // 先站到与滚钮同高、水平居中，别在别处闪一下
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
    releaseNeighbor();        // 把给平台兄弟加的 margin-left 还回去
    if (typingTimer) { clearTimeout(typingTimer); typingTimer = 0; }
    if (mutObs) { try { mutObs.disconnect(); } catch (e) { /* 忽略 */ } mutObs = null; }
    if (bar && bar.parentNode) bar.parentNode.removeChild(bar);
    bar = null; inputEl = null;
    if (pill && pill.parentNode) pill.parentNode.removeChild(pill);
    pill = null; pillInput = null;
    if (fab && fab.parentNode) fab.parentNode.removeChild(fab);
    fab = null; badgeEl = null;
    countEl = null; prevEl = null; nextEl = null;
    btn = null;
    anchorEl = null;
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

    if (bar && !bar.isConnected) { bar = null; inputEl = null; btn = null; }
    if (pill && !pill.isConnected) { pill = null; pillInput = null; countEl = null; }
    if (fab && !fab.isConnected) { fab = null; badgeEl = null; }

    if (!anchorEl || !anchorEl.isConnected) {
      anchorEl = null;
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
      syncFabPos();                          // 滚钮位置偶尔会变（开关滚动按钮 / 缩窗口）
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
