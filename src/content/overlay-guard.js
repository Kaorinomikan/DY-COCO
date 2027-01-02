/**
 * 浮层让位 · 共享判定层（2026-11-01，反馈 #126 / #127）
 * ============================================================
 * 用户原话（2026-10-31）：
 *   「福袋页面，两个窗口都浮在上面」/「这个页面也会浮出来按钮」
 *   「不只是这个框会不自动隐藏浮动框按钮，这些框框都不自动隐藏」
 *
 * 问题：中控台的浮动控件（上滑到顶 / 下滑到底 / 搜索圆钮 / 搜索胶囊 /
 *   刷新指示灯 / 循环讲解胶囊）z-index 高达 2147483000，压过平台遮罩。
 *   平台一开弹窗（#126 管理超级福袋活动、#127 发优惠券），控件仍浮在上面；
 *   下拉面板（「直播工具」那种小面板）同样被压 —— 用户明确要求「都让位」。
 *
 * 为什么不能各自写一份：改动前同一套判据在 auto-refresh.js 与
 *   auto-loop-lecture.js 里各有一份（选择器、面积门槛、缓存各写一遍），
 *   三处浮动控件完全没有。结果就是「有一处改了、另一处忘了」
 *   （2026-10-27 就发生过：胶囊漏认抽屉，圆钮藏了胶囊没藏）。
 *   本模块把这些判据收敛成**唯一真源**：别处只调用，不再自己扫页面。
 *
 * 判定口径（与旧版的两处差异，都是有意的）：
 *   ① **不再用「浮层面积 ≥ 视口 12%」当挡道门槛** —— 那是「有没有盖住我」的
 *      粗糙代理，代价是「直播工具」这类中等尺寸下拉面板一律不算挡道。
 *      现在直接量**交集**：浮层与控件重叠的面积 ≥ 控件面积的 35% 才让位。
 *      旧门槛想排除的「右上角智能推荐小卡片」（140×140）本来就不与控件相交，
 *      换成交集判定后依然不会误伤 —— 而且更准。
 *   ② **选择器补上「面板」这一档** —— 除了 auxo 的 modal / drawer，
 *      还认 role=menu / listbox 与类名含 dropdown / popover / popup 的浮层。
 *      平台用的是 CSS Modules 哈希类名，认词根比认全名耐改版。
 *
 * 边界（不要越推越远）：
 *   · 只判「谁压在谁上面」，**不改任何布局、不动点击行为**；
 *   · 只管**插件自己的浮动控件**，不动平台节点（不隐藏、不改样式）；
 *   · 让位形态固定为**整枚消失**（visibility:hidden），不做「缩小成圆点」——
 *     用户 2026-11-01 认可的处置就是「自动隐藏」；
 *   · 平台 tooltip（`.auxo-tooltip`，鼠标停在任何按钮上都会飘）**不算浮层**，
 *     否则正常浏览页面时控件会一直闪没。
 *
 * 2026-12-05 补一档「大图预览」（用户原话：「修复这个挡住图片的问题」）：
 *   小红书中控台悬停/点开商品图会弹出一张大图，它不是 modal/popover 类名，
 *   上面的选择器表一个都认不到 ⇒ 胶囊（z-index 2.1e9）照样压在图上面。
 *   这一档不认类名，只认「控件正下方紧贴着一张浮起来的大图」（判据见
 *   bigImageHit）：预览浮图的类名每个平台都不一样，认几何比认类名耐改版。
 *
 * 开关：**无**（2026-11-02 起）。原 `overlayYield` 开关已撤下 ——
 *   用户原话「删掉这个菜单可选项，这个功能不做选择，已经写入各个浮动按钮的
 *   底层且默认执行了」。让位行为恒生效，模块内不再有可关的开关状态。
 * ============================================================
 */
(function () {
  'use strict';

  if (typeof window === 'undefined') return;
  if (window.dycOverlayGuard) return;   // 重复注入（同一页两份脚本）时只认第一份

  /* ---------- 可调参数 ---------- */

  /** 浮层矩形缓存：主循环 250ms 一拍，不能每拍都扫一遍选择器 */
  var CACHE_MS = 400;
  /** 共享心跳：所有已绑定的控件共用这一个定时器，不是每个控件一条 */
  var PUMP_MS = 250;
  /** 浮层与控件的重叠面积达控件面积的这个比例，才认定「真把我盖住了」 */
  var COVER_RATIO = 0.35;
  /** 浮层单边小于这个像素数的不算（角标 / 分隔条 / 小尖角） */
  var MIN_SIDE = 8;
  /** 浮层总面积下限：再小的是角标、气泡尾巴、1px 描边层（576 = 24 × 24） */
  var MIN_AREA = 576;
  /** 大图预览：图本身面积达视口这个比例才算「一张大图」（6% ≈ 294×294） */
  var BIG_IMG_RATIO = 0.06;
  /** 大图预览：沿控件横向中线取 5 点采样，命中这个数（含）以上才让位 */
  var BIG_IMG_HITS = 3;
  /** 几何兜底：控件上纵向采样几点（命中点被压住的比例 ≥ COVER_RATIO 才让位） */
  var SAMPLE_N = 5;

  /* ---------- 浮层候选选择器 ----------
   * 分两档，因为「认错了」的代价不对称：
   *   STRONG  —— 平台设计体系的类名 + ARIA 语义，命中即是浮层
   *              （position 只要求「浮起来」或 z-index 非 auto 二者之一）；
   *   WEAK    —— 只凭类名词根认（CSS Modules 的 `xxx_dropdown__hash` 靠这一档抓），
   *              必须**同时**满足 fixed/absolute 且 z-index ≥ 1。
   *              为什么从严：中控台若有个整页容器类名里带 modal / panel，
   *              弱判定会把它当成「浮层永远盖住所有控件」⇒ 控件永久消失。
   * 刻意**不含** tooltip：那是悬停常态，拿它当判据会让控件一直闪。
   */
  var PANEL_SEL_STRONG = [
    '.auxo-modal-root', '.auxo-modal-wrap', '.auxo-drawer',
    '.auxo-dropdown', '.auxo-popover', '.auxo-select-dropdown',
    /* 2A：新版 aurora 组件体系（不含常驻外壳 *-container） */
    '.aurora-modal', '.aurora-modal-root', '.aurora-modal-wrap', '.aurora-drawer',
    '.aurora-dropdown', '.aurora-popover', '.aurora-select-dropdown',
    '[role="dialog"]', '[role="alertdialog"]', '[role="menu"]', '[role="listbox"]',
    '[aria-modal="true"]', 'dialog[open]', '.weui-desktop-dialog',
    '.weui-desktop-mask', '.weui-desktop-dialog__wrp'
  ];
  var PANEL_SEL_WEAK = [
    '[class*="dropdown"]', '[class*="popover"]', '[class*="popup"]',
    '[class*="modal"]', '[class*="drawer"]', '[class*="panel-"]',
    '[class*="-panel"]',
    /* 2026-12-11 用户报「商品信息检查中」弹窗被粘贴按钮压住：
     * 微信小店（weui-desktop）这一套弹窗类名是 `…-dialog`，一个词根都不在
     * 上面的表里，role 也没标 ⇒ covering() 认不到，按钮 21 亿层直接穿透全屏遮罩。
     * 只认 WEAK（必须 fixed/absolute 且 z-index ≥ 1），正文里带 dialog 字样的
     * 静态容器仍不会被当成浮层。 */
    '[class*="dialog"]'
  ];

  /* ---------- 模块状态 ---------- */

  var boundEls = [];
  var rectCache = null;
  var rectAt = 0;
  var pumpTimer = null;
  /* 没有开关状态(2026-11-02 撤掉 overlayYield 开关后):让位恒生效,
   * 见 flags.js 同名注释。老存档里的 overlayYield 键从此无人读取。 */
  var seenToken = 0;
  var HIDDEN_ATTR = 'data-dyc-overlay-hidden';
  var LOWER_ATTR = 'data-dyc-overlay-lowered';
  var ROOT_SCAN_MS = 1000;
  var observedRoots = [];
  var lastRootScan = 0;
  /* roots 短缓存：与 ROOT_SCAN_MS 同寿。observeRoots 按自身节流重算并刷新本缓存，
   * collectPanels 每轮直接复用 —— 不再每轮浮层缓存失效都全页 querySelectorAll('*') 找 shadowRoot。 */
  var rootsCache = null;
  var rootsCacheAt = 0;
  var evaluateTimer = null;
  /* 最近一次「让位隐藏」是哪一层干的 —— 控制台/诊断报告排查「控件隐身」用 */
  var lastCover = null;

  /** 取元素类名（兼容 SVG 的 SVGAnimatedString） */
  function classStr(el) {
    if (!el) return '';
    var c = el.className;
    if (c && typeof c === 'object' && typeof c.baseVal === 'string') return c.baseVal;
    return String(c || '');
  }

  /** 是不是我们自己注入的节点（dyc- / dyb- 前缀）—— 自己的弹窗、消息盒子、圆钮都不算浮层 */
  function isOurNode(el) {
    if (!el) return true;
    var id = el.id ? String(el.id) : '';
    if (/^(dyc|dyb)[-_]/.test(id)) return true;
    try {
      if (el.hasAttribute('data-dyc-layer-owner') || el.hasAttribute('data-dyc-ui')) return true;
    } catch (e) { /* 老内核继续按类名判断 */ }
    return /(^|[\s])(dyc|dyb)[-_]/.test(classStr(el));
  }

  /**
   * 这个节点算不算「平台浮起来的层」。
   *
   * 两条硬性排除：
   *   · display:none / visibility:hidden / opacity≈0 —— 看不见的层不挡任何东西；
   *   · 既不是 fixed/absolute、z-index 又是 auto —— 页面正文里的普通块
   *     （表格单元格、静态容器）即使类名带 dropdown 也不该让控件让位。
   * 弱选择器（只凭类名词根）额外要求「fixed/absolute **且** z-index ≥ 1」，
   * 免得一个整页容器的类名里带 modal，把控件永久藏掉。
   */
  function isPanel(el, strict) {
    if (!el || el.nodeType !== 1) return false;
    if (isOurNode(el)) return false;
    /* 抖音中控台福袋隐形子树一律不算挡道（2027-01-02 用户拍板 A：只对隐形抽屉不做窗口避让）。
     * 为什么不能只看 cs.opacity：① wrap 穿透外壳本身只有 pointer-events:none、opacity 仍为 1；
     * ② CSS opacity 不继承——panel 祖先组透明为 0 时，内部下拉框/弹窗子层自身计算 opacity 仍是 1。
     * data-dyc-bag-ghost 只由抖音中控台 lucky-bag.js 写入，微信/小红书等其他平台页面无此属性，零影响。
     * 内联在 isPanel 内（不抽外部函数）：各 jsdom 抠函数自测按函数名切片可直接覆盖。 */
    for (var gp = el, gi = 0; gp && gi < 30; gp = gp.parentElement, gi++) {
      try { if (gp.getAttribute && gp.getAttribute('data-dyc-bag-ghost')) return false; } catch (eG) { break; }
    }
    /* 2A：平台隐藏态常驻浮层（xxx-hidden）即使在 jsdom 无样式表也算不可见 */
    if (/(?:^|\s)[^\s]*-(?:hidden|hide)(?:\s|$)/.test(classStr(el))) return false;
    var cs = null;
    try { cs = window.getComputedStyle ? window.getComputedStyle(el) : null; } catch (e) { return false; }
    if (!cs) return false;
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    if (parseFloat(cs.opacity || '1') < 0.05) return false;
    var pos = cs.position;
    var z = parseInt(cs.zIndex, 10);
    var floating = (pos === 'fixed' || pos === 'absolute');
    if (strict) return floating && z >= 1;
    if (floating) return true;
    return z > 0;
  }

  /** 读一段矩形，并裁进视口 —— 控件是 fixed + 视口坐标，比较必须在同一坐标系里 */
  function clipRect(el) {
    var r;
    try { r = el.getBoundingClientRect(); } catch (e) { return null; }
    if (!r || !(r.width > 0) || !(r.height > 0)) return null;
    var vw = window.innerWidth || document.documentElement.clientWidth || 1600;
    var vh = window.innerHeight || document.documentElement.clientHeight || 900;
    var left = r.left > 0 ? r.left : 0;
    var top = r.top > 0 ? r.top : 0;
    var right = r.right < vw ? r.right : vw;
    var bottom = r.bottom < vh ? r.bottom : vh;
    if (right - left < MIN_SIDE || bottom - top < MIN_SIDE) return null;
    if ((right - left) * (bottom - top) < MIN_AREA) return null;
    return { left: left, top: top, right: right, bottom: bottom };
  }

  /** 顶层 document + open shadowRoot + 同源 iframe； closed 影子根不猜。 */
  function collectRoots(force) {
    var nowAt = Date.now();
    if (!force && rootsCache && (nowAt - rootsCacheAt) < ROOT_SCAN_MS) return rootsCache;
    var out = [document];
    var scanned = 0;
    for (var i = 0; i < out.length && out.length < 24; i++) {
      var root = out[i];
      var all;
      try { all = root.querySelectorAll('*'); } catch (e) { continue; }
      for (var k = 0; k < all.length && scanned < 2400; k++, scanned++) {
        var el = all[k];
        if (el.shadowRoot && out.indexOf(el.shadowRoot) < 0) out.push(el.shadowRoot);
        if (String(el.tagName).toUpperCase() !== 'IFRAME') continue;
        try {
          var doc = el.contentDocument;
          if (doc && doc.querySelectorAll && out.indexOf(doc) < 0) out.push(doc);
        } catch (e2) { /* 跨源 iframe 不进入 */ }
      }
    }
    rootsCache = out;
    rootsCacheAt = nowAt;
    return out;
  }

  /** 真扫一遍：把当前所有「平台浮起来的层」量成矩形数组（不缓存） */
  function collectPanels() {
    var out = [];
    if (!document.querySelectorAll) return out;
    var token = ++seenToken;
    var roots = collectRoots();
    for (var i = 0; i < roots.length; i++) {
      scan(roots[i], PANEL_SEL_STRONG, false, token, out);
      scan(roots[i], PANEL_SEL_WEAK, true, token, out);
    }
    return out;
  }

  /** 扫一组选择器并把通过的窗口量成矩形（一次联合查询 + 恢复原选择器优先级顺序） */
  function scan(root, sels, strict, token, out) {
    if (!sels || !sels.length) return;
    var cand = null;
    try { cand = root.querySelectorAll(sels.join(',')); } catch (e) { cand = null; }
    if (!cand || !cand.length) return;
    /* querySelectorAll('a,b') 返回的是文档序而非选择器顺序；covering() 取首个满足
     * 重叠面积的元素，goods-image-paste 还按它判断「自己就在抽屉里」，因此顺序必须
     * 与旧版逐个选择器扫描完全一致：按首个命中的选择器下标稳定排序。
     * matches 只作用于已筛出的少数候选且命中即 break，不再反复遍历全文档。 */
    var order = [];
    for (var i = 0; i < cand.length; i++) {
      var el = cand[i];
      var rank = sels.length;
      if (el && typeof el.matches === 'function') {
        for (var j = 0; j < sels.length; j++) {
          var hit = false;
          try { hit = el.matches(sels[j]); } catch (e0) { hit = false; }
          if (hit) { rank = j; break; }
        }
      }
      order.push({ el: el, rank: rank, ord: i });
    }
    order.sort(function (a, b) { return (a.rank - b.rank) || (a.ord - b.ord); });
    for (var k = 0; k < order.length; k++) {
      var node = order[k].el;
      if (!node || node.__dycOvSeen === token) continue;
      node.__dycOvSeen = token;
      if (!isPanel(node, strict)) continue;
      var r = clipRect(node);
      if (!r) continue;
      r.el = node;
      out.push(r);
    }
  }

  /** 带缓存的浮层矩形（400ms 内复用；控件显隐共用这一份） */
  function panelRects() {
    var t = Date.now();
    if (rectCache && (t - rectAt) < CACHE_MS) return rectCache;
    rectAt = t;
    rectCache = collectPanels();
    return rectCache;
  }

  function invalidateRects() {
    rectCache = null;
    rectAt = 0;
  }

  /** 立刻作废缓存（外部/DOM 真实变更时矩形与 roots 一并作废） */
  function invalidate() {
    invalidateRects();
    rootsCache = null;
    rootsCacheAt = 0;
  }

  /* ==========================================================
   * 大图预览（2026-12-05）
   * ----------------------------------------------------------
   * 判据三条，全部可以机械说清：
   *   ① 沿控件横向中线取 5 个点，各自问 elementsFromPoint「我下面紧贴着谁」；
   *   ② 跳过我们自己的节点（控件自己的按钮、消息盒子、调试面板）；
   *   ③ 紧贴控件的那一层若是 img（或只装一张大图的浮层），这张图面积
   *      ≥ 视口 6%，且**浮起来**（6 层内有 fixed/absolute 祖先）⇒ 该点命中。
   *   5 点命中 ≥ 3 点（控件至少一半宽度压在图上看）⇒ 让位。
   *
   * 为什么要求「浮起来」：正文里的大图（商品主图、直播大屏）也会被浮动控件
   *   压到，但那是正常排版；认成浮层等于控件永久消失 —— 见 isPanel 同款教训。
   * 为什么量交集而不是比浮层面积：预览浮图常只有视口 8%，比老口径 12% 还小；
   *   而「挡不挡我」只取决于我这条 30px 高的控件压没压在图上。
   * 代价：每次心跳多 5 次命中测试（只读布局、不写），与控件数量同阶，
   *   远小于扫一遍选择器表。
   * ========================================================== */

  /** 元素面积（视口坐标；量不到按 0 算，判据自然不成立） */
  function areaOf(el) {
    var r = null;
    try { r = el && el.getBoundingClientRect ? el.getBoundingClientRect() : null; } catch (e) { return 0; }
    if (!r || !(r.width > 0) || !(r.height > 0)) return 0;
    return r.width * r.height;
  }

  /** 这个节点算不算「一张大图」：img 本身，或只装一张大图的浮层容器 */
  function bigImageOf(el, minArea) {
    if (!el || el.nodeType !== 1) return null;
    if (String(el.tagName).toUpperCase() === 'IMG') return el;
    var own = areaOf(el);
    /* 容器比一张大图还大好几倍 ⇒ 那是页面容器（列表、正文），不是「只装一张图
     * 的浮层」。先按面积挡掉，别进它子树里翻图 —— 一个 8000 节点的容器里
     * 没有 img 时，querySelector 要整棵扫完。 */
    if (!(own > 0) || own > minArea * 6) return null;
    var img = null;
    try { img = el.querySelector ? el.querySelector('img') : null; } catch (e) { return null; }
    if (!img) return null;
    // 容器里还有别的东西（图只占小半）⇒ 同样不是「只装一张图的浮层」
    return areaOf(img) >= own * 0.5 ? img : null;
  }

  /** 这张图浮起来了吗（6 层内有 fixed/absolute 祖先）—— 正文里的大图不算 */
  function isFloatingImg(el) {
    for (var i = 0; el && el.nodeType === 1 && i < 6; i++, el = el.parentElement) {
      var cs = null;
      try { cs = window.getComputedStyle ? window.getComputedStyle(el) : null; } catch (e) { return false; }
      if (cs && (cs.position === 'fixed' || cs.position === 'absolute')) return true;
      if (el === document.body || el === document.documentElement) break;
    }
    return false;
  }

  /** 这个节点是不是我们自己的（含控件内部按钮：祖先里有已托管控件） */
  function isOursDeep(el) {
    for (var i = 0; el && el.nodeType === 1 && i < 8; i++, el = el.parentElement) {
      if (isOurNode(el) || el.__dycGuardBound) return true;
      if (el === document.body || el === document.documentElement) break;
    }
    return false;
  }

  /** 正文滚动区：滚得动的内容容器天然在控件下面，永远不算遮挡层 */
  function isFlowScroller(el, cs) {
    if (!el || el.nodeType !== 1) return false;
    try {
      if (el.scrollHeight - el.clientHeight <= 4) return false;
      var styleObj = cs || window.getComputedStyle(el);
      var oy = styleObj.overflowY;
      return oy === 'auto' || oy === 'scroll' || oy === 'overlay';
    } catch (e) { return false; }
  }

  /**
   * 一次命中测试的结论（上层按「哪个采样点被谁压住」统计）：
   *   'self'  —— 栈顶就是控件自己 ⇒ 这一点控件露着，下面的东西都在它后面；
   *   Element —— 压在这一点上、且真算浮层的那个节点；
   *   null    —— 什么都没压，或压着的东西不像浮层。
   */
  function hitLayerAt(stack, el, rect, need) {
    if (!stack || !stack.length) return null;
    var hit = null;
    for (var i = 0; i < stack.length; i++) {
      var s = stack[i];
      if (!s || s.nodeType !== 1) continue;
      if (s === el || (el.contains && el.contains(s))) return 'self';
      if (isOursDeep(s)) continue;
      hit = s;
      break;
    }
    if (!hit) return null;
    try { if (hit.contains && hit.contains(el)) return null; } catch (e0) { /* 跨渲染树继续 */ }
    var node = hit;
    for (var depth = 0; node && node.nodeType === 1 && depth < 7; depth++, node = node.parentElement) {
      if (node === el || (el.contains && el.contains(node))) return 'self';
      try { if (node.contains && node.contains(el)) break; } catch (e1) { break; }
      var cs = null;
      try { cs = window.getComputedStyle ? window.getComputedStyle(node) : null; } catch (e2) { cs = null; }
      if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.05) continue;
      var z = parseInt(cs.zIndex, 10);
      var modal = node.getAttribute('role') === 'dialog' || node.getAttribute('aria-modal') === 'true';
      var floating = modal || cs.position === 'fixed' || cs.position === 'absolute' ||
        (depth === 0 && z >= 10);
      if (!floating) continue;
      if (isFlowScroller(node, cs)) continue;
      /* 祖先兜底只认真浮层的量级：页面里 position + z-index:10 的操作列、吸顶条太常见，
       * 拿它当遮挡层等于让控件随机消失。栈顶元素本身不受这条限制（真浮层的命中点常在它身上）。 */
      if (depth > 0 && !modal && !(z >= 100)) continue;
      var r = clipRect(node);
      if (!r || (r.right - r.left) * (r.bottom - r.top) < 9000) continue;
      var w = Math.min(rect.right, r.right) - Math.max(rect.left, r.left);
      var h = Math.min(rect.bottom, r.bottom) - Math.max(rect.top, r.top);
      if (w > 0 && h > 0 && w * h >= need) return node;
    }
    return null;
  }

  /**
   * 无类名二、三级窗口的几何兜底：在控件上纵向取 SAMPLE_N(5) 个采样点做命中测试，不全页扫描。
   * 让位隐藏的控件会在同一个 JS 任务里临时恢复 visibility，测完立即还原，
   * 不会绘制中间帧，也不会出现「隐藏后被底层正文误判为仍覆盖」。
   *
   * ★ 2026-12-12 「只测中心一点」改「纵向 5 点、按面积口径取多数」
   *   （视频号「上滑到顶 / 下滑到底」两枚钮永久隐身的事故）：
   *   那两枚钮竖排、中间留 8px 缝，宿主自己 `pointer-events:none`。
   *   只测中心 ⇒ 正好落进缝里 ⇒ 栈顶是**下面的表格正文**，沿祖先找 7 层必然撞上
   *   某个 absolute / z-index 的页面容器 ⇒ 判成「被盖住」，两枚钮永久 visibility:hidden。
   *   真机诊断：`#dyb-wx-scroll` 53×114、display:flex、visibility:hidden，页面 0 报错。
   *   控件自己有地盘的地方一定不算被覆盖 ⇒ 5 点里少于 2 点被压就不让位。
   */
  function geometricHit(el, rect, ratio) {
    if (!el || !rect) return null;
    var root = null;
    try { root = el.getRootNode ? el.getRootNode() : document; } catch (e) { root = document; }
    var efp = root && root.elementsFromPoint;
    var callRoot = root || document;
    if (typeof efp !== 'function') { efp = document.elementsFromPoint; callRoot = document; }
    if (typeof efp !== 'function') return null;
    var w0 = rect.width != null ? rect.width : (rect.right - rect.left);
    var h0 = rect.height != null ? rect.height : (rect.bottom - rect.top);
    if (!(w0 > 0) || !(h0 > 0)) return null;
    var need = Math.max(1, w0 * h0) * (typeof ratio === 'number' ? ratio : COVER_RATIO);
    /* 采样点被压住的比例跟面积口径保持一致：5 点 × 0.35 ⇒ 至少 2 点。
     * 竖排两枚钮中间那条 8px 缝只占 1 点（20%），压不住这条闸 —— 正是要挡的那次误判。 */
    var needHits = Math.max(1, Math.ceil(SAMPLE_N * (typeof ratio === 'number' ? ratio : COVER_RATIO)));

    var oldVis = el.style.visibility;
    var oldPriority = el.style.getPropertyPriority ? el.style.getPropertyPriority('visibility') : '';
    var cover = null, hits = 0;
    try {
      if (el.__dycGuardHidden) el.style.setProperty('visibility', 'visible', 'important');
      if (el.__dycGuardLowered) {
        restoreStyle(el, 'z-index', el.__dycGuardPrevZ || '', el.__dycGuardPrevZPriority || '');
        restoreStyle(el, 'pointer-events', el.__dycGuardPrevPointer || '', el.__dycGuardPrevPointerPriority || '');
      }
      for (var k = 0; k < SAMPLE_N; k++) {
        var stack = null;
        try {
          stack = efp.call(callRoot, rect.left + w0 / 2,
            rect.top + h0 * ((k + 1) / (SAMPLE_N + 1)));
        } catch (e2) { stack = null; }
        var one = hitLayerAt(stack, el, rect, need);
        if (!one || one === 'self') continue;
        if (!cover) cover = one;
        hits++;
      }
    } finally {
      try {
        if (oldVis) el.style.setProperty('visibility', oldVis, oldPriority || '');
        else el.style.removeProperty('visibility');
        if (el.__dycGuardLowered) {
          setStyle(el, 'z-index', '0');
          setStyle(el, 'pointer-events', 'none');
        }
      } catch (e3) { /* 节点已销毁 */ }
    }
    return hits >= needHits ? cover : null;
  }

  /** 控件正下方压着的那张「浮起来的大图」（没有则 null） */
  function bigImageHit(rect) {
    var efp = document.elementsFromPoint;
    if (typeof efp !== 'function') return null;   // 老内核没有就走原判据
    var w = rect.right - rect.left;
    var h = rect.bottom - rect.top;
    if (!(w > 0) || !(h > 0)) return null;
    var vw = window.innerWidth || document.documentElement.clientWidth || 1600;
    var vh = window.innerHeight || document.documentElement.clientHeight || 900;
    var minArea = vw * vh * BIG_IMG_RATIO;
    var y = rect.top + h / 2;
    var hits = 0;
    var first = null;
    for (var i = 0; i < 5; i++) {
      var stack = null;
      try { stack = efp.call(document, rect.left + w * (0.1 + i * 0.2), y); } catch (e) { return null; }
      if (!stack || !stack.length) continue;
      var under = null;
      for (var k = 0; k < stack.length; k++) {
        if (isOursDeep(stack[k])) continue;
        under = stack[k];
        break;
      }
      if (!under) continue;
      var img = bigImageOf(under, minArea);
      if (!img) continue;
      if (areaOf(img) < minArea) continue;
      if (!isFloatingImg(img)) continue;
      if (!first) first = img;
      hits++;
    }
    return hits >= BIG_IMG_HITS ? first : null;
  }

  /**
   * 盖住这块区域的平台浮层（返回**元素本身**，没有则 null）。
   *
   * covers() 是它的布尔版；goods-image-paste 需要知道「是哪一层」，才能区分
   * 「被抽屉压住（该降层）」和「自己就在抽屉里（照挂，别动）」（2026-12-05）。
   *
   * @param {{left:number,top:number,right:number,bottom:number,width?:number,height?:number}} rect
   *        视口坐标下的矩形（getBoundingClientRect 的返回值可直接传）
   * @param {number} [ratio] 重叠比例门槛，缺省 COVER_RATIO(0.35)
   * @return {Element|null}
   */
  function covering(rect, ratio, host) {
    if (!rect) return null;
    var w0 = rect.width != null ? rect.width : (rect.right - rect.left);
    var h0 = rect.height != null ? rect.height : (rect.bottom - rect.top);
    if (!(w0 > 0) || !(h0 > 0)) return null;
    var list = panelRects();
    var need = w0 * h0 * (typeof ratio === 'number' ? ratio : COVER_RATIO);
    for (var i = 0; i < list.length; i++) {
      var o = list[i];
      try {
        if (host && o.el && (o.el === host || o.el.contains(host) || host.contains(o.el))) continue;
      } catch (e0) { /* 跨渲染树时交给下面的矩形判断 */ }
      var w = (rect.right < o.right ? rect.right : o.right) - (rect.left > o.left ? rect.left : o.left);
      if (w <= 0) continue;
      var h = (rect.bottom < o.bottom ? rect.bottom : o.bottom) - (rect.top > o.top ? rect.top : o.top);
      if (h <= 0) continue;
      if (w * h >= need) return o.el || null;
    }
    if (host) {
      var generic = geometricHit(host, rect, ratio);
      if (generic) return generic;
    }
    return bigImageHit(rect);
  }

  /** 这块区域有没有被平台浮层**真的盖住**（covering 的布尔版） */
  function covers(rect, ratio, host) {
    return !!covering(rect, ratio, host);
  }

  /* ==========================================================
   * 自动显隐（给「只管自己显隐、没有弹层判据」的三处控件用）
   * ----------------------------------------------------------
   * 手段选 visibility 而不是 display：三处控件各自的 show / hide 都靠
   * `style.display` 做状态机（搜索圆钮还有淡入淡出定时器）。外层再插一只手
   * 改 display，等于两套状态机抢同一个属性，谁后写谁赢 —— 一定会打架。
   * visibility 是**叠加**的：模块照旧管 display，本模块只在这上面盖一层
   * 「现在别看」，浮层关掉再把这层揭掉，互不覆盖。
   * ========================================================== */

  function setStyle(el, name, value, priority) {
    try { el.style.setProperty(name, value, priority || 'important'); }
    catch (e) { try { el.style[name] = value; } catch (e2) { /* 忽略 */ } }
  }

  function restoreStyle(el, name, value, priority) {
    try {
      if (value) el.style.setProperty(name, value, priority || '');
      else el.style.removeProperty(name);
    } catch (e) { /* 节点已销毁 */ }
  }

  /** 只撤销共享层自己的状态，不碰模块原有的 display / 开关 / 路由状态。 */
  function restoreOne(el) {
    if (!el) return;
    if (el.__dycGuardHidden) {
      restoreStyle(el, 'visibility', el.__dycGuardPrevVis || '', el.__dycGuardPrevVisPriority || '');
      el.__dycGuardHidden = false;
      el.__dycGuardPrevVis = '';
      el.__dycGuardPrevVisPriority = '';
      try { el.removeAttribute(HIDDEN_ATTR); } catch (e) { /* 忽略 */ }
    }
    if (el.__dycGuardLowered) {
      restoreStyle(el, 'z-index', el.__dycGuardPrevZ || '', el.__dycGuardPrevZPriority || '');
      restoreStyle(el, 'pointer-events', el.__dycGuardPrevPointer || '', el.__dycGuardPrevPointerPriority || '');
      el.__dycGuardLowered = false;
      el.__dycGuardPrevZ = '';
      el.__dycGuardPrevZPriority = '';
      el.__dycGuardPrevPointer = '';
      el.__dycGuardPrevPointerPriority = '';
      try { el.removeAttribute(LOWER_ATTR); } catch (e2) { /* 忽略 */ }
    }
  }

  /** 让一枚控件进入 / 退出让位态；hide 与 lower 都不会停止模块任务。 */
  function applyOne(el) {
    if (!el || !el.isConnected) return;
    var cs = null;
    try { cs = window.getComputedStyle ? window.getComputedStyle(el) : null; } catch (e) { cs = null; }
    if (cs && cs.display === 'none') return;
    var r;
    try { r = el.getBoundingClientRect(); } catch (e) { return; }
    if (!r || !(r.width > 0) || !(r.height > 0)) return;
    var opts = el.__dycGuardOpts || {};
    var panel = covering(r, opts.ratio, el);
    var mode = opts.mode === 'lower' ? 'lower' : 'hide';

    if (panel && mode === 'lower') {
      if (el.__dycGuardHidden) restoreOne(el);
      if (el.__dycGuardLowered) return;
      el.__dycGuardLowered = true;
      el.__dycGuardPrevZ = el.style.zIndex || '';
      el.__dycGuardPrevZPriority = el.style.getPropertyPriority ? el.style.getPropertyPriority('z-index') : '';
      el.__dycGuardPrevPointer = el.style.pointerEvents || '';
      el.__dycGuardPrevPointerPriority = el.style.getPropertyPriority ? el.style.getPropertyPriority('pointer-events') : '';
      el.setAttribute(LOWER_ATTR, '1');
      setStyle(el, 'z-index', '0');
      setStyle(el, 'pointer-events', 'none');
      return;
    }
    if (panel) {
      if (el.__dycGuardLowered) restoreOne(el);
      if (el.__dycGuardHidden) return;
      el.__dycGuardHidden = true;
      lastCover = {
        at: Date.now(),
        tag: String(panel.tagName || '?').toLowerCase(),
        cls: (classStr(panel).split(/\s+/)[0] || ''),
        id: String(panel.id || '')
      };
      el.__dycGuardPrevVis = el.style.visibility || '';
      el.__dycGuardPrevVisPriority = el.style.getPropertyPriority ? el.style.getPropertyPriority('visibility') : '';
      el.setAttribute(HIDDEN_ATTR, '1');
      setStyle(el, 'visibility', 'hidden');
      return;
    }
    restoreOne(el);
  }

  /** 心跳一拍：把所有已绑定控件重判一次。 */
  function tick() {
    if (!boundEls.length) { stopPump(); return; }
    if (typeof document !== 'undefined' && document.hidden) return;
    observeRoots();
    for (var i = 0; i < boundEls.length; i++) applyOne(boundEls[i]);
  }

  var observer = null;
  var eventsBound = false;

  function scheduleEvaluation() {
    if (!boundEls.length || evaluateTimer) return;
    evaluateTimer = setTimeout(function () {
      evaluateTimer = null;
      invalidate();
      observeRoots();
      for (var i = 0; i < boundEls.length; i++) applyOne(boundEls[i]);
    }, 60);
  }

  function observeRoots(force) {
    if (!observer) return;
    var now = Date.now();
    if (!force && now - lastRootScan < ROOT_SCAN_MS) return;
    lastRootScan = now;
    var roots = collectRoots(true);
    if (!force && roots.length === observedRoots.length) {
      var same = true;
      for (var i = 0; i < roots.length; i++) if (roots[i] !== observedRoots[i]) { same = false; break; }
      if (same) return;
    }
    try { observer.disconnect(); } catch (e) { /* 忽略 */ }
    observedRoots = [];
    for (var k = 0; k < roots.length; k++) {
      try {
        observer.observe(roots[k], {
          childList: true, subtree: true, attributes: true,
          attributeFilter: ['class', 'style', 'hidden', 'open', 'aria-hidden', 'aria-expanded', 'aria-modal']
        });
        observedRoots.push(roots[k]);
      } catch (e2) { /* 不稳定 root 下拍再补 */ }
    }
  }

  function ensureObserver() {
    if (!observer && typeof MutationObserver === 'function') {
      observer = new MutationObserver(function (mutations) {
        var relevant = false;
        for (var i = 0; i < mutations.length; i++) {
          var m = mutations[i];
          if (m.type === 'childList' || (!isOurNode(m.target) && !m.target.__dycGuardBound)) {
            relevant = true;
            if (m.type === 'childList') lastRootScan = 0;
            break;
          }
        }
        /* 只有平台侧真实变更才作废缓存并评估：扩展自身节点的 class/style 变化不再清缓存重扫 */
        if (relevant) { invalidate(); scheduleEvaluation(); }
      });
    }
    observeRoots(true);
    if (!eventsBound && window.addEventListener) {
      eventsBound = true;
      window.addEventListener('scroll', invalidateRects, true);
      window.addEventListener('resize', scheduleEvaluation);
      window.addEventListener('popstate', scheduleEvaluation);
      window.addEventListener('hashchange', scheduleEvaluation);
      window.addEventListener('dyc:pagechange', scheduleEvaluation);
      document.addEventListener('visibilitychange', scheduleEvaluation);
    }
  }

  function stopPump() {
    if (pumpTimer) { clearInterval(pumpTimer); pumpTimer = null; }
    if (evaluateTimer) { clearTimeout(evaluateTimer); evaluateTimer = null; }
    if (observer) { try { observer.disconnect(); } catch (e) { /* 忽略 */ } }
    observedRoots = [];
    invalidate();
  }

  function startPump() {
    ensureObserver();
    if (!pumpTimer) pumpTimer = setInterval(tick, PUMP_MS);
  }

  /** 把一枚浮动控件交给本模块托管（同一节点重复调用无副作用）。 */
  function bind(el, options) {
    if (!el || el.nodeType !== 1) return;
    el.__dycGuardOpts = options || {};
    if (boundEls.indexOf(el) < 0) boundEls.push(el);
    el.__dycGuardBound = true;
    startPump();
    invalidate();
    applyOne(el);
  }

  /** 解除托管并立刻还原，避免 hidden / 降层残留。 */
  function unbind(el) {
    var at = boundEls.indexOf(el);
    if (at >= 0) boundEls.splice(at, 1);
    if (!el) return;
    restoreOne(el);
    el.__dycGuardBound = false;
    el.__dycGuardOpts = null;
    if (!boundEls.length) stopPump();
  }

  function sync() {
    invalidate();
    observeRoots(true);
    for (var i = 0; i < boundEls.length; i++) applyOne(boundEls[i]);
  }

  /** 排查用：当前认到的浮层矩形（写进控制台或诊断备注，不弹 UI） */
  function dump() {
    var list = collectPanels();
    var parts = [];
    for (var i = 0; i < list.length; i++) {
      var r = list[i];
      parts.push(Math.round(r.left) + ',' + Math.round(r.top) + ',' +
        Math.round(r.right) + ',' + Math.round(r.bottom));
    }
    return parts.length ? parts.join(' | ') : '(none)';
  }

  /** 排查用：几枚控件正被让位隐藏、最近一次是谁干的（诊断报告读它） */
  function diag() {
    var hidden = 0;
    for (var i = 0; i < boundEls.length; i++) if (boundEls[i].__dycGuardHidden) hidden++;
    return { bound: boundEls.length, hidden: hidden, cover: lastCover };
  }

  window.dycOverlayGuard = {
    covers: covers,
    covering: covering,
    bind: bind,
    unbind: unbind,
    sync: sync,
    invalidate: invalidate,
    rects: panelRects,
    dump: dump,
    diag: diag
  };
})();
