/**
 * 小红书中控台 · 搜索后高亮（2026-12-05 用户令；同日二轮改口径）
 * ============================================================
 * 【需求】用户原话：「小红书帮我做，搜索结果出来，通过搜索跳转到对应商品，
 *          商品会闪烁。这方面展示效果向抖店设计看齐」。
 *   二轮修正（用户实测后，2026-12-05 18:10）：
 *     「做回车键，帮我选择第一个搜索结果。平台会自动定位，不需要滚动定位，
 *      你帮我删掉搜索滚动，成功定位后会闪烁对应商品和涂色关键词」
 *   ⇒ 本版**不再滚动**：平台搜索后自己会把目标商品带到眼前，扩展只做
 *     「闪 + 涂色」两件事；多此一举的滚动反而会和平台的定位打架。
 *
 * 【平台真实行为（用户截图 2026-12-05 18:10）】
 *   在商品列表那枚搜索框里输入后，搜索框下方弹出「符合条件商品（N个）」下拉，
 *   每项显示商品图 + 商品名 + 「商品ID: 6b05672dff3a1c00155e1e2c」；
 *   按回车选中第一项，平台据此定位商品。
 *   ⇒ 所以「第一个搜索结果」= **下拉第一项**，不是列表首卡。
 *     扩展在回车那一刻（下拉还开着）把第一项的商品 ID 读下来，之后按这个 ID
 *     在列表里找卡 —— 即使平台没过滤列表、目标卡排在第 80 位也能精确命中。
 *
 * 【与抖店的差异（都是页面事实逼出来的，不是省略）】
 *   ① 抖店是虚拟列表，必须先全量扫描登记行；小红书 125 张卡全量在 DOM
 *      （结构报告：列表内容高 23813 / 可见 659，未发现虚拟滚动）
 *      ⇒ 直接按 ID 查卡，不需要扫描。
 *   ② 抖店平台搜索会清空列表、扩展必须**拦截**回车自己做搜索；小红书平台
 *      搜索自己会定位 ⇒ 一律放行平台行为，只做视觉增强，绝不改结果集。
 *   ③ 抖店往行内插 .dyc-mk 包裹关键词；小红书卡片由 React 管，插节点会被
 *      下一轮重渲染抹掉（xhs-name-wrap / xhs-locate 的真机教训）⇒ 改用
 *      CSS Custom Highlight API（Chrome 105+），**一个字节的 DOM 都不改**；
 *      Range 随重渲染失效后由观察窗重设，超时自动摘除。
 *   ④ 闪烁用 position:fixed 覆盖层跟随卡片矩形（与 xhs-locate 的 glowOn 同观感），
 *      **不碰卡片样式**：小红书卡片由 React 管，改 position 会被重置。
 *
 * 【兜底链（不许谎报）】
 *   下拉读到 ID → 按 ID 找卡；找不到（平台改了文案/下拉没弹）→ 退「列表首卡」；
 *   列表空 → 报「没有匹配的商品」；下拉有 ID 但列表没有对应卡 → 报「没找到对应
 *   商品」，绝不随便闪一张错的。
 *
 * 【开关】xhsSearchFlash（小红书专用行，默认开）。★ dycReadFlags() 返回 Promise。
 * ============================================================
 */
(function () {
  'use strict';

  // 防重复注入（SPA 路由回切 / 脚本意外重跑）
  if (window.__dycXhsSearchFlashLoaded) return;
  window.__dycXhsSearchFlashLoaded = true;

  var CARD_SEL = '.goods-card';
  var TITLE_SEL = '.goods-card__title-block';

  /* 平台搜索框的 placeholder 片段。与 xhs-locate.js 同口径：不写全等，
   * 平台随时可能再改标点。 */
  var ANCHOR_PH = '请输入商品名称';

  /* 搜索下拉的标题文案（截图 2026-12-05：「符合条件商品（1个）」）。
   * 用文案而不是类名：d-design 的类名带 hash，换版本就漂；
   * 这行标题是平台自己写死的业务文案，反而稳。 */
  var DROP_TITLE = '符合条件商品';
  /* 下拉项里的商品 ID 行：「商品ID: 6b05672dff3a1c00155e1e2c」 */
  var DROP_ID_RE = /商品\s*ID\s*[：:]\s*([A-Za-z0-9][A-Za-z0-9_-]{5,40})/i;

  /* 平台浮层（抽屉 / 弹窗 / 气泡）：里面的同名搜索框不是列表头那一枚。 */
  var OVERLAY_SEL = '.d-drawer,.d-modal,.d-dialog,.d-popover,.d-drawer-mask,'
    + '[class*="d-drawer"],[class*="d-modal"],[class*="d-dialog"],[class*="d-popover"],'
    + '[role="dialog"],[role="drawer"]';

  /* 大浮层（抽屉 / 弹窗）。**搜索下拉本身就是 popover 浮层**，读它时不能
   * 用上面的 OVERLAY_SEL 一并排除 —— 否则「符合条件商品」这行标题永远读不到。 */
  var BIG_OVERLAY_SEL = '.d-drawer,.d-modal,.d-drawer-mask,'
    + '[class*="d-drawer"],[class*="d-modal"],[role="dialog"],[role="drawer"]';

  /* 同词同一次搜索只跑一遍：我们派发的回车、按钮点击、平台的二次触发都可能撞车 */
  var DEDUPE_MS = 1200;
  /* 等平台把定位做完的观察窗。按 ID 找卡通常第一拍就命中；
   * 列表若整体重建，2.6 秒也够它落稳。 */
  var WATCH_MS = 2600;
  var TICK_MS = 120;
  /* 找到卡之后再等一拍，避开平台正在滚动的中间帧 */
  var SETTLE_MS = 80;
  /* 闪烁与涂色同期：3 秒后一起收 */
  var GLOW_MS = 3000;
  var MARK_MS = 3200;
  var MARK_REFRESH_MS = 260;

  var HL_KEY = 'dyc-xhs-search-kw';
  var STYLE_ID = 'dyc-xhs-search-flash-style';
  var GLOW_ID = 'dyc-xhs-search-glow';

  var flags = {};
  var flagsReady = false;

  var lastRaw = '';
  var lastAt = 0;
  var runToken = 0;

  var markCard = null;
  var markKws = [];
  var markTimers = [];

  /* ---------- 页面判定 ---------- */

  function onCtrlPage() {
    try {
      var pat = window.DYC_PAGE_PATTERNS;
      return !!(pat && pat.xhsCtrl && pat.xhsCtrl.test(location.href));
    } catch (e) { return false; }
  }

  function shouldRun() {
    return flagsReady && onCtrlPage() && flags.xhsSearchFlash !== false;
  }

  /* ---------- 小工具 ---------- */

  /** 剥零宽字符 + 折空白（页面字段常被塞零宽字符防抓取） */
  function clean(s) {
    return String(s == null ? '' : s)
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  /**
   * 折成可比较形态：全角→半角、ASCII 大写→小写。
   * ★ 必须**逐字符 1:1 映射**：下面的 Range 用「折后下标」去切「原文本」，
   *   一旦长度变了（比如 toLowerCase 把 İ 拆成两个码元），涂色就会错位。
   */
  function fold(s) {
    var src = String(s == null ? '' : s);
    var out = '';
    for (var i = 0; i < src.length; i++) {
      var c = src.charCodeAt(i);
      if (c >= 0xFF01 && c <= 0xFF5E) out += String.fromCharCode(c - 0xFEE0);
      else if (c === 0x3000) out += ' ';
      else if (c >= 65 && c <= 90) out += String.fromCharCode(c + 32);
      else out += src.charAt(i);
    }
    return out;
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

  function inBigOverlay(el) {
    if (!el || el.nodeType !== 1 || !el.closest) return false;
    try { return !!el.closest(BIG_OVERLAY_SEL); } catch (e) { return false; }
  }

  function say(message, type, opts) {
    try {
      if (typeof setStatus === 'function') {
        setStatus(message, type, Object.assign({ source: '搜索定位' }, opts || {}));
      }
    } catch (e) { /* 状态条不可用不影响高亮本身 */ }
  }

  function noteDiag(detail, result) {
    try {
      var d = window.__dycDiag;
      if (d && typeof d.note === 'function') d.note('搜索定位', detail, result);
    } catch (e) { /* 诊断失败不许影响功能 */ }
  }

  /* ---------- 平台搜索框 ---------- */

  /**
   * 找平台那枚搜索输入框 —— 三路逐级放宽，与 xhs-locate.js 同一套判据。
   * ① placeholder 含关键词；② aria-label / title 含关键词；
   * ③ 占位文案本身是个元素（div 画占位、input 不带 placeholder）。
   * 三路都排除浮层内的同名框（「添加商品」抽屉里也有一枚）。
   */
  function findInput() {
    var i, el;

    var ins;
    try { ins = document.querySelectorAll('input[placeholder]'); } catch (e) { ins = []; }
    for (i = 0; i < ins.length; i++) {
      el = ins[i];
      if ((el.getAttribute('placeholder') || '').indexOf(ANCHOR_PH) === -1) continue;
      if (!visible(el) || inOverlay(el)) continue;
      return el;
    }

    var all;
    try { all = document.querySelectorAll('input'); } catch (e2) { all = []; }
    for (i = 0; i < all.length; i++) {
      el = all[i];
      var lab = (el.getAttribute('aria-label') || '') + '|' + (el.getAttribute('title') || '');
      if (lab.indexOf(ANCHOR_PH) === -1) continue;
      if (!visible(el) || inOverlay(el)) continue;
      return el;
    }

    var nodes;
    try { nodes = document.querySelectorAll('div,span,p,label'); } catch (e3) { nodes = []; }
    for (i = 0; i < nodes.length; i++) {
      el = nodes[i];
      if (el.children && el.children.length > 0) continue;
      if (clean(el.textContent).indexOf(ANCHOR_PH) !== 0) continue;
      if (!visible(el) || inOverlay(el)) continue;
      return el;
    }

    return null;
  }

  /**
   * 搜索框外壳（用于判断「点的这个按钮是不是搜索」）。
   * 优先复用序号定位暴露的接口 —— 同一枚框、同一套上溯规则，不另写一份。
   */
  function findSearchBox() {
    try {
      if (typeof window.dycFindXhsSearchBox === 'function') {
        var b = window.dycFindXhsSearchBox();
        if (b && b.isConnected && b.querySelector('input')) return b;
      }
    } catch (e) { /* 退回本地实现 */ }
    var inp = findInput();
    if (!inp) return null;
    try {
      return inp.closest('.d-input-wrapper') || inp.parentElement || inp;
    } catch (e2) { return inp; }
  }

  function isPlatformSearchInput(el) {
    if (!el || el.tagName !== 'INPUT') return false;
    var t = (el.getAttribute('placeholder') || '')
      + (el.getAttribute('aria-label') || '')
      + (el.getAttribute('title') || '');
    if (t.indexOf(ANCHOR_PH) === -1) return false;
    return !inOverlay(el);
  }

  /* ---------- 搜索下拉：第一个结果 ---------- */

  /**
   * 读搜索下拉里**第一个结果**的商品 ID。
   *
   * 为什么必须在这一刻读：用户按回车后平台会收起下拉，再想读就没机会了。
   * 判据用两段平台文案（标题「符合条件商品」+ 字段「商品ID:」），不认 hash 类名。
   *
   * @returns {string} 商品 ID；下拉没开 / 文案变了 / 没读到 → ''
   */
  function readDropdownFirstId() {
    var nodes;
    try { nodes = document.querySelectorAll('div,span,p'); } catch (e) { return ''; }

    var head = null;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (el.children && el.children.length > 0) continue;
      if (clean(el.textContent).indexOf(DROP_TITLE) !== 0) continue;
      if (!visible(el) || inBigOverlay(el)) continue;
      head = el;
      break;
    }
    if (!head) return '';

    /* 从标题上溯到下拉面板：面板宽度明显大于标题那一行字（标题约 100~160px，
     * 面板与搜索框同宽、≥ 240px）。最多上溯 5 层，撞到 body 就收手。 */
    var box = head.parentElement;
    for (var k = 0; k < 5 && box && box !== document.body; k++) {
      var w = 0;
      try { w = box.getBoundingClientRect().width; } catch (e2) { w = 0; }
      if (w >= 240) break;
      box = box.parentElement;
    }
    if (!box || box === document.body) return '';

    /* 面板里第一个「商品ID: xxx」叶子 = 第一项的 ID（DOM 顺序即结果顺序） */
    var leaves;
    try { leaves = box.querySelectorAll('*'); } catch (e3) { return ''; }
    for (var j = 0; j < leaves.length; j++) {
      var n = leaves[j];
      if (n.children && n.children.length > 0) continue;
      var t = clean(n.textContent);
      if (!t) continue;
      var m = t.match(DROP_ID_RE);
      if (m) return m[1];
    }
    return '';
  }

  /* ---------- 卡片与商品 ID ---------- */

  function cards() {
    var out;
    try { out = document.querySelectorAll(CARD_SEL); } catch (e) { return []; }
    return Array.prototype.slice.call(out);
  }

  /** 名称元素：优先 --color-text-title 那个 span（结构报告：文本 39 字） */
  function titleElOf(card) {
    var el = null;
    try { el = card.querySelector(TITLE_SEL + ' span[class*="--color-text-title"]'); } catch (e) { el = null; }
    if (!el) { try { el = card.querySelector(TITLE_SEL + ' span'); } catch (e2) { el = null; } }
    if (!el) { try { el = card.querySelector(TITLE_SEL); } catch (e3) { el = null; } }
    return el;
  }

  function nameOf(card) {
    var el = titleElOf(card);
    return el ? clean(el.textContent).slice(0, 24) : '';
  }

  /**
   * 一张卡的商品 ID。
   * 复用 xhs-copy-code.js 暴露的 window.__DYC_XHS_READ_ID__（五源取值：
   * 标签文本 / 整行文本 / href / data-* / 纯 hex），口径与「复制商品 ID」按钮
   * 完全一致 —— 两边各写一份必然漂移。
   */
  function goodsIdOf(card) {
    try {
      if (typeof window.__DYC_XHS_READ_ID__ === 'function') {
        var r = window.__DYC_XHS_READ_ID__(card);
        if (r && r.id) return r.id;
      }
    } catch (e) { /* 退回本地简版 */ }

    var sub = null;
    try { sub = card.querySelector('.goods-card__subtitle-row'); } catch (e2) { sub = null; }
    if (!sub) return '';
    var t = clean(sub.textContent);
    var m = t.match(DROP_ID_RE) || t.match(/([0-9a-f]{16,32})/i);
    return m ? m[1] : '';
  }

  function findById(id) {
    if (!id) return null;
    var want = fold(id);
    var list = cards();
    for (var i = 0; i < list.length; i++) {
      var got = goodsIdOf(list[i]);
      if (got && fold(got) === want) return list[i];
    }
    return null;
  }

  /** 列表签名：卡片数 + 首末卡名称。变了说明平台过滤/重排已落地 */
  function signature() {
    var list = cards();
    if (!list.length) return '0';
    return list.length + '|' + nameOf(list[0]) + '|' + nameOf(list[list.length - 1]);
  }

  /* ---------- 关键词涂色（CSS Custom Highlight，不改 DOM） ---------- */

  function supportsHighlight() {
    try {
      return !!(window.CSS && CSS.highlights && typeof window.Highlight === 'function');
    } catch (e) { return false; }
  }

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = [
      '::highlight(' + HL_KEY + ') { background-color: #ffe58f; color: #1f2329; }',
      /* 闪烁覆盖层：与 xhs-locate.js 的 dyc-xhs-breathe 同一参数，1 秒一次共 3 次 */
      '@keyframes dyc-xhs-sf-breathe {',
      '  0%, 100% { opacity: .15; }',
      '  50% { opacity: 1; }',
      '}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }

  /**
   * 把关键词在名称元素里涂黄底。
   *
   * 用 CSS Custom Highlight API 而不是抖店那套「插 .dyc-mk 包裹」：
   *   小红书名称节点由 React 管，改 innerHTML 会让 React 的 diff 对不上，
   *   轻则下一拍被整个冲掉，重则报 removeChild 错误（xhs-name-wrap 的教训）。
   *   Highlight 只加一条 Range 到 CSS.highlights，DOM 树零改动。
   *
   * @returns {boolean} 是否真的涂上了（供诊断区分「没命中」与「内核不支持」）
   */
  function paint(card, kws) {
    if (!supportsHighlight()) return false;
    var el = titleElOf(card);
    if (!el) return false;

    var ranges = [];
    var walker;
    try {
      walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, null);
    } catch (e) { return false; }

    var n;
    while ((n = walker.nextNode())) {
      var text = n.nodeValue || '';
      if (!text) continue;
      var low = fold(text);
      for (var i = 0; i < kws.length; i++) {
        var kw = fold(kws[i]);
        if (!kw) continue;
        var from = 0;
        var idx = low.indexOf(kw, from);
        while (idx !== -1) {
          try {
            var r = document.createRange();
            r.setStart(n, idx);
            r.setEnd(n, idx + kw.length);
            ranges.push(r);
          } catch (e2) { /* 单个 Range 失败不影响其余 */ }
          from = idx + kw.length;
          idx = low.indexOf(kw, from);
        }
      }
    }

    if (!ranges.length) return false;
    try {
      var hl = new Highlight();
      for (var j = 0; j < ranges.length; j++) hl.add(ranges[j]);
      CSS.highlights.set(HL_KEY, hl);
      return true;
    } catch (e3) { return false; }
  }

  function clearMarkTimers() {
    for (var i = 0; i < markTimers.length; i++) {
      try { clearTimeout(markTimers[i]); } catch (e) { /* 忽略 */ }
    }
    markTimers = [];
  }

  function clearMark() {
    clearMarkTimers();
    markCard = null;
    markKws = [];
    try { if (window.CSS && CSS.highlights) CSS.highlights.delete(HL_KEY); } catch (e) { /* 忽略 */ }
  }

  /**
   * 观察窗内反复重设高亮：React 重渲染会替换文本节点，旧的 Range 随之失效
   * （抖店同样用 1.5 秒观察窗反复补标，只是手段不同）。
   */
  function scheduleRepaint() {
    clearMarkTimers();
    var until = Date.now() + MARK_MS;

    (function again() {
      if (!markCard || !markCard.isConnected || !markKws.length) return;
      if (Date.now() > until) {
        try { if (window.CSS && CSS.highlights) CSS.highlights.delete(HL_KEY); } catch (e) { /* 忽略 */ }
        return;
      }
      paint(markCard, markKws);
      markTimers.push(setTimeout(again, MARK_REFRESH_MS));
    })();

    markTimers.push(setTimeout(function () {
      try { if (window.CSS && CSS.highlights) CSS.highlights.delete(HL_KEY); } catch (e) { /* 忽略 */ }
    }, MARK_MS + 40));
  }

  /* ---------- 闪烁（不滚动） ---------- */

  /**
   * 点亮一张卡：position:fixed 覆盖层跟随卡片矩形 3 秒。
   *
   * 【为什么不碰卡片本身】
   *   抖音是往行里 appendChild 再临时改 position:relative；小红书卡片由 React 管，
   *   改 position / 插节点都会被下一轮重渲染抹掉或重置（xhs-name-wrap 的真机教训）。
   *   fixed 覆盖层挂在 body 上、每帧读一次卡片矩形写一次坐标，平台侧零改动。
   *
   * 【为什么这里不再滚动】
   *   平台搜索回车后自己会把目标商品带到眼前（用户 2026-12-05 18:10 定），
   *   扩展再滚一次会与平台的定位打架、把用户看好的位置挪走。
   */
  function glow(card) {
    var old = document.getElementById(GLOW_ID);
    if (old && old.parentNode) old.parentNode.removeChild(old);
    if (!card) return;

    ensureStyle();

    var g = document.createElement('div');
    g.id = GLOW_ID;
    g.setAttribute('data-dyc-skip', '1');
    g.style.position = 'fixed';
    g.style.pointerEvents = 'none';
    g.style.zIndex = '2147482000';
    g.style.background = 'rgba(255,160,60,.22)';
    g.style.boxShadow = '0 0 0 2px rgba(255,150,40,.55) inset';
    g.style.animation = 'dyc-xhs-sf-breathe 1s ease-in-out 3';
    try {
      var br = getComputedStyle(card).borderRadius;
      g.style.borderRadius = (br && br !== '0px') ? br : '8px';
    } catch (e) { g.style.borderRadius = '8px'; }

    document.body.appendChild(g);

    var until = Date.now() + GLOW_MS;
    (function loop() {
      if (!g.isConnected || !card.isConnected || Date.now() > until) {
        if (g.parentNode) g.parentNode.removeChild(g);
        return;
      }
      var r = card.getBoundingClientRect();
      g.style.left = r.left + 'px';
      g.style.top = r.top + 'px';
      g.style.width = r.width + 'px';
      g.style.height = r.height + 'px';
      requestAnimationFrame(loop);
    })();
  }

  /* ---------- 主流程 ---------- */

  /**
   * 定位结果播报 + 闪 + 涂色。
   *
   * @param {string} raw      搜索词（涂色与播报用）
   * @param {string[]} kws    拆分后的关键词
   * @param {Element|null} card  已经确定的卡片（观察窗里按 ID 找到的）
   * @param {string} targetId 下拉第一项的商品 ID（'' = 没读到）
   */
  function locate(raw, kws, card, targetId) {
    var list = cards();
    var n = list.length;

    if (!n) {
      noteDiag('关键词「' + raw + '」｜卡片 0 张', '无结果');
      say('没有匹配的商品', 'warning', { source: '搜索定位', count: '0 条', keepHistory: false });
      return;
    }

    var hit = card;
    if (!hit && targetId) {
      /* 下拉给了 ID 却没找到卡：宁可说没找到，也不随便闪一张错的 */
      noteDiag('关键词「' + raw + '」｜ID ' + targetId + '｜卡片 ' + n + ' 张', '未找到对应卡');
      say('没找到对应商品', 'warning', {
        source: '搜索定位',
        count: '0/' + n,
        full: '搜索下拉里读到商品 ID，但列表里没有对应的卡（列表可能还没刷新，或平台改了卡片结构）。稍等再搜一次。',
        keepHistory: false
      });
      return;
    }
    if (!hit) hit = list[0];   // 兜底：第一个搜索结果（列表首卡）

    var name = nameOf(hit);
    var pos = list.indexOf(hit) + 1;
    var count = (pos > 0 ? pos : 1) + '/' + n;

    ensureStyle();
    markCard = hit;
    markKws = kws.slice();
    paint(hit, markKws);
    scheduleRepaint();
    glow(hit);

    noteDiag('关键词「' + raw + '」｜卡片 ' + n + ' 张'
      + (targetId ? '｜ID 命中' : '｜取首卡'), name || '已定位');
    say(name || raw, 'success', {
      source: '搜索定位',
      count: count,
      standalone: true
    });
  }

  /**
   * 一次搜索的入口。
   *
   * @param {string} raw      搜索词
   * @param {string} targetId 回车那一刻从下拉第一项读到的商品 ID（可能为 ''）
   *
   * 有 ID：按 ID 轮询找卡，找到即闪（通常第一拍就中）。
   * 无 ID：等列表签名变化后取首卡；到点没变也取一次（平台可能只是滚动没过滤）。
   */
  function run(raw, targetId) {
    raw = clean(raw);
    if (!raw) return;

    var now = Date.now();
    if (raw === lastRaw && now - lastAt < DEDUPE_MS) return;
    lastRaw = raw;
    lastAt = now;

    var kws = raw.split(/[\s\u3000]+/).filter(Boolean);
    if (!kws.length) return;

    var token = ++runToken;
    var before = signature();
    var started = Date.now();
    var done = false;

    function finish(card) {
      if (done) return;
      done = true;
      if (token !== runToken) return;   // 有更新的搜索，放弃这一轮
      locate(raw, kws, card, targetId);
    }

    (function tick() {
      if (token !== runToken || done) return;

      if (targetId) {
        var hit = findById(targetId);
        if (hit) { setTimeout(function () { finish(hit); }, SETTLE_MS); return; }
      } else if (signature() !== before) {
        setTimeout(function () { finish(cards()[0] || null); }, SETTLE_MS * 2);
        return;
      }

      if (Date.now() - started >= WATCH_MS) { finish(null); return; }
      setTimeout(tick, TICK_MS);
    })();
  }

  /* ---------- 触发点 ---------- */

  /* ① 平台搜索框回车。
   *    capture 阶段先读下拉第一项的 ID —— 平台的 React 会在冒泡阶段收起下拉，
   *    慢一步就读不到了。**不 preventDefault**：定位是平台的事，我们只做视觉增强。 */
  document.addEventListener('keydown', function (e) {
    if (!shouldRun()) return;
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    if (!isPlatformSearchInput(e.target)) return;
    var v = (e.target.value || '').trim();
    if (!v) return;   // 空词 = 平台清空筛选，不闪

    var firstId = readDropdownFirstId();
    run(v, firstId);
  }, true);

  /* ② 点搜索框里的按钮（放大镜 / 「搜索」）。平台可能把按钮画成 icon，
   *    所以判据是「点在搜索框外壳内、且不是输入框本身」，不看按钮文案。 */
  document.addEventListener('click', function (e) {
    if (!shouldRun()) return;
    var t = e.target;
    if (!t || !t.closest) return;
    if (t.tagName === 'INPUT') return;
    var box = findSearchBox();
    if (!box || !box.contains(t)) return;
    var inp = box.querySelector('input');
    if (!inp) return;
    var v = (inp.value || '').trim();
    if (!v) return;
    var firstId = readDropdownFirstId();
    setTimeout(function () { run(v, firstId); }, 0);
  }, true);

  /* ③ 平台把搜索框换成新节点（React 重渲染）后，回车照样能命中 ——
   *    上面两条判据都是**现取现判**，不缓存元素引用，无需重新绑定。 */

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

  /* 页面切换时把上一页残留的高亮摘掉（SPA 回切不会重载脚本） */
  window.addEventListener('dyc:pagechange', function () {
    if (!shouldRun()) clearMark();
  });
})();
