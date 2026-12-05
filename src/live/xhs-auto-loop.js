/**
 * 小红书中控台 · 循环讲解。
 * 复用抖店循环的间隔、倒计时、无限等待、换品跟随、与后台拍点。
 * 只弹有「结束讲解」证据的商品，15 秒冷却内不点，绝不自动开讲或结束讲解。
 * 成功凭据：点击后同一商品的弹卡按钮进入平台冷却；无反馈或被拒绝不计数。
 */
(function () {
  'use strict';

  /* 防重复注入（SPA 路由回切 / 脚本意外重跑） */
  if (window.__dycXhsAutoLoopLoaded) return;
  window.__dycXhsAutoLoopLoaded = true;

  /* ==========================================================
   * 一、常量（铁律 24：全部声明在最早调用点之前）
   * ========================================================== */

  var BOX_ID = 'dyc-xhs-loop';
  var MAIN_ID = 'dyc-xhs-loop-main';
  var PANEL_ID = 'dyc-xhs-loop-panel';
  var STYLE_ID = 'dyc-xhs-loop-style';

  var SOURCE = '循环讲解';                    // 三段式来源词

  /* 档位：用户 2026-11-18 定，四档，下限锁死 15 秒、默认 30 秒。
   * 这不是"一个量程的四个刻度"，而是四种节奏，点之前就该知道差别。 */
  var TIERS = [15, 30, 45, 60];
  var TIER_DEF = 30;

  /* 小红书秒档 = 设定值 + 每轮随机 1～3 秒（用户 2026-12-05 定：改掉 0 下限，
   * 免得上限贴着设定值、两轮只差 0 秒），平台按钮冷却另设硬闸。 */
  var POP_MIN_MS = 15000;

  /** 平台冷却读数的上限：文案里偶尔会命中奇怪数字（毫秒、商品数量等），
   *  超过这个秒数一律当误读，不许它把循环冻住。 */
  var PLATFORM_MAX_S = 120;

  /* 观察平台是否进入弹卡冷却，仍在讲解本身不算成功凭据。
   *
   * ★ 2026-12-03 真机：1.4 秒窗太薄 —— 平台只是在点击后 1 秒左右重渲染卡片，
   *   冷却标注还在后面那一拍，采样一次就收尾，于是每轮都判「平台未确认弹卡」。
   *   延长到 3 秒，配合 tick 的每秒复查，等于采样 3 次；代价只是 busy 多占 1.6 秒，
   *   而下一次点击本来就被 15 秒硬闸挡着，不影响节奏。 */
  var POP_VERIFY_MS = 3000;

  var TICK_MS = 1000;                         // 拍子：只读 DOM，便宜
  var HEARTBEAT_MS = 1000;                    // 控件落点自愈
  var WARN_AFTER = 6;                         // 插不上 6 秒就报一次人话

  /* ★ 2026-12-03 用户：「这个循环讲解的控制台不要浮动在我的图片上面」。
   *   落点原本只跟「添加分类」那一行居中走，而分类行紧贴商品列表顶边 ——
   *   30px 高的条常常压在第一排商品图与商品名上（诊断：控件 282~312，
   *   首张卡片的商品图从 ~307 起）。⇒ 给底边一条硬下界：
   *   不许进入商品列表，留 LIST_CLEAR 像素。只压不放：上方工具栏本来就是
   *   控件的地盘，抬高它反而会去盖平台标题。 */
  var LIST_CLEAR = 6;

  var TIER_KEY = 'dybXhsLoopTier';
  var AUTO_KEY = 'dybXhsLoopAuto';
  var POP_AT_KEY = 'dybXhsPopAt';             // 上次成功弹卡的时间戳（跨刷新）

  /* 卡片与按钮的选择器：结构报告实测（2026-11-18，pgy 中控台）。
   * action-row 里四枚按钮，其中一枚是 div 而非 button ⇒ 用 [class*=] 覆盖两种。 */
  var CARD_SEL = '.goods-card';
  var LIST_SEL = '.goods-card-list';          // 认卡的范围边界（讲解区里也有 .goods-card）
  var ACTION_SEL = '[class*="goods-card__action-btn"]';
  var TITLE_SEL = '.goods-card__title-block';
  var DETAIL_SEL = '.living-detail-container';

  var STOP_TEXTS = ['结束讲解'];
  var START_TEXTS = ['讲解', '开始讲解'];
  /* ★ 2026-11-18 真机结构报告 + 诊断轨迹给出的事实：
   *   讲解中的卡片动作行 = 下架 / 置顶 / **弹卡(52×28)** / 结束讲解(80×28)。
   *   「弹卡」就是平台自己的按钮名，不是"再点一次讲解"。
   *   未讲解的卡片才是 下架 / 置顶 / 讲解。
   *   上一版按"点讲解即重弹卡"实现，于是在讲解中的卡上永远找不到「讲解」——
   *   诊断里那句「在讲但没『讲解』｜卡内: 下架/置顶/弹卡/结束讲解」就是证据。
   *   正则兜底「弹 X 卡」的变体（弹卡片 / 弹一下卡），不穷举整串。 */
  /* ★ 2026-11-18 第二次事故：原来用「$」锚定结尾，只认「弹卡」两个字。
   *   真机上点过一次之后，平台会把按钮改成「弹卡中 / 弹卡(15s)」这类冷却文案，
   *   于是 findPopBtn 再也认不出来 —— 表现就是"只弹了一次，之后再也不动"。
   *   ⇒ 只锚定**开头**：「弹…卡」后面允许带状态尾巴，不做结尾约束。
   *   kindOfText 本身有 ≤12 字上限，不会把商品名当成按钮。 */
  var POP_RE = /^弹[\s\S]{0,3}卡|^(?:重新)?(?:弹出|弹起)讲解卡(?:片)?$/;

  /* 平台限频的 toast 文案特征。
   *
   * ★ 2026-11-18 事故：原来是 /…|稍后|稍候|…/ —— 「稍后」「稍候」**单独出现**
   *   也算命中。页面上一旦有常驻元素带这两个字（"稍后发货""稍后处理"），
   *   或者平台弹一条普通提示，scanRateLimitToast 就每秒把冷却重置成"现在"，
   *   coolLeft 永远 > 0 ⇒ 只弹了第一次就再也不动。
   *   ⇒ 现在只认完整的限频语境（必须带"频繁 / 太快 / 再试 / 请勿重复"），
   *     并且加 12 秒时间窗（见 scanRateLimitToast）：平台报错必然紧随点击，
   *     弹卡过去很久之后还在扫全页既无意义、也最容易误伤。 */
  var RATE_LIMIT_RE = /频繁|太快|过快|请稍后再试|稍后再试|稍候再试|秒后再试|请勿重复/;
  var RATE_WINDOW_MS = 12000;

  /* 频控退避（2026-12-05 真机「操作频繁，请稍后再试」）：
   * 直提绕过了按钮，看不到平台自己的冷却文案 —— syncPlatformCooldown 每拍
   * 还会把 platformWaitUntil 清零重算，往里写会被冲掉。所以频控窗口只能从
   * **接口回执的拒绝原话**里学：命中限频词就把下一发推迟，别在同一窗口里
   * 再撞一次（真机 15 秒一弹，第三发 14 秒时被拒）。平台原话带秒数就照它
   * 说的，没带用缺省 20 秒。 */
  var RATE_BACKOFF_MS = 20000;
  var rateLimitUntil = 0;
  function armRateBackoff(msg) {
    var m = String(msg == null ? '' : msg).match(/(\d+(?:\.\d+)?)\s*(?:秒|s)/i);
    var ms = m ? Math.ceil(Number(m[1]) * 1000) : RATE_BACKOFF_MS;
    rateLimitUntil = Date.now() + ms;
    return ms;
  }

  /* ==========================================================
   * 二、状态
   * ========================================================== */

  var flags = {};
  var flagsReady = false;
  var started = false;

  var tier = TIER_DEF;          // 秒
  var autoOn = false;           // 自动循环总开关
  var lastPopAt = 0;            // 上次成功弹卡（或平台报错）的时刻
  var rounds = 0;               // 本次会话已弹次数
  var busy = false;             // 正在执行一次弹卡
  var panelOpen = false;

  var boxEl = null;
  var mainEl = null;
  var statusEl = null;
  var panelEl = null;
  var searchAnchor = null;
  var categoryAnchor = null;
  var slotEl = null;
  var sizeObserver = null;

  var missCount = 0;
  var warned = false;
  var lastNoteAt = 0;
  var lastWarnAt = 0;
  var lastDiagNoBtn = 0;
  var lastSkipKey = '';
  var lastSkipAt = 0;
  var tickTimer = null;
  var beatTimer = null;
  var storedPopAt = 0;          // 从 storage 读回的冷却起点（跨刷新）
  var lastLectureKey = '';      // 当前在讲的是哪个商品（换品要重置冷却）
  var nextAt = 0;
  var pendingPop = null;
  /* ★ 2026-12-03：点击后的 toast 探针（只记录、不改判据）。
   *   真机连续 10 次弹卡，按钮文案/尺寸/禁用态在 3 秒后一字不差 ——
   *   如果平台其实只回一条提示条，那原先"只扫限频关键词"等于什么都没留。 */
  var TOAST_SEL = '.d-new-toast,[class*="d-message"],[class*="d-toast"],[role="alert"]';
  var popWatch = null;
  var failures = 0;
  var infinite = true;
  var mode = 'sec';
  var minutes = 5;
  var beatOn = false;
  var beatStatus = '未注册';
  var lastTickAt = 0;
  var lastFeedback = '';
  var seenToasts = new WeakMap();
  var platformWaitUntil = 0;
  var offAir = false;
  var lastLift = 0;             // 上一拍为了避开商品列表上移了多少 px（只在变化时记诊断）

  /* ==========================================================
   * 三、小工具
   * ========================================================== */

  function $(sel, root) {
    try { return (root || document).querySelector(sel); } catch (e) { return null; }
  }

  function $$(sel, root) {
    try { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); }
    catch (e) { return []; }
  }

  function clean(s) {
    return String(s == null ? '' : s)
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function textWithoutExt(el) {
    if (!el || inOwnUI(el)) return '';
    var out = '';
    for (var n = el.firstChild; n; n = n.nextSibling) {
      if (n.nodeType === 3) out += n.nodeValue;
      else if (n.nodeType === 1 && !inOwnUI(n)) out += textWithoutExt(n);
    }
    return out;
  }
  function txt(el) { return clean(textWithoutExt(el)); }

  function visible(el) {
    if (!el || el.nodeType !== 1) return false;
    var r;
    try { r = el.getBoundingClientRect(); } catch (e) { return false; }
    return r.width > 0 && r.height > 0;
  }

  function inOwnUI(el) {
    var n = el;
    for (var i = 0; i < 12 && n; i++) {
      if (n.id === BOX_ID || n.id === 'dyb-debug-panel' || n.id === 'dyb-status-bar') return true;
      if (n.getAttribute && n.getAttribute('data-dyc-skip') !== null) return true;
      n = n.parentNode;
    }
    return false;
  }

  function onCtrlPage() {
    try {
      var pat = window.DYC_PAGE_PATTERNS;
      return !!(pat && pat.xhsCtrl && pat.xhsCtrl.test(location.href));
    } catch (e) { return false; }
  }

  function detectOffAir() {
    // 报告只给出文字和「立即开播」按钮，限定中控台并剪掉商品/评论/扩展子树。
    var root = $('.control-container') || document.body;
    if (!root) return false;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT, {
      acceptNode: function (el) {
        if (inOwnUI(el) || el.matches('.goods-card-list,.goods-card,.comment-list,.d-modal,.d-drawer,[role="dialog"],script,style')) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var el;
    while ((el = walker.nextNode())) {
      var label = '';
      if (!el.childElementCount || el.tagName === 'BUTTON' || el.getAttribute('role') === 'button') label = txt(el);
      var startButton = label === '立即开播' && (el.tagName === 'BUTTON' || el.getAttribute('role') === 'button');
      if ((label === '未开播' || startButton) && visible(el)) return true;
    }
    return false;
  }

  function refreshBroadcast() {
    offAir = detectOffAir();
    if (offAir) {
      nextAt = 0; platformWaitUntil = 0; rateLimitUntil = 0; lastLectureKey = '';
      pendingPop = null; busy = false; liveCache = false; liveAt = 0;
    }
    updateBeat();
    return offAir;
  }

  function say(message, type, opts) {
    try {
      if (typeof setStatus === 'function') {
        setStatus(message, type, Object.assign({ source: SOURCE }, opts || {}));
      }
    } catch (e) { /* 消息盒子不可用不影响循环本身 */ }
  }

  function noteDiag(detail, result) {
    try {
      var d = window.__dycDiag;
      if (d && typeof d.note === 'function') d.note(SOURCE, detail, result);
    } catch (e) { /* 诊断失败不许影响功能 */ }
  }

  /* ==========================================================
   * 四、按钮态（照搬抖店四态分类，文案按小红书实测收敛）
   * ========================================================== */

  function kindOfText(t) {
    var s = String(t == null ? '' : t).replace(/\s+/g, '');
    if (!s || s.length > 12) return '';
    /* pop 先判：「弹卡」不含"讲解"字样，但「弹出讲解卡」含 —— 必须先归 pop，
     * 否则会被下面的 start 吃掉，变成"点它开始讲解"这种错解。 */
    if (POP_RE.test(s)) return 'pop';
    if (STOP_TEXTS.indexOf(s) >= 0) return 'stop';
    if (START_TEXTS.indexOf(s) >= 0) return 'start';
    return '';
  }

  function kindOf(el) { return el ? kindOfText(txt(el)) : ''; }

  /** 尺寸闸 + 可见 + 可点：认得出文案但尺寸不像按钮的，一律不算 */
  function looksLikeBtn(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r;
    try { r = el.getBoundingClientRect(); } catch (e) { return false; }
    if (r.width < 18 || r.width > 220) return false;
    if (r.height < 12 || r.height > 64) return false;
    return true;
  }

  /** 商品列表容器；取不到时退回 document（宁可宽一点，也别整块不工作） */
  function listRoot() { return $(LIST_SEL) || document; }

  /**
   * 找「结束讲解」—— 全页唯一的"正在讲解"证据（用户 2026-11-18 确认）。
   * 只扫两类候选：卡片动作行 与 下方讲解区。不扫全页 ——
   * 页面约 11790 个元素，每秒全扫一遍纯属浪费，而这两处已覆盖实测的全部形态。
   */
  function findStopBtn() {
    var cands = $$(ACTION_SEL + ',' + DETAIL_SEL + ' button,' + DETAIL_SEL + ' [role="button"]');
    for (var i = 0; i < cands.length; i++) {
      var el = cands[i];
      if (kindOf(el) !== 'stop') continue;
      if (!visible(el) || !looksLikeBtn(el)) continue;
      if (inOwnUI(el)) continue;
      return el;
    }
    return null;
  }

  /** 在讲 = 页面上存在「结束讲解」 */
  function inLecture() { return !!findStopBtn(); }

  /* ★ 绘图层用的 400ms 缓存。
   *   findStopBtn 要过一遍 600+ 枚动作按钮（162 张卡 × 4），
   *   而「拍子 / 心跳 / 点一次」都可能各自调一次 paint ——
   *   同一份查询一秒跑四遍是纯浪费。400ms 内状态不可能翻两次（平台冷却 15 秒）。
   *   注意：**真正要动手之前（popOnce）不吃缓存**，宁可多查一次也不点错卡。 */
  var liveCache = false;
  var liveAt = 0;
  function liveNow() {
    var t = Date.now();
    if (t - liveAt < 400) return liveCache;
    liveAt = t;
    liveCache = inLecture();
    return liveCache;
  }

  /** 当前在讲的那张卡；找不到返回 null（宁可不点，也不点错卡） */
  function currentCard() {
    var stop = findStopBtn();
    if (!stop) return null;
    var list = listRoot();

    /* ① 结束讲解就在**列表**某张卡里 ⇒ 直接上溯。
     *
     * ★ 2026-11-18 真机事故：这里原来不限定列表范围。
     *   下方讲解区里那张"讲解卡"同样带着 .goods-card 类，
     *   stop.closest('.goods-card') 先命中了它 —— 于是手里拿的是一张
     *   **只有「结束讲解」、没有「弹卡」** 的卡，findPopBtn 永远返回空。
     *   表现就是诊断里那句「在讲但卡上没找到讲解按钮」，点【弹卡】毫无反应。
     *   ⇒ 认卡必须限定在商品列表容器内；列表找不到就走名字匹配。 */
    if (stop.closest) {
      var own = stop.closest(CARD_SEL);
      if (own && list !== document && list.contains(own)) return own;
    }

    /* ② 它在下方讲解区 ⇒ 按商品名回列表里找那张卡。
     *    只认「标题包含于讲解区文本」，不按位次猜 —— 猜错就是替用户弹了别的品。 */
    var detail = $(DETAIL_SEL);
    if (!detail || !detail.contains(stop) || list === document) return null;
    var dtext = txt(detail);
    if (!dtext) return null;
    var cards = $$(CARD_SEL, list);
    var best = null;
    for (var i = 0; i < cards.length; i++) {
      var name = cardTitle(cards[i]);
      /* 标题太短的不参与匹配：2 个字在讲解区里太容易撞上（"女装""上衣"） */
      if (name.length < 3) continue;
      /* 完整标题唯一匹配；截断或重名时等待平台恢复明确身份。 */
      if (dtext.indexOf(name) >= 0) {
        if (best) return null; // 同名商品无法确定身份，不按顺序猜。
        best = cards[i];
      }
    }
    return best;
  }

  /** 卡内「弹卡」按钮 —— 本功能唯一要点的东西（真机 2026-11-18 实测文案） */
  function findPopBtn(card) {
    if (!card) return null;
    var cands = $$(ACTION_SEL + ',button,[role="button"]', card);
    var hit = null;
    for (var i = 0; i < cands.length; i++) {
      var el = cands[i];
      if (kindOf(el) !== 'pop') continue;
      if (!visible(el) || !looksLikeBtn(el)) continue;
      if (inOwnUI(el)) continue;
      if (isDisabled(el)) continue;                        // 冷却中平台会置灰
      if (platformCooling(el)) continue;
      if (!hit || el.contains(hit) === false) hit = el;     // 取最内层
    }
    return hit;
  }

  /* 平台冷却的两种表现（2026-12-03 真机：原来只认第一种，于是每轮都误判失败）：
   *   ① 文案：弹卡（15秒）/ 弹卡 15s / 弹卡中 / 已弹卡
   *   ② 置灰：文案不变，按钮变禁用 —— findPopBtn 早已按"冷却中平台会置灰"处理过，
   *      但确认侧没跟上，同一件事两处口径不一致。
   * 文案判据不再强求括号成对：给「弹卡 15s」「弹卡（还需 12 秒）」都要认。 */
  var COOL_TEXT_RE = /\d+(?:\.\d+)?\s*(?:秒|s)/i;
  function coolText(s) {
    var t = String(s == null ? '' : s);
    return /弹卡中|已弹卡/.test(t) || COOL_TEXT_RE.test(t);
  }

  function platformCooling(el) {
    return !!(el && kindOf(el) === 'pop' && coolText(txt(el)));
  }

  function cardKey(card) {
    if (!card) return '';
    var link = $('a[href]', card);
    return card.getAttribute('data-goods-id') || card.getAttribute('data-id')
      || (link && link.getAttribute('href')) || txt($(TITLE_SEL, card));
  }

  function intervalMs() {
    /* 秒档 = 设定值 + 1～3 秒随机；分钟档不加随机（半分钟刻度，随机无意义）。 */
    return mode === 'min' ? minutes * 60000
      : (tier + 1 + Math.floor(Math.random() * 3)) * 1000;
  }

  /* ---------- 两个口径：显示 / 闸门 ----------
   *
   * ★ 2026-12-05 用户：「倒计时会出现低于 15 秒的情况」「初次讲解就 20 秒」
   *   「要等端口确认返回结果再开始下一轮计数，不然时间会越来越短」。
   *   旧实现把「用户间隔」「15 秒硬闸」「平台冷却文案」「频控退避」全塞进
   *   remaining()，再原样显示成胶囊倒计时，于是：
   *     · 点击后的 3~3.6 秒验证窗吃掉间隔，恢复时只剩 0:12（低于设定值）；
   *     · 平台按钮自己写着 20 秒时，胶囊直接显示 0:20（设定 15 秒）。
   *   口径统一为两条：
   *     显示 = intervalLeft()，只认用户设定，锚点是**确认返回那一刻**：
   *            确认中显示「确认中」，确认一落地就从完整设定值数到 0；
   *     闸门 = gateLeft()，平台冷却/频控/硬闸只决定「能不能点」，不冒充间隔。 */

  /** 距离下一次弹卡还有多久（用户口径；锚点在确认返回那一刻，见 finishPending） */
  function intervalLeft(now) {
    var t = now || Date.now();
    return nextAt ? Math.max(0, nextAt - t) : 0;
  }

  /** 功能闸：15 秒硬闸 / 平台冷却 / 频控退避 —— 只看能不能点，不参与显示 */
  function gateLeft(now) {
    var t = now || Date.now();
    return Math.max(coolLeft(t), platformWaitUntil - t, rateLimitUntil - t, 0);
  }

  function remaining() { return Math.max(intervalLeft(), gateLeft()); }

  /** 平台冷却读数 → 绝对时刻。
   *
   * ★ 2026-12-05 复现（假时钟）：文案是**相对秒数**，而这里原来每拍都
   *   `platformWaitUntil = now + N 秒` 重锚：
   *     · 文案停在「弹卡（15秒）」6 拍不动 ⇒ 胶囊冻结在 0:15，实际早该弹了；
   *     · 文案回刷到 14 秒 ⇒ 倒计时跳回 0:14，这一发 24 秒都没弹出去。
   *   ⇒ 只取历史最小值（只减不增）：文案陈旧时候选值只会变大，不会被采用；
   *     平台真在倒计时时候选值恒定/递减，取首个最小值即首次读到的那一刻。
   *   每轮点击都会在 markPop 里清零，重新开始取样。 */
  function syncPlatformCooldown() {
    var card = currentCard();
    if (!card) { platformWaitUntil = 0; return; }
    var secs = 0;
    $$(ACTION_SEL + ',button,[role="button"]', card).some(function (el) {
      if (kindOf(el) !== 'pop' || inOwnUI(el)) return false;
      var m = txt(el).match(/[（(]\s*(\d+(?:\.\d+)?)\s*(?:秒|s)?\s*[）)]/i);
      if (!m) return false;
      secs = Number(m[1]);
      return true;
    });
    if (!(secs > 0) || secs > PLATFORM_MAX_S) { platformWaitUntil = 0; return; }
    var cand = Date.now() + secs * 1000;
    if (!platformWaitUntil || cand < platformWaitUntil) platformWaitUntil = cand;
  }

  function resetSchedule() { nextAt = offAir ? 0 : Date.now() + intervalMs(); paint(); }

  function setMode(value) {
    if (value !== 'sec' && value !== 'min') return;
    mode = value; saveSetting('dybXhsLoopMode', mode); resetSchedule();
  }

  function sendBeat(on) {
    try {
      if (!window.chrome || !chrome.runtime || !chrome.runtime.sendMessage) return;
      chrome.runtime.sendMessage({ type: on ? 'dyc:beatEnsure' : 'dyc:beatOff' }, function (res) {
        var err = chrome.runtime.lastError;
        beatStatus = err ? '注册失败' : on ? (res && res.ok !== false ? '后台拍点已连接' : '后台拍点未连接') : '已停止';
        noteDiag('后台拍点', beatStatus);
      });
    } catch (e) { beatStatus = '后台拍点不可用'; }
  }

  function updateBeat() {
    var wanted = shouldRun() && autoOn && !offAir;
    if (wanted === beatOn) return;
    beatOn = wanted; sendBeat(wanted);
  }

  /** 平台禁用态：disabled 属性 / disabled 类 / aria-disabled */
  function isDisabled(el) {
    if (!el) return true;
    if (el.disabled === true) return true;
    if (el.getAttribute && el.getAttribute('aria-disabled') === 'true') return true;
    var cls = (el.className && typeof el.className === 'string') ? (' ' + el.className + ' ') : '';
    return /(?:^|[\s_-])disabled(?:$|[\s_-])/.test(cls);
  }

  /* ==========================================================
   * 五、点击与冷却
   * ========================================================== */

  /**
   * 点一下。**按真人顺序派发完整指针序列**，不只 el.click()。
   *
   * ★ 2026-11-18 用户报「还是不会点弹卡」。
   *   原来第一选择是 `el.click()`：它只派发一个 click，没有 pointerdown/mousedown。
   *   d-design 的按钮常常在 mousedown 时进入按下态、在 mouseup 时判定一次点击；
   *   只给一个 click，有些组件会当成"键盘触发的无障碍点击"而忽略，或要求
   *   先有 pointerdown 才置内部 active 标记 —— 表现就是"点了没反应"。
   *   ⇒ 改成 pointerdown → mousedown → pointerup → mouseup → click，
   *     与抖店 fireClick 同一口径（那边真机验证过多轮）。
   *   顺带：坐标取按钮中心，pointer 事件带 pointerId，贴近真实输入。
   */
  function clickEl(el) {
    if (!el) return false;
    var r;
    try { r = el.getBoundingClientRect(); } catch (e) { r = null; }
    var x = r ? r.left + r.width / 2 : 0;
    var y = r ? r.top + r.height / 2 : 0;

    function fire(type, usePointer) {
      try {
        var opt = {
          bubbles: true, cancelable: true, composed: true, view: window,
          clientX: x, clientY: y, button: 0
        };
        var ev;
        if (usePointer && typeof PointerEvent === 'function') {
          opt.pointerId = 1;
          opt.pointerType = 'mouse';
          opt.isPrimary = true;
          ev = new PointerEvent(type, opt);
        } else {
          ev = new MouseEvent(type, opt);
        }
        el.dispatchEvent(ev);
        return true;
      } catch (e2) { return false; }
    }

    fire('pointerdown', true);
    fire('mousedown', false);
    fire('pointerup', true);
    fire('mouseup', false);
    /* 最后这一下 click 决定平台收不收：dispatch 失败（极老内核没有构造器）才退回 el.click() */
    if (!fire('click', false)) {
      try { if (typeof el.click === 'function') el.click(); } catch (e3) { /* 只能认了 */ }
    }
    return true;
  }

  function coolLeft(now) {
    var base = Math.max(lastPopAt, storedPopAt);
    if (!base) return 0;
    var left = POP_MIN_MS - ((now || Date.now()) - base);
    return left > 0 ? left : 0;
  }

  function markPop(at) {
    lastPopAt = at;
    storedPopAt = at;
    /* 新一轮点击 ⇒ 平台冷却读数重新取样（见 syncPlatformCooldown 的只减不增） */
    platformWaitUntil = 0;
    /* 只写本标签页：冷却是最典型的"各干各的"，共享它会让另一个中控台白等 15 秒 */
    sSet(POP_AT_KEY, at);
  }

  function popOnce(reason) {
    if (refreshBroadcast()) { paint(); return 'off-air'; }
    var now = Date.now();
    if (coolLeft(now) > 0) return 'cooling';
    if (busy) return 'busy';
    if (!inLecture()) return 'no-live';
    var card = currentCard();
    if (!card) return 'no-btn';
    var btn = findPopBtn(card);
    if (!btn) return 'no-btn';
    if (!btn.isConnected || currentCard() !== card) return 'no-live';
    var key = cardKey(card);
    pendingPop = { card: card, key: key, name: cardName(card), at: now,
      deadline: now + POP_VERIFY_MS, reason: reason, cooling: false, grey: false,
      rejected: '', toasts: [], api: null, hovered: false, retried: false, miss: '',
      react: '', fp: '', os: '' };
    busy = true;
    // 尝试即占用冷却，失败也不连点；成功次数另等平台凭据。
    markPop(now);
    /* ★ 2026-12-05 用户：「要等端口确认返回结果再开始下一轮计数，不然时间会越来越短」。
     *   间隔锚点不在点击这一刻，而在 finishPending（确认结论落地）——
     *   点击后的 3~3.6 秒验证窗不再吃掉间隔，每轮都从完整设定值重新起算。 */
    nextAt = 0;
    popWatchStart();
    popClick(true);
    setTimeout(checkPending, POP_VERIFY_MS);
    paint();
    return 'pending';
  }

  /* ★ 2026-12-03 悬停 → 等一拍 → 重新定位 → 点击。
   *
   * 真机现场：探针在场（hello 有应答）、按钮尺寸文案都在，但点了 **请求根本没发出**
   * （api: 未收到回执）。用户描述过这枚按钮的行为是「商品讲解中时左边**滑出**」——
   * 也就是 hover 才出现的浮层按钮：hover 前节点是占位件，真正的按钮（和它的
   * onClick）要等平台重渲染才挂上。直接对着旧节点 dispatch 点击，平台没 handler，
   * 于是既没有请求、也没有后续。
   *
   * 所以顺序必须是：先派发一套指针移入事件把浮层唤出来 → 等平台重渲染 → **重新定位**
   * → 再点。绝不复用 hover 前拿到的那个 btn。 */
  var HOVER_MS = 200;        // 悬停后等平台重渲染
  var RETRY_AFTER_MS = 1400; // 首点后多久仍无凭据 ⇒ 悬停重点一次

  function hoverOn(el) {
    if (!el) return false;
    var r = null;
    try { r = el.getBoundingClientRect(); } catch (e) { r = null; }
    var x = r ? r.left + Math.min(r.width / 2, 40) : 0;
    var y = r ? r.top + r.height / 2 : 0;
    var types = ['pointerover', 'pointerenter', 'mouseover', 'mouseenter', 'pointermove', 'mousemove'];
    for (var i = 0; i < types.length; i++) {
      var t = types[i];
      try {
        var usePointer = t.indexOf('pointer') === 0 && typeof PointerEvent === 'function';
        var opt = {
          bubbles: t.indexOf('enter') < 0, cancelable: true, composed: true, view: window,
          clientX: x, clientY: y, button: 0
        };
        if (usePointer) { opt.pointerId = 1; opt.pointerType = 'mouse'; opt.isPrimary = true; }
        el.dispatchEvent(usePointer ? new PointerEvent(t, opt) : new MouseEvent(t, opt));
      } catch (e) { /* 单个事件失败不影响其余 */ }
    }
    return true;
  }

  /** 悬停后重新定位，合成点击一次（各退路的共同落点） */
  function synthClickNow() {
    if (!pendingPop) return;
    var b = findPopBtn(currentCard());
    if (!b) { pendingPop.miss = '找不到可点的弹卡按钮'; return; }
    hoverOn(b);
    try { clickEl(b); } catch (e) { /* 已尽力，收尾按无凭据处理 */ }
    inspectPending();
  }

  /** 直提：复刻平台的 popup 请求，不碰按钮。
   *  仅在「学过参数 + 探针在场」时启用 —— 没学过就静默退回点击路径，
   *  不把"没条件"记成失败（xhs-card-direct.js 的 pop 返回 null 即此意）。 */
  function fireDirect() {
    if (!pendingPop) return;
    /* p 必须在所有分支前声明 —— r15 试用期曾把它写在后面，提前分支引用
     * undefined 抛 TypeError，整个点击回调死掉（铁律 24 的同类坑） */
    var p = pendingPop;
    var direct = window.__DYC_XHS_CARD_DIRECT__;
    /* direct 缺失/探针未应答 ⇒ return false 走接管路径，
     * 归因由 firePop 统一写（这里写会把接管整条链吞掉 —— r16 自测 C22/C27 抓住） */
    if (!direct || typeof direct.pop !== 'function') return false;
    if (!popupProbe.ready) return false;
    /* ★ 2026-12-05 摘掉「必须先学过参数」的闸：学习值只剩锦上添花。
     *   room_id 由 stock 探针从页面本场请求里持续采集（小黄车列表 / 实时数据
     *   每轮都带，开播瞬间就有，2 小时会话级新鲜度）；operate_source 学不到就
     *   用缺省 3（2026-12-03 真机从真实弹卡请求里学到的值）。没学过也要直提 ——
     *   弹卡按钮已经变成无处理器的 div，点击这条路本来就是死的。 */
    /* 直提是 search + popup 两段网络，观察窗放宽到 6 秒；不做悬停重点（防双弹） */
    p.retried = true;
    p.deadline = Date.now() + 3600;
    p.react = '已直提';
    /* 两段网络不能用固定的 3 秒收尾点 —— 到点主动查一次，别赌 1 秒拍子 */
    setTimeout(checkPending, p.deadline - Date.now() + 100);
    var cardEl = currentCard();
    direct.pop(p.key, p.name, cardEl).then(function (res) {
      if (!pendingPop || pendingPop !== p) return;
      if (!res) { p.react = '直提:通道未就绪'; synthClickNow(); return; }
      /* 条件不足 ≠ 平台拒绝：前者退回点击路径，后者按拒绝计（平台原话进现场） */
      if (res.cond) {
        /* key 形态决定 search 的 query 对不对：24 位十六进制是商品ID，直接查最快；
         * 是 href 或标题就要换匹配策略 —— 这条信息必须进现场。 */
        var keyShape = /^https?:/i.test(p.key) ? 'href'
          : /^[0-9a-f]{20,32}$/i.test(p.key) ? 'hexID' : '文本' + String(p.key).length + '字';
        p.react = ('直提:' + res.why).slice(0, 44) + '|key:' + keyShape;
        synthClickNow();
        return;
      }
      pendingPop.api = { t: Date.now(), status: res.status, ok: res.ok, code: '', msg: res.why };
      /* room 来源跟在现场：再出「回执成功但观众端没效果」，对得上号（2026-12-05） */
      p.react = '已直提' + (res.room && res.room !== '无' ? '(room:' + res.room + ')' : '(room:无)');
      inspectPending();
    }).catch(function () {
      if (!pendingPop || pendingPop !== p) return;
      p.react = '直提异常';
      synthClickNow();
    });
    return true;
  }

  /** 触发一次弹卡：优先直提；其次主世界接管平台处理器；最后合成点击。 */
  function firePop(btn) {
    if (!pendingPop) return;
    if (fireDirect()) return;
    /* 归因（r14 现场「未确认」连 react 段都没有，就是 fireDirect 提前
     * return false 时不写任何线索造成的）。 */
    /* 探针未应答 ⇒ 接管通道必然无应答，立即合成点击（别再白等 400ms）。 */
    if (!popupProbe.ready) {
      pendingPop.react = '直提:通道未就绪';
      synthClickNow();
      return;
    }
    var id = ++reactSeq;
    var text = clean(txt(btn)).slice(0, 4) || '弹卡';
    var settled = false;

    function done(ok, why, fp) {
      if (settled || !pendingPop) return;
      settled = true;
      delete reactWait[id];
      pendingPop.react = (ok ? '已接管' : '失败') + (why ? ':' + why : '');
      /* fp 2026-12-05 从 18 放宽到 40：fpChain 本身就产 40 字，18 正好把
       * up2 的键数截掉（12-05 现场「up2:」后面是空的，白丢一层证据） */
      if (fp) pendingPop.fp = String(fp).slice(0, 40);      // 机制指纹，只在失败时有意义
      /* 接管成功：平台处理器已被直接调用，不再补合成点击（否则可能弹两次） */
      if (ok) { inspectPending(); return; }
      synthClickNow();
    }

    reactWait[id] = done;
    try {
      window.postMessage({
        source: 'DYC_XHS_POPUP_CMD', type: 'reactClick',
        id: id, key: pendingPop.key, text: text
      }, '*');
    } catch (e) { done(false, '消息发不出'); return; }
    /* 探针缺席/无应答：400ms 后退回合成点击，不让整轮空转 */
    setTimeout(function () { if (reactWait[id]) done(false, '探针无应答'); }, 400);
  }

  /** 悬停 → 200ms → 重新定位 → 触发。allowRetry 控制是否安排重试。 */
  function popClick(allowRetry) {
    if (!pendingPop) return;
    var card = currentCard();
    if (!card || cardKey(card) !== pendingPop.key) { finishPending(false, '讲解商品已变化'); return; }
    var btn = findPopBtn(card);
    hoverOn(card);
    hoverOn(btn);
    setTimeout(function () {
      try {
      if (!pendingPop) return;
      var c = currentCard();
      if (!c || cardKey(c) !== pendingPop.key) { finishPending(false, '讲解商品已变化'); return; }
      /* 关键：hover 后必须重新找 —— 旧的 btn 很可能已经被平台换掉了 */
      var b = findPopBtn(c);
      if (!b) { pendingPop.miss = '悬停后没有可点的弹卡'; return; }   // 不立刻收尾，留给重试
      pendingPop.hovered = true;
      firePop(b);
      } catch (e) {
        if (pendingPop) finishPending(false, '弹卡执行异常');
        return;
      }
      if (!allowRetry) return;
      setTimeout(function () {
        if (!pendingPop) return;
        if (!pendingPop.api) pendingPop.api = pickReceipt(pendingPop.at);
        if (pendingPop.api || pendingPop.cooling || pendingPop.grey || pendingPop.rejected) return;
        if (pendingPop.retried) return;
        pendingPop.retried = true;
        noteDiag(pendingPop.name || '当前讲解商品', '首点无回执 ⇒ 悬停后重点一次');
        popClick(false);
      }, RETRY_AFTER_MS);
    }, HOVER_MS);
  }

  /* ==========================================================
   * 点击后的 toast 探针（只记录，不参与判定）
   *
   * ★ 2026-12-03：真机连续 10 次弹卡，按钮的文案/尺寸/禁用态在 3 秒后一字不差。
   *   平台这类"即时动作"往往只回一条提示条（「商品卡已推送」之类），
   *   而原先唯一扫 toast 的地方只认「太频繁/失败」关键词 —— 成功提示一条都没留痕，
   *   于是现场看着就像"平台毫无反应"，无法区分：
   *     ① 点击没被平台消费（事件被忽略）
   *     ② 点击被消费了，但平台只回 toast、不改按钮
   *   这里把观察窗内出现的**任何**提示条原文记下来（最多 3 条）。
   *   ⚠️ 只记录、不改判定 —— 判据该怎么定，等这份现场说话。
   * ========================================================== */

  function pushToast(el) {
    if (!pendingPop || !el) return;
    var t = clean(txt(el));
    if (!t || t.length > 60) return;
    if (pendingPop.toasts.indexOf(t) >= 0) return;
    if (pendingPop.toasts.length >= 3) return;
    pendingPop.toasts.push(t);
  }

  function toastBoxOf(node) {
    if (!node || node.nodeType !== 1) {
      /* 文本节点：上溯一层，提示条的文案常以文本节点插入 */
      if (node && node.parentElement) return toastBoxOf(node.parentElement);
      return null;
    }
    try { if (node.matches && node.matches(TOAST_SEL)) return node; } catch (e) { /* 选择器不支持的形态 */ }
    try { if (node.closest) { var up = node.closest(TOAST_SEL); if (up) return up; } } catch (e2) { /* 同上 */ }
    try { if (node.querySelector) return node.querySelector(TOAST_SEL); } catch (e3) { /* 同上 */ }
    return null;
  }

  function popWatchStart() {
    popWatchStop();
    if (typeof MutationObserver !== 'function') return;
    try {
      popWatch = new MutationObserver(function (recs) {
        for (var i = 0; i < recs.length; i++) {
          var nodes = recs[i].addedNodes || [];
          for (var j = 0; j < nodes.length; j++) {
            var box = toastBoxOf(nodes[j]);
            if (box && visible(box)) pushToast(box);
          }
        }
      });
      popWatch.observe(document.body, { childList: true, subtree: true });
    } catch (e) { popWatch = null; }
  }

  function popWatchStop() {
    if (!popWatch) return;
    try { popWatch.disconnect(); } catch (e) { /* 已经断开 */ }
    popWatch = null;
  }

  /* 兜底再扫一遍现存提示条：提示条可能整块替换，Mutation 只报容器、报不到文案 */
  function collectToasts() {
    if (!pendingPop) return;
    var nodes = $$(TOAST_SEL);
    for (var i = 0; i < nodes.length; i++) {
      if (pendingPop.toasts.length >= 3) break;
      if (visible(nodes[i])) pushToast(nodes[i]);
    }
  }

  /* ==========================================================
   * 接口回执（2026-12-03 定因后的主判据）
   *
   * 真机取证：手动点「弹卡」，平台确实发出
   *   POST /api/edith/live/commerce/v1/live_goods/card/popup → 200
   * 但按钮的文案/尺寸/禁用态 3 秒后一字不差，连续 10 次也一样。
   * ⇒ 这个动作**不存在"冷却标注"这种界面凭据**，DOM 侧永远判不出成功。
   * 唯一权威凭据是这条接口自己的回执（data.result.success / code / message），
   * 由 src/live/xhs-card-popup-main.js 在页面世界捕获后 postMessage 过来。
   * ========================================================== */
  var POPUP_RECEIPTS = [];
  /* 直提参数学习（2026-12-03）：合成点击在这页发不出请求（事件层校验 isTrusted），
   * 所以 room_id / contract_id / operate_source 只能从平台真实请求里学。
   * 学一次存 sessionStorage（同 stock-net-probe 存 plan_id 的口径），此后直提可用。 */
  var LEARN_KEY = 'dycXhsPopupParams';

  function learnedParams() {
    try {
      var raw = sessionStorage.getItem(LEARN_KEY);
      return raw ? JSON.parse(raw) : null;
    } catch (e) { return null; }
  }

  function saveLearned(req) {
    try {
      var next = JSON.stringify({
        os: String(req.os || '').slice(0, 8),
        room_id: String(req.room_id || '').slice(0, 40),
        contract_id: String(req.contract_id || '').slice(0, 40),
        t: Date.now()
      });
      var prev = sessionStorage.getItem(LEARN_KEY);
      /* 直提的每次 popup 请求都会被探针当成"平台真实请求"再学一遍 ——
       * 参数没变就别记轨迹，不然每轮一条「弹卡参数已学到」全是噪声。 */
      if (prev) {
        var j = JSON.parse(prev);
        if (j && j.os === String(req.os || '').slice(0, 8) &&
            j.room_id === String(req.room_id || '').slice(0, 40)) return false;
      }
      sessionStorage.setItem(LEARN_KEY, next);
      return true;
    } catch (e) { return false; }
  }
  /* 接管平台处理函数（2026-12-03）：「弹卡」是 div 按钮，合成 click 进不去。
   * 改为请主世界探针调用它自己的 React on* 处理器；接管成功就不再补合成点击。 */
  var reactSeq = 0;
  var reactWait = {};
  /* 探针在场证明：MAIN world 的全局变量在隔离世界里读不到，
   * 只能靠它开场自报一声（见 xhs-card-popup-main.js 的 ready 握手）。 */
  var popupProbe = { ready: false, recv: 0 };

  function pickReceipt(since) {
    for (var i = POPUP_RECEIPTS.length - 1; i >= 0; i--) {
      var r = POPUP_RECEIPTS[i];
      if (r.t >= since - 200) return r;      // 200ms 容差：消息与点击同一拍
    }
    return null;
  }

  function onPopupReceipt(ev) {
    try {
      /* jsdom 里 postMessage 的 source 是 null（页面里是同窗口），
       * 所以只在 source 存在且不是本窗口时拒绝，否则自测全收不到消息。 */
      if (!ev || (ev.source && ev.source !== window)) return;
      var m = ev.data;
      if (!m || m.source !== 'DYC_XHS_POPUP') return;
      if (m.kind === 'ready') { popupProbe.ready = true; paint(); return; }
      if (m.kind === 'learn') {
        if (m.req && m.req.os && saveLearned(m.req)) {
          var l = learnedParams();
          noteDiag('弹卡参数已学到', 'os=' + (l.os || '?')
            + (l.room_id ? ' room✓' : ' room✗') + (l.contract_id ? ' cid✓' : ' cid✗'));
        }
        return;
      }
      if (m.kind === 'reactResult') {
        var fn = reactWait[m.id];
        if (fn) fn(m.ok === true, m.why, m.fp);
        return;
      }
      popupProbe.recv += 1;
      /* 请求体形态（operate_source / 两个 ID 在不在）：直提接口要用，
       * 只有平台真的发出请求时才拿得到，所以顺手存在当轮现场上。 */
      if (m.req && pendingPop && m.req.os) pendingPop.os = String(m.req.os).slice(0, 6);
      POPUP_RECEIPTS.push({
        t: Number(m.t) || Date.now(),
        status: m.status, ok: (m.ok === true || m.ok === false) ? m.ok : null,
        code: String(m.code || '').slice(0, 16), msg: String(m.msg || '').slice(0, 80)
      });
      if (POPUP_RECEIPTS.length > 8) POPUP_RECEIPTS.shift();
      if (pendingPop && !pendingPop.api) pendingPop.api = pickReceipt(pendingPop.at);
      paint();
    } catch (e) { /* 收到无关消息不影响循环 */ }
  }

  /** 回执 -> 现场短句。必须短：轨迹结果段只有 80 字，长内容一律走消息盒子 full。 */
  function apiText(api) {
    if (!api) {
      return popupProbe.ready
        ? 'api:未收到回执(探针在场)'
        : 'api:探针未应答';
    }
    return 'api:' + (api.status || '?') +
      (api.ok === true ? '/ok' : api.ok === false ? '/fail' : '/空') +
      (api.code ? '(' + api.code + ')' : '');
  }

  function inspectPending() {
    if (!pendingPop) return;
    var card = currentCard();
    if (!card || cardKey(card) !== pendingPop.key) return;
    var pops = $$(ACTION_SEL + ',button,[role="button"]', card).filter(function (el) {
      return visible(el) && !inOwnUI(el) && kindOf(el) === 'pop';
    });
    /* cooling：命中过就算（文案是平台给的硬证据）。
     * grey：取**最后一拍**的状态 —— 点击瞬间的 loading 置灰不能当凭据，
     *       只有到收尾时还灰着才算平台真的把这次弹卡记进了冷却。 */
    pendingPop.cooling = pendingPop.cooling || pops.some(function (el) { return coolText(txt(el)); });
    pendingPop.grey = pops.length > 0 && pops.every(isDisabled);
  }

  function checkPending() {
    if (!pendingPop) return;
    if (refreshBroadcast()) { paint(); return; }
    scanRateLimitToast();
    collectToasts();
    inspectPending();
    if (!pendingPop.api) pendingPop.api = pickReceipt(pendingPop.at);
    if (Date.now() < pendingPop.deadline) return;
    var card = currentCard();
    var same = card && cardKey(card) === pendingPop.key;
    var api = pendingPop.api;
    var ok, why;
    /* 接口说了算；接口没答（探针没装/结构变了）才退回界面凭据。 */
    if (api && api.ok === true) { ok = true; why = ''; }
    else if (api && api.ok === false) {
      ok = false;
      /* 平台原话可能很长（80 字上限），统一走 detail / 消息盒子，
       * 轨迹结果段只留结论 —— 否则又把决定性信息挤出 80 字窗口。 */
      why = '平台拒绝弹卡';
      /* ★ 频控拒绝（2026-12-05）：推迟下一发，别在同一窗口里再撞一次。
       *   推迟秒数写进现场 —— 用户看得见为什么下一轮变慢了。 */
      if (RATE_LIMIT_RE.test(String(api.msg || ''))) {
        pendingPop.rateWait = Math.round(armRateBackoff(api.msg) / 1000);
      }
    } else {
      ok = !!(same && (pendingPop.cooling || pendingPop.grey) && !pendingPop.rejected);
      why = pendingPop.rejected || (!same ? '讲解商品已变化' : (pendingPop.miss || '平台未确认弹卡'));
    }
    finishPending(ok, why);
  }

  function finishPending(ok, why) {
    var p = pendingPop;
    if (!p) return;
    popWatchStop();
    pendingPop = null;
    busy = false;
    if (ok) { rounds += 1; failures = 0; }
    else { failures += 1; if (!infinite && failures >= 6) setAuto(false, false); }
    /* 下一轮从这里起算：确认结论已经返回（成功、被拒、未确认都算落地）。
     * 停止/未开播时归零，别留一个会自己走完的倒计时。 */
    nextAt = (autoOn && !offAir) ? Date.now() + intervalMs() : 0;
    var apiTxt = apiText(p.api);
    lastFeedback = ok ? ('已确认弹卡' + (p.api && p.api.ok === true ? '（接口回执）' : '')) : why;
    /* 轨迹的结果段只有 80 字（diag.js clamp(result,80)）：决定性信息必须排在最前。
     * 2026-12-03 的教训 —— api 原先排在最后，正好被截掉，白白多验了一轮。 */
    var short = '';
    var detail = '';
    if (!ok) {
      var live = currentCard();
      short = '｜' + apiTxt
        + (p.react ? '｜react:' + p.react : '')
        + (p.react && p.fp ? '｜fp:' + p.fp : '')
        + (p.os && !p.api ? '｜os=' + p.os : '')
        + (p.api && p.api.ok === false && p.api.msg
          ? '｜msg:' + String(p.api.msg).slice(0, 14) : '')
        + (p.react ? '' : '｜toast:' + (p.toasts.length ? p.toasts[0] : '无'))
        + '｜' + (inLecture() ? '仍讲' : '已断');
      detail = (live ? describeBtns(live) : '没定位到在讲的卡')
        + (p.api && p.api.msg ? '｜平台原话: ' + p.api.msg : '')
        + (p.toasts.length > 1 ? '｜提示: ' + p.toasts.join(' / ') : '');
    }
    noteDiag(p.name || '当前讲解商品', lastFeedback + short);
    say(p.name || '当前讲解商品', ok ? 'success' : 'warning', {
      count: ok ? '第 ' + rounds + ' 次' : why,
      standalone: true, histKey: 'xhs-loop',
      full: ok ? (p.api && p.api.ok === true
          ? '平台接口回执成功，确认本次弹卡（该动作平台不给界面回显，属正常）。'
          : '平台弹卡按钮已进入冷却，确认本次弹卡。')
        : why + '（' + apiTxt + '），本次未计数；'
          + (autoOn ? '等待下个间隔再检查。' : '连续失败已停止循环。')
          + (p.rateWait ? ' 已把下轮推迟 ' + p.rateWait + ' 秒，避开平台频控。' : '')
          + (popupProbe.ready && !learnedParams()
            ? ' 直提已不强求学习值：场次号由页面本场请求自动提供，缺省 operate_source=3。' : '')
          + (detail ? ' 卡内按钮：' + detail + '。' : '')
          + (p.toasts.length ? ' 平台提示：' + p.toasts.join(' / ') + '。' : '')
    });
    paint();
  }

  function cardTitle(card) {
    var el = card && (card.querySelector(TITLE_SEL + ' span.--color-text-title')
                   || card.querySelector(TITLE_SEL + ' span'));
    return txt(el);
  }

  function cardName(card) {
    return cardTitle(card).slice(0, 24);
  }

  /** class 的末段（诊断用：文案认不出时靠它认形态） */
  function tailClass(el) {
    var c = el && el.className;
    if (!c || typeof c !== 'string') return el && el.tagName ? el.tagName.toLowerCase() : '?';
    var parts = c.trim().split(/\s+/);
    return parts[parts.length - 1] || '?';
  }

  /**
   * 一个容器里的可见按钮摘要：`文案(宽×高)[禁]`。
   *
   * ★ 2026-11-18 用户「还是不会点弹卡」：上一版只写文案和尺寸，
   *   看不出"按钮在那里但被禁用"这类情况，等于又少一维线索。
   *   现在带上禁用标记；文案为空（只有图标）时退到 class 末段。
   */
  function describeBtns(root) {
    if (!root) return '无容器';
    var cands = $$(ACTION_SEL + ',button,[role="button"]', root);
    var out = [];
    for (var i = 0; i < cands.length && out.length < 8; i++) {
      var el = cands[i];
      /* 跳过我们自己注入的控件，免得把自家按钮当成平台的 */
      if (inOwnUI(el)) continue;
      /* 货号/ID 两枚是我们自己的（.dyc-*），占满 20 多字还挤掉真正的线索 */
      var cls = (el.className && typeof el.className === 'string') ? el.className : '';
      if (/(^|\s)dy[bc]-/.test(cls)) continue;
      var r;
      try { r = el.getBoundingClientRect(); } catch (e) { continue; }
      if (!r.width || !r.height) continue;
      var label = clean(txt(el)).slice(0, 6) || ('/' + tailClass(el));
      out.push(label + '(' + Math.round(r.width) + '×' + Math.round(r.height) + ')'
        + (isDisabled(el) ? '[禁]' : ''));
    }
    return out.join('/') || '无可点元素';
  }

  /* ==========================================================
   * 六、平台报错兜底（命中限频 toast ⇒ 重置冷却，不再连撞）
   * ========================================================== */

  function scanRateLimitToast() {
    var now = Date.now();
    /* 只在「刚点过」的时间窗里扫：平台拒绝一定紧随点击。
     * 没弹过（两个时间戳都是 0）或早已过去 12 秒，直接不扫 ——
     * 这条闸也顺手省掉了每秒一次的全页 toast 查询。 */
    var base = Math.max(lastPopAt, storedPopAt);
    if (!base || now - base > RATE_WINDOW_MS) return;
    if (now - lastNoteAt < 500) return;     // 限频：一秒最多两次
    lastNoteAt = now;
    var nodes = $$(TOAST_SEL);
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (!visible(el)) continue;
      var t = txt(el);
      if (!t || t.length > 60) continue;
      var rate = RATE_LIMIT_RE.test(t);
      if (!rate && !(pendingPop && /失败|出错|异常|未成功/.test(t))) continue;
      if (seenToasts.get(el) === t) continue;
      seenToasts.set(el, t);
      if (pendingPop) pendingPop.rejected = rate ? '平台限制操作频率' : '平台提示弹卡失败';
      /* 平台已经拒了 ⇒ 冷却从此刻重算。这条不重试，只让用户知道为什么慢下来了。 */
      markPop(now);
      if (pendingPop) return; // 本次动作由 finishPending 统一播报一条结果。
      if (now - lastWarnAt > 8000) {
        lastWarnAt = now;
        noteDiag('平台限频：' + t.slice(0, 20), '冷却重开');
        say('平台提示操作太频繁', 'error', {
          full: '平台返回「' + t + '」，已把冷却重置为 15 秒。'
            + '这不是扩展的间隔设置有问题，是平台对同一张讲解卡的弹卡频率限制。',
          keepHistory: false
        });
      }
      return;
    }
  }

  /* ==========================================================
   * 七、控件
   * ========================================================== */

  // 小红书工具栏：30px 矩形组合按钮，展开后使用同一套小圆角分组与平台蓝。
  var CSS = [
    "#dyc-xhs-loop{all:initial;position:absolute;transform:translateY(-50%);display:inline-flex;align-items:center;width:224px;height:30px;vertical-align:middle;border:1px solid #d9dce1;border-radius:4px;background:#fff;color:#4e5969;font:12px/1.4 -apple-system,BlinkMacSystemFont,\"Microsoft YaHei\",sans-serif;box-sizing:border-box;z-index:2147482500;}",
    "#dyc-xhs-loop *{box-sizing:border-box;font-family:inherit;}",
    "#dyc-xhs-loop :where(button,input){all:unset;box-sizing:border-box;font:inherit;}",
    "#dyc-xhs-loop [hidden]{display:none!important;}",
    "#dyc-xhs-loop button{cursor:pointer;}",
    "#dyc-xhs-loop button:focus-visible,#dyc-xhs-loop input:focus-visible{outline:2px solid #3468ff;outline-offset:2px;}",
    "#dyc-xhs-loop-main{display:flex;align-items:center;gap:5px;flex:none;width:179px;height:28px;padding:0 9px;border-radius:3px 0 0 3px;white-space:nowrap;}",
    "#dyc-xhs-loop-main:hover{background:#f7f8fa;}",
    "#dyc-xhs-loop .txt{flex:1;min-width:0;}",
    "#dyc-xhs-loop .dot{width:6px;height:6px;border-radius:50%;background:#b8bec8;flex:none;}",
    "#dyc-xhs-loop .inf-mark{width:18px;height:12px;flex:none;color:#c9cdd4;pointer-events:none;}",
    "#dyc-xhs-loop .inf-mark.on{color:#3468ff;}",
    "#dyc-xhs-loop .slot{width:40px;text-align:right;font-size:11px;font-variant-numeric:tabular-nums;flex:none;color:#86909c;}",
    "#dyc-xhs-loop .power{width:43px;height:28px;flex:none;text-align:center;border-left:1px solid #e5e6eb;border-radius:0 3px 3px 0;background:#f7f8fa;color:#3468ff;}",
    "#dyc-xhs-loop .power:hover{background:#edf2ff;}",
    "#dyc-xhs-loop.on{border-color:#b9caff;}",
    "#dyc-xhs-loop.on .dot{background:#20a162;}",
    "#dyc-xhs-loop.on .slot{color:#3468ff;font-weight:600;}",
    "#dyc-xhs-loop.on .power{color:#4e5969;}",
    "#dyc-xhs-loop.wait .dot{background:#e69b28;}",
    "#dyc-xhs-loop.wait .slot{color:#b7791f;}",
    "#dyc-xhs-loop.off .slot{color:#86909c;}",
    "#dyc-xhs-loop-panel{position:absolute;z-index:2147482500;width:344px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow-y:auto;padding:16px 16px 0;border:1px solid #e5e6eb;border-radius:6px;background:#fff;box-shadow:0 6px 20px rgba(31,35,41,.12);color:#4e5969;text-align:left;white-space:normal;opacity:0;visibility:hidden;transform:translateY(-4px);pointer-events:none;transition:opacity .12s,transform .12s,visibility .12s;}",
    "#dyc-xhs-loop-panel.open{opacity:1;visibility:visible;transform:none;pointer-events:auto;}",
    "#dyc-xhs-loop .ph{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:14px;}",
    "#dyc-xhs-loop .ph b{font-size:14px;font-weight:600;color:#1f2329;}",
    "#dyc-xhs-loop .inf{display:flex;align-items:center;gap:4px;height:26px;padding:0 9px;border:1px solid #d9dce1;border-radius:4px;font-size:12px;background:#fff;color:#86909c;}",
    "#dyc-xhs-loop .inf .ig{font-size:16px;line-height:1;}",
    "#dyc-xhs-loop .inf[aria-pressed=\"true\"]{border-color:#c7d5ff;background:#f0f4ff;color:#3468ff;}",
    "#dyc-xhs-loop .inf:hover{border-color:#3468ff;}",
    "#dyc-xhs-loop .grp{margin-top:10px;padding:12px;border:1px solid #cdd3dd;border-radius:4px;background:#f1f3f6;cursor:pointer;}",
    "#dyc-xhs-loop .grp[aria-pressed=\"true\"]{border-color:#3468ff;background:#eaf0ff;box-shadow:inset 0 0 0 1px #3468ff;cursor:default;}",
    "#dyc-xhs-loop .grp[aria-pressed=\"false\"]:hover{border-color:#8397c6;}",
    "#dyc-xhs-loop .gh{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px;}",
    "#dyc-xhs-loop .gh-left{display:flex;align-items:center;gap:6px;}",
    "#dyc-xhs-loop .rd{width:12px;height:12px;flex:none;border:1px solid #c9cdd4;border-radius:2px;background:#fff;}",
    "#dyc-xhs-loop .grp[aria-pressed=\"true\"] .rd{border-color:#3468ff;background:#3468ff;box-shadow:inset 0 0 0 2px #fff;}",
    "#dyc-xhs-loop .gt{font-size:12px;color:#4e5969;}",
    "#dyc-xhs-loop .grp[aria-pressed=\"true\"] .gt{color:#193fae;font-weight:700;}",
    "#dyc-xhs-loop .value{margin-left:auto;font-size:11px;color:#5b6473;font-variant-numeric:tabular-nums;}",
    "#dyc-xhs-loop .grp[aria-pressed=\"true\"] .value{color:#3468ff;}",
    "#dyc-xhs-loop .mode-state{flex:none;padding:1px 5px;border-radius:3px;background:#dfe4ec;color:#4e5969;font-size:10px;}",
    "#dyc-xhs-loop .grp[aria-pressed=\"true\"] .mode-state{background:#2554d8;color:#fff;}",
    "#dyc-xhs-loop .grp[aria-pressed=\"false\"] .tier[aria-pressed=\"true\"]{background:#e1e5ec;border-color:#b8c1d0;color:#4e5969;}",
    "#dyc-xhs-loop .grp[aria-pressed=\"false\"] .tier[aria-pressed=\"true\"] .u{color:#5b6473;}",
    "#dyc-xhs-loop .tiers{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;}",
    "#dyc-xhs-loop .tier{display:flex;align-items:baseline;justify-content:center;gap:3px;height:32px;padding:5px 0;border:1px solid #d9dce1;border-radius:3px;background:#fff;}",
    "#dyc-xhs-loop .tier b{font-size:14px;font-weight:600;line-height:20px;}",
    "#dyc-xhs-loop .tier .u{font-size:10px;color:#86909c;}",
    "#dyc-xhs-loop .tier[aria-pressed=\"true\"]{border-color:#3468ff;background:#3468ff;color:#fff;}",
    "#dyc-xhs-loop .tier[aria-pressed=\"true\"] .u{color:#fff;}",
    "#dyc-xhs-loop input[type=range]{appearance:none;-webkit-appearance:none;display:block;width:100%;height:5px;border-radius:2px;margin:16px 0 8px;background:linear-gradient(90deg,#3468ff 0 var(--fill,0%),#e5e8ee var(--fill,0%) 100%);cursor:pointer;}",
    "#dyc-xhs-loop input[type=range]::-webkit-slider-thumb{appearance:none;width:14px;height:14px;border:2px solid #3468ff;border-radius:3px;background:#fff;box-shadow:0 1px 3px rgba(31,35,41,.12);}",
    "#dyc-xhs-loop .grp[aria-pressed=\"false\"] input[type=range]{background:#e5e8ee;}",
    "#dyc-xhs-loop .grp[aria-pressed=\"false\"] input[type=range]::-webkit-slider-thumb{border-color:#b8bec8;}",
    "#dyc-xhs-loop .scale{display:flex;justify-content:space-between;gap:6px;margin-top:7px;font-size:10px;line-height:1.5;color:#86909c;}",
    "#dyc-xhs-loop .scale button{font-size:10px;}",
    "#dyc-xhs-loop .readout{margin:14px -16px 0;padding:12px 16px;background:#f7f8fa;border-top:1px solid #eef0f3;}",
    "#dyc-xhs-loop .r1{display:flex;align-items:center;justify-content:space-between;gap:8px;color:#1f2329;font-size:12px;line-height:1.6;}",
    "#dyc-xhs-loop .count{font-size:11px;color:#86909c;white-space:nowrap;}",
    "#dyc-xhs-loop .r2{margin-top:4px;font-size:11px;line-height:1.6;color:#86909c;}",
    "#dyc-xhs-loop .st{margin-top:6px;font-size:11px;line-height:1.6;color:#5b6473;overflow-wrap:anywhere;}",
    "@media(prefers-reduced-motion:reduce){#dyc-xhs-loop-panel{transition:none;}}"
  ].join('\n');

  function ensureStyle() {
    if (document.getElementById(STYLE_ID)) return;
    var st = document.createElement('style');
    st.id = STYLE_ID;
    st.textContent = CSS;
    (document.head || document.documentElement).appendChild(st);
  }

  function setPanelOpen(open) {
    panelOpen = !!open;
    if (panelEl) { panelEl.classList.toggle('open', panelOpen); panelEl.inert = !panelOpen; }
    if (mainEl) mainEl.setAttribute('aria-expanded', panelOpen ? 'true' : 'false');
    if (panelOpen) placePanel();
  }

  function placePanel() {
    if (!panelEl || !panelOpen || !boxEl.isConnected) return;
    var r = boxEl.getBoundingClientRect();
    if (!r.width || !r.height) return;
    var w = panelEl.offsetWidth || 344;
    var h = panelEl.offsetHeight || 390;
    var left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8));
    var scrollPane = boxEl.closest('.control-container');
    var clip = scrollPane && scrollPane.getBoundingClientRect();
    var upperEdge = clip && clip.height ? Math.max(8, clip.top + 8) : 8;
    var lowerEdge = clip && clip.height ? Math.min(window.innerHeight - 8, clip.bottom - 8) : window.innerHeight - 8;
    var below = r.bottom + 8;
    var top = below + h <= lowerEdge ? below : Math.max(upperEdge, r.top - h - 8);
    panelEl.style.left = (left - r.left - boxEl.clientLeft) + 'px';
    panelEl.style.top = (top - r.top - boxEl.clientTop) + 'px';
    panelEl.style.setProperty('--ox', Math.max(0, Math.min(w, r.left - left)) + 'px');
    panelEl.style.setProperty('--oy', top >= r.bottom ? '0px' : h + 'px');
  }

  function buildBox() {
    var box = document.createElement('span');
    box.id = BOX_ID; box.className = 'dyc-xhs-loop off';
    box.setAttribute('data-dyc-skip', '1');
    var main = document.createElement('button');
    main.id = MAIN_ID; main.type = 'button'; main.setAttribute('aria-expanded', 'false');
    main.setAttribute('aria-controls', PANEL_ID);
    main.innerHTML = '<span class="dot"></span><span class="txt">循环讲解</span>'
      + '<svg class="inf-mark" viewBox="0 0 28 14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" d="M14 7C11.7 4 10 1.6 7 1.6a5.4 5.4 0 0 0 0 10.8c3 0 4.7-2.4 7-5.4 2.3-3 4-5.4 7-5.4a5.4 5.4 0 0 1 0 10.8c-3 0-4.7-2.4-7-5.4Z"/></svg>'
      + '<span class="slot clock"></span>';
    var power = document.createElement('button');
    power.type = 'button'; power.className = 'power'; power.textContent = '开启';
    power.addEventListener('click', function (e) { e.stopPropagation(); setAuto(!autoOn, true); });
    var panel = document.createElement('div');
    panel.id = PANEL_ID; panel.inert = true; panel.setAttribute('aria-label', '循环讲解设置');
    var html = ['<div class="ph"><b>自动循环讲解</b>',
      '<button type="button" class="infinite inf" aria-pressed="true" title="持续等待讲解商品；关闭后连续失败六次停止"><span class="ig" aria-hidden="true">∞</span> 无限</button></div>',
      '<div class="grp" data-mode="sec" tabindex="0" role="group" aria-label="秒档" aria-pressed="true">',
      '<div class="gh"><span class="gh-left"><span class="rd"></span><span class="gt">秒档</span></span><span class="value sec-value"></span><span class="mode-state"></span></div>',
      '<div class="tiers">'];
    for (var i = 0; i < TIERS.length; i++) html.push('<button type="button" class="tier sg" data-tier="' + TIERS[i] + '" aria-pressed="false"><b>' + TIERS[i] + '</b><span class="u">秒</span></button>');
    html.push('</div><input class="sec-interval" type="range" min="15" max="60" step="1" aria-label="秒档间隔">',
      '<div class="scale"><span>15 秒</span><span>每轮随机加 1～3 秒</span><span>60 秒</span></div></div>',
      '<div class="grp" data-mode="min" tabindex="0" role="group" aria-label="分钟档" aria-pressed="false">',
      '<div class="gh"><span class="gh-left"><span class="rd"></span><span class="gt">分钟档</span></span><span class="value min-value"></span><span class="mode-state"></span></div>',
      '<input class="interval" type="range" min="1" max="15" step="0.5" aria-label="分钟档间隔">',
      '<div class="scale"><button type="button" data-minutes="1">1 分</button><button type="button" data-minutes="5">5 分</button><button type="button" data-minutes="10">10 分</button><button type="button" data-minutes="15">15 分</button></div></div>',
      '<div class="readout"><div class="r1"><span class="interval-label"></span><span class="count"></span></div>',
      '<div class="r2">只弹正在讲解的商品，平台冷却时等待。</div><div class="r3 st" role="status"></div></div>');
    panel.innerHTML = html.join('');
    box.appendChild(main); box.appendChild(power); box.appendChild(panel);
    main.addEventListener('click', function (e) { e.stopPropagation(); setPanelOpen(!panelOpen); });
    panel.addEventListener('click', function (e) {
      e.stopPropagation();
      if (e.target.closest('.infinite')) { infinite = !infinite; saveSetting('dybXhsLoopInfinite', infinite); paint(); return; }
      var group = e.target.closest('[data-mode]');
      if (group && group.getAttribute('data-mode') !== mode) setMode(group.getAttribute('data-mode'));
      var btn = e.target.closest('[data-tier]');
      if (btn) setTier(Number(btn.getAttribute('data-tier')));
      var minuteBtn = e.target.closest('[data-minutes]');
      if (minuteBtn) setMinutes(Number(minuteBtn.getAttribute('data-minutes')));
    });
    panel.addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.grp')) {
        e.preventDefault(); setMode(e.target.getAttribute('data-mode'));
      }
    });
    panel.querySelector('.sec-interval').addEventListener('input', function (e) { if (mode !== 'sec') setMode('sec'); setTier(Number(e.target.value)); });
    panel.querySelector('.interval').addEventListener('input', function (e) { if (mode !== 'min') setMode('min'); setMinutes(Number(e.target.value)); });
    return box;
  }

  function setMinutes(value) {
    if (!Number.isFinite(value) || value < 1 || value > 15 || value * 2 !== Math.round(value * 2)) return;
    minutes = value; saveSetting('dybXhsLoopMinutes', minutes); resetSchedule();
  }

  function findCategoryAnchor() {
    for (var row = searchAnchor.parentElement, i = 0; row && row !== document.body && i < 5; row = row.parentElement, i++) {
      var candidates = row.querySelectorAll('button,[role="button"],a,span,div');
      for (var j = 0; j < candidates.length; j++) {
        var el = candidates[j];
        if (el.childElementCount && !el.matches('button,[role="button"],a') &&
            !Array.from(el.childNodes).some(function (n) { return n.nodeType === 3 && clean(n.nodeValue) === '添加分类'; })) continue;
        if (txt(el) === '添加分类' && visible(el)) return el;
      }
    }
    return null;
  }

  /**
   * 商品列表的顶边（视口坐标）。列表不在 / 量不到时返回 null。
   * 用列表容器而不是卡片：卡片会被虚拟滚动换掉，容器顶边是稳定边界。
   */
  function listTopOf() {
    var list = $(LIST_SEL);
    if (!list) return null;
    var r;
    try { r = list.getBoundingClientRect(); } catch (e) { return null; }
    return r.height > 0 ? r.top : null;
  }

  // 横向沿用搜索框左边缘，竖向对齐原生分类行。
  function alignControl() {
    if (!slotEl || !slotEl.isConnected || !searchAnchor || !searchAnchor.isConnected) return;
    var row = getComputedStyle(slotEl.parentElement);
    var gap = /flex/.test(row.display) ? parseFloat(row.columnGap) || 0 : 0;
    slotEl.style.marginInlineEnd = -gap + 'px';
    var origin = slotEl.getBoundingClientRect();
    var anchor = searchAnchor.getBoundingClientRect();
    boxEl.style.left = (anchor.left - origin.left) + 'px';
    var category = visible(categoryAnchor) ? categoryAnchor.getBoundingClientRect() : null;
    var boxH = boxEl.offsetHeight || 30;
    var center = category ? category.top + category.height / 2 : anchor.top - boxH / 2 - 10;
    /* 底边不许进商品列表（见 LIST_CLEAR 的说明）。只压不放。
     * 列表顶已经滚到视口最上面（或已在视口外）时不压 —— 那时没有「上方工具栏」
     * 可退，硬压会把控件顶到负坐标、直接消失。 */
    var lt = listTopOf();
    if (lt !== null && lt > boxH + LIST_CLEAR) {
      var maxCenter = lt - LIST_CLEAR - boxH / 2;
      if (center > maxCenter) {
        var lift = Math.round(center - maxCenter);
        center = maxCenter;
        if (lift >= 2 && Math.abs(lift - lastLift) >= 2) {
          lastLift = lift;
          noteDiag('落点上移 ' + lift + 'px', '避开商品列表');
        }
      } else if (lastLift) {
        lastLift = 0;                    // 列表让开了，下次重新记
      }
    }
    boxEl.style.top = (center - origin.top) + 'px';
    placePanel();
  }

  /* ---------- 平台浮层让位 ----------
   * ★ 2026-12-03 用户：「包括我的抽屉啊这些不要让它浮在我上面」。
   *   本控件 z-index 2147482500，压得过平台抽屉与弹窗；style.css 里那条
   *   `:has(.d-drawer)` 只认两个固定类名，平台换个抽屉/弹窗就漏。
   *   判据统一交给 overlay-guard（浮层与控件重叠 ≥35% 即让位，唯一真源），
   *   这里只负责托管与解绑。让位形态是 visibility，不动本控件自己的 display 状态。 */
  function bindOverlayGuard() {
    if (!boxEl) return;
    try {
      var g = window.dycOverlayGuard;
      if (g && typeof g.bind === 'function' && !boxEl.__dycGuardBound) g.bind(boxEl);
    } catch (e) { /* 让位只是体验优化，挂不上不许影响控件 */ }
  }

  function unbindOverlayGuard() {
    if (!boxEl) return;
    try {
      var g = window.dycOverlayGuard;
      if (g && typeof g.unbind === 'function' && boxEl.__dycGuardBound) g.unbind(boxEl);
    } catch (e) { /* 同上 */ }
  }

  function mount() {
    if (!searchAnchor || !searchAnchor.isConnected || !visible(searchAnchor)) {
      searchAnchor = typeof window.dycFindXhsSearchBox === 'function' ? window.dycFindXhsSearchBox() : null;
    }
    if (!searchAnchor || !searchAnchor.parentElement) {
      if (slotEl && slotEl.isConnected) slotEl.remove();
      return false;
    }
    if (!boxEl) {
      ensureStyle();
      slotEl = document.createElement('span');
      slotEl.setAttribute('data-dyc-skip', '');
      slotEl.style.cssText = 'all:initial;position:relative;display:inline-block;vertical-align:middle;align-self:center;flex:none;width:0;height:0;';
      boxEl = buildBox();
      mainEl = boxEl.querySelector('#' + MAIN_ID);
      panelEl = boxEl.querySelector('#' + PANEL_ID);
      statusEl = boxEl.querySelector('.st');
    }
    if (boxEl.parentElement !== slotEl) slotEl.appendChild(boxEl);
    var moved = slotEl.nextElementSibling !== searchAnchor;
    if (moved) searchAnchor.parentElement.insertBefore(slotEl, searchAnchor);
    if (moved || (categoryAnchor && !categoryAnchor.isConnected)) {
      categoryAnchor = findCategoryAnchor();
      alignControl();
      if (typeof ResizeObserver === 'function') {
        if (!sizeObserver) sizeObserver = new ResizeObserver(alignControl);
        sizeObserver.disconnect();
        sizeObserver.observe(searchAnchor);
        sizeObserver.observe(searchAnchor.parentElement);
        if (categoryAnchor) {
          sizeObserver.observe(categoryAnchor);
          sizeObserver.observe(categoryAnchor.parentElement);
        }
        sizeObserver.observe(panelEl);
      }
    }
    bindOverlayGuard();
    return true;
  }

  function unmount() {
    if (sizeObserver) sizeObserver.disconnect();
    unbindOverlayGuard();
    if (slotEl) slotEl.remove();
    slotEl = searchAnchor = categoryAnchor = null;
    boxEl = mainEl = panelEl = statusEl = null;
    panelOpen = false;
    missCount = 0;
  }

  /* ==========================================================
   * 八、绘制
   * ========================================================== */

  function paint() {
    if (!mainEl) return;
    var now = Date.now();
    var live = !offAir && liveNow();
    var left = Math.ceil(intervalLeft(now) / 1000);
    var gate = Math.ceil(gateLeft(now) / 1000);
    var rateLeft = Math.max(0, rateLimitUntil - now);
    var running = autoOn && live;
    /* 胶囊数字只认用户设定（intervalLeft），且**从确认返回那一刻起算**：
     * 确认中显示「确认中」不倒数，确认一落地就从完整设定值重新数到 0。 */
    var label = offAir ? '未开播' : !autoOn ? '未开启' : !live ? '待讲解'
      : busy ? '确认中'
      : left ? Math.floor(left / 60) + ':' + String(left % 60).padStart(2, '0')
      : rateLeft > 0 ? '限频' : gate > 0 ? '等平台' : '待弹卡';
    mainEl.querySelector('.clock').textContent = label;
    boxEl.classList.toggle('on', running);
    boxEl.classList.toggle('wait', autoOn && !offAir && !live);
    boxEl.classList.toggle('off', offAir || !autoOn);
    boxEl.querySelector('.inf-mark').classList.toggle('on', infinite);
    var power = boxEl.querySelector('.power');
    power.textContent = autoOn ? '停止' : '开启'; power.setAttribute('aria-pressed', String(autoOn));
    power.title = autoOn ? '停止自动循环讲解' : '开启自动循环讲解，未开播时等待';
    var status = offAir ? '未开播，循环已暂停；开播后重新计时。'
      : !autoOn ? '自动循环未开启。' : !live ? '等待讲解中的商品。'
      : busy ? '正在确认本次弹卡，确认返回后开始下一轮计时。'
      : left ? '讲解中，' + left + ' 秒后检查弹卡。'
      : rateLeft > 0 ? '平台限频，' + Math.ceil(rateLeft / 1000) + ' 秒后再试。'
      : gate > 0 ? '讲解中，平台冷却还剩 ' + gate + ' 秒。'
      : '讲解中，等待平台允许弹卡。';
    mainEl.title = status + ' 点击展开设置';
    if (panelEl) {
      $$('.tier', panelEl).forEach(function (b) { b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-tier')) === tier)); });
      var inf = panelEl.querySelector('.infinite'); inf.setAttribute('aria-pressed', String(infinite));
      var secondsRange = panelEl.querySelector('.sec-interval'); secondsRange.value = tier;
      secondsRange.style.setProperty('--fill', ((tier - 15) / 45 * 100) + '%');
      var minuteRange = panelEl.querySelector('.interval'); minuteRange.value = minutes;
      minuteRange.style.setProperty('--fill', ((minutes - 1) / 14 * 100) + '%');
      panelEl.querySelector('.sec-value').textContent = tier + ' 秒 + 1～3 秒';
      panelEl.querySelector('.min-value').textContent = minutes + ' 分钟';
      panelEl.querySelector('.interval-label').textContent = mode === 'min'
        ? '每 ' + minutes + ' 分钟弹卡'
        /* 秒档写「确认后」：计时锚点是平台确认返回那一刻，不是点击那一刻，
         * 加上 3~4 秒确认窗，两轮实际相隔 19~22 秒 —— 文案不能只写间隔。 */
        : '确认后 ' + (tier + 1) + '～' + (tier + 3) + ' 秒再弹';
      panelEl.querySelector('.count').textContent = '已弹 ' + rounds + ' 次';
      $$('[data-mode]', panelEl).forEach(function (group) {
        var selected = group.getAttribute('data-mode') === mode;
        group.setAttribute('aria-pressed', String(selected));
        group.querySelector('.mode-state').textContent = selected ? '当前档位' : '可切换';
      });
    }
    if (statusEl) statusEl.textContent = status + (!offAir && lastFeedback ? ' ' + lastFeedback : '');
  }

  /* ==========================================================
   * 九、设置
   * ========================================================== */

  /* ---------- 设置与冷却：本页优先，全局只当默认值 ----------
   *
   * ★ 2026-11-18 用户：「同一个浏览器开两个或多个平台的中控台，
   *   不要串起来，各干各的」。
   *   chrome.storage.local 是**整个扩展共享**的：两个标签页会读到同一份
   *   冷却时间戳 —— 这边弹一次、那边跟着进 15 秒冷却；档位也会互相覆盖。
   *   ⇒ 分两层：
   *     · 冷却起点**只存 sessionStorage**：按标签页隔离，刷新保留、关页即弃，
   *       绝不跨标签页传播。
   *     · 档位与自动开关：sessionStorage 是"本页当前值"，chrome.storage.local
   *       只当"新标签页的默认值" —— 本页的调节不干扰别的标签页。
   */
  function sGet(k) {
    try { return window.sessionStorage.getItem(k); } catch (e) { return null; }
  }
  function sSet(k, v) {
    try { window.sessionStorage.setItem(k, String(v)); } catch (e) { /* 无痕模式可能禁用 */ }
  }
  function sNum(k) {
    var raw = sGet(k);
    if (raw === null || raw === '') return null;
    var v = Number(raw);
    return Number.isFinite(v) ? v : null;
  }

  /** 本页生效 + 更新"新标签页的默认值"（后者失败不影响本页） */
  function saveSetting(key, value) {
    sSet(key, value);
    var obj = {};
    obj[key] = value;
    try {
      if (window.chrome && chrome.storage && chrome.storage.local) chrome.storage.local.set(obj);
    } catch (e) { /* 只是新标签页拿不到这个默认值 */ }
  }

  function setTier(v) {
    if (!Number.isInteger(v) || v < 15 || v > 60) return;
    tier = v;
    saveSetting(TIER_KEY, v);
    resetSchedule();
    noteDiag('间隔改为 ' + v + ' 秒', '已保存');
  }

  function setAuto(on, byUser) {
    autoOn = !!on;
    saveSetting(AUTO_KEY, autoOn);
    if (!autoOn) { pendingPop = null; busy = false; }
    else { failures = 0; nextAt = offAir ? 0 : Date.now() + intervalMs(); }
    updateBeat();
    paint();
    if (byUser) {
      noteDiag(autoOn ? '自动弹卡开启' : '自动弹卡关闭', autoOn ? '运行中' : '已停');
    }
  }

  function loadSettings(cb) {
    var ts = sNum(TIER_KEY);          // 本页当前值（优先级最高）
    var as = sGet(AUTO_KEY);
    var at = sNum(POP_AT_KEY);        // 本页冷却起点

    function apply(oTier, oAuto, saved) {
      if (ts !== null && Number.isInteger(ts) && ts >= 15 && ts <= 60) tier = ts;
      else if (Number.isInteger(oTier) && oTier >= 15 && oTier <= 60) tier = oTier;
      else tier = TIER_DEF;

      if (as === '1' || as === '0' || as === 'true' || as === 'false') autoOn = as === '1' || as === 'true';
      else if (oAuto === undefined || oAuto === null) autoOn = true;   // 装完即可用
      else autoOn = !!oAuto;

      storedPopAt = at === null ? 0 : at;
      saved = saved || {};
      mode = sGet('dybXhsLoopMode') || saved.dybXhsLoopMode || 'sec';
      if (mode !== 'min') mode = 'sec';
      var m = sNum('dybXhsLoopMinutes');
      if (m === null) m = Number(saved.dybXhsLoopMinutes || 5);
      minutes = m >= 1 && m <= 15 && m * 2 === Math.round(m * 2) ? m : 5;
      var inf = sGet('dybXhsLoopInfinite');
      infinite = inf === '0' || inf === 'false' ? false : inf === '1' || inf === 'true' ? true : saved.dybXhsLoopInfinite !== false;
      cb();
    }

    try {
      if (!(window.chrome && chrome.storage && chrome.storage.local)) { apply(null, null); return; }
      chrome.storage.local.get([TIER_KEY, AUTO_KEY, 'dybXhsLoopMode', 'dybXhsLoopMinutes', 'dybXhsLoopInfinite'], function (o) {
        o = o || {};
        apply(parseInt(o[TIER_KEY], 10), o[AUTO_KEY], o);
      });
    } catch (e) { apply(null, null); }
  }

  /* ==========================================================
   * 十、循环本体
   * ========================================================== */

  /** 换品重新计时，保留刚发过点击的硬冷却，避免跨商品连点。 */
  function syncLectureKey() {
    var card = currentCard();
    if (!card) return;
    var key = cardKey(card);
    if (!key) return;
    if (key !== lastLectureKey) {
      nextAt = Date.now() + intervalMs();
      noteDiag(cardName(card), '讲解目标已更新，重新计时');
    }
    lastLectureKey = key;
  }

  /**
   * 记「这一拍为什么没弹」。只在该原因**变化**时记一条，5 秒节流。
   *
   * ★ 2026-11-18 用户报「无法自动弹」：那时所有跳过路径都是静默的 ——
   *   自动关掉、当前无人讲、按钮不可点，全都一声不吭，诊断里只剩一条
   *   第一次成功的记录，等于没有线索。现在每个原因都会落到轨迹上。 */
  function noteSkip(why, scene) {
    if (why === lastSkipKey) return;
    var t = Date.now();
    if (t - lastSkipAt < 5000) return;
    lastSkipKey = why;
    lastSkipAt = t;
    noteDiag('未弹：' + why + (scene ? '｜现场: ' + scene : ''), '等待');
  }

  function tick() {
    if (!started || !shouldRun()) return;
    if (refreshBroadcast()) { paint(); return; }
    var now = Date.now();
    if (now - lastTickAt < 200) return;
    lastTickAt = now;
    scanRateLimitToast();
    checkPending();
    if (!autoOn) { noteSkip('自动未开启'); paint(); return; }
    if (busy) { paint(); return; }
    syncPlatformCooldown();

    if (!liveNow()) {
      /* 用户口径：讲解结束后不停表，等下一个讲解中的品 */
      noteSkip('当前无商品在讲');
      paint();
      return;
    }
    syncLectureKey();
    if (remaining() > 0) { paint(); return; }

    var r = popOnce('自动');
    if (r === 'pending') return;
    if (r === 'no-btn') {
      /* 「认不出弹卡按钮」是最常见的静默失败，把卡内按钮逐枚列出来 ——
       * 平台把文案改一版、按钮换成 div、或整行被置灰，一眼就能分辨。 */
      var card0 = currentCard();
      noteSkip('讲解商品暂时无法定位或平台按钮冷却中',
        card0 ? describeBtns(card0) : '没定位到在讲的卡');
      paint(); return;
    }
    paint();
  }

  /** 控件被平台重渲染清掉 / 被搬到别处 ⇒ 本拍重挂，不等两拍 */
  function heartbeat() {
    refreshBroadcast();
    if (!mount()) {
      missCount += 1;
      if (missCount === WARN_AFTER && !warned) {
        warned = true;
        noteDiag('插不上：没找到商品搜索框', '未注入');
        say('没找到商品列表工具栏', 'warning', {
          full: '页面上没找到「请输入商品名称」搜索框。'
            + '把调试面板里的结构报告发我。',
          keepHistory: false
        });
      }
    } else {
      alignControl();
      missCount = 0;
      warned = false;
      paint();
    }
  }

  /* ==========================================================
   * 十一、启停
   * ========================================================== */

  function shouldRun() {
    return flagsReady && onCtrlPage() && flags.xhsLoop !== false;
  }

  function apply() {
    if (!shouldRun()) {
      if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
      if (beatTimer) { clearInterval(beatTimer); beatTimer = null; }
      pendingPop = null; busy = false;
      updateBeat();
      unmount();
      return;
    }
    refreshBroadcast();
    mount();
    if (!beatTimer) beatTimer = setInterval(heartbeat, HEARTBEAT_MS);
    if (!tickTimer) tickTimer = setInterval(tick, TICK_MS);
    updateBeat();
    paint();
  }

  function start() {
    if (started) return;
    started = true;
    /* 探针没应答 ⇒ 接口判据不可用。3 秒还没握手就写进诊断 ——
     * 「没收到回执」和「探针根本没装上」在轨迹里必须能分开，
     * 否则又要在 80 字的结果段里猜一轮。 */
    setTimeout(function () {
      if (!popupProbe.ready) noteDiag('弹卡探针未应答', '接口回执判据不可用，退回界面凭据');
    }, 3000);
    /* 主动问安：主世界探针开场那声 ready 早于本脚本挂监听，必然听不到。
     * 连问三次（0/800/2000ms），拿到应答就不再打扰。 */
    [0, 800, 2000].forEach(function (ms) {
      setTimeout(function () {
        if (popupProbe.ready) return;
        try { window.postMessage({ source: 'DYC_XHS_POPUP_CMD', type: 'hello' }, '*'); } catch (e) { /* 忽略 */ }
      }, ms);
    });
    /* dycReadFlags() 返回 Promise —— 必须 .then */
    dycReadFlags().then(function (f) {
      flags = f || {};
      flagsReady = true;
      loadSettings(apply);
    }, function () { /* 读不到就等 onChanged 救场 */ });

    if (typeof dycWatchFlags === 'function') {
      dycWatchFlags(function (f) { flags = f || {}; flagsReady = true; apply(); });
    }
    window.addEventListener('dyc:pagechange', apply);
    window.addEventListener('resize', alignControl);
    document.addEventListener('click', function (e) {
      if (panelOpen && boxEl && !boxEl.contains(e.target)) setPanelOpen(false);
    }, true);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && panelOpen) { setPanelOpen(false); if (mainEl) mainEl.focus(); }
    });
    window.addEventListener('pagehide', function () { sendBeat(false); });
    window.addEventListener('pageshow', function () { beatOn = false; apply(); });
    var feedbackObserver = new MutationObserver(function (records) {
      if (boxEl && shouldRun() && (!boxEl.isConnected || (searchAnchor && !searchAnchor.isConnected))) mount();
      if (!pendingPop || !records.some(function (r) {
        var el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
        return el && !inOwnUI(el);
      })) return;
      inspectPending(); scanRateLimitToast();
    });
    feedbackObserver.observe(document.documentElement, { childList: true, characterData: true, attributes: true, attributeFilter: ['class', 'disabled', 'aria-disabled'], subtree: true });
    if (window.chrome && chrome.runtime && chrome.runtime.onMessage) {
      chrome.runtime.onMessage.addListener(function (msg) {
        if (msg && msg.type === 'dyc:beat') tick();
        return false;
      });
    }
  }

  /* 接口回执通道：页面世界的探针发 postMessage，这里收。开关关着也收（只进 8 条环形缓冲） */
  try { window.addEventListener('message', onPopupReceipt); } catch (e) { /* 兜底：挂不上就退回界面判据 */ }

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

  /* 自测入口（只读探针，不改行为） */
  window.__DYC_XHS_LOOP__ = {
    kindOfText: kindOfText,
    coolLeft: coolLeft,
    popOnce: popOnce,
    inLecture: inLecture,
    currentCard: currentCard,
    findPopBtn: findPopBtn,
    _tick: function () { lastTickAt = 0; tick(); },
    _checkPending: checkPending,
    _setMode: setMode,
    _intervalMs: intervalMs,
    _due: function () { nextAt = Date.now() - 1; },
    _setPopAt: function (t) { lastPopAt = t; storedPopAt = t; },
    _setTier: setTier,
    _setAuto: setAuto,
    _state: function () {
      return { tier: tier, autoOn: autoOn, lastPopAt: lastPopAt, rounds: rounds, busy: busy,
        nextAt: nextAt, mode: mode, minutes: minutes, infinite: infinite, failures: failures, beat: beatStatus, offAir: offAir,
        rateLeft: Math.max(0, rateLimitUntil - Date.now()),
        /* 两个口径分开暴露，供自测锁住「显示不掺平台闸」这条线 */
        intervalLeft: intervalLeft(), platformLeft: Math.max(0, platformWaitUntil - Date.now()) };
    },
    POP_MIN_MS: POP_MIN_MS
  };
})();
