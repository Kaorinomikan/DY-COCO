/**
 * 微信小店 · 带货助手「橱窗」两件小事（2026-11-30）
 * ============================================================
 * 作用页：https://store.weixin.qq.com/talent/channel/window
 *   （页面标题「微信小店带货助手 橱窗」，达人侧后台，用户称「中控台的后台」）
 *
 * 【需求】
 *   用户原话：「这个页面是带货助手的橱窗，你帮我把这个微信小店带货助手的
 *   橱窗兼容以下两个功能，一个是商品名完整显示，另外一个是快速复制货号的功能。」
 *   ⇒ 与微信小店商品列表（wx-goods-title.js / wx-goods-tools.js）同一口径，
 *     但那两页的选择器、截断方式、取号来源**都不同**，不能照抄，故独立成文件
 *     （与小红书 pgy / ark 两个子应用各一份同一做法）。
 *
 *   2026-12-01 追加第三个功能：**复制商品 ID**。用户原话：「复制商品ID 的按钮
 *   也做到这一页啊。页面已经提供了他们的商品 ID，那点复制的时候我希望是一步
 *   就直接把它提供的给复制过来就行」。⇒ 不做任何点击或接口请求，只从行内把
 *   页面已经渲染出的「ID：…」读出来写进剪贴板（三档：明文 → 元素属性 → 链接）。
 *
 *   同日改**按钮位置**：两枚按钮从商品名行改挂到**店铺名那一行的右侧**。
 *   用户原话：「两个按钮放到跟店铺的这个名字同一行……放在它这个名字的靠右边，
 *   不要挤压到我的店铺名字。你如果放在它的商品名后面的话，会导致这个商品名
 *   太长了，然后这个整个框都被挤压变得很长。」
 *
 *   2026-12-01 二次修正（用户报「按钮错位，导致页面样式错位」+ 截图）：
 *   上一版把按钮组当**宿主内的独立 flex 项**，前提是宿主有横向富余 —— 真机上
 *   宿主（div.commodity-info-wrap）宽度只包住缩略图与文案块，没有富余，于是
 *   flex 项要么被折到下一行、要么压缩文案块，两种都把行撑高，整行其它列
 *   （价格 / 佣金 / 库存 / 操作）跟着垂直重排 ⇒ 用户看到的「错位」。
 *   ⇒ 结论：**只要按钮在布局流里，就一定会改行高**。现改为**完全脱流**：
 *     group 挂在 body 下的固定层（#dyb-wxw-layer）里，自身 position:fixed，
 *     left/top 由店铺名行的 getBoundingClientRect 实时算，**不占任何平台的盒子**，
 *     宿主与文案块一个像素都不动。滚动 / 缩放 / 重渲染时重排（rAF 节流）。
 *     店铺名被文字占满放不下时落到该行下方一行，仍不挤压文字。
 *   ⇒ 同日再定**组内顺序**：`商品ID` 在左、`货号` 在右（用户原话：「商品ID 和
 *     复制货号交换一下位置，它放在左边」）。补建单枚时由 orderGroup() 纠回。
 *
 *   2026-12-01 三次修正（用户看诊断报告后提的两条）：
 *   ① 用户原话：「这两个按钮不能在其他的浮动框上面显示」⇒ **浮层打开时让位**。
 *      上一版的 dialogOn() 只认抖店的 `.weui-desktop-*`，且只在顶层 document 查询；
 *      本页业务 DOM 在 `<micro-app>` 的 open shadowRoot 内，顶层查询永远空 ⇒
 *      判据恒为「没有弹窗」，按钮实际一直压在最上层。现改成**穿透 shadowRoot 扫**，
 *      判据按「浮层矩形与按钮矩形重叠 ≥35%」收敛（与 overlay-guard.js 同一口径，
 *      只是它那套是顶层扫描，进不了影子根，故本文件自带一份，见 panelRects()）。
 *   ② 用户原话：「内嵌到页面，不会说随着页面滚动而滚动……它是根据页面的一个位置
 *      做一个浮动定位……希望做成一个固定位置的功能，这样就不会说滚动页面它就
 *      跟着动」⇒ 上一版是 `position:fixed` + 每帧按 getBoundingClientRect 重算，
 *      滚动时按钮要靠 JS 追行，必然慢半拍（看着就是「跟着页面飘」）。
 *      现改成 **`position:absolute` + 文档坐标**：按钮作为 body 的直接子节点钉在
 *      页面坐标系上，滚动由浏览器原生带过去，**JS 一次都不用跟**，和它那一行
 *      严丝合缝；顺带去掉「行滚出视口就 display:none」的收起逻辑——原生滚动
 *      本来就会把它带出屏幕，收起只会在视口边缘造成「一进一出地闪」。
 *      ⇒ 副作用（好的）：body 下那只 0×0 的 `#dyb-wxw-layer` 不再需要，
 *        诊断报告里那行「⚠ 尺寸为 0」的假异常随之消失。
 *
 * 【结构依据：2026-11-30 用户提供的页面结构报告，1707×929 @1.5x】
 *   行：tr.t-table__row（首行 tr.t-table__row--full.t-table__first-full-row），
 *       容器 tbody.t-table__body，19 行、1339×2648、行高约 139。
 *   商品信息：td > div.commodity-info-wrap > div.commodity-abstract
 *             > div.flex.mb-[2px]（204×44，flex）
 *               > div.commodity-title.max-w-[100%].line-clamp-2（180×44）
 *               > div.id（20×20）
 *   ⚠️ 名称的截断来源报告写得很清楚：`line-clamp:2`（部分行还有 overflowY:hidden），
 *      文本高 66 / 可见 44 —— **纵向钳两行**，不是商品列表那种单行省略号。
 *      所以解开方式也不同：商品列表是「解 nowrap」，这里是「解 -webkit-box 钳制」。
 *
 * 【微前端：业务 DOM 在 <micro-app> 的 open shadowRoot 里】
 *   报告「影子 DOM host: micro-app，2064 个元素中 1792 个在 shadow 内」。
 *   ⇒ 顶层 document.querySelectorAll 找不到这些节点，必须自己穿透；
 *     manifest 里登记的 CSS 也进不去 shadow（本文件不依赖 CSS，只写内联样式）。
 *   本文件自带 collectRoots()（document + open shadowRoot + 同源 iframe），
 *   与 wx-goods-title.js 同一套最小穿透，**不依赖 page-probe.js**
 *   （那是按需注入的采集工具，不在常驻注入列表里）。
 *
 * 【名称：按「钳制特征」判，不靠行号也不靠布局尺寸】
 *   ① 首选选择器 `.commodity-title`（报告实测的平台类名，语义名而非构建哈希）；
 *   ② 类名失效（平台改版）时退回特征扫描：文本 8~200 字、非价格/纯数字、
 *      计算样式带 -webkit-line-clamp>0 或 overflow:hidden，且
 *      scrollHeight > clientHeight（真的被截）。三条同时满足才动，宁可漏不可误。
 *   ③ 幂等用**内联样式复核**（display 是不是 block、-webkit-line-clamp 是不是
 *      unset）。平台重渲染会抹掉内联样式但留不住标记，只看标记会导致
 *      「抹了不补、永久两行」；只看样式则每次补涂都要重写。两者都看。
 *
 * 【货号从哪来 —— 达人侧没有商家 SKU 字段，只能两档】
 *   商品列表那页的货号口径是「商家 SKU 编码整段」，靠页面数据
 *   与「规格/编码」弹层两级取号。**橱窗是达人侧页面，本来就不持有商家的 SKU 编码**，
 *   报告里也没有任何「货号/编码」列 —— 所以:
 *     L1 行内带标签的编码：行文本里出现「货号 / 商品编码 / 商家编码 / 款号」后
 *        紧跟的字母数字串（平台将来加这一列，自动就能用）；
 *     L2 商品名末尾：≥4 位且含数字的字母数字串，整段保留（横杠不切）
 *        （与商品列表、中控台同一套便道；用户 2026-10-31 说过「常常写在名字最后面」）。
 *   两档都拿不到 ⇒ 按钮显示「无货号」，**绝不复制半截内容**（抖店 2026-10-18 口径），
 *   同时把「名字末尾是什么」写进调试日志，方便下一轮收敛。
 *
 * 【消息口径：三段式「来源 ｜ 值 ｜ 结果数」】
 *   成功：`货号复制 ｜ <货号> ｜ 已复制`（沿用 wx-goods-tools.js 的 deliverCode）
 *   成功：`商品ID复制 ｜ <商品ID> ｜ 已复制`
 *   取不到：`货号复制 ｜ 这一行没找到货号`、`商品ID复制 ｜ 这一行没找到商品ID`（警告色）
 *   开关切换：`橱窗商品名 ｜ 已开启`、`橱窗货号 ｜ 已开启`
 *   名称展开成功**不报消息** —— 名字变全了一眼看得到，报一声只是噪音
 *   （2026-10-31 用户对商品列表提过同一要求）。
 *
 * 【开关（两个，都只作用于本页）】
 *   wxWindowNameWrap「橱窗商品名完整显示」
 *   wxWindowCopyCode「橱窗复制货号与商品ID」（一个开关两枚按钮，
 *     与商品列表的 wxRowCopy「复制货号和链接」同一做法：都是「这一行的快捷复制」）
 *   不复用 wxGoodsFullTitle / wxRowCopy：那两个开关的 pages 写着 wxGoodsList，
 *   开关文案说的是「商品列表」，混用会让「开关管哪一页」说不清（本工程一贯做法：
 *   一页一开关，见 liveNameWrap / shopListNameWrap / xhsNameWrap）。
 *
 * 【已知边界】
 *   1. 名字折行后行会变高（报告：行高 139，名称增至 3 行约 +22px），列表整体变长 ——
 *      这是「完整显示」的必然代价，开关 note 已写明。
 *   2. 货号在达人侧可能根本不存在。若按钮常年显示「无货号」，说明该平台的橱窗
 *      确实不提供编码，需要用户确认口径（改用商品 ID 或干脆去掉这个按钮）。
 *   3. 只覆盖 /talent/channel/window 及其子路由；同域其它页面一律不动。
 *   4. 「钉在文档坐标上」成立的前提是整页滚动（本页 docH 4002 > 视口，就是这种）。
 *      若平台哪天改成内部容器滚动，按钮不会跟着走 —— 那时 scroll 捕获会把它重算回去，
 *      但会有半拍延迟（这正是上一版 fixed 的老毛病）。真出现再从返回值上认。
 *   5. 让位判据只认「浮起来的层」（fixed/absolute 或 z-index>0）且与按钮重叠 ≥35%。
 *      平台若把弹窗做成静态块里的一张普通卡片，按钮不会让位 —— 这条宁可漏，不可误藏。
 * ============================================================
 */

(function dycWxWindow() {
  'use strict';

  // 防重复注入（SPA 路由回切、脚本意外重跑时不叠观察器）
  if (window.__DYC_WX_WINDOW__) return;
  window.__DYC_WX_WINDOW__ = true;

  // flags.js（开关层）与 dialog.js（toast）必须先加载，依赖不齐静默退出
  if (typeof dycReadFlags !== 'function') return;

  var PAGE_RE = /^\/talent\/channel\/window/;
  var NAME_SEL = '.commodity-title';
  var ATTR_NAME = 'data-dyc-wxw-name';
  var ATTR_ORIG = 'data-dyc-wxw-orig';
  var ATTR_BTN = 'data-dyc-wxw-btn';
  var ATTR_GROUP = 'data-dyc-wxw-group';
  var ATTR_BOX = 'data-dyc-wxw-box';
  var ATTR_BOX_ORIG = 'data-dyc-wxw-box-orig';
  // 老版本（fixed + 0×0 固定层）留下的容器，关开关时按这个 id 扫一遍清掉
  var LEGACY_LAYER_ID = 'dyb-wxw-layer';
  var VER = '2';

  // 名称元素会被写入的全部内联属性（还原时按这份清单清）。
  // ⚠️ 一律写 **CSS 原名**（带前导 -webkit-）：cssstyle 把带前缀的属性
  //    存在字面键 `-webkit-line-clamp` 下，用驼峰转出来的 `webkit-line-clamp`
  //    读回来是空串 —— 备份会漏掉钳制值，关开关时还原不回两行。
  var PROPS = ['display', '-webkit-line-clamp', 'line-clamp', 'overflow',
               'max-height', 'height', 'white-space', 'text-overflow',
               'word-break', 'overflow-wrap', 'line-height', 'padding-bottom'];

  var MAX_DEPTH = 6;         // 穿透深度上限（与 wx-goods-title 同口径）
  var NODE_BUDGET = 20000;   // 节点预算，防异常页拖住主线程
  var MIN_NAME_LEN = 8;
  var MAX_NAME_LEN = 200;

  var NOT_NAME = /^(到手价|售价|价格|已售|售出|库存|货号|规格|ID|时间|销量|佣金|预估)/;
  var ONLY_NUM = /^[\d\s.,:%\-+()（）#¥￥]+$/;
  // 行内标签词用真源共享表（货号 / 款号 / 商品编码 / 商家编码 / SKU编码 …）；
  // 形态判定同样交真源。本模块不再自带叫法。
  // 商品 ID：微信小店的 ID 是 15~20 位纯数字，页面以「ID：10001816614795」形式给出。
  // 只认带标签的数字串 —— 不带标签的 6 位以上数字可能是价格、时间戳、佣金，
  // 猜错就是把别人的 ID 写进剪贴板，比取不到严重得多。
  var ID_LABELLED = /(?:商品\s*ID|商品编号|\bID)\s*[:：]?\s*([0-9]{6,})/i;
  var ID_ATTR_RE = /^[0-9]{6,}$/;
  var ID_HREF_RE = /(?:[?&#](?:productId|product_id|goodsId|goods_id|itemId|item_id)=(\d{6,})|\/product\/(\d{6,}))/;

  var flags = null;
  var observers = [];
  var observedRoots = [];
  var shadowRoots = [];      // collectRoots 路过时记下的影子根，供浮层扫描复用
  var panelCache = null;
  var panelAt = 0;
  var panelToken = 0;
  var pending = false;
  var tailTimer = null;
  var lastHref = '';
  var prevName = null;
  var prevCopy = null;
  var active = false;

  /* 浮层判据（见文件头「三次修正 ①」）。分两档，理由与 overlay-guard.js 相同：
   * STRONG 是微信后台的设计体系类名与 ARIA 语义，浮起来就算；
   * WEAK 只凭类名词根认（CSS Modules 哈希），必须**同时** fixed/absolute 且 z≥1，
   * 免得一个整页容器类名带 dialog 就把按钮永久藏掉。 */
  var PANEL_STRONG = [
    '.weui-desktop-mask', '.weui-desktop-dialog__wrp', '.weui-desktop-dialog',
    '[role="dialog"]', '[role="menu"]', '[role="listbox"]'
  ];
  var PANEL_WEAK = [
    '[class*="drawer"]', '[class*="modal"]', '[class*="dialog"]',
    '[class*="popover"]', '[class*="popup"]', '[class*="dropdown"]'
  ];
  var PANEL_MIN_SIDE = 8;    // 角标 / 分隔条 / 尖角不算浮层
  var PANEL_MIN_AREA = 576;  // 24×24 以下的气泡尾巴不算
  var PANEL_MS = 300;        // 浮层矩形缓存时长（MutationObserver 会推翻重扫）
  var COVER_RATIO = 0.35;    // 浮层盖住按钮面积的这个比例，才算「真被挡住」

  function enabledName() {
    return !!flags && flags.wxWindowNameWrap !== false;
  }
  function enabledCopy() {
    return !!flags && flags.wxWindowCopyCode !== false;
  }

  function isPage() {
    try { return PAGE_RE.test(location.pathname); } catch (e) { return false; }
  }

  function note(detail, result) {
    try {
      if (window.__dycDiag && window.__dycDiag.note) window.__dycDiag.note('橱窗', detail, result);
    } catch (e) { /* 调试未开 */ }
  }

  /* ---------- 跨 realm 取样式 ---------- */

  /** iframe 内元素属于另一个 realm，必须用元素自己文档的 window */
  function csOf(el) {
    try {
      var doc = el.ownerDocument;
      var win = (doc && doc.defaultView) || window;
      return win.getComputedStyle(el);
    } catch (e) { return null; }
  }

  /** 扩展自己注入的节点一律不碰（判据用 data-* 属性，不看文案） */
  function isExtNode(el) {
    if (!el || !el.getAttribute) return false;
    if (el.id && el.id.indexOf('dyb-') === 0) return true;
    if (el.getAttribute(ATTR_BTN) !== null) return true;
    if (el.getAttribute(ATTR_GROUP) !== null) return true;
    if (el.getAttribute(ATTR_BOX) !== null) return true;
    if (el.getAttribute('data-dyc-wx-btn') !== null) return true;
    return false;
  }

  /** 读文本时剔除扩展注入的节点（铁律 23） */
  function textWithoutExt(root) {
    if (!root) return '';
    var copy;
    try { copy = root.cloneNode(true); } catch (e) { return String(root.textContent || ''); }
    try {
      var kill = copy.querySelectorAll('[' + ATTR_BTN + '],[' + ATTR_GROUP + '],[' + ATTR_BOX + '],[data-dyc-wx-btn],[data-dyc-wx-btnwrap]');
      for (var i = 0; i < kill.length; i++) {
        if (kill[i] && kill[i].parentNode) kill[i].parentNode.removeChild(kill[i]);
      }
    } catch (e2) { /* 结构异常按原文读 */ }
    return String(copy.textContent || '').replace(/\s+/g, ' ').trim();
  }

  /* ---------- 穿透查找 ---------- */

  function iframeDocOf(el) {
    try {
      var d = el.contentDocument;
      return d && d.documentElement ? d : null;   // 跨域会抛异常
    } catch (e) { return null; }
  }

  /** document + open shadowRoot + 同源 iframe，带深度与节点预算 */
  function collectRoots() {
    var roots = [];
    var shadows = [];
    var queue = [{ root: document, depth: 0 }];
    var budget = NODE_BUDGET;

    while (queue.length > 0 && budget > 0) {
      var item = queue.shift();
      if (!item || !item.root) continue;
      roots.push(item.root);
      if (item.depth > 0 && item.root.host) shadows.push(item.root);
      if (item.depth >= MAX_DEPTH) continue;

      var els;
      try { els = item.root.querySelectorAll('*'); } catch (e) { continue; }
      for (var i = 0; i < els.length && budget > 0; i++) {
        budget--;
        var el = els[i];
        if (isExtNode(el)) continue;
        if (el.shadowRoot) queue.push({ root: el.shadowRoot, depth: item.depth + 1 });
        if (el.tagName === 'IFRAME') {
          var d = iframeDocOf(el);
          if (d) queue.push({ root: d, depth: item.depth + 1 });
        }
      }
    }
    shadowRoots = shadows;   // 浮层扫描复用（面板与会话同一份 DOM，不会过期到哪去）
    return roots;
  }

  /* ---------- 名称：识别 ---------- */

  function clamped(el) {
    var cs = csOf(el);
    if (!cs) return false;
    var clamp = parseInt(cs.webkitLineClamp, 10);
    if (clamp > 0) return true;
    if (cs.overflow === 'hidden' || cs.overflowY === 'hidden') {
      // 真的被截：内容比可见高度高（纵向钳制），或横向溢出（单行省略）
      try {
        if (el.scrollHeight - el.clientHeight > 2) return true;
        if (el.scrollWidth - el.clientWidth > 2) return true;
      } catch (e) { return false; }
    }
    return false;
  }

  function looksLikeName(text) {
    var t = String(text || '').trim();
    if (t.length < MIN_NAME_LEN || t.length > MAX_NAME_LEN) return false;
    if (ONLY_NUM.test(t)) return false;
    if (NOT_NAME.test(t)) return false;
    return true;
  }

  /** 当前页所有「可能是商品名」的元素（类名优先，特征兜底） */
  function nameCandidates() {
    var roots = collectRoots();
    var out = [];
    var seen = 0;

    // ① 类名直通
    for (var i = 0; i < roots.length; i++) {
      var list;
      try { list = roots[i].querySelectorAll(NAME_SEL); } catch (e) { continue; }
      for (var j = 0; j < list.length; j++) {
        var el = list[j];
        if (isExtNode(el)) continue;
        if (!looksLikeName(el.textContent)) continue;
        out.push(el);
      }
    }
    if (out.length > 0) return out;

    // ② 类名失效：按「被钳制 + 像名称 + 在表格行内」三点兜底
    for (var k = 0; k < roots.length && seen < NODE_BUDGET; k++) {
      var all;
      try { all = roots[k].querySelectorAll('td *, th *'); } catch (e2) { continue; }
      for (var m = 0; m < all.length; m++) {
        seen++;
        var node = all[m];
        if (isExtNode(node)) continue;
        if (node.children && node.children.length > 2) continue;
        if (!looksLikeName(node.textContent)) continue;
        if (!clamped(node)) continue;
        out.push(node);
      }
    }
    return out;
  }

  /* ---------- 名称：展开 / 还原 ---------- */

  function backup(el) {
    if (el.getAttribute(ATTR_ORIG) !== null) return;
    var orig = {};
    for (var i = 0; i < PROPS.length; i++) {
      var p = PROPS[i];
      var v = '';
      try { v = el.style.getPropertyValue(p); } catch (e) { v = ''; }
      if (v) orig[p] = v;
    }
    try { el.setAttribute(ATTR_ORIG, JSON.stringify(orig)); } catch (e2) { /* 备份失败则不备份 */ }
  }

  function setProp(el, name, value) {
    try { el.style.setProperty(name, value); } catch (e) { /* 老内核忽略 */ }
  }

  function unwrapName(el) {
    backup(el);
    // 报告实测：line-clamp-2 → display:-webkit-box + -webkit-line-clamp:2 + overflow:hidden
    setProp(el, 'display', 'block');
    setProp(el, '-webkit-line-clamp', 'unset');
    setProp(el, 'line-clamp', 'unset');
    setProp(el, 'overflow', 'visible');
    setProp(el, 'max-height', 'none');
    setProp(el, 'height', 'auto');
    setProp(el, 'white-space', 'normal');
    setProp(el, 'text-overflow', 'clip');
    // 款号作为整体参与折行，不腰斩
    setProp(el, 'word-break', 'normal');
    setProp(el, 'overflow-wrap', 'break-word');
    el.setAttribute(ATTR_NAME, VER);
  }

  function applied(el) {
    if (el.getAttribute(ATTR_NAME) !== VER) return false;
    if (el.style.display !== 'block') return false;
    var clamp = '';
    try { clamp = el.style.getPropertyValue('-webkit-line-clamp'); } catch (e) { clamp = ''; }
    if (clamp !== 'unset') return false;
    return true;
  }

  function countLines(el) {
    var cs = csOf(el);
    var lh = 0, fs = 0;
    try {
      lh = parseFloat(cs && cs.lineHeight);
      fs = parseFloat(cs && cs.fontSize);
    } catch (e) { lh = 0; fs = 0; }
    if (!lh || isNaN(lh)) lh = (fs || 14) * 1.5;
    else if (lh < 5) lh = lh * (fs || 14);
    var h = el.scrollHeight || 0;
    if (!h) return 1;
    return Math.max(1, Math.round(h / lh));
  }

  /** 真折成两行以上才补行距（单行保持平台原样） */
  function addBreathing(el) {
    setProp(el, 'line-height', '1.55');
    setProp(el, 'padding-bottom', '2px');
  }

  function restoreName(el) {
    var orig = {};
    try { orig = JSON.parse(el.getAttribute(ATTR_ORIG) || '{}') || {}; } catch (e) { orig = {}; }
    for (var i = 0; i < PROPS.length; i++) {
      var p = PROPS[i];
      var v = orig[p] || '';
      try {
        if (v) el.style.setProperty(p, v);
        else el.style.removeProperty(p);
      } catch (e2) { /* 老内核不认的属性忽略 */ }
    }
    el.removeAttribute(ATTR_NAME);
    el.removeAttribute(ATTR_ORIG);
  }

  function restoreAllNames() {
    var roots = collectRoots();
    for (var i = 0; i < roots.length; i++) {
      var list;
      try { list = roots[i].querySelectorAll('[' + ATTR_NAME + ']'); } catch (e) { continue; }
      for (var j = 0; j < list.length; j++) restoreName(list[j]);
    }
  }

  /* ---------- 货号 ---------- */

  /** 去掉外面包的括号 / 引号 / 顿号（与商品列表 stripWrap 同口径） */
  function stripWrap(s) {
    return String(s || '')
      .replace(/^[\s（(\[【「"']+/, '')
      .replace(/[\s）)\]】」"'，,、；;。]+$/, '');
  }

  /**
   * 归一一段编码：剥掉外层括号/引号与末尾括号说明，再交真源判形态。
   * 形态判据（长度 / 字符集 / 纯数字下限 / 尺码排除）在 item-code.js，不在本文件回抄。
   */
  function headOf(raw) {
    var s = stripWrap(String(raw || '').trim());
    if (!s) return '';
    s = s.replace(/[（(].*$/, '').trim();
    if (typeof dycIsCodeLike !== 'function' || !dycIsCodeLike(s)) return '';
    if (dycIsSizeOnly(s)) return '';
    return s;
  }

  /**
   * 名称末尾的款号：判据走真源 dycPickCodeFromName（3 位下限 / 斜杠复合 / 尺码排除）。
   * 本文件只负责取到剔除扩展节点的干净文本。
   */
  function guessFromName(nameEl) {
    var t = textWithoutExt(nameEl);
    if (!t) return '';
    if (typeof dycPickCodeFromName !== 'function') return '';
    return dycPickCodeFromName(t);
  }

  /** 这一行的货号：行内带标签的编码 → 商品名末尾 */
  function codeOf(row, nameEl) {
    var text = textWithoutExt(row);
    // 标签词用真源共享表；是否像货号由真源 dycFindOfficialInText 判定。
    var labelled = dycFindOfficialInText(text);
    if (labelled) return { code: labelled, via: 'row' };
    var fromName = guessFromName(nameEl);
    if (fromName) return { code: fromName, via: 'name' };
    return null;
  }

  /**
   * 这一行的商品 ID —— 用户 2026-12-01：「页面已经提供了他们的商品 ID，
   * 点复制的时候希望一步就直接把它提供的复制过来」。
   *
   * 三档，全部零点击：
   *   ① 行内明文「ID：10001816614795」（最常见；商品信息块里就有）
   *   ② 行内元素的 data-id / data-product-id / title 里的同款标签文本
   *   ③ 行内链接的 productId 查询串或 /product/<id> 路径
   * 都取不到就返回空 —— 按钮显示「无ID」，不猜、不拿别的数字顶替。
   */
  function idOf(row) {
    var text = textWithoutExt(row);
    var m = text.match(ID_LABELLED);
    if (m && m[1]) return { id: m[1], via: 'row' };

    var nodes;
    try {
      nodes = row.querySelectorAll('[data-id],[data-product-id],[data-goods-id],[title],[href]');
    } catch (e) { nodes = []; }

    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (isExtNode(el)) continue;
      var attrs = ['data-id', 'data-product-id', 'data-goods-id'];
      for (var a = 0; a < attrs.length; a++) {
        var v = '';
        try { v = el.getAttribute(attrs[a]) || ''; } catch (e2) { v = ''; }
        if (ID_ATTR_RE.test(v.trim())) return { id: v.trim(), via: 'attr' };
      }
      var title = '';
      try { title = el.getAttribute('title') || ''; } catch (e3) { title = ''; }
      if (title) {
        var tm = title.match(ID_LABELLED);
        if (tm && tm[1]) return { id: tm[1], via: 'attr' };
      }
      var href = '';
      try { href = el.getAttribute('href') || ''; } catch (e4) { href = ''; }
      if (href) {
        var hm = href.match(ID_HREF_RE);
        if (hm) return { id: hm[1] || hm[2], via: 'href' };
      }
    }
    return null;
  }

  /* ---------- 剪贴板 ---------- */

  function fallbackCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try { ta.setSelectionRange(0, text.length); } catch (e0) { /* 老内核 */ }
      if (document.activeElement !== ta) {
        try { ta.focus(); } catch (e1) { /* 聚焦失败按原样试 */ }
      }
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }

  /** 先 execCommand 再 Clipboard API：本扩展只有 clipboardRead，
   *  writeText 可能挂起不 settle（2026-10-31 踩过），同步路径优先 */
  function copyText(text, done) {
    var settled = false;
    function finish(ok) {
      if (settled) return;
      settled = true;
      done(ok);
    }
    if (fallbackCopy(text)) { finish(true); return; }
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(
          function () { finish(true); },
          function () { finish(false); }
        );
        setTimeout(function () { finish(false); }, 300);
        return;
      }
    } catch (e) { /* 落到失败 */ }
    finish(false);
  }

  /* ---------- 消息 ---------- */

  function say(text, type, opts) {
    if (typeof toast === 'function') toast(text, type, opts || {});
  }

  /* ---------- 按钮 ---------- */

  var BTN_STYLE = {
    all: 'initial',
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    height: '20px',
    padding: '0',
    flex: '0 0 auto',
    border: '1px solid #07c160',
    borderRadius: '4px',
    background: '#fff',
    color: '#07c160',
    font: "12px/1 -apple-system, 'Microsoft YaHei', sans-serif",
    whiteSpace: 'nowrap',
    verticalAlign: 'middle',
    cursor: 'pointer',
    boxSizing: 'border-box',
    opacity: '0.75'
  };

  function applyStyle(btn, extra) {
    var all = {};
    var k;
    for (k in BTN_STYLE) { if (BTN_STYLE.hasOwnProperty(k)) all[k] = BTN_STYLE[k]; }
    for (k in extra) { if (extra.hasOwnProperty(k)) all[k] = extra[k]; }
    for (k in all) {
      if (!all.hasOwnProperty(k)) continue;
      var css = k.replace(/[A-Z]/g, function (c) { return '-' + c.toLowerCase(); });
      try { btn.style.setProperty(css, all[k]); } catch (e) { btn.style[k] = all[k]; }
    }
  }

  /** 按钮：固定宽度 px，换文案时不变宽、不推挤相邻元素（抖店 #88 口径） */
  function makeBtn(label, width, kind, tip) {
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = label;
    btn.setAttribute(ATTR_BTN, kind);
    btn.__dycLabel = label;
    applyStyle(btn, { width: width + 'px', marginLeft: '4px' });
    btn.title = tip;
    btn.addEventListener('mouseenter', function () { btn.style.opacity = '1'; btn.style.background = '#07c160'; btn.style.color = '#fff'; });
    btn.addEventListener('mouseleave', function () {
      btn.style.opacity = '0.75';
      btn.style.background = '#fff';
      btn.style.color = '#07c160';
    });
    return btn;
  }

  /** 按钮原地闪一下结果，再回原文案（不弹窗、不打断） */
  function flash(btn, text, isErr) {
    btn.textContent = text;
    btn.disabled = true;
    btn.style.background = '#fff';
    btn.style.color = isErr ? '#86909c' : '#07c160';
    btn.style.borderColor = isErr ? '#c9cdd4' : '#07c160';
    btn.style.opacity = '1';
    if (btn.__dycTimer) clearTimeout(btn.__dycTimer);
    btn.__dycTimer = setTimeout(function () {
      btn.textContent = btn.__dycLabel || '货号';
      btn.disabled = false;
      btn.style.color = '#07c160';
      btn.style.borderColor = '#07c160';
      btn.style.opacity = '0.75';
    }, 1200);
  }

  function rowOf(el) {
    var node = el;
    for (var i = 0; i < 6 && node; i++) {
      if (node.tagName === 'TR') return node;
      node = node.parentElement;
    }
    return el.parentElement || el;
  }

  /** 名称那一行的容器：报告里是 div.flex.mb-[2px]，含商品名与 div.id */
  function boxOf(nameEl) {
    return nameEl.parentElement || nameEl;
  }

  /**
   * 店铺名那一行（2026-12-01 用户要求按钮放这里）。
   * 判据用**结构**不用文案：名称容器（div.flex.mb-[2px]）之后、同一个商品
   * 信息块里的下一行（报告与截图里的 div.flex.items-center…truncate，204×22）。
   * 类名判据失效时退成「名称容器的下一个元素兄弟」—— 结构上它一定存在
   * （名称行后面必是店铺名/标签行），比返回 null 让按钮消失更可靠。
   */
  function shopLineOf(nameEl) {
    var box = boxOf(nameEl);
    var node = box && box.nextElementSibling;
    var first = null;
    for (var i = 0; i < 3 && node; i++) {
      if (node.nodeType === 1 && node.getAttribute(ATTR_GROUP) === null
          && !isExtNode(node)) {
        if (!first) first = node;
        var cls = '';
        try { cls = String(node.className || ''); } catch (e) { cls = ''; }
        // 店铺名那一行带 truncate（超长店铺名出省略号），据此与其它兄弟区分
        if (/truncate/.test(cls) || /items-center/.test(cls)) return node;
      }
      node = node.nextElementSibling;
    }
    return first;
  }

  /* ---------- 按钮组：不进布局流，钉在文档坐标上 ---------- */

  var GRP_W = 100;   // 40 + gap4 + 56（真机取不到 offsetWidth 时的兜底）
  var GRP_H = 20;

  /**
   * 按钮组挂哪儿：**body 自身**（文档坐标系的直接子节点）。
   * 上一版挂在 body 下一个 0×0 的 fixed 层里，两处代价：
   *   ① 层本身在诊断报告里显示「尺寸为 0」⇒ 每次都被当成异常；
   *   ② fixed 要先换算视口坐标，滚动就得靠 JS 每帧追，追不上就是「飘」。
   * 挂到 body 下、自身 absolute ⇒ 坐标即文档坐标，滚动由浏览器原生带走。
   */
  function hostOf() {
    return document.body || document.documentElement;
  }

  /** 页面坐标系原点在视口里的位置（html 的盒子左上角 = 文档 0,0） */
  function originOf() {
    try {
      var r = document.documentElement.getBoundingClientRect();
      return { left: r.left || 0, top: r.top || 0 };
    } catch (e) { return { left: 0, top: 0 }; }
  }

  /** 实测一行文字的宽（Range）。拿不到就返回 0，由调用方退回「是否被截断」判据 */
  function textWidthOf(el) {
    try {
      var doc = el.ownerDocument || document;
      var rng = doc.createRange();
      rng.selectNodeContents(el);
      var rects = rng.getClientRects ? rng.getClientRects() : null;
      var w = 0;
      if (rects) {
        for (var i = 0; i < rects.length; i++) {
          if (rects[i] && rects[i].width > w) w = rects[i].width;
        }
      }
      if (rng.detach) rng.detach();
      return w;
    } catch (e) { return 0; }
  }

  /** 这一行的文字是否已占满（占满就别把按钮放在它右侧，免得压字） */
  function lineFull(el, lineW) {
    var tw = textWidthOf(el);
    if (tw > 0) return tw >= lineW - 8;
    var cut = false;
    try { cut = el.scrollWidth - el.clientWidth > 2; } catch (e) { cut = false; }
    if (cut) return true;
    var cs = csOf(el);
    return /ellipsis/.test(String((cs && cs.textOverflow) || ''));
  }

  /* ---------- 浮层判据（穿透 shadowRoot） ---------- */

  /** 这个节点像不像「平台浮起来的层」。可见 + 真的浮着 + 不是自己人 */
  function isPanel(el, strict) {
    if (!el || el.nodeType !== 1) return false;
    if (isExtNode(el)) return false;
    var cs = csOf(el);
    if (!cs) return false;
    if (cs.display === 'none' || cs.visibility === 'hidden') return false;
    if (parseFloat(cs.opacity || '1') < 0.05) return false;
    var pos = cs.position;
    var z = parseInt(cs.zIndex, 10);
    var floating = (pos === 'fixed' || pos === 'absolute');
    if (strict) return floating && z >= 1;
    return floating || z > 0;
  }

  /** 视口坐标的矩形，太小的一律丢掉（角标 / 描边 / 气泡尾巴） */
  function rectOf(el) {
    var r = null;
    try { r = el.getBoundingClientRect(); } catch (e) { return null; }
    if (!r || !(r.width > 0) || !(r.height > 0)) return null;
    if (r.width < PANEL_MIN_SIDE || r.height < PANEL_MIN_SIDE) return null;
    if (r.width * r.height < PANEL_MIN_AREA) return null;
    return { left: r.left, top: r.top, right: r.right, bottom: r.bottom,
             width: r.width, height: r.height };
  }

  /** 真扫一遍：顶层 document + 全部影子根（本页业务 DOM 在 micro-app 影子里） */
  function collectPanels() {
    var out = [];
    var token = ++panelToken;
    var roots = [document].concat(shadowRoots);
    for (var i = 0; i < roots.length; i++) {
      var root = roots[i];
      if (!root || !root.querySelectorAll) continue;
      scanPanels(root, PANEL_STRONG, false, out, token);
      scanPanels(root, PANEL_WEAK, true, out, token);
    }
    return out;
  }

  function scanPanels(root, sels, strict, out, token) {
    for (var i = 0; i < sels.length; i++) {
      var els;
      try { els = root.querySelectorAll(sels[i]); } catch (e) { continue; }
      for (var k = 0; k < els.length; k++) {
        var el = els[k];
        if (el.__dycWxwPanel === token) continue;   // 同一节点被多个选择器命中只算一次
        el.__dycWxwPanel = token;                   // ⚠️ 存 token 不存 1：存 1 会让它永久被跳过
        if (!isPanel(el, strict)) continue;
        var r = rectOf(el);
        if (r) out.push(r);
      }
    }
  }

  /** 带缓存的浮层矩形（300ms 内复用；MutationObserver 会 invalidatePanels 推翻） */
  function panelRects() {
    var t = Date.now();
    if (panelCache && (t - panelAt) < PANEL_MS) return panelCache;
    panelAt = t;
    panelCache = collectPanels();
    return panelCache;
  }

  function invalidatePanels() {
    panelCache = null;
    panelAt = 0;
  }

  /**
   * 这块区域有没有被平台浮层**真的盖住**（重叠面积 ≥ 面积的 35%）。
   * 不按「有弹窗就全藏」：页面别处飘一个下拉也不该把 19 行的按钮全抹掉。
   */
  function coveredBy(rect) {
    var list = panelRects();
    if (!list.length) return false;
    var need = rect.width * rect.height * COVER_RATIO;
    for (var i = 0; i < list.length; i++) {
      var o = list[i];
      var w = (rect.right < o.right ? rect.right : o.right) - (rect.left > o.left ? rect.left : o.left);
      if (w <= 0) continue;
      var h = (rect.bottom < o.bottom ? rect.bottom : o.bottom) - (rect.top > o.top ? rect.top : o.top);
      if (h <= 0) continue;
      if (w * h >= need) return true;
    }
    return false;
  }

  /**
   * 把一组按钮摆到它那一行上（**文档坐标**，滚动由浏览器原生带）。
   * ① 首选：贴在店铺名行的**右边缘**（同一行，占该行右侧空余，不压字）；
   * ② 该行文字已占满（放不下）→ 落到该行的下一行、左对齐；
   * ③ 平台浮层真盖住它 → 整枚让位（display:none），浮层关掉自己回来。
   * 全程只读 rect、只写自己的 left/top/display，**不碰任何平台元素**。
   */
  function placeGroup(group, origin, deep) {
    var nameEl = group.__dycName;
    var anchor = group.__dycAnchor || nameEl;
    if (!nameEl || !nameEl.isConnected) { dropGroup(group); return; }

    var r = null;
    try { r = (anchor || nameEl).getBoundingClientRect(); } catch (e) { r = null; }
    if (!r || r.height <= 0 || r.width <= 0) {
      // 行还没渲染出尺寸（骨架屏 / 折叠态）：先收起，并**清掉位置缓存**，
      // 否则等它长出尺寸时算出的坐标若恰好与上次相同，短路会把按钮永久留在 hidden。
      group.__dycKey = '';
      group.__dycDoc = '';
      group.style.display = 'none';
      return;
    }

    // 滚动路径（deep=false）的短路：这一行在**文档坐标**里没动过就别往下走。
    // 往下要走 lineFull → Range.getClientRects，那是强制排版；滚动时每帧都做会卡。
    var docKey = Math.round(r.left - origin.left) + ',' + Math.round(r.top - origin.top)
      + ',' + Math.round(r.width) + ',' + Math.round(r.height);
    if (!deep && group.__dycDoc === docKey && group.style.display === 'inline-flex') return;
    group.__dycDoc = docKey;

    var W = group.offsetWidth || GRP_W;
    var H = group.offsetHeight || GRP_H;

    // 视口坐标先算位置，再整体减掉原点 ⇒ 文档坐标
    var left, top;
    if (!lineFull(anchor || nameEl, r.width) && r.width >= W + 8) {
      left = r.right - W;                                    // 同行靠右
      top = r.top + (r.height - H) / 2;
    } else {
      left = r.left;                                          // 行内放不下 → 下一行
      top = r.bottom + 2;
    }

    var vw = window.innerWidth || 0;
    if (vw > 0 && left > vw - W - 4) left = vw - W - 4;
    if (left < 4) left = 4;
    // ⚠️ 垂直方向**绝不夹**：坐标是文档坐标，行滚到视口上方时 top 本来就该是负数。
    //    上一版夹了 `top<4→4`，配合「滚出视口就 display:none」才看不出问题；
    //    现在不收起，一夹就会把上方那些行的按钮钉在屏幕顶上。

    left = Math.round(left - origin.left);
    top = Math.round(top - origin.top);

    // 显隐统一交给共享浮层层；这里只管位置与模块自己的骨架屏状态。
    var key = left + ',' + top;
    if (group.__dycKey === key && group.style.display === 'inline-flex') return;
    group.__dycKey = key;
    group.style.display = 'inline-flex';
    group.style.left = left + 'px';
    group.style.top = top + 'px';
  }

  function dropGroup(group) {
    if (group && typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.unbind(group);
    try {
      var n = group.__dycName;
      if (n && n.__dycWxwGroup === group) n.__dycWxwGroup = null;
    } catch (e) { /* 节点已冻结 */ }
    if (group && group.parentNode) group.parentNode.removeChild(group);
  }

  /** 页面上现存的全部按钮组（不被容器 id 绑死，body 直接子节点也扫得到） */
  function allGroups() {
    var out = [];
    try {
      var list = document.querySelectorAll('[' + ATTR_GROUP + ']');
      for (var i = 0; i < list.length; i++) out.push(list[i]);
    } catch (e) { /* 结构异常当没有 */ }
    return out;
  }

  /**
   * 重排全部按钮（滚动 / 缩放 / 重渲染后调用），rAF 节流。
   * @param {boolean} deep true = 强制全量（DOM 刚变过，得重判浮层与行文字宽度）；
   *                        false = 滚动路径，行没动过的直接跳过
   */
  function placeAll(deep) {
    var list = allGroups();
    if (!list.length) return;
    var origin = originOf();
    for (var i = 0; i < list.length; i++) placeGroup(list[i], origin, deep);
  }

  var placePending = false;
  function schedulePlace() {
    if (placePending) return;
    placePending = true;
    var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
    raf(function () { placePending = false; placeAll(false); });
  }

  /** 清掉已经脱离文档的按钮组（行被虚拟滚动/重渲染换掉） */
  function cleanupGroups() {
    var list = allGroups();
    for (var i = list.length - 1; i >= 0; i--) {
      var n = list[i].__dycName;
      if (!n || !n.isConnected) dropGroup(list[i]);
    }
  }

  /**
   * 按钮组：body 的直接子节点、`position:absolute`、文档坐标。
   * ⚠️ **不进布局流**（不占任何平台的盒子，行高列宽一个像素都不动，这是「不错位」的根），
   *    但**坐标是文档坐标** —— 滚动时由浏览器原生把它和那一行一起带走，
   *    JS 不用追行，也就没有追不上的那半拍（这是「不飘」的根）。
   */
  function ensureGroup(nameEl) {
    if (!nameEl || !nameEl.isConnected) return null;
    var host = hostOf();
    if (!host) return null;

    var group = nameEl.__dycWxwGroup;
    if (!group || group.parentNode !== host) {
      if (group) dropGroup(group);
      group = document.createElement('div');
      group.setAttribute(ATTR_GROUP, '1');
      // 固定尺寸、不随页面缩放：all:initial 隔离平台样式，宽高只由按钮决定
      // 层级压过页面内容、低于扩展自己的消息盒子 / 调试面板 / 确认弹窗
      // （2147483645 / 2147483646 / 2147483647）
      group.style.cssText = 'all:initial;position:absolute;display:inline-flex;'
        + 'align-items:center;gap:4px;z-index:2147482000;pointer-events:auto;';
      group.__dycName = nameEl;
      nameEl.__dycWxwGroup = group;
      host.appendChild(group);
      if (typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.bind(group);
    }

    group.__dycRow = rowOf(nameEl);
    group.__dycAnchor = shopLineOf(nameEl) || nameEl;

    // 两枚按钮各自按 kind 判在不在，避免「只有货号没有 ID」时永远不补齐
    var have = {};
    try {
      var list = group.querySelectorAll('[' + ATTR_BTN + ']');
      for (var k = 0; k < list.length; k++) have[list[k].getAttribute(ATTR_BTN)] = true;
    } catch (e2) { have = {}; }

    // 先后按「商品ID 在左、货号在右」建（用户 2026-12-01 口径）
    if (!have.id) {
      var btnId = makeBtn('商品ID', 56, 'id', '点一下复制商品ID');
      btnId.style.marginLeft = '0';
      btnId.addEventListener('click', function (ev) {
        try { ev.preventDefault(); ev.stopPropagation(); } catch (e4) { /* 老内核 */ }
        onCopyId(btnId, nameEl);
      });
      group.appendChild(btnId);
    }
    if (!have.code) {
      var btnCode = makeBtn('货号', 40, 'code', '点一下复制货号');
      btnCode.style.marginLeft = '0';     // 间距交给组的 gap，避免双份外边距
      btnCode.addEventListener('click', function (ev) {
        try { ev.preventDefault(); ev.stopPropagation(); } catch (e3) { /* 老内核 */ }
        onCopy(btnCode, nameEl);
      });
      group.appendChild(btnCode);
    }

    orderGroup(group);      // 补齐时可能建在末尾，统一纠一次顺序
    placeGroup(group, originOf(), true);
    return group;
  }

  /** 组内顺序固定为「商品ID 在左、货号在右」，只补建一枚时也要纠正 */
  function orderGroup(group) {
    var idBtn = null;
    var codeBtn = null;
    var kids = group.children;
    for (var i = 0; i < kids.length; i++) {
      var kind = kids[i].getAttribute(ATTR_BTN);
      if (kind === 'id') idBtn = kids[i];
      else if (kind === 'code') codeBtn = kids[i];
    }
    if (!idBtn || !codeBtn) return;
    if (idBtn.nextElementSibling === codeBtn) return;   // 已是 商品ID → 货号
    try { group.insertBefore(idBtn, codeBtn); } catch (e) { /* 结构冻结，忽略 */ }
  }

  function restoreButtons() {
    // 现役按钮组是 body 的直接子节点（不在业务 DOM 里），按属性整体摘掉
    var live = allGroups();
    for (var q = 0; q < live.length; q++) {
      if (live[q] && typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.unbind(live[q]);
      if (live[q] && live[q].parentNode) live[q].parentNode.removeChild(live[q]);
    }
    // 老版本留下的 0×0 固定层（升级后可能还挂着），一并清掉
    try {
      var layer = document.getElementById(LEGACY_LAYER_ID);
      if (layer && layer.parentNode) layer.parentNode.removeChild(layer);
    } catch (e0) { /* 已移除 */ }
    var roots = collectRoots();
    for (var i = 0; i < roots.length; i++) {
      var groups;
      try { groups = roots[i].querySelectorAll('[' + ATTR_GROUP + ']'); } catch (e) { groups = []; }
      for (var j = 0; j < groups.length; j++) {
        var g = groups[j];
        if (g && g.parentNode) g.parentNode.removeChild(g);   // 按钮随组一起移除
      }
      // 兼容旧版本（按钮曾直接挂在名称容器上，还改过 flex-wrap）
      var btns;
      try { btns = roots[i].querySelectorAll('[' + ATTR_BTN + ']'); } catch (e2) { btns = []; }
      for (var k = 0; k < btns.length; k++) {
        var b = btns[k];
        if (b && b.parentNode) b.parentNode.removeChild(b);
      }
      var boxes;
      try { boxes = roots[i].querySelectorAll('[' + ATTR_BOX + ']'); } catch (e3) { boxes = []; }
      for (var m = 0; m < boxes.length; m++) {
        var box = boxes[m];
        box.style.flexWrap = box.getAttribute(ATTR_BOX_ORIG) || '';
        box.removeAttribute(ATTR_BOX);
        box.removeAttribute(ATTR_BOX_ORIG);
      }
    }
  }

  function onCopy(btn, nameEl) {
    var row = rowOf(nameEl);
    var picked = null;
    try { picked = codeOf(row, nameEl); } catch (e) { picked = null; }

    if (!picked || !picked.code) {
      var tail = '';
      try { tail = textWithoutExt(nameEl).slice(-24); } catch (e2) { tail = ''; }
      flash(btn, '无货号', true);
      btn.title = tail ? '取不到：名字末尾是「' + tail + '」' : '取不到：没找到商品名';
      say('这一行没找到货号', 'warning', { source: '货号复制' });
      note('取不到货号；名字末尾=' + (tail || '(空)'), '未复制');
      return;
    }

    copyText(picked.code, function (ok) {
      if (ok) {
        flash(btn, '已复制', false);
        btn.title = '货号 ' + picked.code + ' · 点一下复制';
        // 三段式：`货号复制 ｜ <货号> ｜ 已复制`
        say(picked.code, 'success', { source: '货号复制', count: '已复制', standalone: true });
        note('货号取自' + (picked.via === 'row' ? '行内编码' : '商品名末尾') + '：' + picked.code, '已复制');
      } else {
        flash(btn, '复制失败', true);
        say('复制失败，请重试', 'warning', { source: '货号复制' });
        note('取到了 ' + picked.code + '，但剪贴板写入被拒', '失败');
      }
    });
  }

  /**
   * 商品 ID：页面给什么就复制什么，一步到位（用户 2026-12-01 口径）。
   * 取不到绝不拿别的数字顶替 —— 橱窗一行里还有价格、佣金等数字，
   * 猜错一次用户就会拿着错 ID 去问客服。
   */
  function onCopyId(btn, nameEl) {
    var row = rowOf(nameEl);
    var picked = null;
    try { picked = idOf(row); } catch (e) { picked = null; }

    if (!picked || !picked.id) {
      flash(btn, '无ID', true);
      btn.title = '这一行没找到商品 ID（页面上没有「ID：…」）';
      say('这一行没找到商品ID', 'warning', { source: '商品ID复制' });
      note('取不到商品ID：行内无「ID：…」标签，元素属性与链接里也没有', '未复制');
      return;
    }

    copyText(picked.id, function (ok) {
      if (ok) {
        flash(btn, '已复制', false);
        btn.title = '商品ID ' + picked.id + ' · 点一下复制';
        say(picked.id, 'success', { source: '商品ID复制', count: '已复制', standalone: true });
        note('商品ID 取自' + (picked.via === 'row' ? '行内标签' : picked.via === 'href' ? '链接' : '元素属性')
          + '：' + picked.id, '已复制');
      } else {
        flash(btn, '复制失败', true);
        say('复制失败，请重试', 'warning', { source: '商品ID复制' });
        note('取到了 ' + picked.id + '，但剪贴板写入被拒', '失败');
      }
    });
  }

  /* ---------- 主流程 ---------- */

  function applyAll() {
    if (!isPage()) return;
    invalidatePanels();          // DOM 刚变过（弹层开/关都算），别拿旧矩形判让位
    var names = nameCandidates();
    var empty = !names || names.length === 0;

    // 先展开名称（会改行高），再摆按钮 —— 反过来按钮位置会按旧行高算，差半行
    if (!empty && enabledName()) {
      var todo = [];
      for (var i = 0; i < names.length; i++) {
        if (applied(names[i])) continue;
        todo.push(names[i]);
      }
      // 读-写分离：先统一展开，再统一测量行数
      for (var j = 0; j < todo.length; j++) unwrapName(todo[j]);
      for (var k = 0; k < todo.length; k++) {
        if (countLines(todo[k]) >= 2 && !todo[k].style.lineHeight) addBreathing(todo[k]);
      }
    }

    if (enabledCopy()) {
      cleanupGroups();                       // 行被换掉/清空的，按钮一并收走
      if (empty) { placeAll(true); return; }
      for (var m = 0; m < names.length; m++) ensureGroup(names[m]);
    }
  }

  /* ---------- 观察器 ---------- */

  function watchRoot(root) {
    if (!root || !root.nodeType) return;
    for (var i = 0; i < observedRoots.length; i++) {
      if (observedRoots[i] === root) return;
    }
    try {
      var ob = new MutationObserver(scheduleApply);
      ob.observe(root, { childList: true, subtree: true });
      observers.push(ob);
      observedRoots.push(root);
    } catch (e) { /* 根已移除，轮询会再来 */ }
  }

  function dropObservers() {
    for (var i = 0; i < observers.length; i++) {
      try { observers[i].disconnect(); } catch (e) { /* 已断开 */ }
    }
    observers = [];
    observedRoots = [];
  }

  /** 当帧补涂 + 300ms 尾扫（平台有时下一任务才补齐结构） */
  function scheduleApply() {
    if (!pending) {
      pending = true;
      var raf = window.requestAnimationFrame || function (fn) { return setTimeout(fn, 16); };
      raf(function () { pending = false; applyAll(); });
    }
    if (tailTimer === null) {
      tailTimer = setTimeout(function () {
        tailTimer = null;
        applyAll();
      }, 300);
    }
  }

  function start() {
    if (!isPage()) return;
    watchRoot(document.body);
    // shadow 根在有内容后再挂观察器（微前端晚渲染，空根上挂会漏掉首屏插入）
    var roots = collectRoots();
    for (var i = 0; i < roots.length; i++) {
      if (roots[i] !== document) watchRoot(roots[i]);
    }
    applyAll();
  }

  function stop() {
    dropObservers();
    if (tailTimer !== null) { clearTimeout(tailTimer); tailTimer = null; }
    pending = false;
    restoreAllNames();
    restoreButtons();
  }

  /**
   * 按钮是 absolute + 文档坐标，整页滚动由浏览器原生带走，**这里不必再追**。
   * 留着这两个监听只为两种情况：① 平台在内部滚动容器里滚（此时按钮不跟，必须重算）；
   * ② 缩放 / 窗口尺寸变化。placeGroup 有「位置没变就不写样式」的短路，
   * 所以整页滚动时这条路径几乎零成本（只读 rect，不写样式、不重排）。
   */
  try {
    window.addEventListener('scroll', schedulePlace, true);
    window.addEventListener('resize', schedulePlace);
  } catch (e) { /* 老内核 */ }

  /* ---------- 启停与订阅 ---------- */

  function syncPageAndFlag() {
    var shouldRun = isPage() && (enabledName() || enabledCopy());
    if (shouldRun && !active) { active = true; start(); }
    else if (!shouldRun && active) { active = false; stop(); }
    else if (shouldRun) applyAll();
  }

  dycReadFlags().then(function (f) {
    flags = f;
    prevName = enabledName();
    prevCopy = enabledCopy();
    syncPageAndFlag();
  });

  if (typeof dycWatchFlags === 'function') {
    dycWatchFlags(function (f) {
      flags = f;
      var nowName = enabledName();
      var nowCopy = enabledCopy();

      if (prevName !== null && nowName !== prevName && typeof toast === 'function') {
        toast(nowName ? '已开启' : '已关闭', 'info', { source: '橱窗商品名' });
      }
      if (prevCopy !== null && nowCopy !== prevCopy && typeof toast === 'function') {
        toast(nowCopy ? '已开启' : '已关闭', 'info', { source: '橱窗货号' });
      }
      if (prevName && !nowName) restoreAllNames();
      if (prevCopy && !nowCopy) restoreButtons();
      prevName = nowName;
      prevCopy = nowCopy;
      syncPageAndFlag();
    });
  }
  if (typeof dycWatchPageScope === 'function') {
    dycWatchPageScope(isPage, function () { syncPageAndFlag(); });
  }

  // 2 秒兜底只处理微前端整体重建，路由进出由统一订阅立即完成。
  setInterval(function () {
    var href = '';
    try { href = location.href; } catch (e) { return; }
    if (href !== lastHref) {
      lastHref = href;
      syncPageAndFlag();
    }
    if (active) {
      watchRoot(document.body);
      applyAll();
    }
  }, 2000);

  // 首屏兜底：微前端渲染得晚
  [1200, 3000, 6000].forEach(function (ms) {
    setTimeout(function () {
      if (active) applyAll();
    }, ms);
  });

  window.addEventListener('resize', function () {
    if (enabledName() || enabledCopy()) scheduleApply();
  });
})();
