/**
 * 微信小店 · 带货助手「合作选品」—— 全场商品一键加橱窗（2026-12-01）
 * ============================================================
 * 作用页：https://store.weixin.qq.com/talent/pool/cooperation
 *   （页面标题「微信小店带货助手 合作选品」，达人侧选品池）
 *
 * 【需求】
 *   用户原话：「帮我做一个一键全场加橱窗的功能，先从上到下滚动开始把全部页面都
 *   展开……展开之后把每一个能点击的加橱窗三个字的按钮都点一遍……按钮就做在
 *   这个跟返回店铺列表同一行的最右边这个角落。」
 *   定稿补两条：按钮名「全场商品一键加橱窗」；点击先弹确认框。
 *
 * 【结构依据：2026-11-30 用户提供的页面结构报告，1707×929 @1.5x】
 *   列表：div.list-container，20 个 div.card-slot.font-pf（重复度 100%），
 *         容器 1275×2172，单卡 245×422。
 *   卡片：div.card > div.cover > img.cover-image
 *               > div.info > div.flex.flex-col.gap-[4px] > div.title（24~31 字截断）
 *                         > div.flex.items-center.justify-end（220×32，按钮行）
 *   按钮：button.weui-desktop-btn.weui-desktop-btn_default.weui-desktop-btn_mini，
 *         文本「加橱窗」。
 *   微前端：shadow host = micro-app，1300 个元素里 971 个在影子树内
 *     ⇒ 顶层 document.querySelectorAll 拿不到，必须自己穿透
 *       （本文件自带 collectRoots()，与 wx-goods-tools.js 同一套最小实现）。
 *   滚动：文档高 2453，未发现独立滚动容器 ⇒ 整页滚动。
 *
 * 【为什么用「文本 + 卡片祖先」认按钮，不写死类名】
 *   .weui-desktop-btn 是平台组件库的通用名，页面别处到处都是；
 *   .flex.items-center.justify-end 是原子类，改版必变。
 *   三层判据：① 文本 tight 后是「加橱窗」（允许「加橱窗…」短后缀）；
 *             ② 祖先里存在 .card-slot / .card（报告实测的平台语义类名）；
 *             ③ 排除本扩展注入的节点（data-dyc-* / id^=dyb-）。
 *
 * 【「已有」怎么判（用户定稿：已加过的跳过，不重复点）】
 *   卡片内仍有「加橱窗」按钮 ⇒ 待处理；
 *   按钮 disabled / aria-disabled / pointer-events:none ⇒ 已有；
 *   卡片内已无「加橱窗」按钮，且卡片文本含「已加 / 已在橱窗 / 已添加 / 加入橱窗」
 *   ⇒ 已有；两者都不是 ⇒ 未识别（计入总数，不算成功）。
 *
 * 【点击成功怎么判（不谎报）】
 *   点击后 1.2 秒内轮询：同一张卡片（按卡片身份匹配，不缓存 DOM 引用 ——
 *   平台重渲染会换节点）不再有可点的「加橱窗」按钮 ⇒ 成功。
 *   仍可点 ⇒ 隔 420ms 重试一次；两次都不成 ⇒ 失败。
 *
 * 【点到平台弹窗就停（用户定稿）】
 *   报告显示 body 下有 5 组 v-transfer-dom 弹窗容器（协议 / 屏蔽 / 规则）。
 *   运行中每次等待都检测：可见（宽≥220 高≥90）、且含「确定/确认/同意/知道了」
 *   的对话框 ⇒ 立即停止，**不代点确认**，消息里说明停在第几个。
 *
 * 【按钮挂哪（用户定：返回店铺列表同一行最右）】
 *   三层定位，前一层拿不到退下一层，用了哪一层写进调试日志：
 *   ① 穿透找文本含「返回店铺列表」的元素 → 向上最多 5 层找横排容器
 *      （display:flex、子元素≥2、宽>480）→ 追加到行尾 + margin-left:auto；
 *   ② 列表容器 .list-container 的父级顶部插一条右对齐行；
 *   ③ 内容区右上角固定悬浮（固定 px，铁律 15）。
 *
 * 【消息口径：三段式「来源 ｜ 值 ｜ 结果数」（铁律 21）】
 *   进度：`一键加橱窗 ｜ 正在加橱窗 ｜ 3/20`
 *   完成：`一键加橱窗 ｜ 20 个商品 ｜ 加入 18 · 已有 2`
 *   弹窗停：`一键加橱窗 ｜ 20 个商品 ｜ 已停 · 加入 8`（full 里写停在第几个）
 *   异常：`一键加橱窗 ｜ 加橱窗异常：<原因>`
 *
 * 【已知边界】
 *   1. 平台限频会吞点击：固定 280ms 间隔、单张最多两次尝试，被吞如实记失败。
 *   2. 只展开「当前列表」：若平台是分页（翻页换一批）而非追加加载，
 *      本功能不代点下一页，会在消息里提示「本页已处理完，翻页后请再点一次」。
 *   3. 安全阀：单次最多 300 个商品、滚动最多 80 屏、「加载更多」最多 6 轮。
 *   4. 列表页在 shadow 内，按钮也挂在 shadow 内时用内联样式（manifest 的 CSS 进不去）。
 * ============================================================
 */

(function () {
  'use strict';

  /* 防重复注入：SPA 回切 / 脚本意外重跑时不叠观察器 */
  if (window.__DYC_WX_POOL_ADD_ALL__) return;
  window.__DYC_WX_POOL_ADD_ALL__ = true;

  /* flags.js（开关层）与 dialog.js（确认框 / 消息）必须先加载，依赖不齐静默退出 */
  if (typeof dycReadFlags !== 'function') return;

  /* ---------- 常量（一律先声明后使用，铁律 24） ---------- */
  /* 只认「合作选品」这一页。
     ⚠️ 2026-12-01 用户明确收窄：/talent/pool/home（选品池首页）不要挂。
        与 flags.js 的 wxTalentPool 页面键保持完全一致 —— 两边不一致会出现
        「诊断报这一页、功能却不在这页生效」的错位。 */
  var PAGE_RE = /^\/talent\/pool\/cooperation(?:\/|[?#]|$)/;
  var SOURCE = '一键加橱窗';                 // 三段式来源词（铁律 21 词表）
  var BTN_TEXT = '全场商品一键加橱窗';
  var BTN_ID = 'dyb-pool-add-all';
  var CARD_SEL = '.card-slot, .card';
  var ANCHOR_TEXT = '返回店铺列表';

  var NODE_BUDGET = 24000;      // 穿透遍历的节点预算（报告整页约 1300 个，给足余量）
  var MAX_DEPTH = 8;            // shadow / iframe 嵌套深度上限
  var CLICK_GAP_MS = 280;       // 逐张间隔（用户定：稳妥 260ms，留 20ms 余量）
  var RESULT_WAIT_MS = 1200;    // 单次点击等结果的上限
  var RESULT_POLL_MS = 200;     // 轮询步长
  var RETRY_GAP_MS = 420;       // 第一次没反应时的二次尝试间隔
  var SETTLE_AFTER_SCROLL = 140;// 滚到可见后等一拍再点
  var SCROLL_STEP_RATIO = 0.8;  // 每屏滚视口高的 80%（留重叠防跳行）
  var SCROLL_STEP_MIN = 320;
  var SCROLL_SETTLE_MS = 340;   // 滚一屏后等懒加载
  var SCROLL_MAX_STEPS = 80;    // 最多滚多少屏（安全阀）
  var SCROLL_IDLE_ROUNDS = 2;   // 连续两拍滚不动即判到底
  var MORE_MAX_ROUNDS = 6;      // 「加载更多」最多点几次
  var MAX_ITEMS = 300;          // 单次最多处理多少个商品（安全阀）
  var OBSERVE_DEBOUNCE_MS = 120; // DOM 变化后重建按钮的防抖（从 400 提速：影子树变化频繁，短防抖更跟手）
  var POLL_MS = 800;             // 兜底轮询间隔（观察器覆盖不到的场景靠它自愈）
  var MOUNT_RETRY_MS = 1500;    // 锚点还没渲染出来时的补充重试间隔
  var HREF_POLL_MS = 1200;      // SPA 路由变化的轮询间隔

  /* ---------- 运行态 ---------- */
  var flags = null;
  var on = false;
  var prevOn = null;
  var btn = null;
  var mountWhere = '';          // 记下用了哪一层定位，写进日志
  var rowAnchor = null;         // 「返回店铺列表」元素（算坐标的参照）
  var lastTargetCheck = 0;      // 上次判定「有没有可加橱窗的商品」的时间（节流用）
  var missSince = 0;            // 第一次判到「不是商品列表」的时刻（摘按钮前要连续确认）
  var pollTimer = null;         // 兜底轮询（观察器覆盖不到时的自愈通道）
  var fastTimers = [];          // 首屏加速的几拍补挂
  var winResizeBound = false;   // resize 监听只绑一次
  var observer = null;
  var observeTimer = null;
  var retryTimer = null;
  var hrefTimer = null;
  var lastHref = location.href;
  var running = false;
  var stopped = false;
  var generation = 0;
  var confirming = false;

  /* ==========================================================
   * 一、基础工具
   * ========================================================== */

  function sleep(ms) {
    return new Promise(function (resolve) { setTimeout(resolve, ms); });
  }

  function tight(s) {
    return String(s == null ? '' : s).replace(/[\s\u00a0]+/g, '');
  }

  function inScope() {
    try { return PAGE_RE.test(location.pathname); } catch (e) { return false; }
  }

  function enabled() {
    return !!(flags && flags.wxPoolAddAll !== false) && inScope();
  }

  function winOf(el) {
    try {
      var doc = el.ownerDocument;
      return (doc && doc.defaultView) || window;
    } catch (e) { return window; }
  }

  function csOf(el) {
    try { return winOf(el).getComputedStyle(el); } catch (e) { return null; }
  }

  function log(msg) {
    try {
      /* debug-panel.js 把 debugLog 挂到 window（清单里排在功能层之前加载，
         但真正的调用都发生在用户点击之后，不依赖加载期顺序）。 */
      if (typeof window.debugLog === 'function') window.debugLog(msg);
      else if (window.console && window.console.log) window.console.log('[DYCOCO] ' + msg);
    } catch (e) { /* 日志失败不影响主流程 */ }
  }

  /** 扩展自己注入的节点：认 data 属性与 id 前缀，不认文案（改名也不会误判） */
  function isExtNode(el) {
    if (!el || !el.getAttribute) return false;
    if (el.id === BTN_ID) return true;
    if (el.getAttribute('data-dyc-pool-btn') !== null) return true;
    if (el.id && el.id.indexOf('dyb-') === 0) return true;
    if (el.getAttribute('data-dyc-wx-stock') !== null) return true;
    if (el.getAttribute('data-dyc-wx-btn') !== null) return true;
    return false;
  }

  /** 读文本时剔除扩展注入的节点（铁律 23） */
  function textWithoutExt(root) {
    if (!root) return '';
    var copy;
    try { copy = root.cloneNode(true); } catch (e) { return tight(root.textContent); }
    try {
      copy.querySelectorAll('[data-dyc-pool-btn],[id^="dyb-"],[data-dyc-wx-stock],[data-dyc-wx-btn]')
        .forEach(function (el) { el.remove(); });
    } catch (e2) { /* 老内核没有 forEach，忽略 */ }
    return tight(copy.textContent);
  }

  function visible(el) {
    if (!el || !el.getBoundingClientRect) return false;
    var r = el.getBoundingClientRect();
    if (r.width < 6 || r.height < 6) return false;
    var cs = csOf(el);
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;
    if (cs && Number(cs.opacity) === 0) return false;
    return true;
  }

  /** 跨 shadow 边界的父节点：shadowRoot 内的顶层元素，parentElement 是 null */
  function upNode(node) {
    if (!node) return null;
    if (node.parentElement) return node.parentElement;
    var p = node.parentNode;
    if (p && p.host) return p.host;
    return null;
  }

  /**
   * 收集所有可查询的根：document + open shadowRoot + 同源 iframe 文档。
   * 与 wx-goods-tools.js / wx-window.js 同一套最小穿透（不依赖 page-probe.js ——
   * 那是按需注入的采集工具，不在常驻注入列表里）。
   */
  function collectRoots() {
    var roots = [];
    var queue = [{ root: document, depth: 0 }];
    var budget = NODE_BUDGET;
    while (queue.length > 0 && budget > 0) {
      var item = queue.shift();
      if (!item || !item.root) continue;
      roots.push(item.root);
      if (item.depth >= MAX_DEPTH) continue;
      var els;
      try { els = item.root.querySelectorAll('*'); } catch (e) { continue; }
      for (var i = 0; i < els.length && budget > 0; i++) {
        budget--;
        var el = els[i];
        if (isExtNode(el)) continue;
        if (el.shadowRoot) queue.push({ root: el.shadowRoot, depth: item.depth + 1 });
        if (el.tagName === 'IFRAME') {
          var d = null;
          try { d = el.contentDocument; } catch (e2) { d = null; }
          if (d && d.documentElement) queue.push({ root: d, depth: item.depth + 1 });
        }
      }
    }
    return roots;
  }

  /* ==========================================================
   * 二、认卡片与认按钮
   * ========================================================== */

  /** 文本像不像「加橱窗」按钮（已加橱窗 / 已添加 都不算） */
  function isAddText(t) {
    if (!t) return false;
    if (t === '加橱窗') return true;
    return t.indexOf('加橱窗') === 0 && t.length <= 10;   // 「加橱窗赚¥3」这类短后缀
  }

  function isInCard(el) {
    var node = el, i = 0;
    while (node && node.nodeType === 1 && i++ < 10) {
      try { if (node.matches && node.matches(CARD_SEL)) return true; } catch (e) { /* 忽略 */ }
      node = upNode(node);
    }
    return false;
  }

  function cardOf(el) {
    var node = el, i = 0;
    while (node && node.nodeType === 1 && i++ < 10) {
      try { if (node.matches && node.matches(CARD_SEL)) return node; } catch (e) { /* 忽略 */ }
      node = upNode(node);
    }
    return null;
  }

  /**
   * 卡片身份：优先商品链接（重渲染后不变），其次封面图地址，最后标题文本。
   * ⚠️ 不能用 DOM 引用做身份 —— 平台每次点击后都可能整块重渲染。
   */
  function cardKeyOf(card) {
    if (!card) return '';
    try {
      var a = card.querySelector('a[href*="product"], a[href*="goods"], a[href]');
      var href = a && a.getAttribute && a.getAttribute('href');
      if (href && href.length > 4) return 'h:' + href;
    } catch (e) { /* 落下一档 */ }
    try {
      var img = card.querySelector('img');
      var src = img && (img.getAttribute('src') || img.src);
      if (src && src.length > 8) return 'i:' + src;
    } catch (e2) { /* 落最后一档 */ }
    var t = textWithoutExt(card);
    return t ? 't:' + t.slice(0, 60) : '';
  }

  /** 全部「加橱窗」按钮（含 disabled，供判结果用） */
  /** 收集卡片内、文本满足条件的按钮（roots 可复用，省一次全页穿透） */
  function buttonsByText(roots, test) {
    var out = [];
    for (var i = 0; i < roots.length; i++) {
      var list;
      try { list = roots[i].querySelectorAll('button, [role="button"]'); } catch (e) { continue; }
      for (var j = 0; j < list.length; j++) {
        var el = list[j];
        if (isExtNode(el)) continue;
        if (!test(tight(el.textContent))) continue;
        if (!isInCard(el)) continue;
        if (out.indexOf(el) >= 0) continue;      // iframe 文档与主文档可能重复收集
        out.push(el);
      }
    }
    return out;
  }

  /** 可点的「加橱窗」按钮 */
  function rawAddButtons(roots) {
    return buttonsByText(roots || collectRoots(), isAddText);
  }

  /** 已加过的按钮（「已添加」「已加橱窗」）—— 只用来认视图，不点 */
  function rawAddedButtons(roots) {
    return buttonsByText(roots || collectRoots(), function (t) {
      return /^已(添加|加橱窗|加|在橱窗|加入)/.test(t);
    });
  }

  /** 已经是「已有」状态：点它没有意义，跳过 */
  function isAlreadyDone(el) {
    if (!el) return true;
    if (el.disabled) return true;
    if (el.getAttribute && el.getAttribute('aria-disabled') === 'true') return true;
    var cs = csOf(el);
    if (cs && cs.pointerEvents === 'none') return true;
    var t = tight(el.textContent);
    if (/已(加|在|添加)/.test(t)) return true;
    return false;
  }

  /** 按卡片身份找当前还在的可点按钮（找不到 = 该卡已加成功） */
  function addButtonByKey(key) {
    if (!key) return null;
    var list = rawAddButtons();
    for (var i = 0; i < list.length; i++) {
      var card = cardOf(list[i]);
      if (card && cardKeyOf(card) === key) return list[i];
    }
    return null;
  }

  /**
   * 扫一遍所有卡片，给出「待处理 / 已有 / 未识别」三档。
   * 计数与去重都按卡片身份，同一张卡被嵌套匹配到两次也只算一个。
   */
  function scanCards() {
    var roots = collectRoots();
    var seen = {};
    var pending = [];
    var already = [];
    var unknown = [];
    for (var i = 0; i < roots.length; i++) {
      var cards;
      try { cards = roots[i].querySelectorAll(CARD_SEL); } catch (e) { continue; }
      for (var j = 0; j < cards.length; j++) {
        var card = cards[j];
        if (isExtNode(card)) continue;
        var key = cardKeyOf(card);
        if (!key || seen[key]) continue;
        seen[key] = true;

        var btns = [];
        try { btns = card.querySelectorAll('button, [role="button"]'); } catch (e2) { btns = []; }
        var addBtn = null;
        for (var k = 0; k < btns.length; k++) {
          if (isExtNode(btns[k])) continue;
          if (isAddText(tight(btns[k].textContent))) { addBtn = btns[k]; break; }
        }
        if (addBtn) {
          if (isAlreadyDone(addBtn)) already.push(key);
          else pending.push({ key: key, el: addBtn, card: card });
          continue;
        }
        var text = textWithoutExt(card);
        if (/已加橱窗|已在橱窗|已添加|加入橱窗|已在/.test(text)) already.push(key);
        else unknown.push(key);
      }
    }
    return { total: Object.keys(seen).length, pending: pending, already: already, unknown: unknown };
  }

  /** 按视觉顺序（自上而下、自左而右）取下一个待处理的按钮 */
  function nextTarget(done) {
    var list = rawAddButtons();
    var best = null;
    var bestY = Infinity;
    var bestX = Infinity;
    for (var i = 0; i < list.length; i++) {
      var el = list[i];
      if (isAlreadyDone(el)) continue;
      var card = cardOf(el);
      if (!card) continue;
      var key = cardKeyOf(card);
      if (!key || done[key]) continue;
      if (!visible(el)) continue;
      var r = el.getBoundingClientRect();
      var y = r.top + (window.scrollY || 0);
      var x = r.left + (window.scrollX || 0);
      if (y < bestY - 2 || (Math.abs(y - bestY) <= 2 && x < bestX)) {
        best = { key: key, el: el, card: card };
        bestY = y;
        bestX = x;
      }
    }
    return best;
  }

  /* ==========================================================
   * 三、展开全部商品
   * ========================================================== */

  /** 「加载更多 / 查看更多 / 展开更多」这类追加型按钮（不含「下一页」，翻页不代点） */
  function findMoreButton() {
    var roots = collectRoots();
    var words = ['加载更多', '查看更多', '展开更多', '更多商品'];
    for (var i = 0; i < roots.length; i++) {
      var list;
      try { list = roots[i].querySelectorAll('button, [role="button"], a, div[class*="more"]'); } catch (e) { continue; }
      for (var j = 0; j < list.length; j++) {
        var el = list[j];
        if (isExtNode(el)) continue;
        var t = tight(el.textContent);
        if (t.length > 12) continue;
        var hit = false;
        for (var w = 0; w < words.length; w++) {
          if (t === words[w] || t.indexOf(words[w]) >= 0) { hit = true; break; }
        }
        if (!hit) continue;
        if (!visible(el)) continue;
        return el;
      }
    }
    return null;
  }

  /** 整页从上到下滚一遍，把它能加载的都加载出来 */
  async function expandAll() {
    var idle = 0;
    var moreRounds = 0;
    var step = 0;
    for (; step < SCROLL_MAX_STEPS; step++) {
      if (stopped) return false;
      var y0 = window.scrollY || 0;
      window.scrollBy(0, Math.max(SCROLL_STEP_MIN, Math.round(window.innerHeight * SCROLL_STEP_RATIO)));
      await sleep(SCROLL_SETTLE_MS);
      if (stopped) return false;
      var y1 = window.scrollY || 0;

      if (y1 === y0) {
        /* 滚不动了：先看有没有「加载更多」，点一次再继续滚 */
        var more = findMoreButton();
        if (more && moreRounds < MORE_MAX_ROUNDS) {
          moreRounds++;
          try { more.click(); } catch (e) { /* 点不动就当没有 */ }
          log(SOURCE + '：点了一次「加载更多」（第 ' + moreRounds + ' 次）');
          await sleep(900);
          idle = 0;
          continue;
        }
        idle++;
        if (idle >= SCROLL_IDLE_ROUNDS) break;
      } else {
        idle = 0;
      }

      if (step % 4 === 0 && scanCards().total >= MAX_ITEMS) {
        log(SOURCE + '：已达单次上限 ' + MAX_ITEMS + ' 个，停止继续展开');
        break;
      }
    }
    window.scrollTo(0, 0);
    await sleep(360);
    return true;
  }

  /* ==========================================================
   * 四、平台弹窗检测（点到就停，不代点确认）
   * ========================================================== */

  function platformDialog() {
    var roots = collectRoots();
    for (var i = 0; i < roots.length; i++) {
      var list;
      try {
        list = roots[i].querySelectorAll('[role="dialog"], [class*="dialog"], .weui-desktop-dialog__wrp');
      } catch (e) { continue; }
      for (var j = 0; j < list.length; j++) {
        var el = list[j];
        if (isExtNode(el)) continue;
        if (el.closest && el.closest('#dyb-dialog-root')) continue;   // 我们自己的确认框
        var r = el.getBoundingClientRect();
        if (r.width < 220 || r.height < 90) continue;
        var cs = csOf(el);
        if (!cs || cs.display === 'none' || cs.visibility === 'hidden') continue;
        if (Number(cs.opacity) === 0) continue;
        var t = tight(el.textContent);
        if (t.length < 4) continue;
        if (!/确定|确认|同意|我知道了|知道了/.test(t)) continue;
        return el;
      }
    }
    return null;
  }

  /* ==========================================================
   * 五、点击并判结果
   * ========================================================== */

  function scrollInto(el) {
    try {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'auto' });
    } catch (e) {
      try { el.scrollIntoView(); } catch (e2) { /* 放弃，直接点 */ }
    }
  }

  /** 等这一张的结果：还在 ⇒ pending；没了/置灰 ⇒ ok；弹窗 ⇒ dialog */
  async function waitResult(key) {
    var t0 = Date.now();
    while (Date.now() - t0 < RESULT_WAIT_MS) {
      await sleep(RESULT_POLL_MS);
      if (platformDialog()) return 'dialog';
      var cur = addButtonByKey(key);
      if (!cur) return 'ok';
      if (isAlreadyDone(cur)) return 'ok';
    }
    return 'pending';
  }

  /** 点一张：最多两次尝试（第一次被限频吞掉时补一次），绝不多点 */
  async function clickOne(target) {
    for (var attempt = 0; attempt < 2; attempt++) {
      if (stopped) return 'stopped';
      var el = target.el;
      if (!el || !el.isConnected) el = addButtonByKey(target.key);
      if (!el) return 'ok';
      if (isAlreadyDone(el)) return 'ok';

      scrollInto(el);
      await sleep(SETTLE_AFTER_SCROLL);
      if (platformDialog()) return 'dialog';
      try { el.click(); } catch (e) { /* 点失败交给结果判定 */ }

      var r = await waitResult(target.key);
      if (r === 'ok' || r === 'dialog') return r;
      await sleep(RETRY_GAP_MS);
      target.el = addButtonByKey(target.key) || target.el;
    }
    return 'fail';
  }

  /* ==========================================================
   * 六、主流程
   * ========================================================== */

  function setButtonBusy(text, disabled) {
    if (!btn) return;
    btn.textContent = text;
    btn.disabled = !!disabled;
    btn.style.opacity = disabled ? '0.75' : '1';
  }

  /**
   * 收尾消息：一次动作只出一条结果（铁律 21），不静默失效。
   * @param {object} st 统计
   * @param {string} stopReason '' | 'user' | 'dialog' | 'route'
   */
  function report(st, stopReason) {
    var value = (st.total || 0) + ' 个商品';
    var countText = '加入 ' + st.ok;
    if (st.already) countText += ' · 已有 ' + st.already;
    if (st.fail) countText += ' · 失败 ' + st.fail;
    var detail = [];
    if (st.already) detail.push('已有 ' + st.already + ' 个已在橱窗，已跳过');
    if (st.unknown) detail.push('另有 ' + st.unknown + ' 个没认出按钮');
    if (st.fail && st.failNames.length) detail.push('失败：' + st.failNames.join('、'));
    if (stopReason === 'dialog') {
      detail.unshift('点到第 ' + (st.ok + st.fail + 1) + ' 个时平台弹出对话框，已停止；未代点确认，请自行处理后再点一次');
    } else if (stopReason === 'user') {
      detail.unshift('已按你的要求停止，已完成 ' + (st.ok + st.fail) + ' 个');
    } else if (stopReason === 'route') {
      detail.unshift('页面已切换，任务自动停止');
    }

    if (stopReason) {
      setStatus(value, 'warning', {
        source: SOURCE,
        count: '已停 · 加入 ' + st.ok,
        full: detail.join('。') || '已停止',
        keepHistory: true
      });
      return;
    }
    if (st.fail) {
      setStatus(value, 'warning', {
        source: SOURCE,
        count: countText,
        full: detail.join('。') || '部分商品平台没有确认加入，请稍后重试',
        keepHistory: true
      });
      return;
    }
    finishStatus(value, {
      source: SOURCE,
      count: countText,
      full: detail.join('。') || undefined
    });
  }

  async function run() {
    if (running) return;
    if (!enabled()) {
      toast('当前页面不支持一键加橱窗', 'warning', { source: SOURCE });
      return;
    }
    running = true;
    stopped = false;
    var gen = ++generation;
    var st = { total: 0, ok: 0, already: 0, fail: 0, unknown: 0, failNames: [] };
    var done = {};
    var stopReason = '';

    /* 展开阶段按钮保持可点：disabled 的 button 不派发 click，
       用户就没法在「正在展开」时叫停 —— 这一步也可能滚很久。 */
    setButtonBusy('停止（展开中）', false);
    updateProgress(0, 0, '正在展开全部商品', { source: SOURCE });

    try {
      await expandAll();
      if (gen !== generation) return;
      if (stopped) { stopReason = 'user'; }
      else {
        var first = scanCards();
        st.total = first.total;
        st.already = first.already.length;
        st.unknown = first.unknown.length;
        if (!first.total) {
          /* 一张卡都没认出来：说清楚是「页面没加载完」而不是「加完了」，
             否则用户会以为 0 个也算跑成功了（不允许静默失效）。 */
          running = false;
          setButtonBusy(BTN_TEXT, false);
          toast('没找到商品卡片，请稍后重试', 'warning', { source: SOURCE, keepHistory: true });
          log(SOURCE + '：页面里没找到 .card-slot 卡片，已退出');
          return;
        }
        if (first.pending.length > MAX_ITEMS) {
          log(SOURCE + '：待处理 ' + first.pending.length + ' 个，超过上限，只处理前 ' + MAX_ITEMS + ' 个');
        }

        var processed = 0;
        while (!stopped && processed < MAX_ITEMS) {
          if (!inScope()) { stopReason = 'route'; break; }
          var target = nextTarget(done);
          if (!target) break;

          done[target.key] = true;
          processed++;
          setButtonBusy('停止（' + processed + '/' + Math.max(processed, st.total) + '）', false);
          updateProgress(processed, Math.max(processed, st.total), '正在加橱窗', { source: SOURCE });

          var r = await clickOne(target);
          if (gen !== generation) return;

          if (r === 'dialog') { stopReason = 'dialog'; break; }
          if (r === 'stopped') { stopReason = 'user'; break; }
          if (r === 'ok') {
            st.ok++;
          } else {
            st.fail++;
            var name = target.card ? textWithoutExt(target.card).slice(0, 20) : '';
            if (name && st.failNames.length < 5) st.failNames.push(name);
          }
          await sleep(CLICK_GAP_MS);
        }
        if (stopped && !stopReason) stopReason = 'user';
      }
    } catch (err) {
      failStatus('加橱窗异常：' + ((err && err.message) || '未知错误'), { source: SOURCE });
      log(SOURCE + '：异常 ' + ((err && err.message) || err));
      running = false;
      setButtonBusy(BTN_TEXT, false);
      return;
    }

    if (gen !== generation) return;       // 期间被关开关 / 切页，交给新流程
    running = false;
    setButtonBusy(BTN_TEXT, false);
    report(st, stopReason);
    log(SOURCE + '：完成 · 总 ' + st.total + ' · 加入 ' + st.ok + ' · 已有 ' + st.already +
      ' · 失败 ' + st.fail + ' · 未识别 ' + st.unknown + (stopReason ? ' · 停止原因 ' + stopReason : ''));
  }

  /* ==========================================================
   * 七、确认框
   * ========================================================== */

  function openConfirm() {
    if (confirming || running) return;
    if (typeof showConfirmDialog !== 'function') {
      // 确认框组件缺失时不允许「直接跑」—— 批量写操作必须过一次确认
      failStatus('确认框组件未就绪，已取消', { source: SOURCE });
      return;
    }
    confirming = true;
    try {
      showConfirmDialog({
        title: '全场商品一键加橱窗？',
        fields: [
          { label: '处理范围', value: '当前列表全部商品（自动滚动加载）' },
          { label: '已加过的', value: '自动跳过，不重复加' }
        ],
        warning: '会自动滚到底把商品全部加载出来，再逐个点「加橱窗」。\n' +
          '中途点到平台弹窗会立即停止，不代点确认。\n' +
          '执行期间再点这个按钮可随时停止。',
        confirmText: '开始加橱窗',
        cancelText: '取消',
        danger: false,
        onConfirm: function () {
          confirming = false;
          run();
        },
        onCancel: function () {
          confirming = false;
        }
      });
    } catch (e) {
      confirming = false;
      failStatus('确认框打开失败：' + ((e && e.message) || '未知错误'), { source: SOURCE });
    }
  }

  /* ==========================================================
   * 八、按钮挂载（返回店铺列表同一行最右）
   * ========================================================== */

  /**
   * 按钮外观表。
   *
   * ⚠️ 2026-12-01 真机返工：首版用 `el.style.cssText = '…'` 一次性写入，
   *    用户在真机上看到的是**没有样式的裸按钮**（白底细边、字号高度都不对）。
   *    cssText 是「整段字符串解析」，任一条被页面策略丢掉就可能连累整段，
   *    且平台对 button 的全局规则（weui 组件库）会盖掉同权重的内联声明。
   *    改成三条硬约束，与 wx-goods-tools.js 同口径：
   *      ① 逐条 `setProperty(name, value, 'important')` —— 单条失败不连累其它；
   *      ② `all: initial` 必须先写，挡掉平台对 button 的一切继承与全局样式；
   *      ③ 尺寸一律固定 px（铁律 15），不随页面缩放。
   *    样式仍然走内联而不是往 head 插 <style>：挂点可能在 shadowRoot 内，
   *    manifest 登记的 CSS 进不去（同域已有先例）。
   */
  var BTN_CSS = {
    'all': 'initial',
    'display': 'inline-flex',
    'align-items': 'center',
    'justify-content': 'center',
    'height': '30px',
    'padding': '0 14px',
    'flex': '0 0 auto',
    'border': '1px solid #07c160',
    'border-radius': '4px',
    'background': '#07c160',
    'color': '#ffffff',
    'font': '400 13px/1 -apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif',
    'letter-spacing': '0',
    'white-space': 'nowrap',
    'text-align': 'center',
    'cursor': 'pointer',
    'box-sizing': 'border-box',
    'vertical-align': 'middle',
    'user-select': 'none',
    'box-shadow': 'none',
    'transition': 'background-color .12s'
  };
  var BTN_H = 30;          // 与上面 height 一致，绝对定位算垂直居中要用

  /** 逐条写入（带 important）；键名必须是连字符写法，驼峰在 setProperty 里静默无效 */
  function applyBtnStyle(el, extra) {
    var k, name;
    for (k in BTN_CSS) {
      if (!Object.prototype.hasOwnProperty.call(BTN_CSS, k)) continue;
      try { el.style.setProperty(k, BTN_CSS[k], 'important'); }
      catch (e) { try { el.style[k] = BTN_CSS[k]; } catch (e2) { /* 尽力而为 */ } }
    }
    if (!extra) return;
    for (k in extra) {
      if (!Object.prototype.hasOwnProperty.call(extra, k)) continue;
      name = k.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); });
      try { el.style.setProperty(name, extra[k], 'important'); }
      catch (e3) { try { el.style[name] = extra[k]; } catch (e4) { /* 尽力而为 */ } }
    }
  }

  /** 找「返回店铺列表」这个文案元素：取文本**最接近**锚点的那一个（最深、最干净的节点） */
  function findAnchorEl() {
    var roots = collectRoots();
    var best = null;
    var bestLen = Infinity;
    var bestArea = Infinity;
    for (var i = 0; i < roots.length; i++) {
      var list;
      /* 用具体的标签集合而不是 '*'：整页 1300 个节点，过滤掉大半，挂载期只跑一次 */
      try { list = roots[i].querySelectorAll('a, button, span, div, p, li, h1, h2, h3'); } catch (e) { continue; }
      for (var j = 0; j < list.length; j++) {
        var el = list[j];
        if (isExtNode(el)) continue;
        /* 子元素多的容器基本是「整块内容区含了这句话」，不是我们要的那一枚 */
        if (el.children && el.children.length > 4) continue;
        var t = tight(el.textContent);
        if (t.indexOf(ANCHOR_TEXT) < 0) continue;
        if (t.length > ANCHOR_TEXT.length + 10) continue;
        if (!visible(el)) continue;
        /* 文本一样长的候选有好几个（外层包裹层与文案本身）：取**面积最小**的那个。
           ⚠️ 2026-12-01 真机返工：只比文本长度会把整块内容区（它 textContent 也就
              这一句）选成锚点，按钮于是按「内容区垂直居中」落位，跑到页面中部。 */
        var r = el.getBoundingClientRect();
        var area = r.width * r.height;
        if (t.length > bestLen) continue;
        if (t.length === bestLen && area >= bestArea) continue;
        best = el;
        bestLen = t.length;
        bestArea = area;
      }
    }
    return best;
  }

  /* 说明：早期两版曾按「宽 > 480 且矮」找行容器、再按 flex / 绝对定位往里塞按钮，
     真机上先后出现「紧贴文字」与「彻底消失」两种现象（原因见 placeInBox 注释）。
     现在按钮统一挂 body、按锚点坐标落位，这两个辅助函数已删除。 */

  function makeButton() {
    var el = document.createElement('button');
    el.id = BTN_ID;
    el.type = 'button';
    el.setAttribute('data-dyc-pool-btn', '1');
    if (typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.bind(el);
    el.textContent = BTN_TEXT;
    el.title = '自动滚动加载全部商品，逐个加入橱窗。\n已加过的会跳过；遇到平台弹窗会停下。';
    applyBtnStyle(el);
    el.addEventListener('mouseenter', function () {
      if (!el.disabled) applyBtnStyle(el, { background: '#06ad56', borderColor: '#06ad56' });
    });
    el.addEventListener('mouseleave', function () {
      if (!el.disabled) applyBtnStyle(el, { background: '#07c160', borderColor: '#07c160' });
    });
    el.addEventListener('click', function (ev) {
      try { ev.preventDefault(); ev.stopPropagation(); } catch (e) { /* 忽略 */ }
      if (running) { stopped = true; setButtonBusy('正在停止…', true); return; }
      openConfirm();
    });
    return el;
  }

  /**
   * 落位：
   *   · 整行 flex（block 级）⇒ 作为独立项追加到行尾，auto margin 顶到最右；
   *   · 其余（block / grid / 内容区）⇒ 给容器补定位上下文，按钮绝对定位到右端，
   *     垂直位置按**锚点实测**算 —— 容器可能是整页高的内容区，不能用 top:50%。
   */
  function placeInBox(box, anchor) {
    if (!anchor) return false;
    /* 复用已有节点：反复 remove + 重建就是「闪烁」的来源（每次都是新元素、新的一次样式计算） */
    if (!btn || !btn.isConnected) {
      btn = makeButton();
      document.body.appendChild(btn);
    }
    /* 一律挂到 body，用坐标定位。
       ⚠️ 2026-12-01 真机第三次返工：按钮曾经 append 进平台容器
          （先是收缩的 inline-flex 行，后来是内容区 + position:relative），
          真机表现是「有时彻底消失」—— 平台是 Vue，重渲染会把外来节点整块带走；
          容器的 overflow / 层叠上下文也会把它裁掉。
          挂 body 后平台怎么重渲染都动不了它，代价只是要自己算坐标。 */
    applyBtnStyle(btn, {
      position: 'absolute', margin: '0', zIndex: '2147483000'
    });
    rowAnchor = anchor;
    mountWhere = '行右端悬浮';
    reposition();
    return true;
  }

  /** 行的右边缘（视口坐标）：取锚点最近的宽容器右边界 */
  function rightEdgeOf(anchor) {
    var node = anchor, depth = 0;
    var right = anchor.getBoundingClientRect().right;
    while (node && node.nodeType === 1 && depth++ < 8) {
      var r = node.getBoundingClientRect ? node.getBoundingClientRect() : null;
      if (r && r.width > 480 && r.right > right) {
        right = r.right;
        break;
      }
      node = upNode(node);
    }
    return right;
  }

  /**
   * 把按钮贴到「返回店铺列表」那一行的右端：
   *   left = 该行右边缘 − 按钮宽 − 8；top = 与该行文字垂直居中。
   * 用文档坐标（+ scrollX/scrollY），整页滚动时按钮跟着走，不用每次滚动重算。
   */
  function reposition() {
    if (!btn || !btn.isConnected || mountWhere !== '行右端悬浮') return;
    var anchor = (rowAnchor && rowAnchor.isConnected) ? rowAnchor : findAnchorEl();
    if (!anchor) return;
    rowAnchor = anchor;
    var ar = anchor.getBoundingClientRect();
    var w = btn.offsetWidth || 150;
    var h = btn.offsetHeight || BTN_H;
    var left = rightEdgeOf(anchor) - w - 8;
    if (left < 8) left = 8;
    var top = ar.top + (ar.height - h) / 2;
    if (top < 4) top = 4;
    var nextLeft = Math.round(left + (window.scrollX || 0)) + 'px';
    var nextTop = Math.round(top + (window.scrollY || 0)) + 'px';
    /* 值没变就不写：无谓的样式写入会触发重算，加载期每拍都写就是肉眼可见的抖 */
    if (btn.style.getPropertyValue('left') !== nextLeft) {
      btn.style.setProperty('left', nextLeft, 'important');
    }
    if (btn.style.getPropertyValue('top') !== nextTop) {
      btn.style.setProperty('top', nextTop, 'important');
    }
  }

  function removeButton() {
    if (btn && typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.unbind(btn);
    if (btn && btn.parentNode) {
      try { btn.parentNode.removeChild(btn); } catch (e) { /* 忽略 */ }
    }
    btn = null;
    rowAnchor = null;
    mountWhere = '';
    missSince = 0;
  }

  /**
   * 当前视图是不是「商品列表」。
   *
   * ⚠️ 2026-12-01 用户反馈：/talent/pool/cooperation 这个地址是**外层合作管理列表**
   *    （店铺卡 + 「联系」「查看」），点进某个合作才进到商品列表（才有「加橱窗」）。
   *    两个视图**共用同一个 URL**（诊断报告两份 url 完全一样，只有 DOM 不同），
   *    所以页面键区分不了，必须按页面内容判。
   *
   * ⚠️ 2026-12-01 第二次修正（用户报「前面都是已添加的商品时按钮不显示」）：
   *    上一版判据是「有没有**可点的**加橱窗按钮」，而全部加过之后按钮文本变成
   *    「已添加」，可点按钮数为 0 ⇒ 被误判成合作管理视图，按钮被摘掉。
   *    现在按**卡片容器**判视图（.card-slot / .list-container，报告实测的平台语义类名），
   *    按钮状态只作为类名失效时的兜底 —— 视图是「有没有商品卡」，不是「能不能点」。
   */
  function viewState() {
    var roots = collectRoots();
    var coop = false;
    for (var i = 0; i < roots.length; i++) {
      var root = roots[i];
      try {
        if (root.querySelector && (root.querySelector('.card-slot') || root.querySelector('.list-container'))) {
          return 'goods';                       // 商品列表：卡片容器在
        }
        if (root.querySelector && root.querySelector('.shop-card, .shop-card-list')) {
          coop = true;                          // 合作管理：店铺卡在
        }
      } catch (e) { /* 某个 root 查不了就跳过 */ }
    }
    /* 类名改版时的兜底：卡片里有「加橱窗 / 已添加」按钮，说明就在商品列表 */
    if (rawAddButtons(roots).length > 0) return 'goods';
    if (rawAddedButtons(roots).length > 0) return 'goods';
    return coop ? 'coop' : 'unknown';
  }

  /** 兼容旧判据：只要「在商品列表视图」 */
  function inGoodsListView() {
    return viewState() === 'goods';
  }

  function ensureButton(fromPoll) {
    if (!on || !enabled() || !inScope()) { removeButton(); return; }

    /* 已挂着：**绝不重建、绝不每拍判存在性** —— 这是「加载时一直闪」的治法。
       加载期列表会反复重渲染，`.card-slot` 有短暂空窗；以前每拍都判一次视图，
       判空就摘、下一拍又挂，表现出来就是频闪。
       现在：观察器路径只重算坐标（纯读纯写，不动 DOM）；
             存在性判定只在 1.2s 轮询里做，且要连续命中 700ms 才算「真的退回」。 */
    if (btn && btn.isConnected) {
      if (fromPoll) {
        var vs = viewState();
        if (vs !== 'goods') {
          /* 明确回到合作管理（店铺卡出现）⇒ 立刻摘；
             只是「卡片暂时空窗」（unknown，重渲染中间态）⇒ 要连续 500ms 才摘，
             否则加载期每拍摘挂一次就是频闪。 */
          if (vs === 'coop' || (missSince && Date.now() - missSince > 500)) {
            log(SOURCE + '：当前视图不是商品列表，按钮已摘掉');
            removeButton();
            return;
          }
          if (!missSince) missSince = Date.now();
        } else {
          missSince = 0;
        }
        if (missSince === 0 && mountWhere !== '行右端悬浮') {
          /* 还挂在右上角，而锚点行已经渲染出来 ⇒ 挪到正位（复用同一个节点，不重建） */
          var upAnchor = findAnchorEl();
          if (upAnchor && placeInBox(null, upAnchor)) {
            log(SOURCE + '：锚点行已出现，按钮挪到「' + ANCHOR_TEXT + '」那一行');
          }
        }
      }
      reposition();
      return;
    }

    /* 以下只在「按钮还没挂上」时走：判视图 → 挂上去 */
    var now = Date.now();
    if (now - lastTargetCheck <= 200) return;
    lastTargetCheck = now;
    if (!inGoodsListView()) return;

    /* ① 主路：贴到「返回店铺列表」那一行的右端 */
    var anchor = findAnchorEl();
    if (anchor && placeInBox(null, anchor)) {
      missSince = 0;
      log(SOURCE + '：按钮已贴到「' + ANCHOR_TEXT + '」同一行的右端');
      return;
    }

    /* ② 兜底：锚点还没渲染出来 ⇒ 右上角悬浮（同样挂 body，平台动不了它） */
    if (!btn || !btn.isConnected) {
      btn = makeButton();
      document.body.appendChild(btn);
    }
    applyBtnStyle(btn, {
      position: 'fixed', top: '96px', right: '24px', margin: '0',
      zIndex: '2147483000', boxShadow: '0 2px 8px rgba(0,0,0,.18)'
    });
    mountWhere = '悬浮右上角';
    log(SOURCE + '：还没认出「' + ANCHOR_TEXT + '」，按钮先挂右上角');

    if (!running && !retryTimer) {
      retryTimer = setTimeout(function () {
        retryTimer = null;
        if (!on || running) return;
        if (mountWhere === '行右端悬浮') return;
        ensureButton(true);
      }, MOUNT_RETRY_MS);
    }
  }

  /* ==========================================================
   * 九、生命周期
   * ========================================================== */

  /** 观察器要盯的根：document.body + 所有 open shadowRoot + 同源 iframe 文档 */
  var observedRoots = [];

  function observeRoot(root) {
    if (!observer || !root) return;
    if (observedRoots.indexOf(root) >= 0) return;
    try {
      observer.observe(root, { childList: true, subtree: true });
      observedRoots.push(root);
    } catch (e) { /* 某些 root 不允许观察，跳过 */ }
  }

  /**
   * 把观察器铺到所有根上。
   *
   * ⚠️ 2026-12-01 真机「按钮出现非常慢」的根因就在这：
   *    首版只 observer.observe(document.body)。商品列表在 `<micro-app>` 的
   *    **open shadowRoot** 里，影子树内部的 DOM 变化**不会**冒泡到宿主的
   *    MutationObserver —— 于是「列表渲染完、卡片出现了」这个事件我们根本收不到，
   *    只能等 body 层面碰巧有别的变化，用户实测要等十几秒。
   *    现在把每个 shadowRoot 也纳入观察；新出现的 shadowRoot 由 ensureButton
   *    每次扫描时补挂（collectRoots 已给出全部 root）。
   */
  function observeAllRoots() {
    if (!observer) return;
    observeRoot(document.body);
    var roots = collectRoots();
    for (var i = 0; i < roots.length; i++) {
      if (roots[i] === document || roots[i] === document.body) continue;
      observeRoot(roots[i]);
    }
  }

  function start() {
    if (on) return;
    on = true;
    ensureButton();
    try {
      observer = new MutationObserver(function () {
        if (observeTimer) return;
        observeTimer = setTimeout(function () {
          observeTimer = null;
          if (!on) return;
          ensureButton();
        }, OBSERVE_DEBOUNCE_MS);
      });
      observeAllRoots();
    } catch (e) { /* 观察器不可用时靠轮询兜底 */ }

    /* 首屏加速：SPA 往往在脚本加载后才把列表渲染出来，先补几拍 */
    if (!fastTimers.length) {
      [250, 700, 1500].forEach(function (ms) {
        fastTimers.push(setTimeout(function () {
          if (!on) return;
          observeAllRoots();     // 期间新建的 shadowRoot 补挂
          ensureButton();
        }, ms));
      });
    }

    /* 兜底轮询：观察器看不到的场景（跨 realm / 平台自持渲染队列）靠它自愈。
       1.2s 一次全页扫描，实测开销个位数毫秒。 */
    if (!pollTimer) {
      pollTimer = setInterval(function () {
        if (!on) return;
        observeAllRoots();
        ensureButton(true);
      }, POLL_MS);
    }

    /* 窗口尺寸变化 / 滚动容器布局变化后，坐标要重算 */
    if (!winResizeBound) {
      winResizeBound = true;
      window.addEventListener('resize', function () {
        if (on) reposition();
      });
    }

    if (!hrefTimer) {
      hrefTimer = setInterval(function () {
        if (location.href === lastHref) return;
        lastHref = location.href;
        if (running) {
          stopped = true;
          generation++;          // 让在跑的流程立刻作废
          running = false;
          setButtonBusy(BTN_TEXT, false);
        }
        removeButton();
        observedRoots = [];       // 换页后旧 root 已作废，重新铺
        if (enabled()) {
          observeAllRoots();
          ensureButton();
        }
      }, HREF_POLL_MS);
    }
  }

  function stop() {
    on = false;
    stopped = true;
    generation++;
    running = false;
    if (observer) { try { observer.disconnect(); } catch (e) { /* 忽略 */ } observer = null; }
    observedRoots = [];
    if (observeTimer) { clearTimeout(observeTimer); observeTimer = null; }
    if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
    if (hrefTimer) { clearInterval(hrefTimer); hrefTimer = null; }
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    fastTimers.forEach(function (t) { clearTimeout(t); });
    fastTimers = [];
    removeButton();
    log(SOURCE + '：已关闭');
  }

  /* ==========================================================
   * 十、启动
   * ========================================================== */

  /* 首屏不在支持页只休眠，不能永久 return：SPA 切入后由统一作用域订阅拉起。 */
  function syncPageAndFlag() {
    var shouldRun = enabled() && inScope();
    if (shouldRun && !on) start();
    else if (!shouldRun && on) stop();
  }

  dycReadFlags().then(function (f) {
    flags = f;
    prevOn = enabled();
    syncPageAndFlag();

    dycWatchFlags(function (nf) {
      flags = nf;
      prevOn = enabled();
      syncPageAndFlag();
    });
  }).catch(function () { /* 读不到开关就不工作，绝不猜默认值 */ });

  if (typeof dycWatchPageScope === 'function') {
    dycWatchPageScope(inScope, function () { syncPageAndFlag(); });
  }
})();
