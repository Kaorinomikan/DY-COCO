/**
 * 视频号 · 自动循环讲解（顶栏贴片 + 下拉面板）
 * ============================================================
 * 【需求（2026-12-13 用户定稿，评审稿 v7）
 *   docs/design/视频号中控台-自动循环讲解-评审稿.html】
 *   「学习对象是抖店那个自动循环讲解，把核心要素复制过来，UI 按微信小店风格改」。
 *   挂点经四轮纠正，最终口径：
 *     ① 不做成平台原生控件、不占平台控件组的位；
 *     ② 是注进顶栏的一个**贴片**，跟全能搜索框、定位框同一路子（absolute 浮层，
 *        加固防残影）；
 *     ③ **紧贴「定位」按钮右缘 + 12px** —— 定位在哪就贴哪，按它实际矩形算；
 *     ④ 平台控件（结束直播等）零位移；定位右边原本是「粘贴加车」（我们自己的），
 *        贴片插进去后它顺势让到贴片右边 8px。
 *   计时口径（对齐小红书那版）：
 *     **实际间隔 = 档位 + 1~3 秒随机**：15 档跑 16~18 秒，分钟档同理整分钟 +1~3 秒。
 *   找货口径（对齐全能搜索）：
 *     **不点平台商品搜索框**（它走平台内部检索，慢、结果不可预期、还会丢讲解状态）；
 *     直接在页面上已加载的商品行里本地筛：商品名 + 商品ID + 价格三组并集、
 *     空格 AND、子串匹配、¥/￥ 与千分位归一；命中滚到行 + 高亮 + 点数 n/m。
 *
 * 【跟品，不选品】
 *   谁在讲就跟谁：认「行内按钮写着 结束讲解 / 取消讲解」或行内有「讲解中」标记
 *   的那一行，用行内 `ID:1000…` 当稳定键。换品自动重新计时。
 *
 * 【到点续讲】
 *   结束讲解 → 等按钮翻回「讲解」→ 立刻点「讲解」→ 等翻成「结束讲解」。
 *   比抖店版少一步（那边中间还要弹讲解卡）。
 *
 * ★ 2026-12-16 真机排障（点「结束讲解」永远不翻转、3 次熔断）：
 *   平台（Vue）行内结构 = `.promoting-wrap > span.action-link > span.not-promoting`，
 *   三层文本都是「结束讲解」，且 action-link 与 not-promoting 同为 96×32；
 *   Vue 的 click 监听**只挂最内层 span**，而原「取面积最小」在等面积时留了排在前面的
 *   外层 action-link ⇒ 点了没反应。判据改为「取最深的那层」。
 *   点击同时按真人顺序派发 pointerdown→mousedown→pointerup→mouseup→click，全部带
 *   composed:true（页面在 wujie 的 shadowRoot 里，合成事件不带 composed 跨不出边界）。
 *
 * 【三档布局 / 两个界面】
 *   顶栏属页面级，不在 wx-live-layout 改的那几个节点里，所以 A 原生 / B 常规 /
 *   C 极简 下贴片都不动。布局切换重建节点时靠 1 秒心跳补回。
 *   「直播控制台」那页的 URL 仓库里查不到，所以本文件**不写第二套判据**：
 *   只要页面上有「讲过/在讲」的商品行 + 顶栏锚点（定位盒或结束直播），
 *   同一份代码就贴同一个位置 —— 有锚点才挂，没锚点绝不摆到屏幕角上。
 * ★ 2026-12-16 用户定：直播商品在售页（/platform/live/commodity/*，含
 *   commodity/onsale/index）**取消自动循环讲解** —— 该页不挂贴片、不建面板；
 *   中控台 liveBuild 与直播控制台照旧。PAGE_RE 排除 commodity 段。
 *
 * 【开关】wxAutoLoop（视频号助手组，默认开，只属于微信这支）。
 *   ★ dycReadFlags() 返回 Promise。
 *
 * 【铁律】注入控件固定 px + Shadow DOM 隔离（15）；位置只用 px、滚动按帧校位；
 *   消息三段式「自动循环讲解 ｜ 商品名 ｜ 第 N 轮」；状态存 dybWxAutoLoop*。
 * ============================================================
 */
(function dycWxAutoLoop() {
  'use strict';

  if (window.__DYC_WX_LOOP__) return;

  /* ---------- 常量 ---------- */

  var SLOT_ID = 'dyc-wx-loop';
  var PANEL_ID = 'dyc-wx-loop-panel';
  var CLUSTER_ID = 'dyc-wx-tb-cluster';
  var LOCATE_ID = 'dyc-wx-locate';
  var PASTE_ID = 'dyc-wxcartpaste-btn';

  var SLOT_W = 200;
  var SLOT_H = 34;
  var SLOT_W_NARROW = 176;
  var PANEL_W = 344;
  var GAP_LOCATE = 12;        // 贴片左缘 = 定位盒右缘 + 12
  var GAP_PASTE = 8;          // 粘贴加车让到贴片右边 8

  var SOURCE = '自动循环讲解';   // 三段式来源词（已在来源词表登记）

  var TIERS = [15, 30, 45, 60];
  var TIER_DEF = 30;
  var MIN_DEF = 5;
  var MIN_MAX = 15;

  var TICK_MS = 1000;         // 拍子：只读 DOM，便宜
  var BEAT_MS = 1000;         // 挂点自愈
  var VERIFY_MS = 5000;       // 点完「结束讲解」等按钮翻转
  var FLIP_WAIT_MS = 7000;    // 点完「讲解」等它在讲
  var MAX_FAILS = 3;          // 连续失败熔断
  var BACKOFF_1 = 30000;
  var BACKOFF_2 = 60000;
  var LOST_GIVEUP = 15 * 60 * 1000;  // 连续找不到行超过 15 分钟才真放弃
  var WARN_AFTER = 6;         // 6 拍插不上报一次人话
  var LOAD_WAIT_MS = 180000;  // 页面主体还没渲染出来时不报「未注入」；与布局最长等 3 分钟同口径

  /* 中控台 liveBuild 与直播控制台都在 /platform/live/ 下；
     直播商品（commodity/*，含在售页 commodity/onsale/index）不挂 —— 2026-12-16 用户定 */
  var PAGE_RE = /^\/platform\/live\/(?!commodity(?:\/|$))/;

  var ROW_SEL = '.table-row-wrap';
  var TITLE_SEL = '.textoverflow-popover-wrap';
  var STOP_TEXTS = ['结束讲解', '取消讲解', '停止讲解'];
  var START_TEXTS = ['讲解', '开始讲解'];
  var MARK_TEXTS = ['讲解中', '正在讲解', '讲解中…', '讲解中...'];

  var TIER_KEY = 'dybWxAutoLoopSec';
  var ON_KEY = 'dybWxAutoLoopOn';
  var MODE_KEY = 'dybWxAutoLoopMode';
  var MIN_KEY = 'dybWxAutoLoopMinutes';
  var INF_KEY = 'dybWxAutoLoopInfinite';

  var SKIP_ATTR = 'data-dyc-skip';
  var OWN_IDS = [SLOT_ID, PANEL_ID, LOCATE_ID, PASTE_ID,
    'dyb-status-bar', 'dyb-debug-panel', 'dyb-dialog-root',
    'dyc-wx-omni-btn', 'dyc-wx-omni-bar'];

  /* ---------- 运行态 ---------- */

  var flags = {};
  var flagsReady = false;
  var running = false;        // 本页要不要活着（页面作用域 + 开关）
  var mounted = false;
  var slotHost = null;        // 贴片宿主（在顶栏里，absolute）
  var panelHost = null;       // 面板宿主（document.body，fixed）
  var capEl = null;
  var panelEl = null;
  var topbar = null;          // 顶栏那一行（贴片的定位基准）
  var topbarBackup = null;    // 我们给顶栏补的 position:relative 的原值
  var pasteEl = null;
  var missCount = 0;
  var warned = false;
  var lastWarnAt = 0;
  var runSince = 0;

  var tickTimer = null;
  var beatTimer = null;
  var mountTimer = 0;
  var rafPending = false;

  var st = {
    on: false,
    mode: 'sec',            // sec / min
    sec: TIER_DEF,
    min: MIN_DEF,
    infinite: false,
    phase: 'idle',          // idle / run / wait / busy / err
    remain: 0,              // 距下次续讲还有几秒（err 时是退避秒数）
    rounds: 0,
    fails: 0,
    target: '',             // 当前在讲商品的稳定键（行内 ID）
    targetName: '',
    lostSince: 0,
    lostHeight: 0,
    msgName: '—',
    msgResult: '暂无动作'
  };

  var panelOpen = false;
  var searchHits = { list: [], at: 0, q: '' };
  var rowCache = { at: 0, list: [] };
  var anchorCache = { at: 0, end: null, locate: null };
  var glowTimers = [];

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

  /** 自家节点的判定：沿祖先链找 data-dyc-skip / 自家根 id（closest 不跨 shadow） */
  function isOwn(el) {
    if (!el || el.nodeType !== 1) return true;
    var node = el, guard = 0;
    try {
      while (node && guard++ < 40) {
        if (node.nodeType === 1) {
          if (node.getAttribute && node.getAttribute(SKIP_ATTR) !== null) return true;
          var nid = node.id || '';
          for (var i = 0; i < OWN_IDS.length; i++) if (nid === OWN_IDS[i]) return true;
        }
        node = (node.nodeType === 11) ? node.host : node.parentNode;
      }
    } catch (e) { return false; }
    return false;
  }

  function deepAll(sel, root) {
    try {
      if (!root && window.dycWxDeep && typeof window.dycWxDeep.queryAll === 'function') {
        return window.dycWxDeep.queryAll(sel);
      }
    } catch (e) { /* 退化到顶层文档 */ }
    try { return (root || document).querySelectorAll(sel); } catch (e2) { return []; }
  }

  function deepOne(sel) {
    var list = deepAll(sel);
    return list.length ? list[0] : null;
  }

  function rootOf(el) {
    try {
      if (window.dycWxDeep && typeof window.dycWxDeep.rootOf === 'function') {
        return window.dycWxDeep.rootOf(el);
      }
    } catch (e) { /* 退化 */ }
    try { return el.getRootNode ? el.getRootNode() : document; } catch (e2) { return document; }
  }

  function say(message, type, opts) {
    try {
      if (typeof setStatus === 'function') {
        setStatus(message, type, Object.assign({ source: SOURCE }, opts || {}));
      }
    } catch (e) { /* 消息盒子不可用不影响循环 */ }
  }

  var recentNotes = [];       // 最近几条诊断流水（给诊断报告第五段用）
  function noteDiag(detail, result) {
    try {
      var d = window.__dycDiag;
      if (d && typeof d.note === 'function') d.note(SOURCE, detail, result);
    } catch (e) { /* 诊断失败不许影响循环 */ }
    try {
      var now = new Date();
      var hh = ('0' + now.getHours()).slice(-2) + ':' + ('0' + now.getMinutes()).slice(-2) + ':' + ('0' + now.getSeconds()).slice(-2);
      recentNotes.push(hh + ' ' + detail + (result ? ' → ' + result : ''));
      if (recentNotes.length > 8) recentNotes.shift();
    } catch (e2) { /* 诊断失败不许影响循环 */ }
  }

  function mmss(sec) {
    var s = Math.max(0, Math.round(sec));
    var m = Math.floor(s / 60), r = s % 60;
    return (m < 10 ? '0' : '') + m + ':' + (r < 10 ? '0' : '') + r;
  }

  function shortName(n) {
    var m = /【([^】]+)】/.exec(n || '');
    if (m) return m[1];
    return clean(n || '').slice(0, 8) || '当前商品';
  }

  /* ---------- 商品行识别 ---------- */

  /**
   * 节点深度（跨 shadow 边界也数）：同一段文案常被好几层容器包着
   * （真机 2026-12-16：`.promoting-wrap` > `span.action-link` > `span.not-promoting` 文本都是「结束讲解」）。
   */
  function depthOf(el) {
    var d = 0, node = el;
    try {
      while (node && d < 400) {
        if (node.parentNode) { node = node.parentNode; d += 1; }
        else if (node.host) { node = node.host; d += 1; }
        else break;
      }
    } catch (e) { /* 深度只用于排序 */ }
    return d;
  }

  /**
   * 行内找「文案恰好是这几个短词之一」的元素。
   * 为什么不按类名：平台类名带构建哈希；按钮也可能是 div。
   *
   * ★ 2026-12-16 真机根因：平台（Vue）把 click 监听挂最内层文案 span 上
   *   （`div.promoting-wrap > span.action-link > span.not-promoting`），三层文本
   *   完全一样「结束讲解」，而 action-link 与 not-promoting 面积都是 96×32。
   *   原判据「取面积最小、相等留先出现的」选中的是外层的 action-link ——
   *   点外层不会向下触发内层的监听器，表现就是「点了结束讲解没翻转」，连试 3 次熔断。
   *   ⇒ 先选**最深**的那层（文案真正落在的最内层元素），同深度再取面积最小。
   *   点最内层既能直达挂在它上面的监听，也会照常冒泡到外层任何委托监听。
   */
  function textElIn(scope, texts) {
    var cands;
    try { cands = scope.querySelectorAll('button,[role="button"],a,div,span'); } catch (e) { return null; }
    var matched = [];
    for (var i = 0; i < cands.length; i++) {
      var el = cands[i];
      if (isOwn(el)) continue;
      var t = clean(el.textContent);
      if (!t || t.length > 8) continue;
      if (texts.indexOf(t) < 0) continue;
      var r;
      try { r = el.getBoundingClientRect(); } catch (e2) { continue; }
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.width > 220 || r.height > 56) continue;
      matched.push({ el: el, area: r.width * r.height, depth: depthOf(el) });
    }
    if (!matched.length) return null;
    var maxDepth = 0;
    for (i = 0; i < matched.length; i++) if (matched[i].depth > maxDepth) maxDepth = matched[i].depth;
    var best = null, bestArea = 1e9;
    for (i = 0; i < matched.length; i++) {
      var m = matched[i];
      if (m.depth !== maxDepth) continue;
      if (m.area < bestArea) { bestArea = m.area; best = m.el; }
    }
    return best;
  }

  function idOf(row) {
    var m = /ID\s*[:：]\s*(\d{6,})/i.exec(String((row && row.textContent) || ''));
    return m ? m[1] : '';
  }

  function nameOf(row) {
    var el = null;
    try { el = row.querySelector(TITLE_SEL); } catch (e) { el = null; }
    if (!el) {
      try { el = row.querySelector('.commodity-abstract'); } catch (e2) { el = null; }
    }
    var t = el ? clean(el.textContent) : '';
    if (t) return t;
    var raw = clean(String((row && row.textContent) || ''));
    return raw.slice(0, 60);
  }

  function priceOf(row) {
    var m = /[¥￥]\s*([\d,]+(?:\.\d+)?)/.exec(String((row && row.textContent) || ''));
    return m ? m[1].replace(/,/g, '') : '';
  }

  /**
   * 行状态：live（在讲）/ idle（可开讲）/ none（认不出）。
   *
   * ★ 只读行文本、不逐元素扫：一拍要对 60+ 行判状态，逐行 querySelectorAll
   *   会到每秒几百次。切词表在文案层面就够分：
   *   「结束讲解 / 取消讲解 / 停止讲解 / 讲解中 / 正在讲解」⇒ 在讲；
   *   只有「讲解 / 开始讲解」⇒ 可开讲。
   *   真要点击时才 textElIn 精确找那一个可点元素（一次只对一行）。
   */
  function stateOf(row) {
    if (!row || !row.isConnected) return 'none';
    var t = String(row.textContent || '');
    if (/结束讲解|取消讲解|停止讲解|讲解中|正在讲解/.test(t)) return 'live';
    if (/讲解/.test(t)) return 'idle';
    return 'none';
  }

  /** 这一行是不是商品行：有价格或 ID、行高正常、有讲解类按钮 */
  function isGoodRow(row) {
    if (!row || isOwn(row) || !visible(row)) return false;
    var r = row.getBoundingClientRect();
    if (r.height < 28 || r.width < 180) return false;
    var txt = String(row.textContent || '');
    if (!txt) return false;
    if (!/讲解/.test(txt)) return false;
    if (!/[¥￥]/.test(txt) && !/ID\s*[:：]\s*\d{6,}/i.test(txt)) return false;
    return true;
  }

  /** 当前页所有商品行（300ms 缓存：一拍里多处调用只扫一次） */
  function rows() {
    var now = Date.now();
    if (now - rowCache.at < 300) return rowCache.list;
    var all = deepAll(ROW_SEL);
    var out = [];
    for (var i = 0; i < all.length; i++) if (isGoodRow(all[i])) out.push(all[i]);
    rowCache = { at: now, list: out };
    return out;
  }

  /** 页面主体（商品行）是否已经渲染出来：视频号中控台是微前端，首屏
   *  十几秒才出商品行（2026-12-16 报告：开机 13 秒才认出 117 行）。
   *  行还没出来时顶栏锚点暂未挂上属正常加载，不能算「未注入」报给用户。 */
  function contentReady() {
    try { return rows().length > 0; } catch (e) { return false; }
  }

  function findRowByKey(key) {
    if (!key) return null;
    var list = rows();
    for (var i = 0; i < list.length; i++) if (idOf(list[i]) === key) return list[i];
    return null;
  }

  /** 当前在讲的那一行（跟品，不选品） */
  function lecturingRow() {
    var list = rows();
    for (var i = 0; i < list.length; i++) {
      if (stateOf(list[i]) === 'live') return list[i];
    }
    return null;
  }

  function listHeight() {
    var list = rows();
    if (!list.length) return 0;
    var top = 1e9, bot = -1e9;
    for (var i = 0; i < list.length; i++) {
      var r = list[i].getBoundingClientRect();
      if (r.top < top) top = r.top;
      if (r.bottom > bot) bot = r.bottom;
    }
    return Math.round(bot - top);
  }

  /* ---------- 点击与状态确认 ---------- */

  /**
   * 点一下：**只发一套**完整指针序列（pointerdown → mousedown → pointerup → mouseup → click）。
   *
   * ★ 2026-12-16 对齐小红书那版真机结论（src/live/xhs-auto-loop.js clickEl）：
   *   - 不能只 el.click()：按钮组件常在 pointerdown/mousedown 进入按下态、mouseup 时判定点击；
   *     只给一个 click 会被当成键盘无障碍点击或直接忽略。
   *   - **必须带 composed:true**：视频号中控台在 wujie 的 shadowRoot 里，composed:false 的
   *     合成事件跨不出 shadow 边界，外层（document/window）监听永远收不到。
   *   - 坐标取按钮中心，pointer 事件带 pointerId/pointerType/isPrimary，贴近真实鼠标。
   *   - 不先 el.click() 再补一套：否则平台可能收到两次点击。dispatch 全失败才退回 el.click()。
   *   - 不调 scrollIntoView：派发事件不需要可见；滚动还可能让虚拟列表重渲染换掉行节点。
   */
  function clickEl(el) {
    if (!el || !el.isConnected) return false;
    var r;
    try { r = el.getBoundingClientRect(); } catch (e) { r = null; }
    var x = r ? r.left + r.width / 2 : 0;
    var y = r ? r.top + r.height / 2 : 0;
    var base = {
      bubbles: true, cancelable: true, composed: true, view: window,
      clientX: x, clientY: y, button: 0, detail: 1
    };

    function fire(type, usePointer, buttons) {
      try {
        var opt = Object.assign({}, base, { buttons: buttons });
        if (usePointer && typeof PointerEvent === 'function') {
          opt.pointerId = 1;
          opt.pointerType = 'mouse';
          opt.isPrimary = true;
          el.dispatchEvent(new PointerEvent(type, opt));
        } else {
          el.dispatchEvent(new MouseEvent(type, opt));
        }
        return true;
      } catch (e2) { return false; }
    }

    fire('pointerdown', true, 1);
    fire('mousedown', false, 1);
    fire('pointerup', true, 0);
    fire('mouseup', false, 0);
    if (fire('click', false, 0)) return true;
    try { el.click(); return true; } catch (e3) { return false; }
  }

  /**
   * 按稳定键找行；行内一时读不到 ID 时，退回「名字一致且状态是 live」的那一行。
   * 只读 DOM，不外发请求 —— 这就是「找货走本地筛」在引擎里的用法。
   */
  function findRowFor(key, name, wantLive) {
    var hit = key ? findRowByKey(key) : null;
    if (hit) return hit;
    if (!name) return null;
    var list = rows();
    for (var i = 0; i < list.length; i++) {
      if (clean(nameOf(list[i])) !== clean(name)) continue;
      if (wantLive && stateOf(list[i]) !== 'live') continue;
      return list[i];
    }
    return null;
  }

  /** 等某一行翻到目标状态；找不到行也算「还没翻」 */
  function waitState(key, name, want, timeout, cb) {
    var t0 = Date.now();
    var stopped = false;

    function check() {
      if (stopped) return;
      if (!running) { cb(false, 'left'); return; }
      var row = findRowFor(key, name, want === 'live');
      if (row && stateOf(row) === want) { cb(true); return; }
      if (Date.now() - t0 >= timeout) { cb(false, 'timeout'); return; }
      setTimeout(check, 180);
    }
    setTimeout(check, 180);
    return function cancel() { stopped = true; };
  }

  /* ---------- 本地筛（照全能搜索口径） ---------- */

  function normPrice(s) {
    return String(s == null ? '' : s).replace(/[¥￥,\s]/g, '');
  }

  function rowHay(row) {
    return {
      row: row,
      name: clean(nameOf(row)).toLowerCase(),
      id: idOf(row),
      price: normPrice(priceOf(row))
    };
  }

  function tokenHit(hay, token) {
    var t = clean(token).toLowerCase();
    if (!t) return true;
    var bare = t.replace(/[¥￥]/g, '');
    if (hay.name.indexOf(t) >= 0) return true;
    if (hay.id && hay.id.indexOf(bare) >= 0) return true;
    if (hay.price && bare && new RegExp('(^|\\D)' + bare.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\D|$)').test(hay.price)) return true;
    return false;
  }

  /**
   * 在已加载的商品行里筛（不发请求、不碰平台搜索框）。
   * 口径：商品名 + 商品ID + 价格三组并集；空格分隔多个词按 AND；子串匹配。
   */
  function searchRows(q) {
    var tokens = clean(q).toLowerCase().split(/\s+/).filter(Boolean);
    if (!tokens.length) return [];
    var list = rows();
    var hits = [];
    for (var i = 0; i < list.length; i++) {
      var hay = rowHay(list[i]);
      var ok = true;
      for (var j = 0; j < tokens.length; j++) {
        if (!tokenHit(hay, tokens[j])) { ok = false; break; }
      }
      if (ok) hits.push(list[i]);
    }
    return hits;
  }

  function scrollToRow(row) {
    var sc = null;
    try {
      if (typeof window.dycWxScrollableOf === 'function') sc = window.dycWxScrollableOf(row);
    } catch (e) { sc = null; }
    if (!sc) {
      var node = row;
      for (var i = 0; i < 8 && node && node !== document.body; i++) {
        if (node.scrollHeight - node.clientHeight > 4) { sc = node; break; }
        node = node.parentElement;
      }
    }
    if (!sc) {
      try { row.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e2) { /* 忽略 */ }
      return;
    }
    try {
      var cr = row.getBoundingClientRect();
      var sr = sc.getBoundingClientRect();
      var target = cr.top - sr.top + sc.scrollTop - (sc.clientHeight - cr.height) / 2;
      target = Math.max(0, Math.min(target, sc.scrollHeight - sc.clientHeight));
      sc.scrollTo ? sc.scrollTo({ top: target, behavior: 'smooth' }) : (sc.scrollTop = target);
    } catch (e3) { /* 滚不动不影响命中 */ }
  }

  /** 高亮：只改行自己的 outline / 背景，2.6 秒后写回原值 */
  function glowRow(row) {
    if (!row || !row.isConnected) return;
    var bak = { outline: row.style.outline, offset: row.style.outlineOffset, bg: row.style.backgroundColor };
    row.style.outline = '2px solid #07C160';
    row.style.outlineOffset = '-2px';
    row.style.backgroundColor = '#f2fdf6';
    var t = setTimeout(function () {
      try {
        row.style.outline = bak.outline;
        row.style.outlineOffset = bak.offset;
        row.style.backgroundColor = bak.bg;
      } catch (e) { /* 行已被回收 */ }
    }, 2600);
    glowTimers.push(t);
  }

  /* ---------- 样式（全部在 Shadow DOM 里，不影响平台） ---------- */

  var CAP_CSS = [
    '*{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}',
    '.cap{position:absolute;inset:0;display:flex;align-items:center;height:34px;',
    ' border:1px solid #e5e6eb;border-radius:999px;background:#fff;overflow:hidden;',
    ' font-size:12px;color:#7f7f7f;white-space:nowrap;user-select:none;',
    ' box-shadow:0 1px 2px rgba(0,0,0,.03)}',
    '.cap .main{display:flex;align-items:center;gap:6px;flex:1;min-width:0;height:100%;padding:0 10px;cursor:pointer}',
    '.cap .dot{width:8px;height:8px;border-radius:50%;background:#c9c9c9;flex:none}',
    '.cap .lab{color:#191919;font-size:12px}',
    '.cap .t{flex:1;min-width:0;text-align:right;font-variant-numeric:tabular-nums;',
    ' font-weight:600;color:#a5a5a5;overflow:hidden}',
    '.cap .pow{flex:none;margin:3px;height:26px;padding:0 10px;display:flex;align-items:center;',
    ' cursor:pointer;font-weight:600;font-size:11.5px;border-radius:999px;',
    ' background:#07C160;color:#fff}',
    '.cap .pow:hover{background:#06AD56}',
    '.cap.on{border-color:#c6efd7;background:#f7fdfa}',
    '.cap.on .dot{background:#07C160}',
    '.cap.on .t{color:#0d8a45}',
    '.cap.on .pow{background:#fff;color:#fa5151;box-shadow:inset 0 0 0 1px #eaecef}',
    '.cap.wait{border-color:#ffe2c2;background:#fffbf5}',
    '.cap.wait .dot{background:#ff8f1f}',
    '.cap.wait .t{color:#c77800}',
    '.cap.wait .pow{background:#fff;color:#fa5151;box-shadow:inset 0 0 0 1px #f3e7d7}',
    '.cap.err{border-color:#ffd4d4;background:#fff6f6}',
    '.cap.err .dot{background:#fa5151}',
    '.cap.err .t{color:#fa5151}',
    '.cap.err .pow{background:#fff;color:#fa5151;box-shadow:inset 0 0 0 1px #f6dede}'
  ].join('');

  var PANEL_CSS = [
    '*{box-sizing:border-box;margin:0;padding:0;font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif}',
    '.panel{width:344px;background:#fff;border:1px solid #ececec;border-radius:12px;',
    ' box-shadow:0 12px 32px rgba(0,0,0,.13);padding:14px 16px 0;font-size:12px;color:#191919;',
    ' opacity:0;visibility:hidden;transform:translateY(-4px) scale(.99);transform-origin:top right;',
    ' pointer-events:none;transition:opacity .14s ease,transform .14s ease,visibility .14s}',
    '.panel.open{opacity:1;visibility:visible;transform:none;pointer-events:auto}',
    '.ph{display:flex;align-items:center;justify-content:space-between;margin-bottom:10px}',
    '.ph b{font-size:13px;color:#191919}',
    '.inf{height:24px;padding:0 10px;border-radius:999px;border:1px solid #e2e2e2;background:#fff;',
    ' color:#6b6b6b;font-size:11.5px;display:inline-flex;align-items:center;gap:4px;cursor:pointer;font-family:inherit}',
    '.inf .ig{font-size:14px;line-height:1}',
    '.inf[aria-pressed="true"]{border-color:#07C160;background:#07C160;color:#fff}',
    '.srch{display:flex;align-items:center;gap:6px;height:30px;padding:0 9px;margin-bottom:9px;',
    ' border:1px solid #e5e6eb;border-radius:6px;background:#fff}',
    '.srch svg{width:13px;height:13px;flex:none;color:#a2a7ae}',
    '.srch input{flex:1;min-width:0;height:100%;border:0;outline:0;background:transparent;',
    ' font-size:12px;color:#191919;font-family:inherit}',
    '.srch input::placeholder{color:#a2a7ae}',
    '.srch .hits{flex:none;font-size:11px;color:#9a9a9a;font-variant-numeric:tabular-nums}',
    '.grp{border:1px solid #efefef;border-radius:8px;background:#fafafa;padding:9px 11px 10px;',
    ' margin-bottom:9px;cursor:pointer}',
    '.grp[aria-pressed="true"]{border-color:#07C160;background:#fff;cursor:default}',
    '.grp[aria-pressed="false"]{opacity:.5}',
    '.gh{display:flex;align-items:center;gap:6px;margin-bottom:8px}',
    '.rd{width:12px;height:12px;border-radius:50%;border:1.5px solid #c9c9c9;background:#fff;',
    ' flex:none;position:relative}',
    '.grp[aria-pressed="true"] .rd{border-color:#07C160;background:#07C160}',
    '.grp[aria-pressed="true"] .rd::after{content:"";position:absolute;inset:2.5px;border-radius:50%;background:#fff}',
    '.gt{font-size:12px;color:#8a8a8a}',
    '.grp[aria-pressed="true"] .gt{color:#191919;font-weight:600}',
    '.seg{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}',
    '.sg{position:relative;border:1px solid #ececec;border-radius:7px;padding:6px 0 5px;text-align:center;',
    ' background:#fff;cursor:pointer;font-family:inherit}',
    '.sg b{display:block;font-size:15px;color:#191919;line-height:1.15;font-weight:600}',
    '.sg .u{display:block;font-size:9.5px;color:#9a9a9a;margin-top:2px}',
    '.sg[aria-pressed="true"]{background:#07C160;border-color:#07C160}',
    '.sg[aria-pressed="true"] b{color:#fff}',
    '.sg[aria-pressed="true"] .u{color:rgba(255,255,255,.85)}',
    '.sg .pin{position:absolute;right:5px;top:4px;width:5px;height:5px;border-radius:50%;background:#07C160}',
    '.sg[aria-pressed="true"] .pin{background:#b9f2cd}',
    '.zones{display:flex;height:18px;border-radius:4px;overflow:hidden;margin-bottom:4px}',
    '.zones span{display:flex;align-items:center;justify-content:center;font-size:9px;white-space:nowrap;overflow:hidden}',
    '.zones .z1{width:28.5714%;background:#fff1ee;color:#b45309}',
    '.zones .z2{width:50%;background:#f0faf4;color:#0e8a52;border-top:1px solid #e2f3e9;border-bottom:1px solid #e2f3e9}',
    '.zones .z3{width:21.4286%;background:#fff7ec;color:#a4700a}',
    '.ticks{position:relative;height:17px;margin:0 10px}',
    '.ticks button{position:absolute;transform:translateX(-50%);border:0;background:transparent;',
    ' padding:0;font-size:10px;color:#9a9a9a;cursor:pointer;font-family:inherit;white-space:nowrap}',
    '.ticks button.rec{color:#0d8a45;font-weight:600}',
    '.ticks button.first{transform:translateX(0)}',
    '.ticks button.last{transform:translateX(-100%)}',
    '.track{position:relative;height:24px;cursor:pointer;touch-action:none}',
    '.rail{position:absolute;left:0;right:0;top:9px;height:6px;border-radius:3px;background:#ececec}',
    '.tin{position:absolute;left:10px;right:10px;top:0;bottom:0}',
    '.fill{position:absolute;left:0;top:9px;height:6px;border-radius:3px;background:linear-gradient(90deg,#4fd48a,#07C160)}',
    '.thumb2{position:absolute;top:3px;width:18px;height:18px;margin-left:-9px;border-radius:50%;',
    ' background:#fff;border:2.5px solid #07C160;box-shadow:0 1px 4px rgba(7,193,96,.35)}',
    '.thumb2::after{content:"";position:absolute;left:50%;top:50%;width:6px;height:6px;margin:-3px 0 0 -3px;',
    ' border-radius:50%;background:#07C160}',
    '.readout{margin:10px -16px 0;padding:10px 16px 12px;border-top:1px solid #f2f2f2;background:#fff;',
    ' border-radius:0 0 12px 12px}',
    '.r1{font-size:12.5px;color:#4a4a4a;line-height:1.5}',
    '.r1 b{font-size:14px;color:#0d8a45;font-variant-numeric:tabular-nums}',
    '.r2{font-size:11px;color:#9a9a9a;margin-top:3px;line-height:1.5}',
    '.r2 b{color:#5a5a5a;font-weight:600}',
    '.r3{font-size:11px;color:#9a9a9a;margin-top:6px;padding-top:6px;border-top:1px dashed #efefef;line-height:1.5}',
    '.r3 b{color:#191919;font-weight:600}'
  ].join('');

  /* ---------- UI 构建 ---------- */

  function makeHost(id, css, panelStyle) {
    var host = document.createElement('div');
    host.id = id;
    host.setAttribute(SKIP_ATTR, '1');
    if (panelStyle) host.style.cssText = 'position:fixed;z-index:2147482600;left:0;top:0;width:344px;height:0;';
    var root = host.attachShadow ? host.attachShadow({ mode: 'open' }) : host;
    var st = document.createElement('style');
    st.textContent = css;
    root.appendChild(st);
    return { host: host, root: root };
  }

  function buildSlot() {
    var made = makeHost(SLOT_ID, CAP_CSS, false);
    var host = made.host, root = made.root;
    var cap = document.createElement('div');
    cap.className = 'cap';
    cap.innerHTML =
      '<span class="main">' +
        '<span class="dot"></span>' +
        '<span class="lab">循环讲解</span>' +
        '<span class="t">未开启</span>' +
      '</span>' +
      '<span class="pow">开启</span>';
    root.appendChild(cap);

    cap.querySelector('.main').addEventListener('click', function (e) {
      e.stopPropagation();
      setPanelOpen(!panelOpen);
    });
    cap.querySelector('.pow').addEventListener('click', function (e) {
      e.stopPropagation();
      setOn(!st.on, true);
    });

    host.style.position = 'absolute';
    host.style.left = '0px';
    /* 纵向：默认 50%（操作区中心）；中控台顶栏窄窗降级两行时，由 wx-top-row 在
       操作区（bar）上写 --dyc-wx-loop-top（相对操作区的 px），贴片跟着落到第二行 */
    host.style.top = 'var(--dyc-wx-loop-top, 50%)';
    host.style.width = SLOT_W + 'px';
    host.style.height = SLOT_H + 'px';
    host.style.zIndex = '30';
    host.style.transform = 'translate3d(0,-50%,0)';
    host.style.willChange = 'left';
    host.style.backfaceVisibility = 'hidden';
    host.style.pointerEvents = 'auto';

    capEl = cap;
    return host;
  }

  function buildPanel() {
    var made = makeHost(PANEL_ID, PANEL_CSS, true);
    var host = made.host, root = made.root;
    var p = document.createElement('div');
    p.className = 'panel';
    p.innerHTML =
      '<div class="ph"><b>自动循环讲解</b>' +
        '<button class="inf" aria-pressed="false" title="接不上只守候，不停表"><span class="ig">∞</span><span>无限</span></button>' +
      '</div>' +
      '<div class="srch">' +
        '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6">' +
          '<circle cx="7" cy="7" r="4.4"/><path d="M10.4 10.4L14 14"/></svg>' +
        '<input type="text" placeholder="找商品：名称 / ID / 价格" />' +
        '<span class="hits"></span>' +
      '</div>' +
      '<div class="grp" data-g="sec" aria-pressed="true">' +
        '<div class="gh"><span class="rd"></span><span class="gt">秒档</span></div>' +
        '<div class="seg"></div>' +
      '</div>' +
      '<div class="grp" data-g="min" aria-pressed="false">' +
        '<div class="gh"><span class="rd"></span><span class="gt">分钟档</span></div>' +
        '<div class="zones"><span class="z1">秒杀 · 引流</span><span class="z2">承接 · 利润</span><span class="z3">高客单</span></div>' +
        '<div class="ticks"></div>' +
        '<div class="track"><div class="rail"></div><div class="tin"><div class="fill"></div><div class="thumb2"></div></div></div>' +
      '</div>' +
      '<div class="readout"><div class="r1"></div><div class="r2"></div><div class="r3"></div></div>';

    root.appendChild(p);

    /* 秒档 */
    var seg = p.querySelector('.seg');
    TIERS.forEach(function (v) {
      var b = document.createElement('button');
      b.className = 'sg';
      b.setAttribute('data-sec', String(v));
      b.setAttribute('aria-pressed', 'false');
      b.innerHTML = (v === 30 ? '<span class="pin"></span>' : '') +
        '<b>' + v + '</b><span class="u">' + (v + 1) + '~' + (v + 3) + '秒</span>';
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        setGroup('sec');
        setSec(v);
      });
      seg.appendChild(b);
    });

    /* 刻度 */
    var ticks = p.querySelector('.ticks');
    var vals = [1, 3, 5, 8, 12, 15];
    vals.forEach(function (v, i) {
      var b = document.createElement('button');
      var pct = (v - 1) / (MIN_MAX - 1) * 100;
      b.className = (i === 0 ? 'first' : (i === vals.length - 1 ? 'last' : '')) +
        ((v === 3 || v === 8) ? ' rec' : '');
      b.setAttribute('data-v', String(v));
      b.style.left = pct + '%';
      b.textContent = String(v);
      b.addEventListener('click', function (e) {
        e.stopPropagation();
        setGroup('min');
        setMin(v);
      });
      ticks.appendChild(b);
    });

    /* 滑条 */
    var track = p.querySelector('.track');
    var dragging = false;
    function minFromX(clientX) {
      var r = track.getBoundingClientRect();
      var ins = 10;
      var usable = Math.max(1, r.width - ins * 2);
      var x = Math.min(Math.max(clientX - r.left - ins, 0), usable);
      var v = 1 + x / usable * (MIN_MAX - 1);
      v = Math.round(v * 2) / 2;
      if (v < 1) v = 1; if (v > MIN_MAX) v = MIN_MAX;
      if (v !== st.min) setMin(v);
    }
    track.addEventListener('pointerdown', function (e) {
      setGroup('min');
      dragging = true;
      try { track.setPointerCapture(e.pointerId); } catch (err) { /* 老内核 */ }
      minFromX(e.clientX);
      e.stopPropagation();
      e.preventDefault();
    });
    track.addEventListener('pointermove', function (e) { if (dragging) minFromX(e.clientX); });
    track.addEventListener('pointerup', function () { dragging = false; });
    track.addEventListener('pointercancel', function () { dragging = false; });

    /* 分组点选 */
    p.querySelectorAll('.grp').forEach(function (g) {
      g.addEventListener('click', function (e) {
        if (e.target.closest('.track') || e.target.closest('.sg') || e.target.closest('.ticks')) return;
        setGroup(g.getAttribute('data-g'));
      });
    });

    /* 无限 */
    p.querySelector('.inf').addEventListener('click', function (e) {
      e.stopPropagation();
      st.infinite = !st.infinite;
      saveSetting(INF_KEY, st.infinite);
      paintPanel();
    });

    /* 找商品：本地筛 */
    var input = p.querySelector('.srch input');
    var hitsEl = p.querySelector('.srch .hits');
    var debounce = 0;
    function runFind(commit) {
      var q = input.value;
      var hits = searchRows(q);
      searchHits = { list: hits, at: Date.now(), q: q };
      hitsEl.textContent = q ? (hits.length ? '1/' + hits.length : '0/0') : '';
      if (commit) {
        if (!clean(q)) return;
        if (!hits.length) {
          say('没找到「' + clean(q).slice(0, 14) + '」', 'warning', {
            count: '0 个',
            full: '在本页已加载的 ' + rows().length + ' 件商品里没找到这条关键词。'
              + '\n只认商品名、商品ID、价格；没有就说明这件商品不在当前列表里。',
            keepHistory: false
          });
          return;
        }
        scrollToRow(hits[0]);
        glowRow(hits[0]);
        if (hits.length > 1) hitsEl.textContent = '1/' + hits.length;
      }
    }
    input.addEventListener('input', function () {
      clearTimeout(debounce);
      debounce = setTimeout(function () { runFind(false); }, 220);
    });
    input.addEventListener('keydown', function (e) {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); runFind(true); }
      if (e.key === 'Escape') { input.value = ''; hitsEl.textContent = ''; setPanelOpen(false); }
    });
    p.addEventListener('click', function (e) { e.stopPropagation(); });

    panelEl = p;
    return host;
  }

  /* ---------- 挂点 ---------- */

  /** 顶栏锚点（滚动时按帧校位会反复量，缓存 400ms：一拍只扫一遍全页按钮） */
  function anchors() {
    var now = Date.now();
    if (now - anchorCache.at < 400) return anchorCache;
    anchorCache = { at: now, end: scanEndLive(), locate: deepOne('#' + LOCATE_ID) };
    return anchorCache;
  }

  function scanEndLive() {
    var btns = deepAll('button,[role="button"]');
    for (var i = 0; i < btns.length; i++) {
      var el = btns[i];
      if (isOwn(el)) continue;
      var t = clean(el.textContent);
      if (t !== '结束直播') continue;
      var r;
      try { r = el.getBoundingClientRect(); } catch (e) { continue; }
      if (r.width > 0 && r.height > 0 && r.height < 60) return el;
    }
    return null;
  }

  function endLiveBtn() { return anchors().end; }

  function locateBox() { return anchors().locate; }

  /** 顶栏那一行：集群的父节点；没有集群就退到定位盒 / 结束直播的父节点 */
  function findTopbar() {
    var cluster = deepOne('#' + CLUSTER_ID);
    if (cluster && cluster.parentElement && plausibleBar(cluster.parentElement)) return cluster.parentElement;
    var loc = locateBox();
    if (loc && loc.parentElement && plausibleBar(loc.parentElement)) return loc.parentElement;
    var end = endLiveBtn();
    if (end && end.parentElement && plausibleBar(end.parentElement)) return end.parentElement;
    return null;
  }

  function plausibleBar(el) {
    if (!el || el.nodeType !== 1) return false;
    var r;
    try { r = el.getBoundingClientRect(); } catch (e) { return false; }
    return r.height >= 24 && r.height <= 90 && r.width >= 300;
  }

  /** 顶栏换人了没：在售页没有共享集群，顶栏 = 定位盒所在那行；
      定位盒搬进表头槽位（2026-12-16 用户定）后旧 topbar 还连着 —— 要认出来重挂，
      不然贴片留在旧行里按旧坐标算，跑到背景上。中控台共享集群不跟定位盒走。 */
  function topbarStale() {
    if (!topbar) return true;
    try {
      if (deepOne('#' + CLUSTER_ID)) return false;
      var loc = locateBox();
      if (loc && loc.parentElement && topbar !== loc.parentElement) return true;
    } catch (e) { /* 量不到按不就位 */ }
    return false;
  }

  function mount() {
    if (!running) return false;
    var bar = findTopbar();
    if (!bar) return false;
    var prevBar = topbar;
    if (prevBar && prevBar !== bar && topbarBackup) {
      /* 顶栏换行：旧顶栏吃过的 relative 补丁还回去再给新顶栏记 */
      try { prevBar.style.position = topbarBackup.inline || ''; } catch (ePrev) { /* 忽略 */ }
      topbarBackup = null;
    }
    topbar = bar;

    /* 顶栏补 relative（只补不改：原来是什么，撤走时写回什么） */
    try {
      var pos = getComputedStyle(bar).position;
      if (pos === 'static') {
        if (!topbarBackup) topbarBackup = { inline: bar.style.position };
        bar.style.position = 'relative';
      }
    } catch (e) { /* 量不到就不补，absolute 会退到更外层，下面几何校验会拦 */ }

    if (!slotHost) slotHost = buildSlot();
    if (slotHost.parentNode !== bar) {
      try { bar.appendChild(slotHost); } catch (e2) { return false; }
    }
    if (!panelHost) panelHost = buildPanel();
    if (!panelHost.parentNode) {
      try { document.body.appendChild(panelHost); } catch (e3) { return false; }
    }

    /* 几何校验：贴片必须真的落在顶栏里、高度对得上 */
    var ok = false;
    try {
      var sr = slotHost.getBoundingClientRect();
      var br = bar.getBoundingClientRect();
      ok = sr.width > 0 && sr.height > 0 && sr.height <= 40 &&
        Math.abs(sr.top - br.top) <= br.height && sr.left >= br.left - 4;
    } catch (e4) { ok = false; }
    if (!ok) {
      detachSlot();
      return false;
    }

    mounted = true;
    placeSlot();
    paint();
    return true;
  }

  function detachSlot() {
    if (slotHost && slotHost.parentNode) {
      try { slotHost.parentNode.removeChild(slotHost); } catch (e) { /* 已不在 */ }
    }
    mounted = false;
  }

  function unmount() {
    detachSlot();
    if (panelHost && panelHost.parentNode) {
      try { panelHost.parentNode.removeChild(panelHost); } catch (e) { /* 已不在 */ }
    }
    if (topbar && topbarBackup) {
      try { topbar.style.position = topbarBackup.inline || ''; } catch (e2) { /* 顶栏可能已被回收 */ }
    }
    topbarBackup = null;
    topbar = null;
    if (pasteEl) {
      try { pasteEl.style.marginLeft = ''; } catch (e3) { /* 已不在 */ }
    }
    pasteEl = null;
    capEl = null;
    panelEl = null;
    slotHost = null;
    panelHost = null;
    mounted = false;
    panelOpen = false;
  }

  /**
   * 落点：左缘 = 定位盒右缘 + 12px，按定位的实际矩形算。
   * 量不到定位就贴到「结束直播」左边 12px；两者都没有 ⇒ 不挂（绝不摆到屏幕角上）。
   * 挤到「结束直播」时先压窄到 176，再整体左移到结束直播左边 —— 平台控件零位移。
   * 贴片右边的「粘贴加车」也占余量（2026-12-16 补）：余量里扣掉加车宽 + 8px，
   * 否则贴片 + 加车一起把余量吃满，加车会零间距顶在「结束直播」上。
   */
  function placeSlot() {
    if (!slotHost || !topbar) return false;
    var bar = topbar;
    var br;
    try { br = bar.getBoundingClientRect(); } catch (e) { return false; }

    var loc = locateBox();
    var lr = loc ? loc.getBoundingClientRect() : null;
    var end = endLiveBtn();
    var er = end ? end.getBoundingClientRect() : null;

    var w = SLOT_W;
    var left;
    var locRight = lr ? (lr.right - br.left) : null;

    if (locRight !== null && lr.width > 0) {
      left = locRight + GAP_LOCATE;
    } else if (er) {
      left = (er.left - br.left) - SLOT_W - GAP_LOCATE;
    } else {
      return false;         // 两个参照都没有：这一拍不挂
    }

    /* 贴片右边紧跟着「粘贴加车」（我们自己的控件，applyPasteRoom 会把它推到贴片右 +8）。
     * 余量必须把加车宽度一起扣掉：只算贴片放得下时，贴片 + 加车 把余量吃满，
     * 加车就顶到「结束直播」上（2026-12-16 用户截图：两颗按钮零间距）。
     * 加车还没挂上 / 量不到宽时按 0 算，不误伤。 */
    var pasteRoom = 0;
    if (er) {
      try {
        var pasteNow = deepOne('#' + PASTE_ID);
        /* 粘贴加车 2026-12-16 起在中控台已搬到小黄车工具栏（不在顶栏集群里）：
         * 不在同一顶栏就不占贴片余量，否则白扣 104px 把贴片压窄。 */
        if (pasteNow && topbar && topbar.contains(pasteNow)) {
          var pwr = pasteNow.getBoundingClientRect();
          if (pwr && pwr.width > 0) pasteRoom = Math.round(pwr.width) + GAP_PASTE;
        }
      } catch (eP) { pasteRoom = 0; }
    }

    /* 不许压到「结束直播」：先压窄，再整体左移 */
    if (er) {
      var room = (er.left - br.left) - GAP_LOCATE - pasteRoom;
      if (left + w > room) {
        w = SLOT_W_NARROW;
        if (left + w > room) left = room - w;
      }
    }
    left = Math.max(8, Math.round(left));

    slotHost.style.width = w + 'px';
    slotHost.style.left = left + 'px';

    /* 粘贴加车（我们自己的控件）让到贴片右边 8px；平台控件一个不动 */
    applyPasteRoom(br, left, w, locRight);
    return true;
  }

  function applyPasteRoom(br, slotLeft, slotW, locRight) {
    var paste = deepOne('#' + PASTE_ID);
    if (!paste) {
      if (pasteEl) { try { pasteEl.style.marginLeft = ''; } catch (e) { /* 忽略 */ } }
      pasteEl = null;
      return;
    }
    pasteEl = paste;
    /* 贴片跟「粘贴加车」不在同一个顶栏时不让位：在售页加车已挂到「添加商品」下方
       （另一块区域），贴片在表头槽位；按贴片坐标去推加车会把它横推出原位。 */
    if (topbar && !topbar.contains(paste)) {
      if (paste.style.marginLeft) { try { paste.style.marginLeft = ''; } catch (e3) { /* 忽略 */ } }
      return;
    }
    try {
      var cur = parseFloat(paste.style.marginLeft) || 0;
      var pr = paste.getBoundingClientRect();
      var baseLeft = pr.left - cur;                 // 去掉我们上次加的让位，还原自然位置
      var want = br.left + slotLeft + slotW + GAP_PASTE;
      var m = Math.max(0, Math.round(want - baseLeft));
      var next = m ? m + 'px' : '';
      if (paste.style.marginLeft !== next) paste.style.marginLeft = next;
    } catch (e2) { /* 量不到就不动它 */ }
  }

  function placePanel() {
    if (!panelHost || !slotHost || !panelOpen) return;
    var cr, ph;
    try {
      cr = slotHost.getBoundingClientRect();
      ph = panelHost.getBoundingClientRect();
    } catch (e) { return; }
    var w = PANEL_W;
    var left = cr.right - w;
    left = Math.min(Math.max(8, left), Math.max(8, window.innerWidth - w - 8));
    var top = cr.bottom + 6;
    var h = ph.height || 300;
    if (top + h > window.innerHeight - 8) top = Math.max(8, cr.top - 6 - h);
    panelHost.style.left = Math.round(left) + 'px';
    panelHost.style.top = Math.round(top) + 'px';
  }

  function setPanelOpen(open) {
    panelOpen = !!open;
    if (panelEl) panelEl.classList.toggle('open', panelOpen);
    if (panelOpen) { paintPanel(); placePanel(); }
  }

  function requestPlace() {
    if (rafPending) return;
    rafPending = true;
    (window.requestAnimationFrame || function (f) { return setTimeout(f, 16); })(function () {
      rafPending = false;
      if (!running) return;
      if (!mounted || !slotHost || !slotHost.isConnected) { mount(); return; }
      if (topbarStale() || (topbar && slotHost.parentNode !== topbar)) { mount(); return; }
      placeSlot();
      if (panelOpen) placePanel();
    });
  }

  /* ---------- 计时口径 ---------- */

  function baseSec() {
    return st.mode === 'min' ? Math.round(st.min * 60) : st.sec;
  }

  /** 每轮在档位上叠加 1~3 秒随机（与小红书同口径）：15 档跑 16~18 秒 */
  function randDelay() {
    return 1 + Math.floor(Math.random() * 3);
  }

  function intervalSec() {
    return baseSec() + randDelay();
  }

  function adviceOf(v) {
    if (v <= 2) return '适合 <b>秒杀、憋单</b>';
    if (v <= 4) return '推荐 <b>秒杀、引流款</b>';
    if (v <= 6) return '推荐 <b>引流、承接款</b>';
    if (v <= 9) return '推荐 <b>利润款</b>';
    if (v <= 12) return '推荐 <b>高客单、长演示品</b>';
    return '适合 <b>长演示商品</b>';
  }

  /* ---------- 一轮续讲 ---------- */

  function currentTarget() {
    var row = lecturingRow();
    if (row) return { row: row, key: idOf(row), name: nameOf(row) };
    if (st.target) {
      var hit = findRowByKey(st.target);
      if (hit && stateOf(hit) === 'live') return { row: hit, key: st.target, name: nameOf(hit) };
    }
    return null;
  }

  function finishCycle(ok, reason) {
    st.busy = false;
    if (ok) {
      st.fails = 0;
      st.lostSince = 0;
      st.rounds += 1;
      st.phase = 'run';
      st.remain = intervalSec();
      say(shortName(st.targetName) + ' 已续讲', 'success', {
        count: '第 ' + st.rounds + ' 轮',
        full: '自动循环讲解 ｜ ' + (st.targetName || '当前商品') + ' ｜ 第 ' + st.rounds + ' 轮'
          + '\n下一轮 ' + st.remain + ' 秒后。',
        dropRunning: true
      });
      noteDiag('续讲成功：' + shortName(st.targetName), '第 ' + st.rounds + ' 轮');
      paint();
      return;
    }

    st.fails += 1;
    st.phase = 'err';
    st.remain = st.fails >= 2 ? BACKOFF_2 / 1000 : BACKOFF_1 / 1000;
    noteDiag('续讲失败：' + reason, '第 ' + st.fails + ' 次');

    if (st.fails >= MAX_FAILS) {
      setOn(false, false);
      say('连续 ' + MAX_FAILS + ' 次没接上，已自动停止', 'error', {
        count: '已停止',
        full: '自动循环讲解 ｜ ' + (st.targetName || '当前商品') + ' ｜ 已停止'
          + '\n最后一次卡在：' + reason
          + '\n手动点一次「结束讲解 → 讲解」确认平台按钮正常，再重新开启。',
        dropRunning: true
      });
      return;
    }

    say('这一轮没接上，' + st.remain + ' 秒后重试', 'alert', {
      count: '第 ' + st.fails + ' 次',
      full: '自动循环讲解 ｜ ' + (st.targetName || '当前商品') + ' ｜ 重试中'
        + '\n卡在：' + reason,
      dropRunning: true
    });
    paint();
  }

  /** 分裂按钮只弹菜单时的兜底：在页面里找刚冒出来的「讲解 / 开始讲解」菜单项 */
  function clickMenuItem() {
    var nodes = deepAll('button,[role="menu"] div,[role="menuitem"],li,div,span');
    var best = null, bestArea = 1e9;
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (isOwn(el)) continue;
      if (el.closest && el.closest(ROW_SEL)) continue;
      var t = clean(el.textContent);
      if (START_TEXTS.indexOf(t) < 0 && STOP_TEXTS.indexOf(t) < 0) continue;
      var r;
      try { r = el.getBoundingClientRect(); } catch (e) { continue; }
      if (r.width <= 0 || r.height <= 0 || r.width > 240 || r.height > 48) continue;
      var area = r.width * r.height;
      if (area < bestArea) { bestArea = area; best = el; }
    }
    if (!best) return false;
    clickEl(best);
    return true;
  }

  function cycle() {
    if (st.busy || !st.on) return;
    var tgt = currentTarget();
    if (!tgt) {
      st.phase = 'wait';
      st.remain = 0;
      paint();
      return;
    }
    st.target = tgt.key || st.target;
    st.targetName = tgt.name || st.targetName;
    var key = st.target;
    if (!key) {
      /* 行内没读到 ID：只能用名字当键，仍按文案判状态 */
      st.targetName = tgt.name;
    }

    st.busy = true;
    st.phase = 'busy';
    paint();

    var row = findRowFor(key, st.targetName, true);
    if (!row) { finishCycle(false, '找不到讲解中的那一行'); return; }

    var stopBtn = textElIn(row, STOP_TEXTS);
    if (!stopBtn) { finishCycle(false, '这一行没有「结束讲解」按钮'); return; }
    clickEl(stopBtn);

    waitState(key, st.targetName, 'idle', VERIFY_MS, function (ok) {
      if (!running) return;
      if (!ok) {
        /* 再试一次，这次走完整指针序列（有些框架只认 pointerdown） */
        var row2 = findRowFor(key, st.targetName, false);
        var btn2 = row2 ? textElIn(row2, STOP_TEXTS) : null;
        if (btn2) {
          clickEl(btn2);
          waitState(key, st.targetName, 'idle', 2500, function (ok2) {
            if (!running) return;
            if (!ok2) { finishCycle(false, '点了「结束讲解」按钮没翻转'); return; }
            startLecture(key);
          });
          return;
        }
        finishCycle(false, '点了「结束讲解」按钮没翻转');
        return;
      }
      startLecture(key);
    });

    function startLecture(k) {
      var r2 = findRowFor(k, st.targetName, false);
      if (!r2) { finishCycle(false, '结束之后找不到这一行了'); return; }
      var startBtn = textElIn(r2, START_TEXTS);
      if (!startBtn) { finishCycle(false, '这一行没有「讲解」按钮'); return; }
      clickEl(startBtn);

      /* 主区点下去是直接开讲（平台源码核对：span.promoting 的 click 直调开讲接口，不是弹菜单），
       * 给足接口耗时再判；1.5 秒太紧会把还没回来的成功误判成「只弹了菜单」。 */
      waitState(k, st.targetName, 'live', VERIFY_MS, function (ok) {
        if (!running) return;
        if (ok) { finishCycle(true); return; }
        /* 主区只弹了菜单：点菜单里的那一项 */
        if (!clickMenuItem()) { finishCycle(false, '点了「讲解」没开讲'); return; }
        waitState(k, st.targetName, 'live', FLIP_WAIT_MS, function (ok2) {
          if (!running) return;
          if (ok2) { finishCycle(true); return; }
          finishCycle(false, '点了「讲解」没开讲');
        });
      });
    }
  }

  /* ---------- 拍子 ---------- */

  function tick() {
    if (!running) return;
    paint();

    if (!st.on || st.busy) return;
    if (!rows().length) return;      // 列表还没渲染

    var live = lecturingRow();

    if (!live) {
      if (st.phase === 'run') {
        /* 用户手动结束了 / 平台自己收了：不停表，等下一个讲解中的品 */
        st.phase = 'wait';
        st.remain = 0;
        noteDiag('当前无商品在讲', '转待讲解');
        return;
      }
      if (st.phase === 'wait') {
        /* 行是不是被虚拟滚动回收了？列表总高没变短 ⇒ 只是看不见，不算停播 */
        trackLost();
      }
      return;
    }

    var key = idOf(live);
    var name = nameOf(live);
    if (key && key !== st.target) {
      st.target = key;
      st.targetName = name;
      st.remain = intervalSec();
      st.phase = 'run';
      st.lostSince = 0;
      noteDiag('接上讲解：' + shortName(name), '重新计时');
      return;
    }
    if (!key && name !== st.targetName) {
      st.target = '';
      st.targetName = name;
      st.remain = intervalSec();
      st.phase = 'run';
      return;
    }

    if (st.phase !== 'run') {
      st.phase = 'run';
      if (!st.remain) st.remain = intervalSec();
    }

    st.remain -= 1;
    if (st.remain <= 0) {
      if (st.phase === 'err') st.fails = st.fails; // 退避结束，重试
      cycle();
    }
  }

  function trackLost() {
    if (!st.on) return;
    var h = listHeight();
    if (!st.lostSince) {
      st.lostSince = Date.now();
      st.lostHeight = h;
      return;
    }
    /* 列表明显变短 ⇒ 商品真的没了（下架 / 被移出）；否则只当滚走了 */
    if (st.lostHeight && h && h < st.lostHeight - 40) {
      st.target = '';
      st.targetName = '';
      st.lostSince = 0;
      noteDiag('在讲商品已不在列表里', '停止跟随');
      return;
    }
    var gone = Date.now() - st.lostSince;
    if (!st.infinite && gone > LOST_GIVEUP) {
      setOn(false, false);
      say('15 分钟找不到原来那件商品，已停止', 'error', {
        count: '已停止',
        full: '自动循环讲解 ｜ ' + (st.targetName || '当前商品') + ' ｜ 已停止'
          + '\n它可能被下架或移出了小黄车。重新点「讲解」后可以再开启。',
        dropRunning: true
      });
    }
  }

  function heartbeat() {
    if (!running) return;
    if (!mounted || !slotHost || !slotHost.isConnected ||
      (topbar && slotHost.parentNode !== topbar) || !topbar || !topbar.isConnected || topbarStale()) {
      if (!mount()) {
        /* 页面主体还没出来 = 还在加载：不算失败、不报人话；兜底 3 分钟后再按真缺失计 */
        if (!contentReady() && runSince && Date.now() - runSince < LOAD_WAIT_MS) {
          missCount = 0;
          return;
        }
        missCount += 1;
        if (missCount === WARN_AFTER && !warned) {
          warned = true;
          say('没找到顶栏的「定位」那一排，循环讲解没挂上', 'warning', {
            count: '未注入',
            full: '自动循环讲解 ｜ 贴片 ｜ 未注入'
              + '\n页面上没找到定位盒或「结束直播」按钮，所以先不挂 —— 不会摆到屏幕角上。'
              + '\n先刷新一次；还在的话把调试面板里的结构报告发我。',
            keepHistory: false
          });
          noteDiag('插不上：没找到顶栏锚点', '未注入');
        }
        return;
      }
      missCount = 0;
      warned = false;
    } else {
      placeSlot();
      if (panelOpen) placePanel();
    }
  }

  /* ---------- 设置 ---------- */

  function sGet(k) {
    try { return window.sessionStorage.getItem(k); } catch (e) { return null; }
  }
  function sSet(k, v) {
    try { window.sessionStorage.setItem(k, String(v)); } catch (e) { /* 无痕模式 */ }
  }
  function sNum(k) {
    var raw = sGet(k);
    if (raw === null || raw === '') return null;
    var v = Number(raw);
    return isFinite(v) ? v : null;
  }

  function saveSetting(key, value) {
    sSet(key, value);
    var obj = {};
    obj[key] = value;
    try {
      if (window.chrome && chrome.storage && chrome.storage.local) chrome.storage.local.set(obj);
    } catch (e) { /* 只影响新标签页的默认值 */ }
  }

  function setSec(v) {
    if (TIERS.indexOf(v) < 0) return;
    st.sec = v;
    saveSetting(TIER_KEY, v);
    resetSchedule();
    noteDiag('间隔改为 ' + v + ' 秒', '已保存');
  }

  function setMin(v) {
    v = Math.round(v * 2) / 2;
    if (!(v >= 1 && v <= MIN_MAX)) return;
    st.min = v;
    saveSetting(MIN_KEY, v);
    resetSchedule();
    noteDiag('间隔改为 ' + v + ' 分钟', '已保存');
  }

  function setGroup(g) {
    if (g !== 'sec' && g !== 'min') return;
    st.mode = g;
    saveSetting(MODE_KEY, g);
    resetSchedule();
    paint();
  }

  function resetSchedule() {
    if (!st.on) { paint(); return; }
    st.remain = intervalSec();
    if (st.phase !== 'busy') st.phase = lecturingRow() ? 'run' : 'wait';
    paint();
  }

  function setOn(on, byUser) {
    st.on = !!on;
    saveSetting(ON_KEY, st.on);
    st.busy = false;
    st.fails = 0;
    if (st.on) {
      var live = lecturingRow();
      st.phase = live ? 'run' : 'wait';
      st.remain = intervalSec();
      if (live) { st.target = idOf(live); st.targetName = nameOf(live); }
    } else {
      st.phase = 'idle';
      st.remain = 0;
    }
    if (byUser) {
      say(st.on ? '已开启' : '已关闭', 'info', {
        count: st.on ? '每 ' + baseSec() + ' 秒' : '已停',
        keepHistory: false
      });
      noteDiag(st.on ? '开启' : '关闭', st.on ? '运行中' : '已停');
    }
    paint();
  }

  function loadSettings(cb) {
    var ts = sNum(TIER_KEY);
    var os = sGet(ON_KEY);
    var ms = sGet(MODE_KEY);
    var mn = sNum(MIN_KEY);
    var inf = sGet(INF_KEY);

    function apply(saved) {
      saved = saved || {};
      var t = (ts !== null && TIERS.indexOf(ts) >= 0) ? ts : parseInt(saved[TIER_KEY], 10);
      st.sec = TIERS.indexOf(t) >= 0 ? t : TIER_DEF;

      var m = (ms === 'sec' || ms === 'min') ? ms : saved[MODE_KEY];
      st.mode = (m === 'min') ? 'min' : 'sec';

      var mv = (mn !== null) ? mn : Number(saved[MIN_KEY]);
      st.min = (mv >= 1 && mv <= MIN_MAX) ? Math.round(mv * 2) / 2 : MIN_DEF;

      var iv = (inf === '1' || inf === '0') ? inf === '1'
        : (inf === 'true' || inf === 'false') ? inf === 'true'
        : saved[INF_KEY] === true;
      st.infinite = !!iv;

      var onv = (os === null) ? saved[ON_KEY] : (os === '1' || os === 'true');
      st.on = onv === true;
      if (st.on) {
        var live = lecturingRow();
        st.phase = live ? 'run' : 'wait';
        st.remain = intervalSec();
      }
      cb();
    }

    try {
      if (!(window.chrome && chrome.storage && chrome.storage.local)) { apply(null); return; }
      chrome.storage.local.get([TIER_KEY, ON_KEY, MODE_KEY, MIN_KEY, INF_KEY], function (o) {
        apply(o || {});
      });
    } catch (e) { apply(null); }
  }

  /* ---------- 绘制 ---------- */

  function paint() {
    if (!capEl) return;
    var cls = 'cap';
    if (!st.on) cls += ' off';
    else if (st.phase === 'run') cls += ' on';
    else if (st.phase === 'wait') cls += ' wait';
    else if (st.phase === 'busy') cls += ' err';
    else cls += ' err';
    capEl.className = cls;

    var t = capEl.querySelector('.t');
    if (!st.on) t.textContent = '未开启';
    else if (st.phase === 'run') t.textContent = mmss(st.remain);
    else if (st.phase === 'wait') t.textContent = '待讲解';
    else if (st.phase === 'busy') t.textContent = '续讲中';
    else t.textContent = '重试中';
    capEl.querySelector('.pow').textContent = st.on ? '停止' : '开启';

    if (panelOpen) paintPanel();
  }

  function paintPanel() {
    if (!panelEl) return;
    panelEl.querySelectorAll('.grp').forEach(function (g) {
      g.setAttribute('aria-pressed', g.getAttribute('data-g') === st.mode ? 'true' : 'false');
    });
    panelEl.querySelector('.inf').setAttribute('aria-pressed', st.infinite ? 'true' : 'false');

    panelEl.querySelectorAll('.sg').forEach(function (b) {
      var v = +b.getAttribute('data-sec');
      b.setAttribute('aria-pressed', (st.mode === 'sec' && v === st.sec) ? 'true' : 'false');
    });

    var pct = (st.min - 1) / (MIN_MAX - 1) * 100;
    panelEl.querySelector('.fill').style.width = pct + '%';
    panelEl.querySelector('.thumb2').style.left = pct + '%';

    var r1 = panelEl.querySelector('.r1');
    var r2 = panelEl.querySelector('.r2');
    var r3 = panelEl.querySelector('.r3');

    if (st.mode === 'sec') {
      r1.innerHTML = '每 <b>' + st.sec + ' 秒</b>续讲一轮';
      r2.innerHTML = '实际间隔 <b>' + (st.sec + 1) + '~' + (st.sec + 3) + ' 秒</b>'
        + '（档位 + 1~3 秒随机，与小红书同口径）；只续讲当前商品，不搜索、不滚屏';
    } else {
      var mm = (Math.round(st.min * 2) % 2 === 0) ? String(st.min) : st.min.toFixed(1);
      r1.innerHTML = '每 <b>' + mm + ' 分钟</b>续讲一轮';
      r2.innerHTML = '这一档' + adviceOf(st.min) + '；实际间隔 ' + mm
        + ' 分钟 <b>+ 1~3 秒随机</b>';
    }

    var live = lecturingRow();
    if (!st.on) {
      r3.innerHTML = '当前未开启 —— 开启后会跟着「讲解中」那一行走';
    } else if (live) {
      /* 平台已讲多久：只认行内那枚「00:31」计时胶囊（宽 < 90、文本恰是 mm:ss） */
      var sec = 0;
      var cands;
      try { cands = live.querySelectorAll('span,div'); } catch (e0) { cands = []; }
      for (var i = 0; i < cands.length; i++) {
        var el = cands[i];
        var tt = clean(el.textContent);
        var mm2 = /^(\d{1,2}):(\d{2})$/.exec(tt);
        if (!mm2) continue;
        var rr;
        try { rr = el.getBoundingClientRect(); } catch (e1) { continue; }
        if (rr.width <= 0 || rr.width > 90 || rr.height > 30) continue;
        sec = parseInt(mm2[1], 10) * 60 + parseInt(mm2[2], 10);
        break;
      }
      r3.innerHTML = '当前 <b>' + shortName(nameOf(live)) + '</b>'
        + (sec ? ' · 平台已讲 ' + mmss(sec) : '')
        + (st.phase === 'run' ? ' · 下次续讲 <b>' + mmss(st.remain) + '</b>' : '');
    } else {
      r3.innerHTML = st.phase === 'wait'
        ? '列表里没有正在讲解的商品 —— 等你点「讲解」，一开讲就接上'
        : '当前没有讲解中的商品';
    }
  }

  /* ---------- 启停 ---------- */

  function pageAllowed(path) {
    try { return PAGE_RE.test(String(path || '')); } catch (e) { return false; }
  }

  /** dycWatchPageScope 回调传进来的是完整 href；取出 pathname 再判 */
  function hrefAllowed(href) {
    var s = String(href || '');
    try { return pageAllowed(new URL(s).pathname); } catch (e) {
      try {
        var m = s.match(/^[a-z][a-z0-9+.\-]*:\/\/[^/]+(\/[^?#]*)?/i);
        return pageAllowed(m ? (m[1] || '/') : s);
      } catch (e2) { return false; }
    }
  }

  function shouldRun() {
    if (!flagsReady || flags.wxAutoLoop === false) return false;
    try { return pageAllowed(location.pathname); } catch (e) { return false; }
  }

  function start() {
    if (running) return;
    if (!shouldRun()) return;
    running = true;
    runSince = Date.now();
    missCount = 0;
    warned = false;
    loadSettings(function () {
      if (!running) return;
      mount();
      if (!tickTimer) tickTimer = setInterval(tick, TICK_MS);
      if (!beatTimer) beatTimer = setInterval(heartbeat, BEAT_MS);
      paint();
    });
  }

  function stop() {
    running = false;
    runSince = 0;
    missCount = 0;
    warned = false;
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    if (beatTimer) { clearInterval(beatTimer); beatTimer = null; }
    for (var i = 0; i < glowTimers.length; i++) clearTimeout(glowTimers[i]);
    glowTimers = [];
    st.busy = false;
    unmount();
  }

  function apply() {
    if (shouldRun()) start();
    else stop();
  }

  /* ---------- 启动 ---------- */

  function boot() {
    if (typeof dycReadFlags === 'function') {
      dycReadFlags().then(function (f) {
        flags = f || {};
        flagsReady = true;
        apply();
        if (typeof dycWatchFlags === 'function') {
          dycWatchFlags(function (next) { flags = next || {}; flagsReady = true; apply(); });
        }
      }, function () { /* 读不到就等 onChanged 救场 */ });
    } else {
      flagsReady = true;
      apply();
    }

    /* 页面进出（微前端换路由不重载文档） */
    if (typeof dycWatchPageScope === 'function') {
      dycWatchPageScope(hrefAllowed, function (onNow) {
        if (!onNow) { stop(); return; }
        flagsReady && apply();
      });
    }

    /* 滚动 / resize 按帧校位：浮层不跟滚动留残影 */
    window.addEventListener('scroll', requestPlace, true);
    window.addEventListener('wheel', requestPlace, { passive: true });
    window.addEventListener('resize', requestPlace);
    window.addEventListener('pageshow', function () { mountTimer = 1; apply(); });

    document.addEventListener('click', function (e) {
      if (!panelOpen) return;
      var path = (typeof e.composedPath === 'function') ? e.composedPath() : [];
      for (var i = 0; i < path.length; i++) {
        var n = path[i];
        if (n === slotHost || n === panelHost) return;
      }
      setPanelOpen(false);
    }, true);

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && panelOpen) setPanelOpen(false);
    }, true);

    /* 平台重渲染（布局切换 / 换 tab）→ 300ms 节流补挂 */
    try {
      var mo = new MutationObserver(function () {
        if (!running || mountTimer) return;
        mountTimer = setTimeout(function () {
          mountTimer = 0;
          if (!running) return;
          if (!slotHost || !slotHost.isConnected) mount();
          else placeSlot();
        }, 300);
      });
      mo.observe(document.documentElement, { childList: true, subtree: true });
    } catch (e) { /* 老内核没有 MutationObserver 就靠心跳 */ }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }

  /* ---------- 诊断 / 自测钩子（只读，不改行为） ---------- */

  try {
    window.dycWxAutoLoopDiag = function () {
      /* 本页不挂（如直播商品在售页 commodity/*，2026-12-16 取消）→ 诊断不报这一段 */
      if (!pageAllowed(location.pathname)) return null;
      var out = {
        onPage: shouldRun(),
        flag: flags.wxAutoLoop !== false,
        running: running,
        mounted: mounted,
        on: st.on,
        phase: st.phase,
        mode: st.mode,
        sec: st.sec,
        min: st.min,
        remain: st.remain,
        rounds: st.rounds,
        fails: st.fails,
        infinite: st.infinite,
        target: st.target,
        targetName: st.targetName,
        rows: rows().length,
        lecturing: (function () {
          var r = lecturingRow();
          return r ? (idOf(r) + ' ' + shortName(nameOf(r))) : '';
        })(),
        liveRow: '',
        btn: '',
        recent: recentNotes.slice(-6)
      };
      try {
        var lr = lecturingRow();
        if (lr) {
          out.liveRow = (idOf(lr) ? idOf(lr) + ' ' : '') + shortName(nameOf(lr));
          var bEl = textElIn(lr, STOP_TEXTS) || textElIn(lr, START_TEXTS);
          if (bEl) {
            var cls = '';
            try { cls = String(bEl.className && bEl.className.baseVal !== undefined ? bEl.className.baseVal : bEl.className || ''); } catch (e9) { cls = ''; }
            out.btn = (bEl.tagName || '').toLowerCase() + (cls ? '.' + cls.trim().split(/\s+/).join('.') : '');
          }
        }
      } catch (e8) { /* 只读诊断，读不到不影响 */ }
      try {
        if (slotHost) {
          var r = slotHost.getBoundingClientRect();
          out.rect = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
          var loc = locateBox();
          if (loc) out.gapToLocate = Math.round(r.left - loc.getBoundingClientRect().right);
          var paste = deepOne('#' + PASTE_ID);
          if (paste) out.pasteGap = Math.round(paste.getBoundingClientRect().left - r.right);
        }
      } catch (e) { /* 读不到不影响其余 */ }
      return out;
    };

    window.__DYC_WX_LOOP__ = {
      stateOf: stateOf,
      rows: rows,
      findRowByKey: findRowByKey,
      lecturingRow: lecturingRow,
      searchRows: searchRows,
      intervalSec: intervalSec,
      baseSec: baseSec,
      cycle: cycle,
      _tick: tick,
      _setOn: setOn,
      _setSec: setSec,
      _setMin: setMin,
      _setGroup: setGroup,
      _finishCycle: finishCycle,
      _findStopBtn: function (row) { return textElIn(row, STOP_TEXTS); },
      _state: function () { return st; }
    };
  } catch (e) { /* 暴露不了只影响诊断 */ }
})();
