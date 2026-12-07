/**
 * 小红书中控台 · 开播整页刷新（2026-12-07）
 * ============================================================
 * 用户现场（2026-12-07）：「小红书中控台，如果从未开播转入直播的状态，帮我附带
 *   一次页面刷新，不然自动讲解总是失败，但是刷新后接入直播态就解决了」。
 *
 * 为什么刷新能解决（不是猜，是现场事实）：
 *   中控台是 SPA，未开播→直播是一次**无重载**的状态转接。转接后页面里仍然是
 *   开播前那一份商品卡、那一份弹卡探针握手、那一份场次参数 —— 循环讲解拿到的
 *   是备播态数据，弹卡必然失败；整页重载把直播态重新拉一遍，链路才接得上。
 *
 * 因此本模块只做一件事：确认「本页是先未开播、之后进入直播」后，整页重载一次。
 *   ① 只认**跃迁**：进页面就已经在播 ⇒ 什么都不做（那种情况刷新是纯打断）。
 *   ② 只认**本页确认过未开播**：判据 = 可见且可用的「立即开播」按钮（或「未开播」
 *      字样），与 xhs-auto-loop / xhs-auto-refresh 的未开播判据同源同口径。
 *   ③ 在播信号 = 「结束直播 / 下播 / 关播 / 结束本场直播」按钮，或商品卡内
 *      「结束讲解」。连续两拍都命中才动手（平台重渲染的那一拍判到一半是常态）。
 *
 * ★ 与「自动刷新」不是同一件事（用户 2026-12-07 特意纠正过）：
 *   xhs-auto-refresh.js 那枚圆钮点的是商品栏的原生刷新图标，只重取商品列表；
 *   这里刷的是**整个页面**（location.reload），页面内所有脚本重新装载。
 *
 * ★ 防刷死循环（这是本模块最危险的地方，三道闸都留着）：
 *   ① 跃迁只在本页发生一次 —— reload 之后页面已是直播态，未开播判据不再成立；
 *   ② 同一标签页冷却 10 分钟，且一个标签页会话最多 3 次（sessionStorage 记账，
 *      刷新后仍有效）；
 *   ③ 倒计时期间用户打字或按 Esc 即取消，取消后本页不再刷。
 *
 * ★ 为什么「点击页面不取消」（2026-12-07 实现取舍，用户口径是「点一下就取消」）：
 *   直播中控台上主播几乎每秒都在点商品卡、点按钮。若任何点击都取消，跃迁发生时
 *   只要主播动一下手，刷新就永远发不出去 —— 功能在最需要的场景里失效。
 *   所以取消只绑「正在输入」与 Esc 这两个明确表示「现在别动我页面」的动作。
 *
 * 节奏：1 秒一拍，只读文本、命中后才读一次矩形；不开 MutationObserver。
 * 开关：xhsLiveReload（分组 xhsLive，默认开）；关掉即全程不刷。
 * 消息：三段式「开播刷新 ｜ 本场已开播 ｜ 5 秒后刷新」。
 * ============================================================
 */
(function () {
  'use strict';

  if (window.__dycXhsLiveReloadLoaded) return;
  window.__dycXhsLiveReloadLoaded = true;

  /* ==========================================================
   * 一、常量（铁律 24：全部声明在最早调用点之前）
   * ========================================================== */

  var SOURCE = '开播刷新';                 // 三段式来源词（与弹窗 label 主干一致）

  var TICK_MS = 1000;                      // 一拍 1 秒：只读 DOM 文本，便宜
  var CONFIRM_TICKS = 2;                   // 在播信号连续两拍才认
  var GONE_TICKS = 5;                      // 在播信号连续五拍消失才认「本场结束」
  var COUNTDOWN_MS = 5000;                 // 用户 2026-12-07 定：倒计时 5 秒
  var COOL_MS = 600000;                    // 同一标签页 10 分钟内不重复刷
  var MAX_PER_SESSION = 3;                 // 一个标签页会话的刷新上限
  var STORE_KEY = 'dybXhsLiveReloadAt';    // sessionStorage：刷新时刻账本

  /** 未开播文案（必须完全相等 —— 短词做包含匹配会误伤「开始直播倒计时」之类） */
  var OFF_TEXTS = ['未开播'];

  /** 未开播主按钮（可见且可用即确认未开播） */
  var OFF_BTN = '立即开播';

  /** 在播主按钮文案（中控台只在直播中出现） */
  var LIVE_TEXTS = ['结束直播', '下播', '关播', '结束本场直播'];

  /** 商品卡内的在讲证据：出现它 = 平台已进入直播态 */
  var LECTURE_TEXT = '结束讲解';

  /** 文案长度上限：按钮文案再长就不可能是这两类词 */
  var MAX_BTN_LEN = 10;

  /** 浮层：两边都不算数（浮层里的按钮不代表页面主状态） */
  var OVERLAY_SEL = '.d-drawer,.d-modal,.d-dialog,[role="dialog"]';

  /** 未开播判据额外剪掉商品/评论列表：那里出现过「立即开播」的误命中历史，
   *  列表里的按钮不代表页面主按钮。在播判据**不能**剪它 ——
   *  「结束讲解」本来就在卡片动作行里（剪了就等于永远判不出在播）。 */
  var OFF_SKIP_SEL = '.goods-card-list,.comment-list,' + OVERLAY_SEL;

  /** 「立即开播」重找节流：找不到时 2 秒才重扫一次，别每拍全页扫按钮 */
  var FIND_OFF_MS = 2000;

  /* ==========================================================
   * 二、状态
   * ========================================================== */

  var enabled = true;
  var flagsReady = false;
  var timer = null;
  var started = false;

  var armed = false;             // 本页已确认过「未开播」
  var liveHits = 0;              // 连续命中在播信号的拍数
  var goneTicks = 0;             // 连续「在播信号消失」的拍数（判本场结束）
  var state = 'idle';            // idle | armed | counting | cooldown | done | cancelled
  var untilAt = 0;               // 倒计时截止时刻
  var shownSec = -1;             // 上一次绘出的剩余秒数（避免每拍重写状态栏）
  var offBtn = null;             // 缓存的「立即开播」按钮
  var findOffAt = 0;             // 下次允许重找「立即开播」的时刻

  /* ==========================================================
   * 三、小工具
   * ========================================================== */

  function now() { return Date.now(); }

  function onPage() {
    try {
      var pat = window.DYC_PAGE_PATTERNS;
      return !!(pat && pat.xhsCtrl && pat.xhsCtrl.test(location.href));
    } catch (e) { return false; }
  }

  /** 归一化：去掉所有空白（平台文案里常有全角空格与换行） */
  function norm(s) {
    return String(s == null ? '' : s).replace(/[\s\u3000]+/g, '');
  }

  /** 扩展自己注入的节点（判据用 id / class 前缀，不认文案） */
  function isExtNode(el) {
    if (!el || el.nodeType !== 1) return false;
    var id = el.id ? String(el.id) : '';
    if (/^(dyc|dyb)[-_]/.test(id)) return true;
    var cls = el.className && typeof el.className === 'string' ? el.className : '';
    return /(^|\s)(dyc|dyb)[-_]/.test(cls);
  }

  function insideExt(el) {
    var p = el;
    var depth = 0;
    while (p && depth < 40) {
      if (isExtNode(p)) return true;
      p = p.parentElement;
      depth++;
    }
    return false;
  }

  /** 有真实尺寸才叫可见。只对「文本已命中」的候选读，不预先扫一遍 */
  function visible(el) {
    if (!el || !el.isConnected) return false;
    try { return el.getClientRects().length > 0; } catch (e) { return false; }
  }

  function enabledBtn(el) {
    if (!el) return false;
    try {
      if (el.disabled) return false;
      if (el.getAttribute('aria-disabled') === 'true') return false;
    } catch (e) { return false; }
    return true;
  }

  function noteDiag(detail, result) {
    try {
      var d = window.__dycDiag;
      if (d && typeof d.note === 'function') d.note(SOURCE, detail, result);
    } catch (e) { /* 诊断失败不许影响功能 */ }
  }

  function say(message, type, opts) {
    try {
      if (typeof setStatus === 'function') {
        setStatus(message, type, Object.assign({ source: SOURCE }, opts || {}));
      }
    } catch (e) { /* 消息盒子不可用不影响刷新本身 */ }
  }

  /* ==========================================================
   * 四、两路判据
   * ========================================================== */

  /**
   * 未开播：可见且可用的「立即开播」按钮。
   *
   * 缓存命中的按钮每拍只读一次矩形；找不到才按 FIND_OFF_MS 节流重扫。
   * 重扫范围是 root 内的 button / [role=button]，先做纯文本匹配
   * （不触发布局），命中后才判可见 —— 顺序反了就是每拍强制重排一轮。
   */
  function probeOffAir(root) {
    /* ★ 缓存命中也要复核**文案**：开播那一刻平台往往是把同一个按钮的文案从
     *   「立即开播」改成「结束直播」，节点不换、id 不换。只看「还在、还可见、
     *   还可用」就等于永远判成未开播 —— 实测会变成「开播后每 5 秒刷一次页」。 */
    if (offBtn && offBtn.isConnected && visible(offBtn) && enabledBtn(offBtn)
        && norm(offBtn.textContent) === OFF_BTN) return true;
    offBtn = null;

    var t = now();
    if (t < findOffAt) return false;
    findOffAt = t + FIND_OFF_MS;

    var cands;
    try { cands = root.querySelectorAll('button, [role="button"], a'); } catch (e) { return false; }
    for (var i = 0; i < cands.length; i++) {
      var el = cands[i];
      var label = norm(el.textContent);
      if (!label || label.length > MAX_BTN_LEN) continue;
      if (label !== OFF_BTN) continue;
      if (insideExt(el)) continue;
      if (el.closest(OFF_SKIP_SEL)) continue;
      if (!visible(el)) continue;
      if (!enabledBtn(el)) continue;
      offBtn = el;
      return true;
    }

    /* 兜底：页面上明写着「未开播」也算（按钮可能被平台换成纯文字标签）。
     * 只看叶子节点，避免把整块容器文本读进来。 */
    try {
      var spans = root.querySelectorAll('span, div');
      for (var j = 0; j < spans.length; j++) {
        var s = spans[j];
        if (s.children && s.children.length) continue;
        if (insideExt(s) || s.closest(OFF_SKIP_SEL)) continue;
        var txt = norm(s.textContent);
        if (!txt || txt.length > MAX_BTN_LEN) continue;
        for (var k = 0; k < OFF_TEXTS.length; k++) {
          if (txt === OFF_TEXTS[k] && visible(s)) return true;
        }
      }
    } catch (e) { /* 兜底失败就当没确认，宁可不动 */ }
    return false;
  }

  /** 商品卡动作行的候选：平台里「下架/置顶/弹卡/结束讲解」四枚按钮，
   *  其中「结束讲解」在真机上是 div 而非 button（2026-11-18 结构报告实测），
   *  只查 button/[role=button] 会漏掉它 —— 所以按 class 末段一起纳入候选。 */
  var ACTION_CAND = 'button, [role="button"], a, [class*="action-btn"]';

  /**
   * 在播：主按钮文案，或商品卡内的「结束讲解」。
   *
   * 一次候选扫描，先文本后可见；范围限定在 root，浮层与扩展子树不算数。
   * 这里**不**剪商品列表 —— 「结束讲解」就在卡片动作行里。
   */
  function probeLive(root) {
    var cands;
    try { cands = root.querySelectorAll(ACTION_CAND); } catch (e) { return false; }
    for (var i = 0; i < cands.length; i++) {
      var el = cands[i];
      var label = norm(el.textContent);
      if (!label || label.length > MAX_BTN_LEN) continue;
      if (insideExt(el) || el.closest(OVERLAY_SEL)) continue;
      var hit = (label.indexOf(LECTURE_TEXT) >= 0);
      if (!hit) {
        for (var k = 0; k < LIVE_TEXTS.length; k++) {
          if (label.indexOf(LIVE_TEXTS[k]) >= 0) { hit = true; break; }
        }
      }
      if (!hit) continue;
      if (visible(el)) return true;
    }
    return false;
  }

  /* ==========================================================
   * 五、刷新账本（sessionStorage，刷新后仍有效）
   * ========================================================== */

  function readLog() {
    try {
      var a = JSON.parse(sessionStorage.getItem(STORE_KEY) || '[]');
      return Array.isArray(a) ? a.filter(function (t) { return typeof t === 'number' && t > 0; }) : [];
    } catch (e) { return []; }
  }

  function writeLog(list) {
    try {
      sessionStorage.setItem(STORE_KEY, JSON.stringify(list.slice(-MAX_PER_SESSION)));
    } catch (e) { /* 存不下就只靠本页状态，宁可少刷不可多刷 */ }
  }

  /** 冷却中？冷却 = 距上次刷新不足 COOL_MS，或本会话已达上限 */
  function cooled() {
    var log = readLog();
    if (!log.length) return false;
    if (log.length >= MAX_PER_SESSION) return true;
    var last = log[log.length - 1];
    return now() - last < COOL_MS;
  }

  /* ==========================================================
   * 六、倒计时与刷新
   * ========================================================== */

  function paintCountdown(sec) {
    if (sec === shownSec) return;
    shownSec = sec;
    say('本场已开播', 'running', {
      count: sec > 0 ? sec + ' 秒后刷新' : '正在刷新',
      keepHistory: true,
      histKey: 'xhs-live-reload',
      full: '确认本页是从未开播转入直播，' + COUNTDOWN_MS / 1000 + ' 秒后整页刷新一次，'
        + '让循环讲解接到直播态。倒计时内按 Esc 可取消。'
    });
  }

  function beginCountdown() {
    if (cooled()) {
      state = 'cooldown';
      noteDiag('本场已开播', '冷却中，本次不刷新（避免反复刷页）');
      /* 不刷新也必须有声 —— 否则用户看到「开播了但页面没动」，只会以为是功能坏了。
       * 这条走 warning 不进盒子（一次性回声），现场靠诊断轨迹回看。 */
      say('本场已开播', 'warning', {
        count: '本次不刷新',
        keepHistory: false,
        full: '本页刚刷过（10 分钟内）或本次会话已刷满 3 次，为避免反复刷页，本次不自动刷新。'
      });
      return;
    }
    state = 'counting';
    untilAt = now() + COUNTDOWN_MS;
    shownSec = -1;
    noteDiag('本场已开播', COUNTDOWN_MS / 1000 + ' 秒后整页刷新');
    paintCountdown(Math.ceil(COUNTDOWN_MS / 1000));
  }

  function doReload() {
    var log = readLog();
    log.push(now());
    writeLog(log);
    state = 'done';
    stop();
    noteDiag('整页刷新', '已重载，页面重新接入直播态');
    try { location.reload(); } catch (e) { /* 环境不允许就静默放弃，不喊成功 */ }
  }

  /** 倒计时内取消（Esc / 正在输入时） */
  function cancel(why) {
    if (state !== 'counting') return;
    state = 'cancelled';
    untilAt = 0;
    shownSec = -1;
    noteDiag('取消刷新', why);
    say('本场已开播', 'warning', {
      count: '已取消刷新',
      keepHistory: true,
      histKey: 'xhs-live-reload',
      full: '已取消本次整页刷新（' + why + '）。本页不再自动刷新，需要时手动刷一次即可。'
    });
  }

  /* ==========================================================
   * 七、拍子
   * ========================================================== */

  function tick() {
    if (!enabled || !onPage()) { stop(); return; }

    if (state === 'counting') {
      var left = untilAt - now();
      if (left <= 0) { doReload(); return; }
      paintCountdown(Math.ceil(left / 1000));
      return;
    }
    if (state === 'done') return;

    var root = document.querySelector('.control-container');
    if (!root) return;

    /* 粘住状态（冷却 / 已取消）的解锁判据是「在播信号**持续消失**」——
     *  说明本场结束、进入了新一轮场次，闸门重新抬起来。
     *  ★ 为什么不用「未开播」按钮判定解锁：下播到再开播之间的窗口可能只有一两秒，
     *    而「立即开播」按钮的重找有 2 秒节流，那一拍刚好被跳过去 ——
     *    结果下一场永远不刷（自测 E4 就是按这条抓出来的）。
     *  ★ 为什么要求「持续」消失：平台重渲染的那一拍漏掉一个按钮是常态，
     *    单拍没信号不能算下播，否则直播中每漏一拍就重新武装一次。 */
    if (state === 'cooldown' || state === 'cancelled') {
      if (probeLive(root)) { goneTicks = 0; return; }
      goneTicks += 1;
      if (goneTicks < GONE_TICKS) return;
      goneTicks = 0;
      armed = false;
      liveHits = 0;
      state = 'idle';
      noteDiag('本场结束', '等下一场开播后再刷新');
      return;
    }

    if (!armed) {
      if (!probeOffAir(root)) return;
      armed = true;
      liveHits = 0;
      goneTicks = 0;
      state = 'armed';
      noteDiag('确认未开播', '等待开播后整页刷新');
      return;
    }

    if (probeLive(root)) {
      goneTicks = 0;
      liveHits += 1;
      if (liveHits >= CONFIRM_TICKS) beginCountdown();
      return;
    }

    /* 已武装之后在播信号消失：多半是本场结束（下播）。
     * 连续 GONE_TICKS 拍都没有 ⇒ 重新回到「等下一场」，
     * 下一拍起由 probeOffAir 再确认一次未开播，然后重新武装。 */
    liveHits = 0;
    goneTicks += 1;
    if (goneTicks >= GONE_TICKS) {
      armed = false;
      goneTicks = 0;
      state = 'idle';
      noteDiag('本场结束', '等下一场开播后再刷新');
    }
  }

  /* ==========================================================
   * 八、输入与 Esc（取消的唯二入口）
   * ========================================================== */

  function onType(event) {
    var t = event.target;
    if (!t || t.nodeType !== 1) return;
    try {
      if (!t.matches('input,textarea,[contenteditable="true"]')) return;
    } catch (e) { return; }
    cancel('正在输入');
  }

  function onKey(event) {
    if (event.key !== 'Escape') return;
    cancel('按了 Esc');
  }

  /* ==========================================================
   * 九、启停
   * ========================================================== */

  function shouldRun() {
    return flagsReady && enabled && onPage();
  }

  function reset() {
    armed = false;
    liveHits = 0;
    goneTicks = 0;
    state = 'idle';
    untilAt = 0;
    shownSec = -1;
    offBtn = null;
    findOffAt = 0;
  }

  function sync() {
    if (!shouldRun()) { stop(); return; }
    if (timer !== null) return;
    timer = setInterval(tick, TICK_MS);
    document.addEventListener('input', onType, true);
    document.addEventListener('keydown', onKey, true);
    tick();
  }

  function stop() {
    if (timer !== null) clearInterval(timer);
    timer = null;
    document.removeEventListener('input', onType, true);
    document.removeEventListener('keydown', onKey, true);
  }

  function apply(f) {
    flagsReady = true;
    enabled = f ? f.xhsLiveReload !== false : true;
    if (enabled) sync(); else stop();
  }

  function start() {
    if (started) return;
    started = true;
    if (typeof dycReadFlags !== 'function') { flagsReady = true; enabled = true; sync(); return; }
    dycReadFlags().then(function (f) { apply(f); }, function () { flagsReady = true; sync(); });
    if (typeof dycWatchFlags === 'function') {
      dycWatchFlags(function (f) { apply(f); });
    }
    /* SPA 换路由不重载 document：切出中控台即停表，切回时状态从零重来
     * （「确认过未开播」只对本页有效，换页后必须重新确认）。 */
    window.addEventListener('dyc:pagechange', function () { reset(); sync(); });
    window.addEventListener('pageshow', function () { sync(); });
  }

  /* 自测入口（只读探针 + 一个受控重置，不改生产行为） */
  window.__DYC_XHS_LIVE_RELOAD__ = {
    _tick: tick,
    _state: function () {
      return { enabled: enabled, armed: armed, state: state, liveHits: liveHits,
        goneTicks: goneTicks, untilAt: untilAt, cooled: cooled() };
    },
    _cancel: cancel,
    _reset: reset
  };

  (function boot() {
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
