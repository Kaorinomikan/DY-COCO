/**
 * 小红书中控台 · 搜索后高亮（2026-12-05 建；2026-12-06 三轮定稿）
 * ============================================================
 * 【现行口径】平台搜索框输入后弹出「符合条件商品（N 个）」下拉，三条路都通向
 *   「商品跳到眼前 → 卡片闪 3 秒 + 名称里的关键词涂黄底」：
 *   ① 鼠标点下拉里的某一项 → **外框收底 + 列表把那卡居中**（见下「点选收底」），
 *      到位后闪；
 *   ② 按回车 → 目标 = 下拉**第一项**。平台自己会跳就等它；等满 JUMP_WAIT_MS
 *      还没动（位置稳定且不在可视区）→ 扩展**直接跳转**：对那张卡
 *      scrollIntoView 居中，到位后闪。回车**不动外框**（2026-12-05 口径保持）。
 *   ③ 点搜索框里的按钮 → 同回车（过滤看结果，不动外框）。
 *   全程**不派发合成点击、不调平台私有方法** —— 模拟点击出的 bug 多，不要。
 *
 * 【点选收底（2026-12-07 用户令）】
 *   用户原话：「小红书搜索框，在点击结果之后，会自动拉到底部，融合进目前的搜索
 *   结果的闪烁功能，闪烁 + 外框滚动到底部」。即：**点下拉结果**这一路，先像
 *   「下滑到底」那样把外框（.control-container）收到购物车底部，再把那张卡在
 *   列表里滚到眼前，然后才闪。滚动数学直接复用序号定位的
 *   `window.dycXhsScrollToCard`（与 reveal 同一份：外框恒底部、列表居中、
 *   平台回写校验重扫），本文件不另写一份，避免两处漂移。
 *   ★ 只对点选生效：回车 / 点搜索按钮仍不动外框（2026-12-05「搜索不收底」
 *     那段口径对这两路继续有效，只有「点选结果」被本次要求覆盖）。
 *
 * 【时序】
 *   触发（capture 阶段先把商品 ID 读下来 —— 平台在冒泡阶段就收起下拉）
 *   → 按 ID 找卡（125 张卡全量在 DOM，第一拍即中）
 *   → 等到位：卡片进入可视区且位置稳定 → 闪；
 *      不在可视区、位置稳定、已等满 JUMP_WAIT_MS → 直接跳转，到位再闪；
 *      位置一直在变 = 平台正在滚 → 只等不插手，上限 ARRIVE_MAX_MS。
 *
 * 【搜索框怎么认（2026-12-06 真机诊断）】
 *   诊断报告「序号定位 … 锚点 text」= 平台搜索框的占位文案是独立元素画的，
 *   input 自己不带 placeholder / aria-label。只认属性的判据在这页必然落空，
 *   输入后占位元素一隐藏更是三条路全断。所以两路并用：
 *     属性路（原三条）照旧先试；落空走几何路 ——
 *     「下拉面板正上方、与面板横向重叠的那个可见 input」就是搜索框。
 *
 * 【与抖店的差异（都是页面事实逼出来的）】
 *   ① 抖店是虚拟列表，必须先扫描登记行；小红书卡片全量在 DOM ⇒ 直接按 ID 查卡。
 *   ② 一律放行平台行为，只做视觉增强，不改结果集、不调序号定位的滚动入口
 *      （那个入口会动外框）。
 *   ③ 涂色用 CSS Custom Highlight API（Chrome 105+），一个字节的 DOM 都不改。
 *   ④ 闪烁是 fixed 覆盖层跟随卡片的**可见部分**，不碰卡片样式。
 *
 * 【兜底链（不许谎报）】
 *   下拉读到 ID → 按 ID 找卡；有 ID 没卡 → 「没找到对应商品」；列表空 →
 *   「没有匹配的商品」；没读到 ID → 等列表变化取首卡，到点没变 → 「没读到搜索结果」；
 *   到点还没滚到眼前 → 明说，不闪、不报成功。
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

  /* 平台搜索框的 placeholder 片段。与 xhs-locate.js 同口径：不写全等。 */
  var ANCHOR_PH = '请输入商品名称';

  /* 搜索下拉的标题文案：「符合条件商品（1个）」。用文案不用类名：
   * d-design 的类名带 hash，换版本就漂；这行是平台写死的业务文案。 */
  var DROP_TITLE = '符合条件商品';
  /* 下拉项里的商品 ID：「商品ID: 6b05…」—— 标签和值画在同一处 / 拆成两个文本节点都认 */
  var DROP_ID_RE = /商品\s*ID\s*[：:]\s*([A-Za-z0-9][A-Za-z0-9_-]{5,40})/i;
  var DROP_ID_LABEL_RE = /商品\s*ID\s*[：:]?\s*$/i;
  var BARE_ID_RE = /^([A-Za-z0-9][A-Za-z0-9_-]{7,40})$/;

  /* 平台浮层（抽屉 / 弹窗 / 气泡）：里面的同名搜索框不是列表头那一枚。 */
  var OVERLAY_SEL = '.d-drawer,.d-modal,.d-dialog,.d-popover,.d-drawer-mask,'
    + '[class*="d-drawer"],[class*="d-modal"],[class*="d-dialog"],[class*="d-popover"],'
    + '[role="dialog"],[role="drawer"]';

  /* 大浮层（抽屉 / 弹窗）。**搜索下拉本身就是 popover**，读它时不能一并排除。 */
  var BIG_OVERLAY_SEL = '.d-drawer,.d-modal,.d-drawer-mask,'
    + '[class*="d-drawer"],[class*="d-modal"],[role="dialog"],[role="drawer"]';

  /* 会裁剪卡片滚动区的 overflow 取值 */
  var CLIP_Y_RE = /^(auto|scroll|overlay)$/;
  var CLIP_X_RE = /^(auto|scroll|overlay|hidden|clip)$/;

  /* 同一次搜索只跑一遍：回车、点选、平台的二次触发都可能撞车 */
  var DEDUPE_MS = 1200;
  /* 按商品 ID 找卡的观察窗（列表若整体重建，2.6 秒够它落稳） */
  var WATCH_MS = 2600;
  var TICK_MS = 120;
  /* 触发后先给平台这么多时间自己滚；位置稳定却还没到眼前 → 扩展直接跳转 */
  var JUMP_WAIT_MS = 360;
  /* 等到位的总上限：平台一直在滚也只等这么久 */
  var ARRIVE_MAX_MS = 1800;
  /* 在下拉项上按下后、等 click 事件的上限（平台若在按下时就收起下拉，不会有 click） */
  var PICK_MS = 700;
  /* 卡片至少露出这么多像素才算「到了眼前」 */
  var MIN_SEEN_PX = 80;
  /* 闪烁与涂色同期：3 秒后一起收 */
  var GLOW_MS = 3000;
  var MARK_MS = 3200;
  var MARK_REFRESH_MS = 260;

  var HL_KEY = 'dyc-xhs-search-kw';
  var STYLE_ID = 'dyc-xhs-search-flash-style';
  var GLOW_ID = 'dyc-xhs-search-glow';

  var flags = {};
  var flagsReady = false;

  var lastKey = '';
  var lastAt = 0;
  var runToken = 0;
  var pendingPick = null;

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
   *   长度一变涂色就错位。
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

  function ours(el) {
    return !!(el && el.nodeType === 1 && el.closest && el.closest('[data-dyc-skip]'));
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

  /** 定时器 / 帧回调的统一收尾：出错要报人话，不许静默断在半路 */
  function guard(label, fn) {
    return function () {
      try {
        return fn.apply(this, arguments);
      } catch (e) {
        noteDiag(label + '｜' + (e && e.message), '出错');
        say('搜索高亮出错', 'error', {
          source: '搜索定位',
          full: String((e && e.message) || e),
          keepHistory: false
        });
      }
    };
  }

  /* ---------- 平台搜索框 ---------- */

  /**
   * 找平台那枚搜索输入框 —— 三路逐级放宽，与 xhs-locate.js 同一套判据。
   * ① placeholder 含关键词；② aria-label / title 含关键词；
   * ③ 占位文案本身是个元素。三路都排除浮层内的同名框。
   * 输入后占位元素会隐藏，这时三条路都可能落空 —— 调用方要有几何路兜底。
   */
  function findInput() {
    var i, el;

    var ins;
    try { ins = document.querySelectorAll('input[placeholder]'); } catch (e) { ins = []; }
    for (i = 0; i < ins.length; i++) {
      el = ins[i];
      if ((el.getAttribute('placeholder') || '').indexOf(ANCHOR_PH) === -1) continue;
      if (!visible(el) || inOverlay(el) || ours(el)) continue;
      return el;
    }

    var all;
    try { all = document.querySelectorAll('input'); } catch (e2) { all = []; }
    for (i = 0; i < all.length; i++) {
      el = all[i];
      var lab = (el.getAttribute('aria-label') || '') + '|' + (el.getAttribute('title') || '');
      if (lab.indexOf(ANCHOR_PH) === -1) continue;
      if (!visible(el) || inOverlay(el) || ours(el)) continue;
      return el;
    }

    var nodes;
    try { nodes = document.querySelectorAll('div,span,p,label'); } catch (e3) { nodes = []; }
    for (i = 0; i < nodes.length; i++) {
      el = nodes[i];
      if (el.children && el.children.length > 0) continue;
      if (ours(el)) continue;
      if (clean(el.textContent).indexOf(ANCHOR_PH) !== 0) continue;
      if (!visible(el) || inOverlay(el)) continue;
      return el;
    }

    return null;
  }

  /**
   * 搜索框外壳（用于判断「点的这个按钮是不是搜索」）。
   * 优先复用序号定位暴露的接口 —— 同一枚框、同一套上溯规则。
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
    if (inp.tagName !== 'INPUT') return null;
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

  /* ---------- 搜索下拉 ---------- */

  function textWalker(root) {
    try { return document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null); }
    catch (e) { return null; }
  }

  /**
   * root 子树里的商品 ID，按 DOM 顺序。
   * 「商品ID:」和值画在同一个文本节点、或拆成两个相邻文本节点，两样都认。
   * 走文本节点而不是读容器 textContent：列表一张卡的文本就上千字，逐个读太贵。
   */
  function idsIn(root) {
    var out = [];
    var walker = textWalker(root);
    if (!walker) return out;
    var pending = false;
    var n, t, m;
    while ((n = walker.nextNode())) {
      if (ours(n.parentElement)) continue;
      t = clean(n.nodeValue);
      if (!t) continue;
      m = t.match(DROP_ID_RE);
      if (m) { out.push(m[1]); pending = false; continue; }
      if (pending) {
        m = t.match(BARE_ID_RE);
        if (m) { out.push(m[1]); pending = false; continue; }
      }
      pending = DROP_ID_LABEL_RE.test(t);
    }
    return out;
  }

  /**
   * 搜索下拉面板 = 标题「符合条件商品」的最近一层「里面含有商品 ID」的祖先。
   * 只认文案不认类名；面板找到即说明下拉开着。
   */
  function findDropdown() {
    if (!document.body) return null;
    var walker = textWalker(document.body);
    if (!walker) return null;

    var head = null;
    var n, raw, t, pe;
    while ((n = walker.nextNode())) {
      raw = n.nodeValue || '';
      /* 先用 indexOf 粗筛再清洗：整页文本节点上万个，正则只跑在候选上 */
      if (!raw || raw.indexOf('符') === -1) continue;
      t = clean(raw);
      if (!t || t.indexOf(DROP_TITLE) !== 0 || t.length > 40) continue;
      pe = n.parentElement;
      if (!pe || ours(pe) || !visible(pe) || inBigOverlay(pe)) continue;
      head = pe;
      break;
    }
    if (!head) return null;

    var box = head.parentElement;
    for (var k = 0; k < 8 && box && box !== document.body; k++) {
      if (idsIn(box).length) return box;
      box = box.parentElement;
    }
    return null;
  }

  function firstIdIn(panel) {
    return panel ? (idsIn(panel)[0] || '') : '';
  }

  /**
   * 点中的那一项：从点中的节点往上找，第一层「恰好含一个商品 ID」的祖先就是它。
   * 往上碰到含多个 ID 的层（标题行、面板本身）= 点的不是某一项，返回 null。
   */
  function dropItemOf(panel, target) {
    if (!panel || !target) return null;
    try { if (!panel.contains(target)) return null; } catch (e) { return null; }
    for (var node = target; node && node !== panel; node = node.parentNode) {
      if (node.nodeType !== 1) continue;
      var got = idsIn(node);
      if (got.length === 1) return { id: got[0], item: node };
      if (got.length > 1) return null;
    }
    return null;
  }

  /**
   * 下拉面板正上方、与面板横向重叠的那个可见 input = 触发这次搜索的输入框。
   * 不看 placeholder —— 真机上这枚 input 不带占位属性（见文件头）。
   */
  function inputAbovePanel(panel) {
    var pr;
    try { pr = panel.getBoundingClientRect(); } catch (e) { return null; }
    if (!pr.width || !pr.height) return null;

    var ins;
    try { ins = document.querySelectorAll('input'); } catch (e2) { return null; }
    var best = null;
    var bestGap = Infinity;
    for (var i = 0; i < ins.length; i++) {
      var el = ins[i];
      if (!visible(el) || inBigOverlay(el) || ours(el)) continue;
      var r = el.getBoundingClientRect();
      var overlap = Math.min(r.right, pr.right) - Math.max(r.left, pr.left);
      if (overlap < Math.min(r.width, pr.width) * 0.5) continue;
      var gap = pr.top - r.bottom;
      if (gap < -4 || gap > 48) continue;
      if (gap < bestGap) { bestGap = gap; best = el; }
    }
    return best;
  }

  /** 搜索框里当前的词（涂色与播报用）；读不到就当空 */
  function searchValue(panel) {
    var inp = panel ? inputAbovePanel(panel) : null;
    if (!inp) {
      var a = document.activeElement;
      if (a && a.tagName === 'INPUT' && !inOverlay(a) && !ours(a)) inp = a;
    }
    if (!inp) {
      var f = findInput();
      if (f && f.tagName === 'INPUT') inp = f;
    }
    return inp ? clean(inp.value) : '';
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
   * 一张卡的商品 ID。复用 xhs-copy-code.js 暴露的 window.__DYC_XHS_READ_ID__，
   * 口径与「复制商品 ID」按钮完全一致 —— 两边各写一份必然漂移。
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

  /* ---------- 可见范围：卡片露出多少 ---------- */

  /**
   * 会裁剪卡片的祖先，记一次：闪烁期间每帧只量矩形，不重复问样式。
   * 结构报告：商品列表 goods-card-list 与外层 control-container 都是 overflowY:scroll。
   */
  function clipParents(card) {
    var out = [];
    for (var p = card.parentElement; p && p !== document.body && p.nodeType === 1; p = p.parentElement) {
      var cs;
      try { cs = getComputedStyle(p); } catch (e) { continue; }
      out.push({ el: p, y: CLIP_Y_RE.test(cs.overflowY), x: CLIP_X_RE.test(cs.overflowX) });
    }
    return out;
  }

  /**
   * 卡片的可见矩形（视口 ∩ 各滚动祖先）；整张都被裁掉 → null。
   * 返回值多带一个 card：卡片自己的完整矩形，供「露出了多少」判断。
   */
  function seenRect(card, parents) {
    var r;
    try { r = card.getBoundingClientRect(); } catch (e) { return null; }
    if (!r.width || !r.height) return null;

    var left = 0, top = 0;
    var right = window.innerWidth || 0;
    var bottom = window.innerHeight || 0;
    var list = parents || clipParents(card);
    for (var i = 0; i < list.length; i++) {
      var pr;
      try { pr = list[i].el.getBoundingClientRect(); } catch (e2) { continue; }
      if (list[i].y) { top = Math.max(top, pr.top); bottom = Math.min(bottom, pr.bottom); }
      if (list[i].x) { left = Math.max(left, pr.left); right = Math.min(right, pr.right); }
    }

    var l = Math.max(r.left, left);
    var t = Math.max(r.top, top);
    var rr = Math.min(r.right, right);
    var b = Math.min(r.bottom, bottom);
    if (rr - l <= 0 || b - t <= 0) return null;
    return { left: l, top: t, right: rr, bottom: b, width: rr - l, height: b - t, card: r };
  }

  /** 「到了眼前」= 至少露出 MIN_SEEN_PX 高、一半以上宽 */
  function revealed(card) {
    var s = seenRect(card);
    if (!s) return false;
    return s.height >= Math.min(s.card.height, MIN_SEEN_PX) && s.width >= s.card.width * 0.5;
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
      /* 闪烁覆盖层（2026-12-07 共层方案）：挂进卡片内部、absolute + inset:0，
       * 与卡片同坐标系同合成层，滚动天然同步；父级 overflow 自动裁到可见区。 */
      '#' + GLOW_ID + ' {',
      '  position: absolute; inset: 0; box-sizing: border-box;',
      '  border-radius: 8px;',
      '}',
      /* 呼吸动画：与 xhs-locate.js 的呼吸灯同一参数，1 秒一次共 3 次 */
      '@keyframes dyc-xhs-sf-breathe {',
      '  0%, 100% { opacity: .15; }',
      '  50% { opacity: 1; }',
      '}'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }

  /**
   * 把关键词在名称元素里涂黄底。用 CSS Custom Highlight API 而不是插节点：
   * 小红书名称节点由 React 管，改 DOM 轻则被冲掉、重则报 removeChild。
   * @returns {boolean} 是否真的涂上了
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

  function dropHighlight() {
    try { if (window.CSS && CSS.highlights) CSS.highlights.delete(HL_KEY); } catch (e) { /* 忽略 */ }
  }

  function clearMark() {
    clearMarkTimers();
    markCard = null;
    markKws = [];
    dropHighlight();
  }

  /** 观察窗内反复重设高亮：React 重渲染会替换文本节点，旧的 Range 随之失效 */
  function scheduleRepaint() {
    clearMarkTimers();
    var until = Date.now() + MARK_MS;

    var again = guard('重设高亮', function () {
      if (!markCard || !markCard.isConnected || !markKws.length) return;
      if (Date.now() > until) { dropHighlight(); return; }
      paint(markCard, markKws);
      markTimers.push(setTimeout(again, MARK_REFRESH_MS));
    });
    again();

    markTimers.push(setTimeout(dropHighlight, MARK_MS + 40));
  }

  /* ---------- 闪烁与跳转 ---------- */

  /**
   * 点亮一张卡：覆盖层**挂进卡片内部**、absolute + inset:0，3 秒后自收。
   *
   * 【2026-12-07 第二次返工：为什么不能再挂 body + fixed】
   *   用户报「定位闪烁后上下滑动一直拖影，停下就没了」。只要覆盖层是
   *   `position:fixed`，它就是独立于列表的一个图层，滚动时浏览器对
   *   「fixed 覆盖层」和「滚动容器里的卡片」走两条不同的偏移路径，
   *   速率/时机一有差就整段滚动持续相对错位 —— 正是这个形态。
   *   改 transform 只减少重排，治不了这条（用户复测仍拖影）。
   *
   * 【现行做法：覆盖层成为卡片的一部分】
   *   appendChild 进卡片 + `position:absolute; inset:0`：同一盒子、同一坐标系、
   *   同一合成层，滚动由浏览器排版/合成一起完成，不可能错位 —— 因此
   *   **整段逐帧读矩形（见旧 seenRect/clipParents 循环）全部删除**。
   *   卡片 static 时临时补 relative、结束写回。父级滚动容器的 overflow 会
   *   自动裁剪覆盖层，「只盖露出的一截」不再需要自己算。
   *   ★ 与 xhs-copy-code.js 同源：那边早已往卡内插按钮且真机稳定
   *     （诊断报告 .dyc-xhs-copyid 126 个），React 不会清掉卡内注入节点。
   */
  function glow(card) {
    var old = document.getElementById(GLOW_ID);
    if (old && old.parentNode) old.parentNode.removeChild(old);
    if (!card || !card.isConnected) return;

    ensureStyle();

    var g = document.createElement('div');
    g.id = GLOW_ID;
    g.setAttribute('data-dyc-skip', '1');
    g.style.pointerEvents = 'none';
    g.style.background = 'rgba(255,160,60,.22)';
    g.style.boxShadow = '0 0 0 2px rgba(255,150,40,.55) inset';
    g.style.animation = 'dyc-xhs-sf-breathe 1s ease-in-out 3';
    try {
      var br = getComputedStyle(card).borderRadius;
      g.style.borderRadius = (br && br !== '0px') ? br : '8px';
    } catch (e) { g.style.borderRadius = '8px'; }

    /* 卡片必须能当定位祖先 */
    var posBackup = null;
    try {
      if (getComputedStyle(card).position === 'static') {
        posBackup = card.style.position;
        card.style.position = 'relative';
      }
    } catch (e2) { /* 读不到样式就赌 inset:0 仍能铺满卡片 padding box */ }

    function restorePos() {
      if (posBackup === null) return;
      try {
        if (posBackup) card.style.position = posBackup;
        else card.style.removeProperty('position');
      } catch (e3) { /* 节点已被平台换掉：内联样式随之消失 */ }
    }

    try {
      card.appendChild(g);
    } catch (e4) {
      /* 卡内挂不上（极少见）：退回 body + fixed，至少闪一下，不静默失败 */
      g.style.position = 'fixed';
      g.style.zIndex = '2147482000';
      try {
        var cr = card.getBoundingClientRect();
        g.style.left = cr.left + 'px';
        g.style.top = cr.top + 'px';
        g.style.width = cr.width + 'px';
        g.style.height = cr.height + 'px';
      } catch (e5) { /* 量不到就只闪个小框 */ }
      document.body.appendChild(g);
    }

    setTimeout(guard('收高亮', function () {
      try { if (g.parentNode) g.parentNode.removeChild(g); } catch (e6) { /* 忽略 */ }
      restorePos();
    }), GLOW_MS);
  }

  /** 直接跳转：把这张卡滚到滚动区中间。只动滚动位置，不点任何东西。 */
  function jump(card) {
    try {
      if (typeof card.scrollIntoView === 'function') card.scrollIntoView({ block: 'center', inline: 'nearest' });
    } catch (e) { /* 内核不支持就只闪不滚 */ }
  }

  /**
   * 等商品到位，到位后回调告诉你是怎么到的：
   *   '平台带到'   卡片自己进了可视区（平台跳转的结果）
   *   '直接跳转'   平台没动，扩展 scrollIntoView 之后到的
   *   '超时仍闪'   到上限时已可见但位置一直在变，照闪
   *   '未到位'     到上限还看不见（或卡片已被移除）—— 不闪，由上层明说
   *
   * 【为什么不一把滚过去】平台点选/回车后自己会滚；位置在变就说明它正在滚，
   * 这时插手就是两套滚动抢同一个容器。只在其「该动却没动」时才直接跳转。
   */
  function arrive(card, alive, done) {
    var t0 = Date.now();
    var lastTop = null;
    var lastLeft = null;
    var still = 0;
    var jumped = false;

    var tick = guard('等到位', function () {
      if (!alive()) return;
      if (!card.isConnected) { done('未到位'); return; }

      var r = card.getBoundingClientRect();
      var moving = lastTop !== null && (Math.abs(r.top - lastTop) > 1 || Math.abs(r.left - lastLeft) > 1);
      lastTop = r.top;
      lastLeft = r.left;
      still = moving ? 0 : still + 1;

      var vis = revealed(card);
      var elapsed = Date.now() - t0;

      if (vis && still >= 1) { done(jumped ? '直接跳转' : '平台带到'); return; }
      if (!jumped && !vis && still >= 2 && elapsed >= JUMP_WAIT_MS) {
        jumped = true;
        jump(card);
      }
      if (elapsed >= ARRIVE_MAX_MS) { done(vis ? '超时仍闪' : '未到位'); return; }
      setTimeout(tick, TICK_MS);
    });
    tick();
  }

  /* ---------- 主流程 ---------- */

  /**
   * 定位结果播报 + 闪 + 涂色。
   * @param {string} how  arrive() 给出的到位方式；没走到等到位那一步的传 ''
   * @param {boolean} settle  是否先做「外框收底 + 列表居中」再闪（仅点选结果为 true）
   */
  function locate(raw, kws, card, targetId, how, settle) {
    var list = cards();
    var n = list.length;

    if (!n) {
      noteDiag('关键词「' + raw + '」｜卡片 0 张', '无结果');
      say('没有匹配的商品', 'warning', { source: '搜索定位', count: '0 条', keepHistory: false });
      return;
    }

    if (!card) {
      if (targetId) {
        /* 下拉给了 ID 却没找到卡：宁可说没找到，也不随便闪一张错的 */
        noteDiag('关键词「' + raw + '」｜ID ' + targetId + '｜卡片 ' + n + ' 张', '未找到对应卡');
        say('没找到对应商品', 'warning', {
          source: '搜索定位',
          count: '0/' + n,
          full: '搜索下拉里读到商品 ID，但列表里没有对应的卡（列表可能还没刷新，或平台改了卡片结构）。稍等再搜一次。',
          keepHistory: false
        });
      } else {
        noteDiag('关键词「' + raw + '」｜卡片 ' + n + ' 张｜下拉没读到 ID｜列表未变', '未高亮');
        say('没读到搜索结果', 'warning', {
          source: '搜索定位',
          count: '0 条',
          full: '回车那一刻没读到搜索下拉里的商品（下拉还没弹出，或平台改了文案），所以没有高亮。等下拉弹出再按一次回车。',
          keepHistory: false
        });
      }
      return;
    }

    var name = nameOf(card);
    var pos = list.indexOf(card) + 1;
    var count = (pos > 0 ? pos : 1) + '/' + n;

    if (how === '未到位') {
      noteDiag('关键词「' + raw + '」｜卡片 ' + n + ' 张', '没滚到眼前');
      say(name || raw, 'warning', {
        source: '搜索定位',
        count: count,
        full: '商品在列表里，但没能把它滚动到可见范围（列表可能还没渲染完）。稍等再试一次。',
        keepHistory: false
      });
      return;
    }

    function finishGlow() {
      ensureStyle();
      markCard = card;
      markKws = kws.slice();
      paint(card, markKws);
      scheduleRepaint();
      glow(card);

      noteDiag('关键词「' + raw + '」｜卡片 ' + n + ' 张'
        + (targetId ? '｜ID 命中' : '｜取首卡') + (how ? '｜' + how : '')
        + (settle ? '｜外框收底' : ''), name || '已定位');
      say(name || raw, 'success', {
        source: '搜索定位',
        count: count,
        standalone: true
      });
    }

    if (settle) {
      /* 点选收底：先把外框收到购物车底部、再把这张卡在列表里滚到眼前，到位才闪。
       * 滚动入口复用序号定位那份数学（dycXhsScrollToCard → reveal），不另写一份。 */
      var scroller = (typeof window.dycXhsScrollToCard === 'function') ? window.dycXhsScrollToCard : null;
      if (scroller) {
        try {
          scroller(card, guard('点选收底', function () { finishGlow(); }));
          return;
        } catch (e) {
          noteDiag('点选收底｜' + (e && e.message), '出错');
        }
      }
      /* 滚动入口缺席：不静默降级——至少照旧闪，不能什么都不做。 */
      finishGlow();
      return;
    }

    finishGlow();
  }

  /**
   * 一次搜索的入口。
   *
   * @param {string} raw      搜索词（涂色与播报用，可为空）
   * @param {string} targetId 下拉里读到的商品 ID（'' = 没读到）
   * @param {boolean} settle  点选结果 = true：先外框收底 + 列表居中再闪；
   *                          回车 / 搜索按钮 = false：只闪不动外框
   *
   * 有 ID：按 ID 轮询找卡（通常第一拍就中）→ 等到位 → 闪。
   * 无 ID：等列表签名变化后取首卡 → 等到位 → 闪；到点没变 → 明说没读到结果。
   */
  function run(raw, targetId, settle) {
    raw = clean(raw);
    targetId = targetId || '';
    if (!raw && !targetId) return;

    var key = raw + '|' + targetId;
    var now = Date.now();
    if (key === lastKey && now - lastAt < DEDUPE_MS) return;
    lastKey = key;
    lastAt = now;

    var kws = raw ? raw.split(/[\s\u3000]+/).filter(Boolean) : [];

    var token = ++runToken;
    var before = signature();
    var started = Date.now();
    var done = false;

    function alive() { return !done && token === runToken; }
    function finish(card, how) {
      if (done) return;
      done = true;
      if (token !== runToken) return;   // 有更新的搜索，放弃这一轮
      locate(raw, kws, card, targetId, how, !!settle);
    }
    function reach(card) {
      arrive(card, alive, function (how) { finish(card, how); });
    }

    var tick = guard('找卡', function () {
      if (!alive()) return;

      /* 点选收底：找到卡就直接交给 locate 做「外框收底 + 列表居中 + 闪」，
       * 不走 arrive 的「等平台滚 / 没动就 scrollIntoView」那条回车逻辑 ——
       * 那条不碰外框，与本次「点选要收底」的要求相反。 */
      if (settle) {
        var pick = targetId ? findById(targetId) : (cards()[0] || null);
        if (pick) { finish(pick, ''); return; }
        if (Date.now() - started >= WATCH_MS) { finish(null, ''); return; }
        setTimeout(tick, TICK_MS);
        return;
      }

      if (targetId) {
        var hit = findById(targetId);
        if (hit) { reach(hit); return; }
      } else {
        var first = cards()[0] || null;
        if (!first) { finish(null, ''); return; }
        if (signature() !== before) { reach(first); return; }
      }

      if (Date.now() - started >= WATCH_MS) { finish(null, ''); return; }
      setTimeout(tick, TICK_MS);
    });
    tick();
  }

  /* ---------- 触发点 ---------- */

  /* ① 回车。
   *    capture 阶段先读下拉里的商品 ID —— 平台会在冒泡阶段收起下拉，慢一步就读不到。
   *    焦点在下拉项上 = 选那一项；焦点在搜索框 = 选第一项。
   *    **不 preventDefault**：跳转先让平台做，扩展只在它没动时直接跳。 */
  document.addEventListener('keydown', guard('回车', function (e) {
    if (!shouldRun()) return;
    if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
    var t = e.target;
    if (!t || t.nodeType !== 1) return;

    var panel = null;
    try { panel = findDropdown(); } catch (err) { panel = null; }

    if (panel && panel.contains(t)) {
      var picked = dropItemOf(panel, t);
      var pickedId = picked ? picked.id : firstIdIn(panel);
      if (pickedId) run(searchValue(panel), pickedId);
      return;
    }

    if (t.tagName !== 'INPUT' || !visible(t) || inOverlay(t) || ours(t)) return;
    if (!isPlatformSearchInput(t) && !(panel && inputAbovePanel(panel) === t)) return;
    var v = clean(t.value);
    if (!v) return;   // 空词 = 平台清空筛选，不闪

    run(v, firstIdIn(panel));
  }), true);

  /* ② 在下拉项上按下。
   *    按下那一刻就把 ID 记下来：平台若在 mousedown 就收起下拉，click 事件根本不会
   *    落在这一项上。pointerdown 与 mousedown 是同一次按下，只记一次。 */
  function onDown(e) {
    if (!shouldRun()) return;
    var panel = null;
    try { panel = findDropdown(); } catch (err) { panel = null; }
    if (!panel) return;
    var it = dropItemOf(panel, e.target);
    if (!it) return;

    var now = Date.now();
    if (pendingPick && pendingPick.id === it.id && now - pendingPick.at < 400) return;
    if (pendingPick) clearTimeout(pendingPick.timer);

    var raw = searchValue(panel);
    pendingPick = { id: it.id, raw: raw, at: now, timer: 0 };
    pendingPick.timer = setTimeout(guard('点选收尾', function () {
      var p = pendingPick;
      if (!p || p.at !== now) return;
      pendingPick = null;
      run(p.raw, p.id, true);   // 点选 = 收底 + 定位再闪
    }), PICK_MS);
  }
  ['pointerdown', 'mousedown'].forEach(function (type) {
    document.addEventListener(type, guard('按下', onDown), true);
  });

  /* ③ click 到来（下拉项还开着时直接点中也走这里）：用按下那一刻记下的 ID */
  document.addEventListener('click', guard('点选', function (e) {
    if (!shouldRun()) return;
    var now = Date.now();
    if (pendingPick) {
      var p = pendingPick;
      pendingPick = null;
      clearTimeout(p.timer);
      if (now - p.at <= PICK_MS) run(p.raw, p.id, true);   // 点选 = 收底 + 定位再闪
      return;
    }
    var panel = null;
    try { panel = findDropdown(); } catch (err) { panel = null; }
    var it = dropItemOf(panel, e.target);
    if (it) run(searchValue(panel), it.id, true);
  }), true);

  /* ④ 点搜索框里的按钮（放大镜 / 「搜索」）。平台可能把按钮画成 icon，
   *    所以判据是「点在搜索框外壳内、且不是输入框本身」，不看按钮文案。
   *    点完值被清空 = 那是清空钮，不算搜索。 */
  document.addEventListener('click', guard('搜索按钮', function (e) {
    if (!shouldRun()) return;
    var t = e.target;
    if (!t || !t.closest || t.tagName === 'INPUT') return;
    var box = findSearchBox();
    if (!box || !box.contains(t)) return;
    var inp = box.querySelector('input');
    if (!inp) return;
    var v = clean(inp.value);
    if (!v) return;
    var firstId = firstIdIn(findDropdown());
    setTimeout(guard('搜索按钮收尾', function () {
      if (clean(inp.value) !== v) return;
      run(v, firstId);
    }), 0);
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

  /* 页面切换时把上一页残留的高亮摘掉（SPA 回切不会重载脚本） */
  window.addEventListener('dyc:pagechange', function () {
    if (!shouldRun()) clearMark();
  });
})();
