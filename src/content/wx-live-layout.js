/**
 * 视频号助手中控台 · 中控台布局设置（2026-12-10 用户定稿）
 * ============================================================
 * 【解决什么问题】
 *
 *   视频号助手中控台（channels.weixin.qq.com/platform/live/liveBuild）是
 *   「侧边栏 + 三列」固定结构：左列在线观众/工具、中列核心数据 + 小黄车、
 *   右列送礼记录 + 评论。实测 1707×929 下小黄车只有 670×434（诊断报告
 *   2026-12-10），开播讲品时一屏只能看两行商品，太小。
 *
 *   用户原话：「小黄车的布局太小了，我想做这个页面包括侧边栏在内，有一个
 *   布局开关……菜单栏只显示这个功能开不开，在页面当中右上角有一个这个
 *   功能，可以选择开什么布局。」功能名定为「中控台布局设置」。
 *
 * 【两档预设 + 原生（2026-12-10 用户重定，此前四档全部作废）】
 *
 *   A 原生模式      平台原样，什么都不动（默认，兜底）
 *   B 常规中控台布局  评论区和观众区互换（评论到左手边，观众到右边）、
 *                   侧边栏隐藏、核心数据收起 → 小黄车向上延伸
 *   C 极简模式      和 B 一样互换 + 侧栏隐藏 + 核心数据收起，
 *                   再收掉观众列与送礼记录 → 小黄车向上、向右都占满
 *
 *   换位只改列容器的 order（flex 与 grid 都认），不动 DOM 顺序 ——
 *   平台若按 DOM 顺序做键盘 tab 或内部状态，改 DOM 会把交互拆坏。
 *   选中档位存 dybWxLayout，下次进页面自动回到这一档（记忆）。
 *   记忆是双份的（第十三轮）：页面 localStorage 的 dycWxLayout 供同步快读，
 *   chrome.storage.local 的 dybWxLayout 是真源；写的时候两边一起写。
 *   进页面时三列还没渲出来也没关系：默认档之外会一直等（1.5 秒一拍，最长 3 分钟），
 *   出来就立刻套上上次的档位，不用用户再点一次。
 *
 * 【控件形态（2026-12-11 用户定）：椭圆形滑动开关，无任何下拉】
 *
 *   左上角只有一个 iOS 风格的椭圆滑块：点一下（或左右拖一下）= 一键开/关；
 *   开 = 套用偏好档（dybWxLayoutPref，默认常规），关 = 完全还原原生。
 *   第三轮用户令「直接可以点击切换，不要任何下拉」——档位菜单整体移除，
 *   常规/极简的选择不再占页面交互（偏好档仍由存储记忆）。
 *
 *   侧边栏只有两种形态（2026-12-10 用户定）：原模原样（A）或直接隐藏（B/C）。
 *   原来设想的 64px 图标条已废弃 —— 平台子菜单和标题同在一棵子树里，
 *   压窄会连悬停弹出的子菜单一起挤坏，不如整条隐藏干净。
 *   旧存档里的旧档位（'D' 等）一律按 'A' 处理。
 *
 * 【为什么用「属性标记 + 样式表」，不写内联样式】
 *
 *   平台是 wujie 微前端（实测 5000/6450 个元素在 shadow 内），React 重渲染
 *   会把元素的内联 style 整段抹掉 —— 名称换行那次已经踩过（标记还在、
 *   样式被清，永久失效）。这里改成：
 *     · 只在容器上打 data-dyc-wxl-* 标记；
 *     · 视觉改动全部写在注入的 <style> 里，全部 !important；
 *     · 重渲染后标记丢了 ⇒ 观察器重新定位再打一次，样式表不用动。
 *   好处是「关开关」= 清标记 + 删样式表，天然还原，不需要备份内联样式。
 *
 * 【第一轮真机教训（2026-12-10）：样式表必须注入到**元素所在的样式根**】
 *
 *   第一版把 <style> 塞进 document.head、属性挂在 html 上，结果只有侧边栏
 *   听话，三列纹丝不动 —— 因为三列在 shadow 根里，主文档的样式表根本管不进
 *   影子内部（选择器不跨影子边界）。现在按 el.getRootNode() 分别处理：
 *     · Document   → 选择器 html[preset] …   属性挂 documentElement；
 *     · ShadowRoot → 选择器 :host([preset]) … 属性挂 shadowRoot.host。
 *   外加第二层保险：落盘后量中列宽度与行容器高度，不合规就整档回滚。
 *
 * 【第八轮定稿（2026-12-11 用户令）：删掉「失败回撤」，行高必须锁成 px】
 *
 *   用户原话「布局失败的回撤删掉吧」——以前落盘后 400ms 一量不合规就整档
 *   回滚到原生，用户看到的是「切了又自己弹回去」，等于从来没生效过。
 *   现在**一回滚都不做**：认列成功就保持应用，复查只记轨迹（ok / fail）进诊断。
 *
 *   但回撤删了，长条就必须从根上修掉。三次真机（r30 16561 / r31 16561 /
 *   r32 17109）同一个数：车列表自然高 16440px 把行容器撑开。原因不是车链
 *   封顶写错，而是**行容器高度是 auto**——行不 flex 就由内容撑，行了 flex
 *   但高度 auto 时，子项 max-height:100%、车外框 flex:1 1 0% 全都「没有
 *   百分比可算」，一律退化成内容高。所以落盘前先把原生行高量下来，钉成
 *   px 落进样式表：行有确定高 ⇒ 中列 stretch 到 725 ⇒ 车外框只分剩余高
 *   ⇒ 列表在自己的滚动视口里滚，行高永远爆不了。窗口缩放按视口重算一次。
 *
 *   仍保留的两道闸（都在落盘之前，不会造成「切了又弹回」）：
 *     ① findColumns 三道硬闸：行宽 ≥ 视口 60%、三块真横排、中列 ≥ 视口 15%；
 *     ② ensureLayout 落盘前再量一次中列，<200px 即当「没认出」，本次不动。
 *
 * 【怎么找三列 —— 几何判据，不写死列宽类名】
 *
 *   平台类名带构建哈希、会改版（踩坑记录第 4 条：不依赖具体 class）。
 *   所以只认两件稳定事实：
 *     ① 小黄车卡片有 `live-ec` 语义类名（报告实测 `.live-ec__card`）；
 *     ② 它上面某一层祖先的父节点，恰好有三个左右并排、等高的大块。
 *   从卡片向上最多爬 8 层，找到第一处「父节点 ≥3 个横向大块」即为列行，
 *   含小黄车的那块是中列，最左/最右分别是左右列。
 *   找不到就**保持原样**并进诊断轨迹，绝不乱改页面。
 *
 * 【侧边栏】
 *
 *   认 `#menuBar`（报告实测 `ul#menuBar`，272×657），向上找到
 *   `.finder-ui-desktop-menu__wrp` 包裹层，B/C 整条 display:none。
 *   不缩宽、不逐条藏 —— 用户只要「原样」和「隐藏」两种，压窄会把悬停
 *   子菜单挤坏（子菜单和文字同在一棵子树里）。
 *
 * 【边界（如实记录）】
 *
 *   1. 平台若把列宽写成高频重写的内联样式，属性标记会被一起换掉 ——
 *      观察器 300ms 防抖后补标记；极端抖动会表现为偶尔回弹一次。
 *   2. 侧边栏被整条隐藏后，平台若有依赖它的悬浮层定位可能偏一点；
 *      一切换到 A 就完全复原（样式表整张摘掉）。
 *   3. 小黄车虚拟滚动按可视高度渲染，拉高后同时渲染的商品变多，
 *      长列表滚动性能需真机复核。
 *   4. 只在 /platform/live/liveBuild 生效；直播商品管理、回放等页不出现。
 *
 * 【持久化】
 *
 *   开关在 dybFeatures.wxLiveLayout（弹窗里只管开/关）；
 *   选中的预设单独存 dybWxLayout（A/B/C），本功能自己的界面里改。
 * ============================================================
 */

(function dycWxLiveLayout() {
  'use strict';

  // 防重复注入（SPA 路由回切时 content script 不会重跑，但保险）
  if (window.__DYC_WX_LAYOUT__) return;
  window.__DYC_WX_LAYOUT__ = true;

  // flags.js / dialog.js 未就位就静默退出，绝不半途乱猜结构
  if (typeof dycReadFlags !== 'function') return;

  var FLAG = 'wxLiveLayout';
  var STORE_KEY = 'dybWxLayout';        // 'A'=原生 / 'B'/'C'=接管中(当前档)
  var PAGE_RE = /^\/platform\/live\/liveBuild(?:\/|[?#]|$)/;

  var A_PRESET = 'data-dyc-wxl-preset';
  var A_COL = 'data-dyc-wxl-col';
  var A_ROLE = 'data-dyc-wxl-role';
  var A_SIDE = 'data-dyc-wxl-side';
  /* 行容器的**身份标记**（第十轮）与**强转 flex 标记**（第七轮恢复）必须分开：
   *   A_ROW     = 「这就是行容器」，认列成功即打，不管它原来是什么 display ——
   *               行高锁 px / flex-wrap / align-items / 裁溢出全挂在它身上；
   *   A_ROWFLEX = 「它原来不是 flex，要我们强转」，只有 computed display 不是
   *               flex 时才打。
   * r34 的教训：两件事共用一个标记，而真机行容器本来就是 `display:flex`
   * （诊断 r34 复查现场：行 1379×17109、flex 1/1/0%、maxH none）——
   * 于是标记被摘掉，带 height:725px 的那条规则连匹配都没匹配上，行高锁形同虚设，
   * 页面照样被撑到 17109px，两侧列只剩二百多高、搬过去的评论/观众塌成 0 高。 */
  var A_ROW = 'data-dyc-wxl-row';
  var A_ROWFLEX = 'data-dyc-wxl-rowflex';
  var STYLE_ID = 'dyb-wxl-style';
  var HOST_ID = 'dyb-wxl-switch';

  var LABEL = { A: '原生模式', B: '常规中控台布局', C: '极简模式' };
  var SHORT = { A: '原生', B: '常规', C: '极简' };   // 分段滑块上的三档短名

  var flags = null;
  var preset = 'A';
  var active = false;          // 已接管（有样式表 / 控件）
  var wasOn = null;            // 开关上一拍，用于「只在真切换时报一声」
  var cartDoc = null;          // 小黄车所在文档（document / iframe doc）
  var styleRefs = [];          // [{root, el}] 每个样式根一张样式表
  var row = null, colLeft = null, colMid = null, colRight = null;
  var cartEl = null, cartWrap = null, chainEls = [], coreEl = null, giftEl = null, sideEl = null;
  var audienceEl = null, commentEl = null;      // 要互换位置的两张卡
  var audienceHome = null, commentHome = null; // 它们的老家，用于还原
  var host = null, shadow = null, wrapEl = null, segEl = null, pillEl = null;
  /* 滑块（2026-12-13 用户：三档各有底色，滑动时形变、相互带动）：
   *   pillLast 记上一次落位，用来判断「真换档才表演」以及拉伸方向/幅度；
   *   pillResize 是窗口尺寸变化时重量的句柄，拆控件时一并摘掉。 */
  var pillLast = null, pillResize = null;
  var PILL_BG = { A: '#6f7887', B: '#e8442e', C: '#2b2f38' };  // 原生·灰 / 常规·红 / 极简·墨
  var obs = null, churnTimer = 0, routeTimer = 0, lastHref = '';
  var lastNote = '';
  var lastGate = '';           // findColumns 最近一次「为什么不认」，进诊断报告
  var lastTrace = [];          // findColumns 的逐层爬楼记录（多少合格块/为什么否）
  var midBase = 0;             // 原生态中列宽度，用来判断「到底有没有变宽」
  var widthTimer = 0;
  /* 第八轮（2026-12-11「回撤删掉」）：行高必须锁成 px，否则整条高度链没有
   * 百分比可算 —— 车列表 16440px 的自然高直接把行容器撑到 17109px。
   *   rowH / rowVPad：原生行高，以及「行高 − 视口高」的差；缩放时按视口重算；
   *   colLeftW / colRightW：左右列原生宽，强转 flex 后钉住不动，宽度只给中列；
   *   lastProbe：复查那一拍的样式现场，现在不回滚了，全靠它进诊断。 */
  var rowH = 0, rowVPad = 0, colLeftW = 0, colRightW = 0;
  var lastProbe = null;

  /* ---------- 存储 ---------- */

  /* 第十三轮（2026-12-11 用户：「上次保存的布局，刷新进去不会自动应用」）：
   * 档位改成**双写双读**——
   *   ① 页面 localStorage（本机记忆）：同步、进页面立刻读得到，不排队等异步；
   *   ② chrome.storage.local（扩展存储）：跨标签页/跨浏览器会话的真源。
   * 读：本机记忆优先（有就立刻用），没有才去扩展存储捞（捞到顺手补一份本机记忆）；
   * 写：两边一起写，谁的失败都不影响这次生效。
   * 现场留证：storeSrc 记这拍档位是从哪儿读回来的，storeEcho（写完回读）与
   * storeErr 一起进诊断报告 —— 下次报告直接能看出「没写进去」还是「没读出来」。 */
  var LS_KEY = 'dycWxLayout';
  var storeSrc = '';           // 'page' 本机记忆 / 'chrome' 扩展存储 / 'none' 都没有
  var storeEcho = '';          // 写完从扩展存储回读到的值（核对写入是否落地）
  var storeErr = '';           // 写入/读取时抛的错

  function lsGet() {
    try {
      var v = window.localStorage.getItem(LS_KEY);
      return LABEL[v] ? v : '';
    } catch (e) { return ''; }
  }

  function lsSet(v) {
    try { window.localStorage.setItem(LS_KEY, v); } catch (e) { /* 页面禁写就算了 */ }
  }

  function readPreset(cb) {
    var page = lsGet();
    if (page) { storeSrc = 'page'; cb(page); return; }
    try {
      chrome.storage.local.get(STORE_KEY, function (r) {
        var v = (r && r[STORE_KEY]) || 'A';
        v = LABEL[v] ? v : 'A';
        storeSrc = 'chrome';
        if (v !== 'A') lsSet(v);       // 扩展存储里捞回来的，补一份本机记忆
        cb(v);
      });
    } catch (e) { storeSrc = 'none'; storeErr = '读抛错:' + String((e && e.message) || e); cb('A'); }
  }

  function writePreset(v) {
    lsSet(v);
    try {
      var o = {};
      o[STORE_KEY] = v;
      chrome.storage.local.set(o, function () {
        try {
          var err = chrome.runtime && chrome.runtime.lastError;
          if (err) { storeErr = '写入失败:' + (err.message || err); return; }
        } catch (e) { /* 取 lastError 失败不影响下面回读 */ }
        try {
          chrome.storage.local.get(STORE_KEY, function (r2) {
            storeEcho = (r2 && r2[STORE_KEY]) || '空';
          });
        } catch (e) { storeErr = '回读抛错:' + String((e && e.message) || e); }
      });
    } catch (e) { storeErr = '写入抛错:' + String((e && e.message) || e); }
  }

  /* ---------- 小工具 ---------- */

  function isPage() {
    try { return PAGE_RE.test(location.pathname); } catch (e) { return false; }
  }

  function rectOf(el) {
    try { return el.getBoundingClientRect(); } catch (e) { return null; }
  }

  function isExtNode(el) {
    if (!el || !el.getAttribute) return false;
    if (el.id && el.id.indexOf('dyb-') === 0) return true;
    return false;
  }

  function note(detail, result) {
    var k = detail + '|' + (result || '');
    if (k === lastNote) return;      // 同一条不重复刷屏
    lastNote = k;
    try {
      if (window.__dycDiag && window.__dycDiag.note) {
        window.__dycDiag.note('中控台布局', detail, result || '');
      }
    } catch (e) { /* 记轨迹失败不影响主流程 */ }
  }

  /* 提示口径（2026-12-11 用户定）：「消息盒子不做切换布局的记录，但是提示仍然会有」，
   * 且「颜色统一一下，不要有些灰色有些绿色」——
   *   · keepHistory:false ⇒ 只弹几秒，不进消息盒子（原先前三次 success 会自动进盒子）；
   *   · 类型统一 'success'（绿），切原生/切常规/切极简/开关一律同一个颜色，
   *     不再 info（灰）与 success（绿）混着来。 */
  function say(text) {
    try {
      if (typeof toast === 'function') {
        toast(text, 'success', { source: '中控台布局', keepHistory: false });
      }
    } catch (e) { /* 没有 toast 层就静默 */ }
  }

  /* ---------- 穿透 shadow / iframe ---------- */

  function iframeDocOf(el) {
    try {
      var d = el.contentDocument;
      return d && d.documentElement ? d : null;
    } catch (e) { return null; }
  }

  function collectRoots() {
    var roots = [];
    var queue = [{ root: document, depth: 0 }];
    var budget = 15000;

    while (queue.length > 0 && budget > 0) {
      var item = queue.shift();
      if (!item || !item.root) continue;
      roots.push(item.root);
      if (item.depth >= 5) continue;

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
    return roots;
  }

  /* ---------- 定位 ---------- */

  /** 找小黄车卡片：语义类名优先，退回列表容器 */
  function findCart() {
    var roots = collectRoots();
    var i, list, j, el, r;

    for (i = 0; i < roots.length; i++) {
      try { list = roots[i].querySelectorAll('.live-ec__card'); } catch (e) { continue; }
      for (j = 0; j < list.length; j++) {
        el = list[j];
        r = rectOf(el);
        if (r && r.width > 200 && r.height > 120) {
          return { el: el, doc: el.ownerDocument };
        }
      }
    }
    // 逃生口：类名改版时认列表容器
    for (i = 0; i < roots.length; i++) {
      try { list = roots[i].querySelectorAll('.commodity-list-wrap'); } catch (e) { continue; }
      for (j = 0; j < list.length; j++) {
        el = list[j];
        r = rectOf(el);
        if (r && r.width > 200) return { el: el, doc: el.ownerDocument };
      }
    }
    return null;
  }

  /** 三块是不是真的横着排：左边界严格递增、相邻不重叠（容 6px 误差） */
  function horizontal(rects) {
    for (var i = 1; i < rects.length; i++) {
      if (rects[i].left < rects[i - 1].left + 6) return false;
      if (rects[i].left < rects[i - 1].right - 6) return false;
    }
    return true;
  }

  /** 爬楼记录里用的一行式节点描述：div#id.类名 123×456 */
  function nodeDesc(el) {
    if (!el) return '(无)';
    var cls = (el.className && String(el.className)) || '';
    cls = cls.split(/\s+/).filter(Boolean).slice(0, 2).join('.');
    var r = rectOf(el) || { width: 0, height: 0 };
    var s = String(el.tagName || '').toLowerCase() + (el.id ? '#' + el.id : '') + (cls ? '.' + cls : '');
    return s.slice(0, 44) + ' ' + Math.round(r.width) + '×' + Math.round(r.height);
  }

  /**
   * 从小黄车向上爬，找到「父节点有一排左右并排大块」的那一层。
   *
   * 2026-12-11 第一轮硬闸（真机报告：中列量出来只有 2px）：
   *   只按「孩子 ≥120×200」筛会凑出假三块，认错再改样式整页就压成长条。
   *   所以行容器 ≥ 视口 60%、大块真横排、含车的块 ≥ max(200, 视口 15%)，
   *   加上 ensureLayout 落盘前量宽、verifyLayout 落盘后复查 —— 这几道闸不变。
   *
   * 2026-12-11 第二轮（真机 r27 报告：gate 一直是默认句，说明一层都没过筛）：
   *   · 爬楼 8 层不够 —— 小黄车卡到列行之间隔着 live-ec__body / on-live-list-root
   *     / draggable-table-container 一长串包裹层 → 放宽到 12 层；
   *   · 合格大块 3..5 太严 —— 行里混着弹层/抽屉一多整层就被否 → 放宽到 3..6；
   *   · 「小黄车必须严格居中」也不对 —— 它在哪一列，哪列就是「中列」（吃宽度的列），
   *     左右列取它两侧的邻居，有一侧就行；两端都没有邻居才不认；
   *   · 每爬一层记一笔（多少合格块、为什么否），进诊断报告「爬楼记录」，
   *     下次再不行就不用猜是卡在哪层。
   * @returns {{row:Element, left:Element, mid:Element, right:Element}|null} left/right 可为 null
   */
  function findColumns(cart) {
    var vw = window.innerWidth || 1200;
    var el = cart;
    lastGate = '小黄车向上 12 层没有一排并列大块';
    lastTrace = [];
    for (var hop = 0; hop < 12 && el && el.parentElement; hop++) {
      var p = el.parentElement;
      var rec = { hop: hop, node: nodeDesc(p), kids: 0, note: '' };
      var kids = [];
      var rects = [];
      var i, k, r;
      for (i = 0; i < p.children.length; i++) {
        k = p.children[i];
        if (isExtNode(k)) continue;
        r = rectOf(k);
        if (!r || r.width < 120 || r.height < 200) continue;
        kids.push(k);
        rects.push(r);
      }
      rec.kids = kids.length;

      if (kids.length >= 3 && kids.length <= 6) {
        var tops = [];
        for (i = 0; i < kids.length; i++) tops.push(Math.round(rects[i].top));
        var pr = rectOf(p);
        var topGap = Math.max.apply(null, tops) - Math.min.apply(null, tops);
        if (topGap >= 60) {
          rec.note = '上边差 ' + topGap + 'px，不在同一行';
          lastGate = '三个大块上边差 ' + topGap + 'px（不在同一行，像纵向堆叠）';
          lastTrace.push(rec);
          el = p;
          continue;
        }
        if (!pr || pr.width < vw * 0.6) {
          rec.note = '行只有 ' + Math.round(pr ? pr.width : 0) + 'px 宽（<视口 60%）';
          lastGate = rec.note;
          lastTrace.push(rec);
          el = p;
          continue;
        }
        if (!horizontal(rects)) {
          rec.note = '大块左边界乱序/互相重叠';
          lastGate = '三个大块不是横排（左边界没递增/互相重叠）';
          lastTrace.push(rec);
          el = p;
          continue;
        }
        var idx = -1;
        for (i = 0; i < kids.length; i++) {
          if (kids[i] === el || (kids[i].contains && kids[i].contains(cart))) idx = i;
        }
        if (idx < 0) {
          rec.note = '这一排里没有含小黄车的块';
          lastGate = rec.note;
          lastTrace.push(rec);
          el = p;
          continue;
        }
        var minMid = Math.max(200, vw * 0.15);
        if (rects[idx].width < minMid) {
          rec.note = '含车的块只有 ' + Math.round(rects[idx].width) + 'px（<' + Math.round(minMid) + '）';
          lastGate = rec.note;
          lastTrace.push(rec);
          el = p;
          continue;
        }
        rec.note = '命中（含车的块排第 ' + (idx + 1) + '/' + kids.length + '）';
        lastTrace.push(rec);
        /* 命中了就别让 gate 停在「没有一排并列大块」——诊断报告里
         * gate 与爬楼记录会自相矛盾（r28 报告就是这个样子）。 */
        lastGate = '认列成功（L' + hop + ' 命中，含车的块排第 ' + (idx + 1) + '/' + kids.length + '）';
        return {
          row: p,
          mid: kids[idx],
          left: idx > 0 ? kids[0] : null,
          right: idx < kids.length - 1 ? kids[kids.length - 1] : null
        };
      }
      rec.note = '合格大块只有 ' + kids.length + ' 个（要 3~6）';
      lastTrace.push(rec);
      el = p;
    }
    return null;
  }

  /**
   * 在某一列里按标题文字找卡片外壳：从文字节点向上爬到「该列的直接子节点」。
   * @param {Element} col
   * @param {string} text 标题文字（核心数据 / 送礼记录）
   * @param {Element} [avoid] 命中包含它的容器时放弃（防止把整列当成卡片）
   */
  function cardInColumn(col, text, avoid) {
    if (!col) return null;
    var walker;
    try {
      walker = col.ownerDocument.createTreeWalker(col, NodeFilter.SHOW_TEXT, null);
    } catch (e) { return null; }

    var n;
    while ((n = walker.nextNode())) {
      var t = String(n.nodeValue || '').trim();
      if (!t || t.length > 8 || t.indexOf(text) < 0) continue;
      var el = n.parentElement;
      var guard = 0;
      while (el && el.parentElement !== col && guard < 10) { el = el.parentElement; guard++; }
      if (!el || el.parentElement !== col) continue;
      if (avoid && el.contains && el.contains(avoid)) continue;
      return el;
    }
    return null;
  }

  /** 找左侧菜单栏包裹层 */
  function findSidebar(roots) {
    for (var i = 0; i < roots.length; i++) {
      var menu = null;
      try { menu = roots[i].querySelector('#menuBar'); } catch (e) { continue; }
      if (!menu) continue;

      var el = menu;
      for (var hop = 0; hop < 6 && el; hop++) {
        var cls = (el.className && String(el.className)) || '';
        if (cls.indexOf('finder-ui-desktop-menu__wrp') >= 0) return el;
        el = el.parentElement;
      }
      // 退路：向上找到占据大半个视口高的那一层
      el = menu;
      var vh = window.innerHeight || 900;
      for (var h2 = 0; h2 < 6 && el; h2++) {
        var r = rectOf(el);
        if (r && r.height >= vh * 0.7 && r.width >= 120) return el;
        el = el.parentElement;
      }
    }
    return null;
  }

  /* ---------- 样式（按「样式根」分别注入） ---------- */

  /* 2026-12-10 真机第一轮：标记全打上了、宽度一点没动，侧边栏却听话 ——
   * 原因是平台是 wujie 微前端，中控台三列在 **shadow 根**里，主文档注入的
   * <style> 管不到影子内部（选择器不跨影子边界），侧边栏在主文档所以正常。
   *
   * 现在按 el.getRootNode() 给每个标记元素找自己的样式根，各注入一张：
   *   · Document   → 选择器 html[preset] …    属性挂在 documentElement
   *   · ShadowRoot → 选择器 :host([preset]) … 属性挂在 shadowRoot.host
   * 侧栏与三列不在同一个根里也各管各的，互不牵连。
   *
   * 2026-12-11：删掉「给行容器强塞 flex」那层兜底 —— 见文件头「第二轮教训」。
   * 这里只写预设范围内的规则，认不出列时整张样式表等于无事发生。 */

  function scopeOf(el) {
    if (!el) return null;
    var root = null;
    try { root = el.getRootNode ? el.getRootNode() : null; } catch (e) { root = null; }
    if (!root) root = el.ownerDocument || null;
    if (!root) return null;
    if (root.host || root.nodeType === 9) return root;   // ShadowRoot / Document
    return el.ownerDocument || null;
  }

  function anchorOf(root) {
    if (!root) return null;
    return root.host || root.documentElement || null;
  }

  function cssFor(root) {
    var inShadow = !!(root && root.host);
    function P(v) {
      var q = '[' + A_PRESET + (v ? '="' + v + '"' : '') + ']';
      return inShadow ? ':host(' + q + ')' : 'html' + q;
    }
    var left = '[' + A_COL + '="left"]';
    var mid = '[' + A_COL + '="mid"]';
    var right = '[' + A_COL + '="right"]';
    /* 车高度链的三类标记 + 卡内三层；PROT = 链上容器的「非链子元素」（面板头部等） */
    var W = '[' + A_ROLE + '="cartwrap"]';
    var H = '[' + A_ROLE + '="chain"]';
    var C = '[' + A_ROLE + '="cart"]';
    var NOTM = ':not(' + H + '):not(' + C + '):not(.live-ec__body):not(.on-live-list-root)' +
      ':not(.commodity-list-wrap):not(.table-body-wrap)';
    var PROT = [
      W + ' > *' + NOTM, H + ' > *' + NOTM, C + ' > *' + NOTM,
      C + ' .live-ec__body > *' + NOTM, C + ' .on-live-list-root > *' + NOTM,
      C + ' .commodity-list-wrap > *' + NOTM
    ];
    function both(sel, decl) {
      return P('B') + ' ' + sel + ',' + P('C') + ' ' + sel + '{' + decl + '}';
    }
    return [
      /* ── 0. 行容器：**行高锁成 px**（第八轮定因，第十轮修「锁没上身」）──
       * 真机行容器高度是 auto：只强转不锁高 ⇒ 行高由最高那列的内容决定，
       * 车列表自然高 16440px 直接把行撑到 17109px（r30/r31/r32/r34 都是这个量级）。
       * 所以落盘前先把原生行高量成 rowH，这里钉成 px。
       *
       * 第十轮：这一条挂在**身份标记** A_ROW 上，认列成功就打，不再和「要不要强转
       * display:flex」共用一个标记 —— 真机行容器本来就是 flex，共用会导致标记被摘、
       * 整条规则不匹配，r34 真机行仍然是 1379×17109（复查现场原话）。
       * flex-wrap / align-items / 裁溢出对已经是 flex 的行没有副作用；行是 grid 时
       * 前两条被忽略，高度锁与裁溢出照样生效。窗口缩放由 repinRowHeight() 重钉。 */
      '[' + A_ROW + '="1"]' +
        '{flex-wrap:nowrap!important;align-items:stretch!important;' +
        (rowH >= 240 ? 'height:' + rowH + 'px!important;max-height:' + rowH + 'px!important;' : '') +
        'overflow:hidden!important}',

      /* ── 0b. 行容器原来不是 flex 时才强转（第七轮恢复的旧版成功关键）──
       * 真机是 flex 就不打这个标记，一个 display 都不改。 */
      '[' + A_ROWFLEX + '="1"]{display:flex!important}',

      /* ── 1. 中列吃宽度（B/C 共用）──
       * 第三轮真机教训（2026-12-11 r28 报告）：旧写法 flex:1 1 0% + min-width:0
       * 会把中列的 flex-basis 归零、还允许它收缩到 0 —— 评论卡（nowrap 截断
       * 标题，内在宽度极大）一搬进左列，行容器总需求超宽，中列第一个被压成
       * 2px，连续三次全塌。
       * 现在只加 grow、不动 basis：平台给中列的宽度（681px）原样保留，
       * min-width:200 硬托底，永不归零；宽度增量（侧栏一藏）全落在这里。 */
      P('B') + ' ' + mid + ',' + P('C') + ' ' + mid +
        '{flex-grow:1!important;max-width:none!important;min-width:200px!important}',

      /* ── 1b. 左右列按原生宽钉住（第八轮）──
       * 强转 flex 后 flex-basis:auto 等于「内容宽」，评论卡一搬进左列就会把行
       * 撑宽、把中列挤窄。左右列钉原生 px 且 shrink 0，宽度只让中列吃。
       *
       * **min-width:0 是「对调就坏」的真正开关**（第九轮真机口径）：
       * 不写它时 flex 项的最小宽按 min-width:auto = 内容最小宽算，而评论卡标题
       * 是 nowrap，内在宽动辄上千 —— 左列直接被顶到上千 px，max-width 也压不住
       * （规范里 min 赢 max），行溢出 → 中列被挤扁。不对调时左列里只有观众卡，
       * 内容最小宽小，所以「不动就对、一动就坏」。这一条写上去，列宽才真的钉死。 */
      (colLeftW >= 120 ? P('B') + ' ' + left + ',' + P('C') + ' ' + left +
        '{flex:0 0 ' + colLeftW + 'px!important;width:' + colLeftW + 'px!important;' +
        'max-width:' + colLeftW + 'px!important;min-width:0!important}' : ''),
      (colRightW >= 120 ? P('B') + ' ' + right + ',' + P('C') + ' ' + right +
        '{flex:0 0 ' + colRightW + 'px!important;width:' + colRightW + 'px!important;' +
        'max-width:' + colRightW + 'px!important;min-width:0!important}' : ''),

      /* ── 1c. 列里搬过去的卡同样不许按内容撑宽（第九轮）──
       * 评论卡搬进左列后，它自己也是「能缩到列宽」才安全：min-width:0 让它按
       * 340px 重排、max-width:100% 兜住极端情况，再靠列上的裁切收边。
       * 只约束直接子卡，不碰卡内布局（卡里怎么排是平台自己的事）。 */
      P('B') + ' ' + left + ' > *,' + P('C') + ' ' + left + ' > *,' +
      P('B') + ' ' + right + ' > *,' + P('C') + ' ' + right + ' > *' +
        '{min-width:0!important;max-width:100%!important}',

      /* ── 2. 中列改竖向流 + 小黄车吃掉腾出来的高度 ──────────────
       * 「小黄车向上延伸」不是靠负 margin，而是核心数据一撤，
       * 中列腾出的高度让车自己长上去：中列竖排、车外框吃剩余。
       * min-height:0 让这一列能缩到行高，而不是被内容顶开。
       *
       * 第十一轮（r35 真机）：这里原来写 `height:100%`，真机算不出来 ——
       * 复查现场里行 725px、中列却是 17108.7px，说明百分比在列上退化成 auto
       * （列按内容高算），车列表照样把中列拉到一万七。行高我们本来就有 px，
       * 直接钉到列上，不再依赖百分比解析。 */
      P('B') + ' ' + mid + ',' + P('C') + ' ' + mid +
        '{display:flex!important;flex-direction:column!important;min-height:0!important;' +
        (rowH >= 240 ? 'height:' + rowH + 'px!important;max-height:' + rowH + 'px!important;' :
          'height:100%!important;') +
        'overflow:hidden!important}',

      /* ── 2c. 左右列高度也钉成 px（第十一轮，同第 2 条的理由）──
       * r35 真机复查现场：左列 258px、右列 309px，而它们的父级行是 725px ——
       * `height:100%` 在这两列上同样退化成 auto，列按内容算，卡就分不到高度
       * （评论 / 观众塌成 0 高＝用户说的「缺模块」）。直接钉行高 px 最稳。 */
      P('B') + ' ' + left + ',' + P('C') + ' ' + left + ',' +
      P('B') + ' ' + right + ',' + P('C') + ' ' + right +
        '{min-height:0!important;' +
        (rowH >= 240 ? 'height:' + rowH + 'px!important;max-height:' + rowH + 'px!important}' :
          'height:100%!important}'),

      /* ── 2b. 车高度链（r32 真机教训后重写；高链的前提是「行高已锁 px」）──
       * 旧写法给车卡每一层「max-height:100% 封顶」：封顶只管列表自己，管不住
       * 同一纵向弹性容器里的**兄弟**——车列表内容高一万六千多像素，按比例收缩时
       * 把面板头部（添加商品 / 设置 / 粘贴加车）压到接近 0 高度，整排按钮消失。
       * 现在改成一条定高链，规则只有三条：
       *   ① 链上容器（cartwrap / chain / 车卡 / 卡内三层）全部 = 纵向弹性 + 吃剩余高；
       *   ② 链上容器的**非链子元素**（面板头部、分类栏等）不参与收缩，保持原高；
       *   ③ 只有商品列表自己（table-body-wrap）吃剩余高并自己滚动。
       * 第八轮补的前提：这条链要真的「只分剩余高」，行容器必须是确定高（见第 0 条）——
       * 行高 auto 时 flex:1 1 0% 无剩余可分，照样退化成内容高 16440px。 */
      both(W + ',' + H + ',' + C + ',' +
        C + ' .live-ec__body,' + C + ' .on-live-list-root,' + C + ' .commodity-list-wrap',
        'display:flex!important;flex-direction:column!important;flex:1 1 0%!important;' +
        'height:auto!important;min-height:0!important;max-height:none!important;overflow:hidden!important'),
      both(PROT.join(','), 'flex:0 0 auto!important;min-height:auto!important'),
      both(C + ' .table-body-wrap',
        'flex:1 1 0%!important;height:auto!important;min-height:0!important;' +
        'max-height:none!important;overflow-y:auto!important'),


      /* ── 3. 核心数据：B/C 都收起（收起后车才有高度）── */
      P('B') + ' [' + A_ROLE + '="core"],' + P('C') + ' [' + A_ROLE + '="core"]{display:none!important}',

      /* ── 3b. 送礼记录：B/C 也收起（2026-12-11 用户：「常规模式送礼没有屏蔽掉」）──
       * 收起核心数据之后，常规档右列只剩「送礼 650 + 观众 59」——送礼占满整列，
       * 在线观众被挤成一条缝。送礼记录在直播中控里用处最小（中控台右侧，
       * 数据看板另有送礼统计），收掉它，右列整条让给在线观众。
       * 极简档本来就整列撤掉，这条对它无影响。 */
      P('B') + ' [' + A_ROLE + '="gift"],' + P('C') + ' [' + A_ROLE + '="gift"]{display:none!important}',

      /* ── 4. 极简：右列整个撤掉 ────────────────────────────────
       * 观众卡已经搬到右列、送礼记录也在右列，极简两样都不要；
       * 整列一撤，中列右边再无遮挡，小黄车往右铺满。 */
      P('C') + ' ' + right + '{display:none!important}',

      /* ── 5. 侧边栏（2026-12-10 用户定：只有「原模原样」和「直接隐藏」
       * 两种形态，不做 64px 图标条 —— 图标条会连悬停子菜单一起挤坏）── */
      P('B') + ' [' + A_SIDE + '],' + P('C') + ' [' + A_SIDE + ']' +
        '{display:none!important}'
    ].join('\n');
  }

  function ensureStyle(root) {
    if (!root) return;
    for (var i = 0; i < styleRefs.length; i++) {
      if (styleRefs[i].root === root && styleRefs[i].el && styleRefs[i].el.isConnected) return;
    }
    var el = null;
    try {
      if (root.host) {
        el = (root.ownerDocument || document).createElement('style');
        root.appendChild(el);
      } else {
        var head = root.head || root.documentElement;
        if (!head) return;
        el = root.createElement('style');
        head.appendChild(el);
      }
    } catch (e) { return; }
    el.id = STYLE_ID + (root.host ? '-shadow' : '');
    el.textContent = cssFor(root);
    styleRefs.push({ root: root, el: el });

    // 观察器已经开了的话，新出现的影子根也要盯上（后建/后补的都要管）
    if (obs && root.host) {
      try { obs.observe(root, { childList: true, subtree: true }); } catch (e) { /* ignore */ }
    }
  }

  /** 所有已注入样式根的锚点（Document→html，ShadowRoot→host），属性挂这上面 */
  function presetAnchors() {
    var out = [];
    styleRefs.forEach(function (s) {
      var a = anchorOf(s.root);
      if (a && out.indexOf(a) < 0) out.push(a);
    });
    return out;
  }

  function setPresetAttr(v) {
    presetAnchors().forEach(function (a) {
      try {
        if (v) a.setAttribute(A_PRESET, v);
        else a.removeAttribute(A_PRESET);
      } catch (e) { /* 节点已销毁 */ }
    });
  }

  function dropStyles() {
    styleRefs.forEach(function (s) {
      try { if (s.el && s.el.parentNode) s.el.parentNode.removeChild(s.el); } catch (e) { /* 已随重建消失 */ }
    });
    styleRefs = [];
  }

  /* ---------- 打标记 / 清标记 ---------- */

  function clearMarks() {
    // 互换过的两张卡先放回原位，再摘标记 —— 顺序反了会找不到老家
    unswapCards();
    var all = [row, colLeft, colMid, colRight, coreEl, giftEl, sideEl, cartEl, cartWrap]
      .concat(chainEls);
    all.forEach(function (el) {
      if (!el || !el.removeAttribute) return;
      try {
        el.removeAttribute(A_COL);
        el.removeAttribute(A_ROLE);
        el.removeAttribute(A_SIDE);
        el.removeAttribute(A_ROW);
        el.removeAttribute(A_ROWFLEX);
      } catch (e) { /* 节点已销毁 */ }
    });
    setPresetAttr(null);
    row = colLeft = colMid = colRight = coreEl = giftEl = sideEl = null;
    cartEl = null;
    cartWrap = null;
    chainEls = [];
    audienceEl = null;
    commentEl = null;
  }

  /** 给所有标记元素所在的样式根各备一张样式表（跨 document / shadow 都覆盖） */
  function ensureStylesForMarks() {
    [row, colLeft, colMid, colRight, coreEl, giftEl, sideEl, cartEl, cartWrap, audienceEl, commentEl]
      .concat(chainEls).forEach(function (el) {
      if (el) ensureStyle(scopeOf(el));
    });
  }

  /**
   * 量「原生几何」并存成钉死的值（2026-12-11 第八轮）。
   * 必须在**我们的样式还没上身**时调（ensureLayout / 从 A 切 B·C 的第一拍）：
   *   ① 行高：钉成 px 才有确定高，整条高度链的百分比才成立（否则车列表
   *      16440px 把行撑到 17109px）；rowVPad 记「行高 − 视口高」，缩放时重算；
   *   ② 左右列宽：强转 flex 后按原生 px 钉住，宽度增量只给中列。
   * 量不到（重渲染中是 0）就保持旧值，不把 0 写进去。
   */
  function pinNativeGeometry() {
    if (!row) return;
    var rr = rectOf(row);
    if (rr && rr.height >= 240) {
      rowH = Math.round(rr.height);
      rowVPad = rowH - (window.innerHeight || 0);
    }
    if (colLeft) {
      var rl = rectOf(colLeft);
      if (rl && rl.width >= 120) colLeftW = Math.round(rl.width);
    }
    if (colRight) {
      var rt = rectOf(colRight);
      if (rt && rt.width >= 120) colRightW = Math.round(rt.width);
    }
  }

  /** 定位 + 打标记；成功返回 true */
  function ensureLayout() {
    var found = findCart();
    if (!found) {
      note('未找到小黄车卡片（live-ec__card / commodity-list-wrap）', 'restore');
      return false;
    }
    cartEl = found.el;
    cartDoc = found.doc;

    var cols = findColumns(cartEl);
    if (!cols) {
      note('没认出列行结构（' + (lastGate || '小黄车向上 12 层没有一排并列大块') + '）', 'restore');
      return false;
    }

    row = cols.row; colLeft = cols.left; colMid = cols.mid; colRight = cols.right;
    pinNativeGeometry();   // 此刻还没打标记 / 没上样式，量到的是平台原样
    /* 身份标记无条件打（第十轮）：行高锁 px 挂在它身上。真机行容器本来就是
     * display:flex，若只在「不是 flex」时打标记，行高锁永远匹配不上。 */
    row.setAttribute(A_ROW, '1');

    /* left/right 可为 null（小黄车顶到边时它那一侧没有邻居列）—— 有才打标 */
    if (colLeft) colLeft.setAttribute(A_COL, 'left');
    colMid.setAttribute(A_COL, 'mid');
    if (colRight) colRight.setAttribute(A_COL, 'right');

    /* 落盘前最后一道闸（2026-12-11）：认列那一刻量着 ≥120，不代表这一拍还活着 ——
     * 平台重渲染会把节点换掉，换掉后 getBoundingClientRect 是 0 或几像素。
     * 这种情况下各标记已经打上去了，必须就地清掉，绝不能带着假标记去改样式。 */
    var w0 = measureMid();
    if (!w0 || w0 < 200) {
      note('中列量到 ' + w0 + 'px（页面可能正在重渲染），本次不动，等下一页', 'restore');
      clearMarks();
      return false;
    }

    cartEl.setAttribute(A_ROLE, 'cart');
    /* 车外面通常还套一层定了高度的容器：连它一起放开，车才真的「向上长」，
     * 否则光是卡自己 flex:1，外框仍按原高把它卡住。 */
    /* 高度链（2026-12-11 r32 真机教训）：以前只认「车卡往上 4 层内、父节点是中列」的
     * 那一层当 cartwrap，中间层不管 —— 中间层若是纵向 flex，车卡（内容高一万多像素）
     * 会把同层的面板头部（添加商品 / 设置 / 粘贴加车）压到接近 0 高度，整排按钮消失。
     * 现在把「车卡 → 中列」之间每一层祖先都记下来：
     *   · 直接挂在中列下的那一层 = cartwrap；
     *   · 其余中间层 = chain（样式同样按「定高链」处理，见 cssFor 第 2a 段）。 */
    chainEls = [];
    var wrapEl2 = null, node = cartEl;
    for (var hop = 0; hop < 8 && node.parentElement && node.parentElement !== colMid; hop++) {
      node = node.parentElement;
      chainEls.push(node);
    }
    if (node.parentElement === colMid && node !== cartEl) {
      cartWrap = node;
      chainEls.pop();                       // 最外层单独算 cartwrap，不重复打 chain
      cartWrap.setAttribute(A_ROLE, 'cartwrap');
    } else {
      cartWrap = null;                      // 8 层内没到中列：只当中间链，不硬认外框
    }
    chainEls.forEach(function (el) { el.setAttribute(A_ROLE, 'chain'); });

    coreEl = cardInColumn(colMid, '核心数据', cartEl);
    if (coreEl) coreEl.setAttribute(A_ROLE, 'core');

    giftEl = cardInColumn(colRight, '送礼记录', null);
    if (giftEl) giftEl.setAttribute(A_ROLE, 'gift');

    /* 互换的两张卡（2026-12-10）：左列顶部是「在线观众」，右列底部是
     * 「评论 / 敏感词」。工具卡不去动它，它就在左列底部待着。 */
    audienceEl = cardInColumn(colLeft, '在线观众', null);
    commentEl = cardInColumn(colRight, '评论', giftEl);

    var roots = collectRoots();
    sideEl = findSidebar(roots);
    if (sideEl) sideEl.setAttribute(A_SIDE, '1');

    ensureStylesForMarks();
    return true;
  }

  /* ---------- 应用预设 ---------- */

  function measureMid() {
    var r = rectOf(colMid);
    return r ? Math.round(r.width) : 0;
  }

  /**
   * 观众卡 ↔ 评论卡 对调（工具卡原地不动）。
   *
   * 2026-12-10 用户改口：「工具一直保持在原来位置不变的」。
   * 上一版用整列 order 互换，会把左列里的「工具」一起搬到右边 —— 不对。
   * 现在只搬两张卡：
   *   评论卡 → 左列最上（顶掉观众原来的位置）
   *   观众卡 → 右列最下（顶掉评论原来的位置）
   * 工具卡留在左列底部，尺寸位置都不变。
   * 两列各自的宽度不动，所以搬过去的卡自动按目标槽位收放。
   */
  function swapCards() {
    if (!audienceEl || !commentEl || !colLeft || !colRight) return false;
    if (!audienceEl.isConnected || !commentEl.isConnected) return false;
    if (commentEl.parentElement === colLeft && audienceEl.parentElement === colRight) return true;

    // 记老家（还原时按原位放回）；平台重渲染换了节点就重记
    if (!audienceHome || !audienceHome.parent || !audienceHome.parent.isConnected) {
      audienceHome = { parent: audienceEl.parentElement, next: audienceEl.nextSibling };
    }
    if (!commentHome || !commentHome.parent || !commentHome.parent.isConnected) {
      commentHome = { parent: commentEl.parentElement, next: commentEl.nextSibling };
    }
    try {
      colLeft.insertBefore(commentEl, colLeft.firstChild);
      colRight.appendChild(audienceEl);
    } catch (e) { return false; }
    return true;
  }

  /**
   * 便宜的健康检查：平台一重渲染，卡就可能被搬回老位置（React 只认自己的树）。
   * 这里只比对「评论是否在左列、观众是否在右列」，不对就再换一次；
   * 节点被整块换掉时按文案重新找卡，找不到就等下一轮，不做大动作。
   */
  function ensureSwap() {
    if (preset === 'A') return;
    if (!colLeft || !colRight) return;
    if (!commentEl || !commentEl.isConnected) {
      commentEl = cardInColumn(colLeft, '评论', null) || cardInColumn(colRight, '评论', giftEl);
    }
    if (!audienceEl || !audienceEl.isConnected) {
      audienceEl = cardInColumn(colRight, '在线观众', null) || cardInColumn(colLeft, '在线观众', null);
    }
    if (!commentEl || !audienceEl) return;
    if (commentEl.parentElement === colLeft && audienceEl.parentElement === colRight) return;
    swapCards();
  }

  /** 把两张卡放回原位（关开关 / 切回原生 / 页面重建前） */
  function unswapCards() {
    function putBack(el, home) {
      if (!el || !home || !home.parent) return;
      try {
        if (home.next && home.next.parentNode === home.parent) home.parent.insertBefore(el, home.next);
        else home.parent.appendChild(el);
      } catch (e) { /* 老家已销毁就别硬塞 */ }
    }
    putBack(commentEl, commentHome);
    putBack(audienceEl, audienceHome);
    audienceHome = null;
    commentHome = null;
  }

  /**
   * 样式现场取样（2026-12-11 第八轮）——**回撤删掉之后唯一的「事故证据」**。
   * 取行容器 + 三列 + 车链各层的 class / display / 高度 / overflow / flex 值，
   * 进诊断报告「六·七」。下次再出问题，不用猜是行高、还是百分比没算上。
   */
  /** 父级的一句话描述（标签.首类名 + 高度）—— 第十一轮加，用来一眼看出
   *  「百分比到底是对谁算的」：列高百分比失效时，父级高度最先暴露问题。 */
  function parentBrief(el) {
    try {
      var pa = el && el.parentElement;
      if (!pa) return '';
      var cls = (pa.className && String(pa.className)) || '';
      var r = rectOf(pa) || { height: 0 };
      return String(pa.tagName || '').toLowerCase() +
        (cls ? '.' + cls.split(/\s+/).filter(Boolean).slice(0, 1).join('') : '') +
        ' h' + Math.round(r.height);
    } catch (e) { return ''; }
  }

  function styleOf(el) {
    if (!el) return null;
    var r = rectOf(el) || { width: 0, height: 0 };
    var cs = null;
    try {
      var win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
      cs = win.getComputedStyle(el);
    } catch (e) { cs = null; }
    var cls = (el.className && String(el.className)) || '';
    return {
      tag: String(el.tagName || '').toLowerCase(),
      cls: cls.split(/\s+/).filter(Boolean).slice(0, 2).join(' ').slice(0, 40),
      w: Math.round(r.width), h: Math.round(r.height),
      p: parentBrief(el),
      disp: cs ? cs.display : '',
      height: cs ? cs.height : '',
      minH: cs ? cs.minHeight : '',
      maxH: cs ? cs.maxHeight : '',
      flex: cs ? (cs.flexGrow + '/' + cs.flexShrink + '/' + cs.flexBasis) : '',
      ov: cs ? cs.overflowY : ''
    };
  }

  function probeChain() {
    try {
      var out = [];
      if (row) out.push({ k: '行', s: styleOf(row) });
      [['左', colLeft], ['中', colMid], ['右', colRight]].forEach(function (p) {
        if (p[1]) out.push({ k: p[0], s: styleOf(p[1]) });
      });
      if (cartWrap) out.push({ k: '车外壳', s: styleOf(cartWrap) });
      if (cartEl) {
        out.push({ k: '车卡', s: styleOf(cartEl) });
        var kid = cartEl.firstElementChild;
        if (kid) out.push({ k: '车卡子层', s: styleOf(kid) });
      }
      return out.filter(function (x) { return x && x.s; });
    } catch (e) { return null; }
  }

  /** 三列现在还横着排吗（左→中→右 的 left 依次增大）—— 堆成长条时这里最先假。
   *  极简档会把右列 display:none，隐藏的列不参与比较。 */
  function columnsSideBySide() {
    var list = [];
    [colLeft, colMid, colRight].forEach(function (el) {
      if (!el) return;
      var r = rectOf(el);
      if (r && r.width > 40 && r.height > 40) list.push(r);
    });
    if (list.length < 2) return true;
    for (var i = 1; i < list.length; i++) {
      if (list[i].left < list[i - 1].left + 6) return false;
    }
    return true;
  }

  /**
   * 落盘后 400ms 复查（2026-12-11 第八轮起**只记账、不回撤**）。
   *
   * 用户令「布局失败的回撤删掉吧」：以前一量不合规就整档回滚，用户看到的是
   * 「切了又自己弹回去」，等于从未生效。现在无论量到什么，布局都留着 ——
   * 只把现场（probeChain）和一句人话轨迹写进诊断，供下一轮定位。
   * 真正把它改好的是「行高锁 px」（cssFor 第 0 条），不是这道复查。
   */
  function verifyLayout() {
    if (widthTimer) { clearTimeout(widthTimer); widthTimer = 0; }
    widthTimer = setTimeout(function () {
      widthTimer = 0;
      if (!active || preset === 'A' || !colMid) return;
      var w = measureMid();
      if (!midBase && w) midBase = w;
      var rowNow = row ? Math.round(rectOf(row).height || 0) : 0;
      var midNow = colMid ? Math.round(rectOf(colMid).height || 0) : 0;
      var vh = window.innerHeight || 900;
      lastProbe = probeChain();
      var bad = '';
      if (!w || w < 200) bad = '中列只剩 ' + w + 'px';
      else if (!columnsSideBySide()) bad = '三列不在横排（left 没递增）';
      else if (rowNow > vh * 2.2) bad = '行容器被撑到 ' + rowNow + 'px（视口 ' + vh + '，锁定 ' + (rowH || 0) + '）';
      else if (rowH >= 240 && midNow > rowH * 1.6)
        bad = '中列高 ' + midNow + 'px（应锁在 ' + rowH + 'px，列高没钉住）';
      else if (midBase >= 200 && w < midBase * 0.7) bad = '中列 ' + midBase + '→' + w + '，反而被压窄';
      if (bad) note(bad + '（按用户令保留布局，不回滚）', 'fail');
      else note('预设 ' + preset + ' · 中列 ' + midBase + '→' + w + ' · 行高 ' + rowNow +
        (rowH ? '（锁定 ' + rowH + '）' : ''), 'ok');
    }, 400);
  }

  /** 窗口缩放后重钉行高（行高按「视口高 + 原始差」推），并重刷样式表。
   *  不重钉的话，用户把窗口拉高/拉矮，行高还停在旧 px，页面会空一截或裁一截。 */
  function repinRowHeight() {
    if (!active || preset === 'A' || !row || !row.isConnected) return;
    if (!rowVPad) return;      // 没量过原生高（认列那拍是 0）就不瞎猜
    var vh = window.innerHeight || 0;
    var h = Math.max(240, Math.round(vh + rowVPad));
    if (Math.abs(h - rowH) < 8) return;
    rowH = h;
    dropStyles();
    ensureStylesForMarks();
    setPresetAttr(preset);
    ensureRowFlex();
    verifyLayout();
  }

  /**
   * 行容器原来不是 flex 才强转（第七轮恢复 A_ROW 兜底）。
   * 前提：走到这里认列已经确证正确（findColumns 硬闸通过）——
   * 12-11 长条事故是「认错列 + 强转」的组合拳，认列稳了这一步就只剩收益。
   * 第十轮：只动「强转」这一件事（A_ROWFLEX），身份标记 A_ROW 由 ensureLayout
   * 无条件打上（行高锁挂在它身上，行是 flex 也必须锁）。
   */
  function ensureRowFlex() {
    if (!row || !row.isConnected) return;
    try {
      var dwin = row.ownerDocument && row.ownerDocument.defaultView;
      var cs = dwin ? dwin.getComputedStyle(row) : null;
      if (cs && cs.display !== 'flex') row.setAttribute(A_ROWFLEX, '1');
      else row.removeAttribute(A_ROWFLEX);
    } catch (e) { /* 量不到就别动 */ }
  }

  function applyPreset(key) {
    preset = LABEL[key] ? key : 'A';
    if (!active) return;

    if (preset === 'A') {
      // 原生 = 完全交还平台：先摘预设属性，把互换过的卡放回原位，再清标记、摘样式
      setPresetAttr(null);
      unswapCards();
      clearMarks();
      dropStyles();
      refreshUI();
      setTimeout(function () {
        if (!active || preset !== 'A') return;
        midBase = measureMid();
      }, 60);
      return;
    }

    if (!row || !row.isConnected) {
      clearMarks();
      /* 认不出就先把「等三列」的等待挂上：页面晚些渲出三列时自动套上这一档，
       * 不必让用户再点一次（第十三轮）。 */
      if (!ensureLayout()) { refreshUI(); armBootWait(); return; }
    }

    /* 从原生切进来 / 刚进页面：此刻样式还没上身，先把「原生几何」量下来钉死
     * （行高、左右列宽）。样式已经在身上的拍子不要重量 —— 量到的是我们自己的值。 */
    if (!styleRefs.length) pinNativeGeometry();

    ensureStylesForMarks();
    ensureRowFlex();  // 行容器非 flex ⇒ 强转（中列 grow / 车链全靠它生效）
    setPresetAttr(preset);
    swapCards();      // 评论 → 左列最上，观众 → 右列最下，工具原地不动
    verifyLayout();
    refreshUI();
  }

  /* ---------- 控件（页面左上角 · 2026-12-11 用户调整） ---------- */

  function buildUI() {
    if (host && host.isConnected) return;

    host = document.createElement('div');
    host.id = HOST_ID;
    // 铁律 15：注入控件尺寸固定 px、不随页面缩放；Shadow DOM 隔离平台样式
    /* 2026-12-11 用户令（第七轮）：滑块回归**三档**——原生 / 常规 / 极简，
     * 椭圆胶囊分段样式，点哪个档立刻切哪个档（一键切换），**不要任何下拉**。
     * 两态开/关版本（只有关/开）已废弃 —— 用户明确要三档都在。 */
    host.style.cssText = 'position:fixed;top:8px;left:12px;z-index:2147483641;display:flex;';
    shadow = host.attachShadow({ mode: 'open' });

    shadow.innerHTML = [
      '<style>',
      ':host{all:initial}',
      '.wrap{position:relative;display:flex;align-items:center;',
      'font:12px/1.4 -apple-system,BlinkMacSystemFont,"Microsoft YaHei",sans-serif;color:#1f2329}',
      /* —— 三档分段滑块（椭圆胶囊）—— */
      '.seg{position:relative;display:flex;align-items:stretch;height:32px;padding:2px;box-sizing:border-box;',
      'background:#e9edf2;border:1px solid #d5dae2;border-radius:16px;',
      'box-shadow:0 2px 8px rgba(20,25,35,.08);user-select:none;',
      '-webkit-tap-highlight-color:transparent}',
      /* 滑块本体（2026-12-13）：绝对定位的胶囊，每档一个底色，移动时拉伸回弹。
       * 用户令：切换时的方块阴影要消掉 —— pill 不再投影，只留纯色块。 */
      '.pill{position:absolute;top:2px;left:2px;height:calc(100% - 4px);width:0;border-radius:14px;',
      'background:#6f7887;pointer-events:none;opacity:0;',
      'transition:left .42s cubic-bezier(.26,.86,.24,1),width .42s cubic-bezier(.26,.86,.24,1),',
      'background-color .4s ease,opacity .2s ease;will-change:transform,left,width}',
      '.pill.stretch{animation:pillStretch .56s cubic-bezier(.25,.9,.3,1)}',
      '@keyframes pillStretch{0%{transform:scaleX(1)}30%{transform:scaleX(var(--st,1.12))}',
      '66%{transform:scaleX(.985)}100%{transform:scaleX(1)}}',
      '.it{position:relative;z-index:1;display:flex;align-items:center;justify-content:center;min-width:44px;padding:0 10px;',
      'border-radius:14px;cursor:pointer;font-size:11.5px;font-weight:600;color:#5b6472;',
      'letter-spacing:1px;transition:color .22s ease,background .15s ease;outline:none;',
      '-webkit-tap-highlight-color:transparent}',
      /* 点档时浏览器给的焦点框也是方块，一并关掉 */
      '.it:focus,.it:focus-visible,.it:active{outline:none;box-shadow:none}',
      '.it:hover{color:#1f2329;background:rgba(255,255,255,.55)}',
      '.it.on{background:transparent;color:#fff;box-shadow:none}',
      '.it.on:hover{background:transparent;color:#fff}',
      /* 被滑块擦过的中间档：塌一下再弹回来 */
      '.it.pass{animation:itPass .5s ease}',
      '@keyframes itPass{0%{transform:scale(1);background:rgba(31,35,41,0)}',
      '40%{transform:scale(.95);background:rgba(31,35,41,.14)}100%{transform:scale(1);background:rgba(31,35,41,0)}}',
      /* 落位的档被顶一下 */
      '.it.bump{animation:itBump .46s cubic-bezier(.3,.9,.3,1)}',
      '@keyframes itBump{0%{transform:scale(1)}45%{transform:scale(.966)}100%{transform:scale(1)}}',
      '</style>',
      '<div class="wrap" id="wrap">',
      '  <div class="seg" id="seg" role="radiogroup" aria-label="中控台布局">',
      '    <span class="pill" id="pill" aria-hidden="true"></span>',
      '    <div class="it" data-k="A" role="radio" tabindex="0">原生</div>',
      '    <div class="it" data-k="B" role="radio" tabindex="0">常规</div>',
      '    <div class="it" data-k="C" role="radio" tabindex="0">极简</div>',
      '  </div>',
      '</div>'
    ].join('');

    wrapEl = shadow.getElementById('wrap');
    segEl = shadow.getElementById('seg');
    pillEl = shadow.getElementById('pill');

    /* —— 点哪个档立刻切哪个档（写存储，重启/切页都记得住）—— */
    function setPreset(k) {
      if (!LABEL[k] || k === preset) return;
      applyPreset(k);
      writePreset(k);
      say(k === 'A' ? '已还原原生布局' : '已切到「' + SHORT[k] + '」');
    }

    segEl.addEventListener('click', function (e) {
      var it = e.target && e.target.closest ? e.target.closest('.it') : null;
      if (it) setPreset(it.getAttribute('data-k'));
    });
    segEl.addEventListener('keydown', function (e) {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      var it = e.target && e.target.closest ? e.target.closest('.it') : null;
      if (!it) return;
      e.preventDefault();
      setPreset(it.getAttribute('data-k'));
    });

    document.body.appendChild(host);
    if (typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.bind(host);
    /* 页面缩放 / 视口变化时滑块要跟着重新对位，不能停在老坐标 */
    if (!pillResize) {
      pillResize = function () { placePill(active ? preset : '', false); };
      window.addEventListener('resize', pillResize);
    }
    refreshUI();
  }

  /* ---------- 滑块落位（2026-12-13 用户：三档各有底色，滑动时相互带动） ----------
   *   · k 为空 ⇒ 控件在、但还没接管三列（三档都不亮），滑块先隐掉；
   *   · 真换档才表演：按距离拉伸 → 途经的档依次塌陷 → 落位回弹 → 目标被顶一下；
   *   · 同一档重绘（churn 每 300ms 会刷一次 UI）只静默对齐，不许反复抽搐。 */
  function placePill(k, allowAnim) {
    if (!pillEl || !segEl) return;
    var its = segEl.querySelectorAll('.it');
    var target = null;
    for (var i = 0; i < its.length; i++) {
      if (k && its[i].getAttribute('data-k') === k) { target = its[i]; break; }
    }
    if (!target) { pillEl.style.opacity = '0'; pillLast = null; return; }

    var left = target.offsetLeft || 0;
    var width = target.offsetWidth || 0;
    var moved = !!(allowAnim && pillLast && pillLast.k !== k);
    var dirRight = pillLast ? (left > pillLast.left) : true;
    var dist = pillLast ? Math.abs(left - pillLast.left) : 0;

    if (moved) {
      pillEl.style.setProperty('--st', (1 + Math.min(dist / 260, 0.18)).toFixed(3));
      pillEl.style.transformOrigin = dirRight ? 'left center' : 'right center';
      pillEl.classList.remove('stretch');
      void pillEl.offsetWidth;
      pillEl.classList.add('stretch');
      passItems(its, k);
      setTimeout(function () { bumpItem(target); }, 340);
    }

    if (!allowAnim) pillEl.style.transition = 'none';
    pillEl.style.left = left + 'px';
    pillEl.style.width = width + 'px';
    pillEl.style.backgroundColor = PILL_BG[k] || PILL_BG.A;
    pillEl.style.opacity = '1';
    if (!allowAnim) { void pillEl.offsetWidth; pillEl.style.transition = ''; }

    pillLast = { left: left, width: width, k: k };
  }

  /** 滑块从旧档滑到新档，途经的档依次塌一下再弹起 */
  function passItems(its, k) {
    var from = -1, to = -1;
    for (var i = 0; i < its.length; i++) {
      var key = its[i].getAttribute('data-k');
      if (pillLast && key === pillLast.k) from = i;
      if (key === k) to = i;
    }
    if (from < 0 || to < 0) return;
    var step = to > from ? 1 : -1;
    for (var j = from + step; j !== to; j += step) {
      (function (el, delay) {
        setTimeout(function () {
          el.classList.remove('pass');
          void el.offsetWidth;
          el.classList.add('pass');
          setTimeout(function () { el.classList.remove('pass'); }, 520);
        }, delay);
      })(its[j], Math.abs(j - from) * 82);
    }
  }

  /** 滑块落位时把目标档顶一下 */
  function bumpItem(el) {
    if (!el) return;
    el.classList.remove('bump');
    void el.offsetWidth;
    el.classList.add('bump');
    setTimeout(function () { el.classList.remove('bump'); }, 480);
  }

  function refreshUI() {
    if (!segEl) return;
    var its = segEl.querySelectorAll('.it');
    for (var i = 0; i < its.length; i++) {
      var it = its[i];
      var k = it.getAttribute('data-k');
      var on = active && k === preset;
      it.classList.toggle('on', on);
      try { it.setAttribute('aria-checked', on ? 'true' : 'false'); } catch (e) { /* ignore */ }
    }
    placePill(active ? preset : '', true);
  }

  function removeUI() {
    if (host && typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.unbind(host);
    if (pillResize) { try { window.removeEventListener('resize', pillResize); } catch (e) { /* ignore */ } pillResize = null; }
    try { if (host && host.parentNode) host.parentNode.removeChild(host); } catch (e) { /* ignore */ }
    host = null; shadow = null; wrapEl = null; segEl = null; pillEl = null; pillLast = null;
  }

  /* ---------- 观察与路由 ---------- */

  /** 当前档的预设属性是否还挂在所有锚点上（React 重渲染会顺手抹掉属性） */
  function presetApplied() {
    var anchors = presetAnchors();
    if (!anchors.length) return false;
    for (var i = 0; i < anchors.length; i++) {
      try {
        if (anchors[i].getAttribute(A_PRESET) !== preset) return false;
      } catch (e) { return false; }
    }
    return true;
  }

  function onChurn() {
    if (!active) return;
    if (churnTimer) return;
    churnTimer = setTimeout(function () {
      churnTimer = 0;
      if (!active) return;
      // 便宜的健康检查（直播页 DOM 一直在动，这里绝不整页重定位）
      if (preset === 'A') return;
      if (!row || !row.isConnected) { applyPreset(preset); return; }
      if (!presetApplied()) { ensureStylesForMarks(); setPresetAttr(preset); }
      ensureRowFlex();  // 平台重渲染可能抹掉属性，顺手补挂强转标记
      ensureSwap();
    }, 300);
  }

  var watchedNodes = [];       // 已经挂上观察器的节点（顶层 document / 车所在文档 / 各影子根）

  function watchNode(node) {
    if (!node || !obs) return;
    for (var i = 0; i < watchedNodes.length; i++) if (watchedNodes[i] === node) return;
    try {
      obs.observe(node, { childList: true, subtree: true });
      watchedNodes.push(node);
    } catch (e) { /* 挂不上就算了 */ }
  }

  function watch() {
    /* 第十三轮：小黄车还没渲染出来时 cartDoc 是 null，以前这里直接 return ——
     * 观察器根本没挂上，页面后来把三列渲出来也没人叫醒，布局就永远停在原生
     * （真机报告 16:31:39 进页面、三次重试都在 6 秒内打完，页面 20 秒后才出三列）。
     * 现在：先看着顶层 document，车所在文档认出来以后再补挂一份，永不放弃。 */
    if (!obs) {
      try { obs = new MutationObserver(onChurn); } catch (e) { obs = null; return; }
      watchedNodes = [];
    }
    watchNode(document.body || document.documentElement);
    if (cartDoc) watchNode(cartDoc.body || cartDoc.documentElement);
    // 三列在 shadow 里：影子树的变动 document 观察器看不到，得单独盯
    styleRefs.forEach(function (s) {
      if (s.root && s.root.host) watchNode(s.root);
    });
  }

  function unwatch() {
    if (obs) { try { obs.disconnect(); } catch (e) { /* ignore */ } }
    obs = null;
    watchedNodes = [];
    if (churnTimer) { clearTimeout(churnTimer); churnTimer = 0; }
  }

  function routeTick() {
    /* 2026-12-10 用户要求：「从别的页面切进来，或者切出去，要学会自动隐藏和显示」。
     * 视频号助手是 SPA，切页不重新加载内容脚本，所以只能自己盯路由：
     *   · 进到 liveBuild → 建控件、套预设；
     *   · 走出去（直播管理、回放、商品管理…）→ 控件与样式全部撤掉，页面上不留痕。
     * 轮询 400ms（比原先 1 秒跟手），另加 popstate/hashchange 瞬时响应。 */
    var on = !!flags && flags[FLAG] !== false;
    if (!isPage()) {
      if (active) stop(true);
      return;
    }
    if (!on) {
      if (active) stop(true);
      return;
    }
    if (!active) { start(); return; }
    var href = location.href;
    if (href !== lastHref) {
      lastHref = href;
      // 同页内跳转（开播/下播重建）只需重新定位一次
      if (!row || !row.isConnected) applyPreset(preset);
    }
  }

  /* ---------- 生命周期 ---------- */

  /* 进页面时三列还没渲出来怎么办（第十三轮）：真机报告里 16:31:39 进页面，
   * 原先只在 1.2/3/6 秒各重试一次就放弃，而这页 20 秒后三列才出来 ——
   * 用户看到的就是「刷新进去不会自动应用」。现在改成一直等：1.5 秒一拍，
   * 最长 3 分钟，认出来立刻套上保存的档位；用户中途切回原生就停。 */
  var bootTimer = 0, bootWaited = 0;

  function stopBootWait() {
    if (bootTimer) { clearInterval(bootTimer); bootTimer = 0; }
  }

  function armBootWait() {
    if (bootTimer) return;
    bootWaited = 0;
    bootTimer = setInterval(function () {
      if (!active || preset === 'A') { stopBootWait(); return; }
      bootWaited += 1500;
      if (row && row.isConnected) { stopBootWait(); return; }
      if (ensureLayout()) {
        if (!midBase) midBase = measureMid();
        applyPreset(preset);
        watch();          // 车所在文档这时才知道，补挂观察器（重复挂会被去重）
        stopBootWait();
        return;
      }
      if (bootWaited >= 180000) {
        stopBootWait();
        note('等了三分钟还没出三列结构，先保持原生', 'restore');
      }
    }, 1500);
  }

  function srcName() {
    return storeSrc === 'page' ? '本机记忆'
      : (storeSrc === 'chrome' ? '扩展存储' : '没有记忆');
  }

  function start() {
    if (active || !isPage()) return;

    readPreset(function (v) {
      if (active || !isPage()) return;
      preset = v;
      active = true;
      buildUI();
      lastHref = location.href;
      var ready = ensureLayout();
      if (ready) midBase = measureMid();   // 什么都没改之前的自然宽度，作为「有没有真的变宽」的基准
      if (preset !== 'A') {
        if (ready) applyPreset(preset);
        else armBootWait();               // 三列还没出来：一直等，出来就套上保存的档位
      }
      watch();
      routeTimer = setInterval(routeTick, 400);
      /* 2026-12-11：以前不管认没认出都报「已接管 · 中列基准 0」，读报告的人
       * 会以为接管成功了。现在如实分开写：认不出就报「等三列结构」，
       * 并写明这一拍档位是从哪儿读回来的（诊断报告据此判断记忆是否生效）。 */
      note(ready
        ? ('已接管（预设 ' + preset + ' · 中列基准 ' + midBase + ' · 记忆来源 ' + srcName() + '）')
        : ('已就位，等三列结构（预设 ' + preset + ' · 记忆来源 ' + srcName() + '）'),
        ready ? 'ok' : 'restore');
    });
  }

  function stop(silent) {
    if (!active) return;
    active = false;
    unwatch();
    stopBootWait();
    if (routeTimer) { clearInterval(routeTimer); routeTimer = 0; }
    if (widthTimer) { clearTimeout(widthTimer); widthTimer = 0; }
    setPresetAttr(null);
    clearMarks();
    dropStyles();
    removeUI();
    lastNote = '';
    if (!silent) note('已还原（关闭开关）', 'ok');
  }

  /* ---------- 开关 ---------- */

  function sync() {
    var on = !!flags && flags[FLAG] !== false;
    if (wasOn !== null && wasOn !== on) {
      say(on ? '已开启' : '已关闭');
    }
    wasOn = on;

    if (on && isPage() && !active) start();
    if ((!on || !isPage()) && active) stop(false);
  }

  dycReadFlags().then(function (f) {
    flags = f;
    sync();
  });

  if (typeof dycWatchFlags === 'function') {
    dycWatchFlags(function (f) {
      flags = f;
      sync();
    });
  }

  // SPA：内容脚本只注入一次，进出 liveBuild 全靠轮询 + 浏览器前进后退事件。
  // 400ms 是「跟手」和「别白烧 CPU」的折中：只比一次路径字符串，代价可忽略。
  setInterval(function () {
    if (!active && flags && flags[FLAG] !== false && isPage()) start();
    if (active && !isPage()) stop(true);
  }, 400);

  // 前进/后退、地址里只换 hash 的跳转，立刻跟一拍，不必等轮询
  window.addEventListener('popstate', function () { routeTick(); });
  window.addEventListener('hashchange', function () { routeTick(); });

  /* 窗口缩放：行高锁的是 px，视口一变就要重钉，否则页面底下空一截或被裁一截。
   * 防抖 250ms —— 拖窗口时别每帧重刷样式表。 */
  var resizeTimer = 0;
  window.addEventListener('resize', function () {
    if (resizeTimer) clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      resizeTimer = 0;
      repinRowHeight();
    }, 250);
  });

  /* ---------- 诊断（2026-12-11） ----------
   * 诊断报告「六·七、中控台布局自查」读这个函数。只报现状、不做任何改动：
   * 认没认出三列（gate 写原因）、四块各自的尺寸/display/class、基准宽度、
   * 行高、页面高 —— 下次一看就知道是「没认出」还是「认错了列」。 */
  function boxOf(el) {
    if (!el) return null;
    var r = rectOf(el) || { width: 0, height: 0, left: 0, top: 0 };
    var cs = null;
    try {
      var win = (el.ownerDocument && el.ownerDocument.defaultView) || window;
      cs = win.getComputedStyle(el);
    } catch (e) { cs = null; }
    var cls = (el.className && String(el.className)) || '';
    return {
      tag: String(el.tagName || '').toLowerCase(),
      id: el.id || '',
      cls: cls.split(/\s+/).filter(Boolean).slice(0, 3).join(' ').slice(0, 48),
      rect: [Math.round(r.width), Math.round(r.height), Math.round(r.left), Math.round(r.top)],
      disp: cs ? cs.display : '',
      pos: cs ? cs.position : '',
      ov: cs ? (cs.overflowY || '') : ''
    };
  }

  window.dycWxLayoutDiag = function () {
    try {
      return {
        on: !!(flags && flags[FLAG] !== false),
        preset: preset,
        store: lsGet() || '(空)',        // 本机记忆里存着的档位
        storeSrc: storeSrc,              // 这拍档位是从哪儿读回来的
        storeEcho: storeEcho,            // 上次写完后从扩展存储回读到的值
        storeErr: storeErr,              // 读写时抛的错（有值就是持久化出过问题）
        active: active,
        midBase: midBase,
        mid: measureMid(),
        rowH: row ? Math.round((rectOf(row) || {}).height || 0) : 0,
        rowPin: rowH || 0,          // 钉死的行高（px）；rowH 是现在量到的
        colW: [colLeftW || 0, colRightW || 0],
        probe: lastProbe,           // 复查那一拍的样式现场（第八轮：不回滚，靠它留证）
        vw: window.innerWidth || 0,
        vh: window.innerHeight || 0,
        docH: (document.documentElement && document.documentElement.scrollHeight) || 0,
        gate: lastGate || '',
        trace: (lastTrace || []).slice(-12),
        swapped: !!(commentEl && colLeft && commentEl.parentElement === colLeft),
        mark: {
          row: boxOf(row), left: boxOf(colLeft), mid: boxOf(colMid), right: boxOf(colRight),
          cart: boxOf(cartEl), cartwrap: boxOf(cartWrap), chain: chainEls.length, core: boxOf(coreEl),
          gift: boxOf(giftEl), side: boxOf(sideEl),
          audience: boxOf(audienceEl), comment: boxOf(commentEl)
        }
      };
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  };

  // 页面被切到后台再切回来（有的内嵌页切走会把控件连根清掉），回来补一次
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState !== 'visible') return;
    if (!active || !isPage()) return;
    if (!host || !host.isConnected) { buildUI(); }
    if (!row || !row.isConnected) applyPreset(preset);
  });
})();
