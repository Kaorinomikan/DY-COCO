/**
 * 视频号「直播商品 · 在售」· 行内复制货号 / 商品ID
 * ============================================================
 * 作用页：https://channels.weixin.qq.com/platform/live/commodity/onsale
 *   （直播管理 → 直播商品管理 → 在售商品，用户称「视频号助手这一面」）
 *   2026-12-11 兼容：/platform/live/liveBuild 中控台（用户「我在研究布局的那个页面」）。
 *   中控台诊断报告 v26.12.11.1 实测同为 .table-row-wrap 行 124 个，
 *   结构与在售页同构，故不另写一套，只把页面判定放开；窄卡里若没有
 *   .commodity-interact-line，spotOf 会退到信息块末尾补一行（不会硬塞）。
 *
 * 【需求】(2026-12-11 用户定稿，评审稿见 docs/design/视频号在售商品-复制货号与商品ID-评审稿.html)
 *   用户原话：「在这个页面做一个复制货号的按钮，还有复制 ID 的按钮，兼容到这个页面。
 *   学习对象参照微信小店那边。页面已经有现成的复制 ID 的快捷方式，官方有按钮，
 *   或者直接读页面的，它已经写出来了，写得很明显。货号按钮你要算它的标题名字。」
 *   ⇒ 与橱窗（wx-window.js）同一套两枚按钮：商品ID 在左、货号 在右；
 *     商品ID 零点击读页面已渲染的值；货号按商品名末尾款号算。
 *
 * 【结构依据：2026-12-11 诊断报告 v26.12.10.5，1707×929 @1.5x】
 *   行：div.table-row-wrap（1299×137，报告实测 67 行）
 *     ├ div.cell-item.cell-prop-index（64×65，拖动柄 + 序号框）
 *     ├ div.cell-item.cell-prop-productinfo（1148×65）
 *     │   └ div.commodity-info-wrap > div.commodity-info-core-wrap（1140×65）
 *     │       ├ img.commodity-cover（64×64）
 *     │       └ div.commodity-abstract（450×65）
 *     │           ├ div.textoverflow-popover-wrap.title（450×20，商品名 31 字）
 *     │           ├ div.commodity-meta-line（450×17，30 字，商品ID/库存所在行）
 *     │           └ div.commodity-interact-line（450×20，4 字，讲解/更多那一行）
 *     └ div.cell-item.cell-prop-action（47×65，价格）
 *
 *   ⚠️ 报告只采结构不采行内文本 ⇒ 「商品ID：…」的**确切显示形态**未逐字验证。
 *      所以 ID 走多档读取（明文 → 属性 → 链接），并在「看起来是掩码」时
 *      如实报「无ID」，绝不拿价格/库存/序号等别的数字顶替。
 *
 * 【按钮挂哪 —— 不动列宽、不动行高】
 *   报告里行高 137px、内容只占 65px（上下各有 36px 余量），信息块第三行是
 *   `commodity-interact-line`（450×20，只有 4 个字）。两枚按钮 20px 高，
 *   直接追加到这一行右侧：**这一行本来就空着大半**，加进去行高仍是 20px，
 *   不推挤商品名、不挤压价格列。该行不存在时退到信息块末尾补一行（少见）。
 *
 * 【货号从哪来 —— 这页没有商家 SKU 字段，只能算商品名】
 *   商品列表那页的权威源是「规格/编码」弹层里的商家 SKU 编码；本页没有这个
 *   弹层、也没有编码列 ⇒ 与橱窗/中控台同一套便道：
 *     L1 行内带标签的编码（货号 / 商品编码 / 商家编码 / 款号 + 编码串），
 *        平台将来加这一列就自动生效；
 *     L2 商品名末尾「≥4 位且含数字」的字母数字串，整段保留（横杠是货号一部分）。
 *        例：`Y8913-8` → `Y8913-8`。
 *   两档都拿不到 ⇒ 按钮显示「无货号」，绝不复制半截（抖店 2026-10-18 口径）。
 *
 * 【商品ID从哪来 —— 三档，全部零点击、零请求】
 *   用户 2026-12-01 对橱窗定的口径同样适用：「页面已经提供了商品 ID，
 *   点复制的时候一步就直接把它提供的复制过来」。
 *     ① 行内明文「ID:10001990705952」（真机 meta 行就写着；标签可能只是 ID，
 *        且前面紧贴商品名末尾的款号 —— 如「…Y8913-8ID:…」，所以不能要求
 *        ID 前必须是空格/非数字，只认「标签 + 冒号 + 8~24 位数字」）
 *     ② 行内元素的 data-id / data-product-id / data-goods-id / title
 *     ③ 行内链接的 productId / goodsId / itemId 查询串
 *   ⚠️ 只认带标签的数字串；6 位以下的数字、价格、库存、序号一律不碰。
 *   ⚠️ 如果显示的是掩码（`100018…795` / `10001816…`），正则的负向断言会拒绝，
 *      宁可显示「无ID」，也不把半截 ID 写进剪贴板。
 *
 * 【消息口径：三段式「来源 ｜ 值 ｜ 结果数」】
 *   成功：`货号复制 ｜ NE1C1142W ｜ 已复制`
 *   成功：`商品ID复制 ｜ 10001816614795 ｜ 已复制`
 *   取不到：`货号复制 ｜ 这一行没找到货号`、`商品ID复制 ｜ 这一行没找到商品ID`（警告色）
 *   开关切换：`在售复制 ｜ 已开启` / `在售复制 ｜ 已关闭`
 *
 * 【开关】wxOnsaleRowCopy「复制货号与商品ID」，作用于在售页与中控台 liveBuild。
 *   与 wxWindowCopyCode 同一做法：两枚按钮同属「这一行的快捷复制」，一个开关。
 *
 * 【微前端】业务 DOM 在 `<wujie-app>` 的 open shadowRoot 里，自带 collectRoots()
 *   （document + open shadowRoot + 同源 iframe，深度 6 / 节点预算 2 万），
 *   不依赖 page-probe.js（那是按需注入的采集工具，不在常驻注入列表里）。
 * ============================================================
 */

(function dycWxOnsaleCopy() {
  'use strict';

  // 防重复注入（SPA 路由回切、脚本意外重跑时不叠观察器）
  if (window.__DYC_WX_ONSALE_COPY__) return;
  window.__DYC_WX_ONSALE_COPY__ = true;

  // 开关层与消息盒子必须先加载，依赖不齐静默退出
  if (typeof dycReadFlags !== 'function') return;

  // 在售页 + 中控台 liveBuild（2026-12-11 兼容：两页同为 .table-row-wrap 行）
  var PAGE_RE = /^\/platform\/live\/(?:commodity\/onsale|liveBuild)(?:\/|[?#]|$)/;
  var ROW_SEL = '.table-row-wrap';
  var ABS_SEL = '.commodity-abstract';
  var CORE_SEL = '.commodity-info-core-wrap';
  var TITLE_SEL = '.textoverflow-popover-wrap.title';
  var TITLE_FALLBACK = '.commodity-abstract .textoverflow-popover-wrap';
  var INTERACT_SEL = '.commodity-interact-line';

  var ATTR_GROUP = 'data-dyc-wx-onsale-group';
  var ATTR_BTN = 'data-dyc-wx-onsale-btn';

  var MAX_DEPTH = 6;
  var NODE_BUDGET = 20000;

  // 行内标签词用真源共享表（货号 / 款号 / 商品编码 / 商家编码 / SKU编码 …）；
  // 形态判定同样交真源。本模块不再自带叫法。

  // 商品ID：只认「商品ID / 商品编号 / ID」+ 冒号 + 数字串。
  // 不要求在标签前有空格/非数字：真机标题与 meta 行是两个块级节点，
  // textContent 会把「…Y8913-8」和「ID:1000…」直接粘成「…8ID:1000…」。
  // 负向断言排除「后面还跟着数字或省略号」—— 那是被页面截断的掩码，不是完整 ID。
  var ID_LABEL_RE = /(?:商品\s*ID|商品编号|ID)\s*[:：]\s*(\d{8,24})(?![\d…·•.．])/i;
  // 少数账号的商品 ID 可能是 16~32 位十六进制（与小红书同形态），带标签才认
  var ID_HEX_RE = /(?:商品\s*ID|商品编号)\s*[:：]\s*([0-9a-f]{16,32})(?![\w-])/i;
  var ID_HREF_RE = /[?&#](?:productId|product_id|goodsId|goods_id|itemId|item_id)=([A-Za-z0-9_-]{6,40})/;

  var flags = null;
  var observers = [];
  var observedRoots = [];
  var rootsCache = null;
  var rootsAt = 0;
  var pending = false;
  var tailTimer = null;
  var lastHref = '';
  try { lastHref = location.href; } catch (e0) { lastHref = ''; }
  var prevOn = null;
  var active = false;

  function enabled() {
    return !!flags && flags.wxOnsaleRowCopy !== false;
  }

  function isPage() {
    try { return PAGE_RE.test(location.pathname); } catch (e) { return false; }
  }

  function note(detail, result) {
    try {
      if (window.__dycDiag && window.__dycDiag.note) {
        window.__dycDiag.note('在售复制', detail, result);
      }
    } catch (e) { /* 调试未开 */ }
  }

  /* ---------- 文本与样式 ---------- */

  /** 去掉零宽字符、折叠空白（页面可能用零宽字符防抓取） */
  function clean(s) {
    return String(s == null ? '' : s)
      .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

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
    var attrs = [ATTR_GROUP, ATTR_BTN, 'data-dyc-wx-btn', 'data-dyc-wx-btnwrap',
      'data-dyc-wx-stock', 'data-dyc-wx-stock-wrap'];
    for (var i = 0; i < attrs.length; i++) {
      if (el.getAttribute(attrs[i]) !== null) return true;
    }
    return false;
  }

  /** 读文本时剔除扩展注入的节点（铁律 23） */
  function textWithoutExt(root) {
    if (!root) return '';
    var copy;
    try { copy = root.cloneNode(true); } catch (e) { return clean(root.textContent); }
    try {
      var kill = copy.querySelectorAll('[' + ATTR_GROUP + '],[' + ATTR_BTN + ']'
        + ',[data-dyc-wx-btn],[data-dyc-wx-btnwrap]'
        + ',[data-dyc-wx-stock],[data-dyc-wx-stock-wrap]');
      for (var i = 0; i < kill.length; i++) {
        if (kill[i] && kill[i].parentNode) kill[i].parentNode.removeChild(kill[i]);
      }
    } catch (e2) { /* 结构异常按原文读 */ }
    return clean(copy.textContent);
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
          var d = iframeDocOf(el);
          if (d) queue.push({ root: d, depth: item.depth + 1 });
        }
      }
    }
    return roots;
  }

  /** 根缓存：滚动/频繁重绘时不每拍全页深扫，2 秒刷新一次 */
  function roots(force) {
    var now = Date.now();
    if (force || !rootsCache || now - rootsAt > 2000) {
      rootsCache = collectRoots();
      rootsAt = now;
    }
    return rootsCache;
  }

  function rows() {
    var list = roots(false);
    var out = [];
    for (var i = 0; i < list.length; i++) {
      var found;
      try { found = list[i].querySelectorAll(ROW_SEL); } catch (e) { continue; }
      for (var j = 0; j < found.length; j++) out.push(found[j]);
    }
    return out;
  }

  function titleOf(row) {
    var el = null;
    try { el = row.querySelector(TITLE_SEL) || row.querySelector(TITLE_FALLBACK); } catch (e) { el = null; }
    if (!el) {
      try { el = row.querySelector(ABS_SEL); } catch (e2) { el = null; }
    }
    return el;
  }

  /* ---------- 货号 ---------- */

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
   * 商品名末尾的款号：判据走真源 dycPickCodeFromName（3 位下限 / 斜杠复合 / 尺码排除）。
   * 本文件只负责取到剔除扩展节点的干净文本。
   */
  function guessFromName(nameEl) {
    var raw = nameEl ? textWithoutExt(nameEl) : '';
    if (!raw) return '';
    if (typeof dycPickCodeFromName !== 'function') return '';
    return dycPickCodeFromName(raw);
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

  /* ---------- 商品ID ---------- */

  /**
   * ID 形态判据。
   * allowHex 默认 true；**通用 data-id 必须传 false** ——
   * 平台常把 React key / SKU 的哈希塞进 data-id，那串也长 16~32 位十六进制，
   * 认了就会把「不是商品ID的哈希」复制给用户。宁可「无ID」，绝不复制错。
   */
  function likeId(v, allowHex) {
    var s = clean(v);
    if (!s) return '';
    if (/^\d{8,24}$/.test(s)) return s;
    if (allowHex !== false && /^[0-9a-f]{16,32}$/i.test(s)) return s;
    return '';
  }

  /** 从单个元素上取 ID：属性 → title 里的标签 → 链接（值必须像 ID） */
  function pickFromNode(el) {
    if (!el || isExtNode(el)) return null;

    // 通用属性只认纯数字（哈希 key 不认）；带 product/goods 语义的才允许十六进制
    var genericKeys = ['data-id', 'data-item-id'];
    var semanticKeys = ['data-product-id', 'data-goods-id', 'data-productid', 'data-goodsid'];

    var a;
    for (a = 0; a < genericKeys.length; a++) {
      var gv = '';
      try { gv = el.getAttribute(genericKeys[a]) || ''; } catch (e) { gv = ''; }
      var gp = likeId(gv, false);
      if (gp) return { id: gp, via: 'attr' };
    }
    for (a = 0; a < semanticKeys.length; a++) {
      var sv = '';
      try { sv = el.getAttribute(semanticKeys[a]) || ''; } catch (e2) { sv = ''; }
      var sp = likeId(sv, true);
      if (sp) return { id: sp, via: 'attr' };
    }

    var title = '';
    try { title = el.getAttribute('title') || ''; } catch (e3) { title = ''; }
    if (title) {
      var tm = title.match(ID_LABEL_RE);
      if (tm && tm[1]) return { id: tm[1], via: 'attr' };
    }

    var href = '';
    try { href = el.getAttribute('href') || ''; } catch (e4) { href = ''; }
    if (href) {
      var hm = href.match(ID_HREF_RE);
      if (hm) {
        var hv = likeId(hm[1], true);
        if (hv) return { id: hv, via: 'href' };
      }
    }
    return null;
  }

  /**
   * 这一行的商品 ID —— 页面给什么就复制什么，零点击。
   * 三档：行内明文 → 元素属性 → 行内链接。取不到返回 null，
   * 绝不拿价格、库存、序号等别的数字顶替。
   */
  function idOf(row) {
    var text = textWithoutExt(row);

    // ① 行内明文「商品ID：10001816614795」
    var m = text.match(ID_LABEL_RE);
    if (m && m[1]) return { id: m[1], via: 'row' };
    var mh = text.match(ID_HEX_RE);
    if (mh && mh[1]) return { id: mh[1], via: 'row' };

    // ② 属性挂在行本身上（真机常见：整个 row 带 data-id）
    var self = pickFromNode(row);
    if (self) return self;

    // ③ 属性/链接挂在行内子元素上
    var nodes;
    try {
      nodes = row.querySelectorAll('[data-id],[data-product-id],[data-goods-id],[data-item-id],'
        + '[data-productid],[data-goodsid],[title],[href]');
    } catch (e) { nodes = []; }

    for (var i = 0; i < nodes.length; i++) {
      var found = pickFromNode(nodes[i]);
      if (found) return found;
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
    opacity: '0.75',
    // all:initial 会把 visibility 复位成 visible —— 平台切页时把商品列表整层
    // 设为 visibility:hidden，继承断在这里，按钮就会浮在别的页面上（2026-12-11 事故）
    visibility: 'inherit'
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
    applyStyle(btn, { width: width + 'px' });
    btn.title = tip;
    btn.addEventListener('mouseenter', function () {
      if (btn.disabled) return;
      btn.style.opacity = '1';
      btn.style.background = '#07c160';
      btn.style.color = '#fff';
    });
    btn.addEventListener('mouseleave', function () {
      if (btn.disabled) return;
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

  /**
   * 给按钮绑点击：**捕获 + 冒泡各绑一份**，用 fired 去重。
   * 平台可能在捕获阶段截断事件（2026-10-25 渠道品按钮踩过同类）。
   */
  function bindClick(btn, work) {
    var fired = false;
    function run(e) {
      if (fired) return;
      fired = true;
      setTimeout(function () { fired = false; }, 400);
      try { e.preventDefault(); e.stopPropagation(); } catch (err) { /* 事件对象异常，照常执行 */ }
      work();
    }
    btn.addEventListener('click', run, true);
    btn.addEventListener('click', run, false);
  }

  /* ---------- 取数与复制 ---------- */

  function onCopyCode(btn, row, nameEl) {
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

  function onCopyId(btn, row) {
    var picked = null;
    try { picked = idOf(row); } catch (e) { picked = null; }

    if (!picked || !picked.id) {
      flash(btn, '无ID', true);
      btn.title = '这一行没找到完整商品ID（可能显示成了掩码）';
      say('这一行没找到商品ID', 'warning', { source: '商品ID复制' });
      note('取不到商品ID：行内无完整「商品ID：…」，属性与链接里也没有', '未复制');
      return;
    }

    copyText(picked.id, function (ok) {
      if (ok) {
        flash(btn, '已复制', false);
        btn.title = '商品ID ' + picked.id + ' · 点一下复制';
        say(picked.id, 'success', { source: '商品ID复制', count: '已复制', standalone: true });
        note('商品ID 取自' + (picked.via === 'row' ? '行内明文' : picked.via === 'href' ? '链接' : '元素属性')
          + '：' + picked.id, '已复制');
      } else {
        flash(btn, '复制失败', true);
        say('复制失败，请重试', 'warning', { source: '商品ID复制' });
        note('取到了 ' + picked.id + '，但剪贴板写入被拒', '失败');
      }
    });
  }

  /* ---------- 按钮组：挂在互动行里（不动行高、不动列宽） ---------- */

  /**
   * 按钮组挂哪：
   *   ① 商品信息块第三行 .commodity-interact-line（报告实测 450×20，只有 4 个字，
   *      横向够放两枚 20px 按钮）。**绝对定位贴在这行右端**，不参与这行的
   *      flex 排版 —— 平台用 space-between 摆「讲解/更多」时，加第三个子节点
   *      会把它们挤到中间；绝对定位则一个像素都不动，行高也不变）
   *   ② 没有这一行 → 信息块末尾补一行（少见；会多 22px，但内容区仍有 72px 余量）
   *   ③ 连信息块都没有 → 不挂，绝不把按钮塞到价格列旁边
   */
  function spotOf(row) {
    var interact = null;
    var abs = null;
    var core = null;
    try { interact = row.querySelector(INTERACT_SEL); } catch (e) { interact = null; }
    try { abs = row.querySelector(ABS_SEL); } catch (e2) { abs = null; }
    try { core = row.querySelector(CORE_SEL); } catch (e3) { core = null; }

    if (interact) return { host: interact, mode: 'overlay' };
    if (abs) return { host: abs, mode: 'block' };
    if (core) return { host: core, mode: 'inline' };
    return null;
  }

  /** 绝对定位前把宿主改成定位上下文；只改 position（不参与排版），撤掉时还原 */
  function ensurePositioned(host) {
    var cs = csOf(host);
    var pos = cs ? cs.position : '';
    if (pos && pos !== 'static') return;
    var old = host.style.position || '';
    host.setAttribute('data-dyc-wx-onsale-pos', old);
    host.setAttribute('data-dyc-wx-onsale-host', '1');
    host.style.position = 'relative';
  }

  /**
   * 这一行现在真的看得见吗（2026-12-11 事故后加）。
   * 中控台里「商品」和「数据」是同一页的两层：切到数据时商品行可能整层 hidden，
   * 也可能原样留着、只是被上层卡片盖住（后者见 groupCovered）。
   * 行不可见就一律不挂，已经挂上的也摘掉；层恢复可见后，2 秒心跳会自然补挂回来。
   */
  function rowShown(row) {
    if (!row || !row.isConnected) return false;
    var cs = csOf(row);
    if (cs && (cs.display === 'none' || cs.visibility === 'hidden')) return false;

    // 尺寸判据只在真浏览器里用：jsdom / 未排版环境所有 rect 都是 0，
    // 拿 0 当「不可见」会把自测里的正常行也判死。用 body 有没有盒子当探针。
    var r = null;
    var bodyW = 0;
    try { r = row.getBoundingClientRect(); } catch (e) { r = null; }
    try { bodyW = document.body.getBoundingClientRect().width; } catch (e2) { bodyW = 0; }
    if (bodyW > 0 && r && (!r.width || !r.height)) return false;
    return true;
  }

  /** 命中测试：优先用按钮组所在的渲染树（shadow），拿不到再退回 document */
  function hitAt(node, x, y) {
    try {
      var root = node.getRootNode ? node.getRootNode() : null;
      if (root && typeof root.elementFromPoint === 'function') {
        var el = root.elementFromPoint(x, y);
        if (el) return el;
      }
    } catch (e) { /* 跨树或不支持，退回 document */ }
    try { return document.elementFromPoint(x, y); } catch (e2) { return null; }
  }

  /**
   * 这一组是不是被别人盖住了（2026-12-11 第二次事故的真正根因）。
   * 中控台「数据」不是把商品层 visibility:hidden 掉，行还在原位、坐标照旧，
   * 只是被上层数据卡片压住；所以既不靠 visibility 也不靠尺寸能判出来，
   * 只能用命中测试：在按钮组中心点问一句「最上面是谁」，既不是本组也不在本行
   * ⇒ 被盖住。量不到盒子（jsdom / 未排版）一律不判，免误杀正常行。
   */
  function groupCovered(group, row) {
    var r = null;
    try { r = group.getBoundingClientRect(); } catch (e) { r = null; }
    if (!r || !r.width || !r.height) {
      try { r = row.getBoundingClientRect(); } catch (e2) { r = null; }
    }
    if (!r || !r.width || !r.height) return false;

    var hit = hitAt(group, r.left + r.width / 2, r.top + r.height / 2);
    if (!hit) return false;
    try {
      if (group.contains(hit)) return false;
      if (row.contains(hit)) return false;
    } catch (e3) { return false; }
    return true;
  }

  var occlusionAt = 0;

  /** 被盖就藏（只改 visibility，保住布局与坐标，揭开才判得回来），揭开就露出 */
  function occlusion() {
    var list = allGroups();
    for (var i = 0; i < list.length; i++) {
      var g = list[i];
      var row = g && g.__dycRow;
      if (!g || !row) continue;
      if (groupCovered(g, row)) g.style.visibility = 'hidden';
      else if (!g.__dycGuardHidden && g.style.visibility === 'hidden') g.style.visibility = 'inherit';
    }
  }

  function ensureGroup(row) {    if (!row || !row.isConnected || !rowShown(row)) return null;

    var group = null;
    try { group = row.querySelector('[' + ATTR_GROUP + ']'); } catch (e) { group = null; }
    if (group && group.parentNode) {
      fillButtons(group, row);
      return group;
    }

    var spot = spotOf(row);
    if (!spot || !spot.host) return null;

    group = document.createElement('span');
    group.setAttribute(ATTR_GROUP, '1');
    group.__dycRow = row;

    if (spot.mode === 'block') {
      // 信息块末尾补一行，右对齐；不压商品名
      group.style.cssText = 'all:initial;display:flex;justify-content:flex-end;'
        + 'align-items:center;gap:4px;margin-top:2px;pointer-events:auto;visibility:inherit;';
    } else if (spot.mode === 'overlay') {
      // 互动行右端绝对定位：不参与整行排版，行高恒为 20px
      ensurePositioned(spot.host);
      // 不给 z-index：中控台切到「数据」时商品层没被隐藏，只是被上层卡片盖住，
      // 一旦抬层按钮就会穿到趋势图上面（2026-12-11 第二次事故），保持默认层叠。
      group.style.cssText = 'all:initial;display:inline-flex;align-items:center;'
        + 'gap:4px;position:absolute;right:0;top:50%;transform:translateY(-50%);'
        + 'white-space:nowrap;pointer-events:auto;visibility:inherit;';
    } else {
      // 兜底：跟宿主同一行追加（宿主通常是 flex 容器）
      group.style.cssText = 'all:initial;display:inline-flex;align-items:center;'
        + 'gap:4px;margin-left:10px;vertical-align:middle;flex:0 0 auto;'
        + 'white-space:nowrap;pointer-events:auto;visibility:inherit;';
    }

    spot.host.appendChild(group);
    if (typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.bind(group);
    fillButtons(group, row);
    return group;
  }

  /** 两枚按钮各自按 kind 判在不在，避免「只有 ID 没有货号」时永远不补齐 */
  function fillButtons(group, row) {
    var have = {};
    try {
      var list = group.querySelectorAll('[' + ATTR_BTN + ']');
      for (var k = 0; k < list.length; k++) have[list[k].getAttribute(ATTR_BTN)] = true;
    } catch (e) { have = {}; }

    // 先后按「商品ID 在左、货号 在右」建（橱窗 2026-12-01 用户定的组内顺序）
    if (!have.id) {
      var btnId = makeBtn('商品ID', 56, 'id', '点一下复制商品ID');
      bindClick(btnId, function () { onCopyId(btnId, group.__dycRow || row); });
      group.appendChild(btnId);
    }
    if (!have.code) {
      var btnCode = makeBtn('货号', 40, 'code', '点一下复制货号');
      bindClick(btnCode, function () { onCopyCode(btnCode, group.__dycRow || row, titleOf(group.__dycRow || row)); });
      group.appendChild(btnCode);
    }

    orderGroup(group);
  }

  /** 组内顺序固定为「商品ID 在左、货号 在右」，只补建一枚时也要纠正 */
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
    if (idBtn.nextElementSibling === codeBtn) return;
    try { group.insertBefore(idBtn, codeBtn); } catch (e) { /* 结构冻结，忽略 */ }
  }

  function allGroups() {
    var out = [];
    var list = roots(false);
    for (var i = 0; i < list.length; i++) {
      var found;
      try { found = list[i].querySelectorAll('[' + ATTR_GROUP + ']'); } catch (e) { continue; }
      for (var j = 0; j < found.length; j++) out.push(found[j]);
    }
    return out;
  }

  /** 行被虚拟滚动 / 平台重渲染换掉、或整层被切走隐藏后，清掉挂在旧行上的按钮组 */
  function cleanupGroups() {
    var list = allGroups();
    for (var i = list.length - 1; i >= 0; i--) {
      var g = list[i];
      if (!g || !g.parentNode) continue;
      var row = g.__dycRow;
      if (!row || !row.isConnected || !rowShown(row)) {
        if (typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.unbind(g);
        try { g.parentNode.removeChild(g); } catch (e) { /* 已随行移除 */ }
      }
    }
  }

  function restoreAll() {
    var list = allGroups();
    for (var i = 0; i < list.length; i++) {
      if (list[i] && typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.unbind(list[i]);
      if (list[i] && list[i].parentNode) list[i].parentNode.removeChild(list[i]);
    }

    // 还原被我们改成 position:relative 的互动行
    var rs = roots(true);
    for (var j = 0; j < rs.length; j++) {
      var hosts;
      try { hosts = rs[j].querySelectorAll('[data-dyc-wx-onsale-host]'); } catch (e) { hosts = []; }
      for (var k = 0; k < hosts.length; k++) {
        var host = hosts[k];
        var old = host.getAttribute('data-dyc-wx-onsale-pos') || '';
        host.style.position = old;
        host.removeAttribute('data-dyc-wx-onsale-pos');
        host.removeAttribute('data-dyc-wx-onsale-host');
      }
    }

    // 兜底清一遍标签（组没挂上但按钮已建出来的极端情况）
    for (var m = 0; m < rs.length; m++) {
      var btns;
      try { btns = rs[m].querySelectorAll('[' + ATTR_BTN + ']'); } catch (e2) { btns = []; }
      for (var n = 0; n < btns.length; n++) {
        if (btns[n] && btns[n].parentNode) btns[n].parentNode.removeChild(btns[n]);
      }
    }
  }

  /* ---------- 主流程 ---------- */

  function applyAll() {
    if (!enabled() || !isPage()) return;

    var list = rows();
    for (var i = 0; i < list.length; i++) {
      try { ensureGroup(list[i]); } catch (e) { /* 单行失败不影响其他行 */ }
    }
    cleanupGroups();

    // 遮挡判定要逐组做命中测试，别跟着每次 DOM 变动跑；300ms 一次足够
    if (Date.now() - occlusionAt > 300) {
      occlusionAt = Date.now();
      try { occlusion(); } catch (e) { /* 单组测不到不影响其他组 */ }
    }

    // 新出现的影子根（微前端重建）补挂观察器
    var rs = roots(false);
    for (var j = 0; j < rs.length; j++) watchRoot(rs[j]);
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
    } catch (e) { /* 根已移除，心跳会再来 */ }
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
    var rs = roots(true);
    for (var i = 0; i < rs.length; i++) watchRoot(rs[i]);
    applyAll();
  }

  function stop() {
    dropObservers();
    if (tailTimer !== null) { clearTimeout(tailTimer); tailTimer = null; }
    pending = false;
    rootsCache = null;
    rootsAt = 0;
    restoreAll();
  }

  /* ---------- 启停与订阅 ---------- */

  function syncPageAndFlag() {
    var shouldRun = enabled() && isPage();
    if (shouldRun && !active) { active = true; start(); }
    else if (!shouldRun && active) { active = false; stop(); }
    else if (shouldRun) applyAll();
  }

  dycReadFlags().then(function (f) {
    flags = f;
    prevOn = enabled();
    syncPageAndFlag();
  });

  if (typeof dycWatchFlags === 'function') {
    dycWatchFlags(function (f) {
      flags = f;
      var nowOn = enabled();
      if (prevOn !== null && nowOn !== prevOn && typeof toast === 'function') {
        toast(nowOn ? '已开启' : '已关闭', 'info', { source: '在售复制' });
      }
      prevOn = nowOn;
      syncPageAndFlag();
    });
  }
  if (typeof dycWatchPageScope === 'function') {
    dycWatchPageScope(isPage, function () { syncPageAndFlag(); });
  }

  // 2 秒兜底：微前端整体重建、shadow 根被换掉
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
  [800, 2000, 4000].forEach(function (ms) {
    setTimeout(function () {
      if (active) applyAll();
    }, ms);
  });

  // 自查出口（诊断报告用）
  try {
    window.dycWxOnsaleDiag = function () {
      var gs = allGroups();
      var hidden = 0;
      for (var i = 0; i < gs.length; i++) {
        if (gs[i] && gs[i].style && gs[i].style.visibility === 'hidden') hidden++;
      }
      return {
        page: isPage(),
        on: enabled(),
        rows: rows().length,
        groups: gs.length,
        hidden: hidden
      };
    };
  } catch (e) { /* 暴露不了只影响诊断 */ }
})();
