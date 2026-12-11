/**
 * 视频号「直播商品 · 在售」· 上滑到顶 / 下滑到底
 * ============================================================
 * 【需求（2026-12-10 用户定）】
 *   「把上滑到顶和下滑到底，还有序号定位，和搜索闪烁这些功能都搬过来。」
 *   作用页：channels.weixin.qq.com/platform/live/commodity/onsale（在售商品表格，
 *   诊断报告实测 67 行、行高 137、文档高 = 视口高 ⇒ 滚动在内层容器）。
 *   2026-12-11 兼容：/platform/live/liveBuild 中控台同构（.table-row-wrap 行、
 *   .table-body-wrap 滚动链），同一套滚钮逻辑直接复用，不另起实现。
 *
 * 【母版是抖店，不是小红书（2026-12-10 用户令：其他平台做的不好）】
 *   ① 滚动走**页面滚动链**，不是「挑可滚距离最大的那个容器」：
 *      参照物 = 表格行所在的可滚容器，链 = 所有**包含它**的可滚容器 + window。
 *      链上一起动，链外一律不碰（左侧菜单栏、页面里别的独立滚动区）。
 *      抖店 2026-10-14 定的口径，起因就是「点回顶把左边互动栏的评论也滚了」。
 *   ② 位置现场量，不写死 right：按钮落在「商品列表滚动条」与「窗口滚动条」
 *      之间的空档，两墙各留 2px；空档放不下就宁可盖窗口滚动条也不压列表滚动条；
 *      一根都量不到才退回贴窗口滚动条（抖店 2026-10-11 22:1x 定稿）。
 *   ③ 环是**变速绕圈**（12→6 点线性快、6→12 点缓、回到 12 点停顿，2.6s 一圈），
 *      且滚动进行中把环冻住（抖店 2026-10-21 修「点击时按钮动效卡」）。
 *   ④ 两枚常显（抖店 2026-10-13 定），不做「到顶藏上滑」那种忽隐忽现。
 *
 * 【为什么还要 rAF 自驱动画】
 *   抖店那边归类容器写 scrollTop 就服帖；视频号这页是 React 管的表格，
 *   单次写值有被平台回写的风险（小红书中控台踩过）。所以主容器用 300ms
 *   rAF 动画压着写，落点再校验一次，被改回就补一次，第三次才报人话。
 *
 * 【缓存】
 *   链算一次缓存，点击读缓存；容器脱链 / 行参照物变了才现场重扫。
 *   抖店踩过「点击当帧全页扫描 → 按钮动效冻结」，不重犯（低频扫描只在
 *   启动 / resize / 滚动停止后做）。
 *
 * 【开关】wxScrollBtns（总闸）与 wxBackToTop / wxBackToBottom 是「与」关系。
 *   ★ dycReadFlags() 返回 Promise，必须 .then。
 * ============================================================
 */
(function dycWxScroll() {
  'use strict';

  if (window.__DYC_WX_SCROLL__) return;
  window.__DYC_WX_SCROLL__ = true;

  var HOST_ID = 'dyb-wx-scroll';
  var BTN = 52.8;                       // 直径（对齐抖店 BTN_SIZE）
  var GAP = 8;                          // 两枚之间的缝
  var BOTTOM_DOWN = 56;                 // 下面那枚距视口底
  var BOTTOM_UP = BOTTOM_DOWN + BTN + GAP;  // 上面那枚 = 116.8
  /* 距浏览器右缘的留白。抖店母版是 CSS 里写死的 `right: 20px`
   * （src/live/back-to-top.js 第 183 行，2026-10-11 定稿），不是「让开滚动条」算出来的。
   * 视频号这版曾按「窗口滚动条宽 + 2」去算：这页量到的是列表自绘的细条（8.33px），
   * 算出来 right=10.33，看上去仍贴着最右边 —— 用户 2026-12-10 报「还是贴右边」。
   * 后来对齐抖店 20px，用户 2026-12-10 又说「离右侧浏览器的边缘再远一些」，
   * 遂加宽到 32px：120% 缩放的大屏上，20px 换算成物理像素仍显得贴边。 */
  var RIGHT_PX = 32;
  var SCROLL_MS = 300;
  var ROLLING_MS = 340;                 // 环冻结时长（略长于动画）
  var MIN_AREA_RATIO = 0.05;

  /* 表格行。诊断报告实测：div.table-row-wrap，1299×137，67 行。 */
  var ROW_SEL = '.table-row-wrap';

  /* 我们的宿主节点一律带这个属性：读页面数据 / 收容器时跳过自己（AGENTS 第 23 条） */
  var SKIP_ATTR = 'data-dyc-skip';

  var host = null, btnUp = null, btnDown = null;
  var flags = {};
  var flagsReady = false;
  var started = false;
  var watching = false;
  var rafPending = false;
  var recollectTimer = null;
  var stopTimer = null;
  var mo = null;
  var tickTimer = null;
  var animRafs = [];
  var chainCache = null;
  var lastStuckAt = 0;

  /* ---------- 页面判定 ---------- */
  var ONSALE_RE = /^\/platform\/live\/commodity\/onsale(?:\/|[?#]|$)/;
  var LIVE_BUILD_RE = /^\/platform\/live\/liveBuild(?:\/|[?#]|$)/;
  function onPage() {
    try {
      var p = location.pathname;
      return ONSALE_RE.test(p) || LIVE_BUILD_RE.test(p);
    } catch (e) { return false; }
  }

  /* ---------- 小工具 ---------- */
  function isOwn(el) {
    if (!el || el.nodeType !== 1) return true;
    try {
      if (el.id === HOST_ID) return true;
      if (el.getAttribute && el.getAttribute(SKIP_ATTR) !== null) return true;
      return !!(el.closest && el.closest('#' + HOST_ID));
    } catch (e) { return false; }
  }

  function overflowY(el) {
    try { return getComputedStyle(el).overflowY; } catch (e) { return ''; }
  }

  function canScroll(el) {
    if (!el || el.nodeType !== 1 || isOwn(el)) return false;
    if (el === document.documentElement || el === document.body) return false;
    if (el.scrollHeight - el.clientHeight <= 4) return false;
    var oy = overflowY(el);
    return oy === 'auto' || oy === 'scroll' || oy === 'overlay';
  }

  function maxTop(el) { return Math.max(0, el.scrollHeight - el.clientHeight); }

  /* ==========================================================
   * 深查询：这页是 wujie 微前端，商品区整块在 <wujie-app> 的 shadowRoot 里
   * ==========================================================
   * 2026-12-10 真机（诊断报告 · 构建号 r18）实测：
   *   「页面元素总数约 6466，其中 shadow 内 5000 个」；顶层 document 里只有
   *   外壳 + 左侧菜单 —— 查 .table-row-wrap 一个都查不到。于是：
   *     ① 两枚圆钮判「整页不可滚」，自己把自己 display:none 了；
   *     ② 序号定位「没找到搜索框」，退到右上角浮动胶囊；
   *     ③ 序号定位的控件在 document 里是 fixed，压在页面右上角，不在搜索框旁。
   * 所以这里一律不认 document：查询走「文档 + 所有 open shadowRoot」，
   *   样式注入到**元素真正所在的那棵树**（document 的 <style> 进不了 shadow）。
   */
  var ROOTS_TTL = 1500;
  var rootsCache = null, rootsAt = 0;
  var diagRows = 0;          // 上一轮扫描认到几行（paint 判显隐要看它）
  var lastErr = '';          // 上一轮扫描抛了什么（真机「按钮隐身」靠它定位）

  function treeRootOf(el) {
    try {
      var r = el.getRootNode ? el.getRootNode() : document;
      return (r && (r.nodeType === 9 || r.nodeType === 11)) ? r : document;
    } catch (e) { return document; }
  }

  function collectRoots() {
    var roots = [document];
    var queue = [document];
    var guard = 0;
    while (queue.length && guard++ < 40) {
      var root = queue.shift();
      var els;
      try { els = root.querySelectorAll('*'); } catch (e) { continue; }
      for (var i = 0; i < els.length; i++) {
        var sr = null;
        try { sr = els[i].shadowRoot; } catch (e2) { sr = null; }
        if (sr) { roots.push(sr); queue.push(sr); }
      }
    }
    return roots;
  }

  function allRoots(force) {
    var now = Date.now();
    if (!force && rootsCache && now - rootsAt < ROOTS_TTL) return rootsCache;
    rootsCache = collectRoots();
    rootsAt = now;
    return rootsCache;
  }

  function deepQueryAll(sel, force) {
    var out = [];
    var roots = allRoots(force);
    for (var i = 0; i < roots.length; i++) {
      var list;
      try { list = roots[i].querySelectorAll(sel); } catch (e) { continue; }
      for (var j = 0; j < list.length; j++) out.push(list[j]);
    }
    /* 一条都没查到就别信缓存：微前端是异步挂的，很可能这 1.5 秒里刚挂上 */
    if (!out.length && !force) {
      roots = allRoots(true);
      for (var k = 0; k < roots.length; k++) {
        var list2;
        try { list2 = roots[k].querySelectorAll(sel); } catch (e2) { continue; }
        for (var m = 0; m < list2.length; m++) out.push(list2[m]);
      }
    }
    return out;
  }

  /** 把样式塞进元素所在的那棵树（document → head；shadow → shadowRoot 本身） */
  function styleInto(root, id, css) {
    if (!root) return;
    var holder = (root.nodeType === 9)
      ? (root.head || root.documentElement)
      : root;
    if (!holder) return;
    var ex = null;
    try { ex = holder.querySelector('style#' + id); } catch (e) { ex = null; }
    if (ex) return;
    var st = document.createElement('style');
    st.id = id;
    st.setAttribute(SKIP_ATTR, '1');
    st.textContent = css;
    holder.appendChild(st);
  }

  /* 给同页另外两个脚本共用（它们也在 shadow 里找行 / 找搜索框） */
  window.dycWxDeep = {
    roots: allRoots,
    queryAll: deepQueryAll,
    rootOf: treeRootOf,
    styleInto: styleInto
  };

  function listRows() {
    var out = deepQueryAll(ROW_SEL);
    var arr = [];
    for (var i = 0; i < out.length; i++) if (!isOwn(out[i])) arr.push(out[i]);
    return arr;
  }

  /** 从任意一行往上找最近的可滚祖先（跨 shadow 边界继续往上） */
  function nearestScroller(el) {
    var node = el;
    for (var i = 0; i < 10 && node; i++) {
      if (node === document.body || node === document.documentElement) return null;
      if (canScroll(node)) return node;
      if (node.parentElement) { node = node.parentElement; continue; }
      var root = treeRootOf(node);
      node = (root && root.host) ? root.host : null;   // 跨出 shadow 接着找
    }
    return null;
  }

  /* ---------- 容器收集（低频） ---------- */
  function collectScrollables() {
    var out = [];
    var minArea = window.innerWidth * window.innerHeight * MIN_AREA_RATIO;
    var all = deepQueryAll('div,section,main,ul,ol');
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.clientWidth * el.clientHeight < minArea) continue;  // 便宜判据先筛
      if (!canScroll(el)) continue;
      out.push(el);
    }
    return out;
  }

  /* ---------- 页面滚动链 ---------- */
  function refsNow() {
    var rows = listRows();
    var ref = rows.length ? nearestScroller(rows[0]) : null;
    return ref ? [ref] : [];
  }

  /** 跨 shadow 的包含判定：普通 contains 到 shadow 边界就断了 */
  function containsDeep(box, target) {
    if (!box || !target) return false;
    if (box === target) return true;
    try { if (box.contains(target)) return true; } catch (e) { /* 继续 */ }
    var node = target;
    for (var i = 0; i < 6 && node; i++) {
      var root = treeRootOf(node);
      var host = root && root.host ? root.host : null;
      if (!host) return false;
      if (box === host) return true;
      try { if (box.contains(host)) return true; } catch (e2) { /* 继续 */ }
      node = host;
    }
    return false;
  }

  function buildChain() {
    var refs = refsNow();
    if (!refs.length) return [];
    var all = collectScrollables();
    var out = [];
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      for (var r = 0; r < refs.length; r++) {
        if (containsDeep(el, refs[r])) { out.push(el); break; }
      }
    }
    return out;
  }

  function chainValid(cache) {
    if (!cache || !cache.list || !cache.list.length) return false;
    for (var i = 0; i < cache.list.length; i++) {
      var el = cache.list[i];
      if (!el || !el.isConnected) return false;
      if (el.scrollHeight - el.clientHeight <= 4) return false;
    }
    /* 兜底链没有行参照物，只要容器还连着、还滚得动就继续用 */
    if (cache.fb) return true;
    var refs = refsNow();
    var ref = refs[0] || null;
    if (!ref) return false;
    for (var j = 0; j < cache.list.length; j++) {
      var c = cache.list[j];
      if (c === ref) return true;
      if (containsDeep(c, ref)) return true;
    }
    return false;
  }

  function getChain() {
    if (chainValid(chainCache)) return chainCache.list;
    chainCache = { list: buildChain() };
    return chainCache.list;
  }

  function windowMaxTop() {
    var se = document.scrollingElement || document.documentElement;
    return se ? maxTop(se) : 0;
  }

  /* ---------- 自驱动画（对抗平台回写） ---------- */
  function cancelAnims() {
    for (var i = 0; i < animRafs.length; i++) {
      try { cancelAnimationFrame(animRafs[i]); } catch (e) { /* 忽略 */ }
    }
    animRafs = [];
  }

  function animateTo(el, target) {
    var start = el.scrollTop;
    if (Math.abs(target - start) < 1) {
      try { el.scrollTop = target; } catch (e0) { /* 忽略 */ }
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
    }
    animRafs.push(requestAnimationFrame(step));
  }

  /* ---------- 位置 ----------
   * 固定 right:32px / bottom:56px（下面那枚）。32 是 2026-12-10 用户看完真机
   * 后的口径（原 20px 仍显贴边）。不做「量滚动条再让开」的自适应 ——
   * 这页那条是自绘细条，量出来只有 8.33px，算出的落点看着还是贴着最右边。
   */
  function placeHost() {
    if (!host) return;
    host.style.right = RIGHT_PX + 'px';
    host.style.bottom = BOTTOM_DOWN + 'px';
    host.style.left = 'auto';
    host.style.top = 'auto';
  }

  /* ---------- 样式 ----------
   * 几何（定位/尺寸/flex/层级）**全部内联**，只把悬停态、环绕动画和气泡
   * 放进 <style>。小红书那版把尺寸寄存在样式表里，样式一没生效按钮就退回
   * 浏览器默认排布（用户看到的是「一大一小糊在一起」）—— 不重犯。
   */
  function injectStyle() {
    if (document.getElementById('dyc-wx-scroll-style')) return;
    var st = document.createElement('style');
    st.id = 'dyc-wx-scroll-style';
    st.textContent = [
      /* 细线环平时不显示，鼠标指上去才显形并绕圈（抖店 back-to-top.js 原口径）：
         旧版漏了这条 opacity:0，环一直挂在按钮上不动，用户看到的就是
         「样子和动效都跟抖店不一样」。 */
      '.dyc-wx-ring{ opacity: 0; transition: opacity .2s ease; }',
      '.dyc-wx-sb:hover{ opacity: 1 !important; background: #f5f6f7 !important; }',
      '.dyc-wx-sb:active{ background: #ecedee !important; }',
      '.dyc-wx-sb:hover .dyc-wx-ring{ opacity: 1; animation: dyc-wx-ring 2.6s linear infinite; }',
      /* 滚动进行中冻住环（抖店 2026-10-21 方案二） */
      '#' + HOST_ID + '.dyc-wx-rolling .dyc-wx-ring{ animation-play-state: paused; }',
      /* 变速绕圈：0→36% 前半圈快、36→86% 后半圈由快到慢、86→100% 停在 12 点 */
      '@keyframes dyc-wx-ring{',
      '  0%   { stroke-dashoffset: 0;   animation-timing-function: linear; }',
      '  36%  { stroke-dashoffset: 50;  animation-timing-function: cubic-bezier(.35,.45,.25,1); }',
      '  86%  { stroke-dashoffset: 100; animation-timing-function: linear; }',
      '  100% { stroke-dashoffset: 100; }',
      '}',
      /* 悬停气泡（抖店 .dyc-tip 同款：黑底 rgba(20,20,20,.92)、12.5px、6/10 内边距、
         6px 圆角、小三角指向按钮）。上面那枚气泡朝上、下面那枚朝下
         （抖店 2026-10-13 定）。**整段必须写在样式表里**：旧版把 opacity:0
         写成了内联样式，样式表的 :hover{opacity:1} 永远压不过内联，气泡根本
         不出现 —— 用户 2026-12-10 报「黑色 hover 提示没写」就是这个。 */
      '.dyc-wx-tip{',
      '  position: absolute; left: 50%; transform: translateX(-50%);',
      '  bottom: calc(100% + 10px);',
      '  background: rgba(20,20,20,.92); color: #fff; font-size: 12.5px;',
      '  line-height: 1.4; padding: 6px 10px; border-radius: 6px;',
      '  white-space: nowrap; opacity: 0; pointer-events: none;',
      '  transition: opacity .15s ease; z-index: 1;',
      '}',
      '.dyc-wx-sb[data-dir="down"] .dyc-wx-tip{ bottom: auto; top: calc(100% + 10px); }',
      '.dyc-wx-sb:hover .dyc-wx-tip{ opacity: 1; }',
      '.dyc-wx-tip::after{',
      '  content: ""; position: absolute; left: 50%; margin-left: -4px;',
      '  border: 4px solid transparent;',
      '}',
      '.dyc-wx-sb[data-dir="up"] .dyc-wx-tip::after{ top: 100%; border-top-color: rgba(20,20,20,.92); }',
      '.dyc-wx-sb[data-dir="down"] .dyc-wx-tip::after{ bottom: 100%; border-bottom-color: rgba(20,20,20,.92); }'
    ].join('\n');
    (document.head || document.documentElement).appendChild(st);
  }

  function styleHost(el) {
    el.style.position = 'fixed';
    el.style.display = 'flex';
    el.style.flexDirection = 'column';
    el.style.gap = GAP + 'px';
    el.style.zIndex = '2147483000';
    el.style.pointerEvents = 'none';
    el.style.margin = '0';
    el.style.padding = '0';
    el.style.bottom = BOTTOM_DOWN + 'px';
    el.style.right = RIGHT_PX + 'px';
    el.style.left = 'auto';
    el.style.top = 'auto';
  }

  function styleBtn(b) {
    b.style.position = 'relative';
    b.style.width = BTN + 'px';
    b.style.height = BTN + 'px';
    b.style.flex = '0 0 ' + BTN + 'px';
    b.style.boxSizing = 'border-box';
    b.style.borderRadius = '50%';
    b.style.background = '#ffffff';
    b.style.border = '1px solid rgba(0,0,0,.15)';
    b.style.boxShadow = '0 2px 8px rgba(0,0,0,.18)';
    /* 与抖店同款过渡：透明度/位移/可见性 0.2s，悬停底色单独快一点 */
    b.style.transition = 'opacity .2s ease-out, transform .2s ease-out, visibility .2s, background .12s ease';
    b.style.display = 'flex';
    b.style.alignItems = 'center';
    b.style.justifyContent = 'center';
    b.style.padding = '0';
    b.style.margin = '0';
    b.style.cursor = 'pointer';
    b.style.outline = 'none';
    b.style.pointerEvents = 'auto';
    b.style.userSelect = 'none';
    b.style.opacity = '0.55';
  }

  /* 气泡只留文字，几何/配色/朝上一律交给样式表（见上面 .dyc-wx-tip 那段）：
   * 只要有一处内联 opacity，hover 就再也显不出来。 */
  function styleTip(tip) {
    tip.style.pointerEvents = 'none';
  }

  /* 图标与抖店同构：细线环 + 线条箭头，画布 44、显示 48 */
  function icon(down) {
    var arrow = down
      ? '<g transform="translate(12 12)"><path d="M10 5V16M10 16l-5.5-5.5M10 16l5.5-5.5" '
        + 'stroke="#333" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></g>'
      : '<g transform="translate(12 12)"><path d="M10 16V5M10 5l-5.5 5.5M10 5l5.5 5.5" '
        + 'stroke="#333" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" fill="none"/></g>';
    return '<svg width="48" height="48" viewBox="0 0 44 44" aria-hidden="true">'
      + '<circle class="dyc-wx-ring" cx="22" cy="22" r="20.5" pathLength="100" fill="none" '
      + 'stroke="rgba(51,51,51,.8)" stroke-width="1.5" stroke-linecap="round" '
      + 'stroke-dasharray="25 75" stroke-dashoffset="0" transform="rotate(-90 22 22)"/>'
      + arrow + '</svg>';
  }

  function makeBtn(label, down) {
    var b = document.createElement('button');
    b.type = 'button';
    b.className = 'dyc-wx-sb';
    b.setAttribute('data-dir', down ? 'down' : 'up');
    b.setAttribute('aria-label', label);
    styleBtn(b);
    b.innerHTML = icon(down);
    var tip = document.createElement('div');
    tip.className = 'dyc-wx-tip';
    tip.textContent = label;
    styleTip(tip);
    b.appendChild(tip);
    return b;
  }

  function ensureHost() {
    if (host && host.isConnected) return true;
    host = document.getElementById(HOST_ID);
    if (!host) {
      injectStyle();
      host = document.createElement('div');
      host.id = HOST_ID;
      host.setAttribute(SKIP_ATTR, '1');
      styleHost(host);
      btnUp = makeBtn('上滑到顶', false);
      btnDown = makeBtn('下滑到底', true);
      btnUp.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); doScroll(false); });
      btnDown.addEventListener('click', function (ev) { ev.preventDefault(); ev.stopPropagation(); doScroll(true); });
      host.appendChild(btnUp);
      host.appendChild(btnDown);
      (document.body || document.documentElement).appendChild(host);
      if (typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.bind(host);
    } else {
      btnUp = host.querySelector('[data-dir="up"]');
      btnDown = host.querySelector('[data-dir="down"]');
    }
    return !!(btnUp && btnDown);
  }

  /* ---------- 显隐 ---------- */
  function enabledFor(which) {
    if (flags.wxScrollBtns === false) return false;
    return which === 'up' ? flags.wxBackToTop !== false : flags.wxBackToBottom !== false;
  }

  function paint() {
    if (!host || !btnUp || !btnDown) return;
    var canScroll = (chainCache && chainCache.list && chainCache.list.length) ||
      windowMaxTop() > 4 || diagRows > 0;
    var showUp = !!canScroll && enabledFor('up');
    var showDown = !!canScroll && enabledFor('down');
    btnUp.style.display = showUp ? 'flex' : 'none';
    btnDown.style.display = showDown ? 'flex' : 'none';
    host.style.display = (showUp || showDown) ? 'flex' : 'none';
  }

  function schedulePaint() {
    if (rafPending) return;
    rafPending = true;
    (window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); })(function () {
      rafPending = false;
      paint();
    });
  }

  function recollect() {
    try {
      allRoots(true);              // 重扫时连 shadowRoot 一起刷新（表格会被微前端整块挂上来）
      chainCache = { list: buildChain() };
      if (!chainCache.list.length) {
        var fb = fallbackChain();
        if (fb.length) chainCache = { list: fb, fb: true };
      }
      diagRows = listRows().length;
      watchShadowRoots();
      placeHost();
      lastErr = '';
    } catch (e) {
      /* 扫描炸了也要把钮的显隐算完，否则两枚钮会永远停在 display:none */
      lastErr = (e && e.message ? e.message : String(e));
    } finally {
      paint();
    }
  }

  /* 兜底链：行找不到（选择器又变了 / 表格还没挂上来）但页面右侧确实有一大块
   * 能滚的区域时，拿它当链，别让两枚钮因为一个选择器失联就整页隐身。
   * 左侧导航（x < 180）一律排除——抖店口径里它在链外，点回顶不许滚它。 */
  function fallbackChain() {
    var vw = window.innerWidth || 0, vh = window.innerHeight || 0;
    var minArea = vw * vh * 0.2;
    var all = deepQueryAll('div,section,main,ul,ol');
    var best = null, bestSpan = 0;
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      var r;
      try { r = el.getBoundingClientRect(); } catch (e) { continue; }
      if (!r || r.width * r.height < minArea) continue;
      if (r.left < 180) continue;
      if (!canScroll(el)) continue;
      var span = el.scrollHeight - el.clientHeight;
      if (span > bestSpan) { bestSpan = span; best = el; }
    }
    return best ? [best] : [];
  }

  /* 表格整块挂在 shadowRoot 里，document 上的 MutationObserver 看不见，得单独盯 */
  var watchedRoots = [];
  function watchShadowRoots() {
    if (!mo) return;
    var roots = allRoots();
    for (var i = 0; i < roots.length; i++) {
      var r = roots[i];
      if (!r || r.nodeType !== 11) continue;
      if (watchedRoots.indexOf(r) > -1) continue;
      watchedRoots.push(r);
      try { mo.observe(r, { childList: true, subtree: true }); } catch (e) { /* 忽略 */ }
    }
  }

  function scheduleRecollect() {
    if (recollectTimer) return;
    recollectTimer = setTimeout(function () {
      recollectTimer = null;
      recollect();
    }, 800);
  }

  /* ---------- 点击 ---------- */
  function describe(el) {
    if (!el || el.nodeType !== 1) return '未知容器';
    if (el === (document.scrollingElement || document.documentElement)) return '整页';
    var cls = (typeof el.className === 'string' && el.className.trim())
      ? el.className.trim().split(/\s+/)[0] : el.tagName.toLowerCase();
    return '.' + cls;
  }

  function sayStuck(el, toBottom) {
    var now = Date.now();
    if (now - lastStuckAt < 1500) return;
    lastStuckAt = now;
    if (typeof setStatus !== 'function') return;
    try {
      setStatus(describe(el), 'warning', {
        source: '页面滚动按钮',
        count: toBottom ? '未滚到底' : '未回到顶',
        full: '目标 ' + describe(el) + ' 的 scrollTop 被改回（可滚 '
          + maxTop(el) + 'px）。多为列表正在刷新或容器刚被换节点，稍等再点一次。'
      });
    } catch (e) { /* 消息盒子不可用不影响滚动 */ }
  }

  function freezeRing() {
    if (!host) return;
    host.classList.add('dyc-wx-rolling');
    if (stopTimer) clearTimeout(stopTimer);
    stopTimer = setTimeout(function () {
      stopTimer = null;
      if (host) host.classList.remove('dyc-wx-rolling');
    }, ROLLING_MS);
  }

  function verify(toBottom) {
    var chain = getChain();
    var bad = null;
    for (var i = 0; i < chain.length; i++) {
      var el = chain[i];
      var goal = toBottom ? maxTop(el) : 0;
      if (!el.isConnected) continue;
      if (Math.abs(el.scrollTop - goal) > 8) {
        try { el.scrollTop = goal; } catch (e) { /* 忽略 */ }
        if (Math.abs(el.scrollTop - goal) > 8) bad = el;
      }
    }
    var winGoal = toBottom ? windowMaxTop() : 0;
    var se = document.scrollingElement || document.documentElement;
    if (se && Math.abs((window.scrollY || se.scrollTop || 0) - winGoal) > 12) {
      try { window.scrollTo({ top: winGoal, behavior: 'smooth' }); } catch (e2) { /* 忽略 */ }
    }
    if (bad) sayStuck(bad, toBottom);
  }

  function doScroll(toBottom) {
    cancelAnims();
    freezeRing();
    var chain = getChain();
    if (!chain.length && windowMaxTop() <= 4) {
      if (typeof setStatus === 'function') {
        try {
          setStatus('未识别到可滚容器', 'warning', {
            source: '页面滚动按钮', count: '未滚动', keepHistory: false,
            full: '表格行没找到可滚祖先（列表可能还没渲染出来）。稍等再点一次。'
          });
        } catch (e) { /* 忽略 */ }
      }
      return;
    }
    for (var i = 0; i < chain.length; i++) {
      animateTo(chain[i], toBottom ? maxTop(chain[i]) : 0);
    }
    var winGoal = toBottom ? windowMaxTop() : 0;
    try { window.scrollTo({ top: winGoal, behavior: 'smooth' }); } catch (e2) { /* 老内核忽略 */ }
    setTimeout(function () { verify(toBottom); }, SCROLL_MS + 60);
  }

  /* ---------- 监听 ---------- */
  function bind() {
    if (watching) return;
    watching = true;
    window.addEventListener('resize', scheduleRecollect, { passive: true });
    document.addEventListener('scroll', function () {
      /* 滚动中环冻结由点击触发；这里只做「链空了就补扫」的轻判 */
      if (!chainCache || !chainValid(chainCache)) scheduleRecollect();
    }, { capture: true, passive: true });
    if (typeof MutationObserver === 'function') {
      mo = new MutationObserver(function () {
        if (!chainCache || !chainValid(chainCache)) scheduleRecollect();
      });
      try { mo.observe(document.body, { childList: true, subtree: true }); } catch (e) { mo = null; }
    }
  }

  function unbind() {
    if (!watching) return;
    watching = false;
    cancelAnims();
    window.removeEventListener('resize', scheduleRecollect, { passive: true });
    if (mo) { try { mo.disconnect(); } catch (e) { /* 忽略 */ } mo = null; }
    watchedRoots = [];
    if (tickTimer) { clearInterval(tickTimer); tickTimer = null; }
    if (recollectTimer) { clearTimeout(recollectTimer); recollectTimer = null; }
    if (stopTimer) { clearTimeout(stopTimer); stopTimer = null; }
  }

  function removeHost() {
    cancelAnims();
    if (host && typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.unbind(host);
    if (host && host.parentNode) host.parentNode.removeChild(host);
    host = null; btnUp = null; btnDown = null;
    chainCache = null;
  }

  function apply() {
    var shouldRun = flagsReady && onPage() && (flags.wxScrollBtns !== false);
    if (!shouldRun) { unbind(); removeHost(); return; }
    if (!ensureHost()) return;
    bind();
    /* 兜底心跳挂在 apply 里而不是 bind 里：bind 一旦因为别的原因没走到，
     * 这颗心跳就是最后一道「表格挂上来之后自动补扫」的保险。 */
    if (!tickTimer) {
      tickTimer = setInterval(function () {
        if (!chainCache || !chainValid(chainCache)) scheduleRecollect();
      }, 1200);
    }
    recollect();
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

  /* 给序号定位 / 搜索高亮复用的两件事：行 → 可滚祖先、行 → 居中滚动 */
  window.dycWxScrollChain = function () { return getChain(); };
  window.dycWxScrollableOf = function (el) { return nearestScroller(el); };

  /* 自查出口：诊断报告会读它，回答「深查到底看到了什么 / 哪一步炸了 / 谁把它藏了」。
   * 真机只报现象（钮隐身、控件挂右上角）时，这里能把原因一次说清。 */
  window.dycWxScrollDiag = function () {
    var info = { at: Date.now(), err: lastErr || '', tick: !!tickTimer, watch: watching };
    try {
      /* 钮「明明挂了却看不见」的两种身份：display 状态机说该露（flex），
       * 但浮层让位把 visibility 压成 hidden —— 分开报，别让人再猜一轮。 */
      info.guardHidden = !!(host && host.getAttribute && host.getAttribute('data-dyc-overlay-hidden') === '1');
      if (info.guardHidden) {
        var gd = null;
        try {
          gd = (window.dycOverlayGuard && window.dycOverlayGuard.diag) ? window.dycOverlayGuard.diag() : null;
        } catch (e4) { gd = null; }
        var c = gd && gd.cover;
        info.cover = c ? (String(c.tag || '?') + (c.cls ? '.' + c.cls : '') + (c.id ? '#' + c.id : '')) : '';
      }
      info.roots = allRoots().length;
      info.rows = listRows().length;
      info.scrollables = collectScrollables().length;
      info.chain = getChain().map(describe);
      info.fb = !!(chainCache && chainCache.fb);
      info.host = host ? (host.style.display || '?') : 'none';
      info.rowsKnown = diagRows;
      try { info.winTop = windowMaxTop(); } catch (e3) { info.winTop = -1; }
    } catch (e) {
      info.err2 = (e && e.message ? e.message : String(e));
    }
    return info;
  };
})();
