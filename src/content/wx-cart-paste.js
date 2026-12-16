/**
 * 视频号助手 · 粘贴加车（2026-12-12，评审稿 docs/design/视频号助手-粘贴加车-评审稿.html）
 * ============================================================
 * 【范围】用户 2026-12-11 定稿，评审稿 12-12 修订后开工：
 *   一个入口，粘贴混合内容（商品链接 / 商品ID / 货号款号 / 中英文关键词），
 *   逐行自动判型分流，**直接调平台接口提交**加入直播购物车 ——
 *   全程不模拟点击、不打开平台弹窗（母版 cart-paste / shop-paste 同款原则）。
 *   只做平台「添加商品」三路径中的 ①从橱窗添加 + ②从商品链接导入；
 *   链接通道 ≤30 条；③去选品中心不做。
 *
 * 【入口】2026-12-12 用户纠正：跟抖店 / 小红书母版一致 ——
 *   点一下按钮就**自己读剪贴板 → 判型 → 两条通道直提**，不弹输入面板、
 *   不要「开始添加」再确认一次。第一版按评审稿做了「弹面板 + 手贴 + 点确认」，
 *   是入口交互跑偏（母版从来是读剪贴板直提），此版改回直读：
 *     · 剪贴板读不到 / 空 → 消息盒如实报，不弹面板、不静默失效；
 *     · 剪贴板行数、链接条数超限 → 整批拦下先报数，绝不半批乱加。
 *   剪贴板走后台离屏文档代读（扩展 clipboardRead 权限）；页面直读只作兜底，
 *   因为内容脚本直读受页面 clipboard-read 约束，常拒绝或一直悬着。
 *
 * 【接口】四轮沙箱取样定稿（2026-12-12，评审稿接口附页）：
 *   公共：POST https://channels.weixin.qq.com/shop-faas/mmecfinderassistantnode/live/cgi/<接口>
 *         信封照抄平台当轮请求（wx-cart-paste-main.js 学，不写死）：
 *         baseReq.finderUsername / timestamp / scene:7 / reqScene:7 /
 *         _log_finder_id / _log_finder_uin / rawKeyBuff:"" / pluginSessionId:null；
 *         URL 的 _aid / _rid / _pageUrl 照抄形态（_rid 每次新造）。
 *   通道一（橱窗搜索）：search_products（queryWords = 输入原文）
 *                       → add_product_to_shelf（productId[] 数组原生批量）
 *   通道二（链接直提）：ec_batch_search_url（urls[] 数组原生批量，
 *                       微信短链 #微信小店://… 与商店链接同接口同参数）
 *                       → add_product_to_shelf_from_cps
 *                       （spuIds[] + infoList[] 按序配对，提交 1000 开头商品ID + 原链接）
 *   已在车：productRemindTips.remindTitle === '已加入直播'（搜索/解析响应自带）。
 *
 * 【判型】（评审稿第三节，行级分流，命中即停；不猜）
 *   ① 含 http(s):// 且域名在微信白名单（store.weixin.qq.com/shop/a/…、
 *      channels.weixin.qq.com 商品页形态）→ 链接（原样传入，不改写）；
 *      #微信小店:// / #小程序:// 短链形态 → 同为链接；
 *   ② 纯数字 ≥10 位 → 商品ID（平台ID 14… / 商品ID 1000…）；
 *   ③ 3~20 位字母数字组合（含字母即算，允许 - _ /）→ 货号（款号）；
 *   ④ 其余非空 → 关键词（取搜索第一条）；
 *   ⑤ 含 http 但域名不在白名单 → 不支持（不猜、不跳转，逐条报）。
 *
 * 【防误加】（评审稿接口附页；搜索是模糊匹配，我们不占便宜）
 *   商品ID：productId / outProductId 与输入**完全相等**；
 *   款号：标题里「独立段」完全相等（前后都是非字母数字，大小写不敏感）——
 *         标题末尾款号是其特例；带色号后缀（毛衣Y8913-8 里找 Y8913）也能命中；
 *         命中 >1 → 只报不加（多命中拦下）；
 *   关键词：取第一条（模糊本意），已在车则记「已在车」。
 *
 * 【请求通道】三梯队，逐个试到成功为止：
 *   ① 沙箱帧页面世界 XHR 中继（wx-cart-paste-main.js，平台校验注入自动生效，
 *      四轮取样实证业务请求只从这个 realm 发）；
 *   ② 顶层页面世界 XHR 中继（同 cookie，可能缺平台注入头）；
 *   ③ 隔离世界 fetch（同源，cookie 同带）。
 * ============================================================
 */
(function () {
  'use strict';

  if (window.__DYC_WX_CART_PASTE__) return;   // 防重入
  window.__DYC_WX_CART_PASTE__ = true;

  /* ---------- 常量 ---------- */

  var PAGE_RE = /^\/platform\/live\/(?:commodity\/onsale|liveBuild)(?:\/|[?#]|$)/;
  var LIVE_BUILD_RE = /^\/platform\/live\/liveBuild(?:\/|[?#]|$)/;
  var CGI_BASE = 'https://channels.weixin.qq.com/shop-faas/mmecfinderassistantnode/live/cgi/';
  var DEFAULT_PAGE_URL = 'https://channels.weixin.qq.com/micro/eccommerce/live/commodity/onsale/index';
  var MAIN_FILE = 'src/content/wx-cart-paste-main.js';

  var SRC_TAG = 'DYC_WX_PASTE';          // MAIN 中继上行 source
  var CMD_TAG = 'DYC_WX_PASTE_CMD';      // 隔离世界下行 source

  var BTN_ID = 'dyc-wxcartpaste-btn';
  /* 三控件共享的顶栏集群容器（靠左排，结束直播按钮留在最右） */
  var CLUSTER_ID = 'dyc-wx-tb-cluster';

  var MAX_LINKS = 30;                    // 用户定稿：链接最多 30 条
  var MAX_SEARCH_ADDS = 2;               // 用户 2026-12-12 补充定稿：搜索通道一次最多加 2 个
  var MAX_LINES = 40;                    // 直读剪贴板自带的防误触：整张文档被复制进来时整批拦下
  var ENV_WAIT = 2500;                   // 等中继报到的耐心
  var SEND_TIMEOUT = 15000;              // 单次接口超时（链接批量 30 条也够）

  /* 评审稿第三节：判型逐级命中即停。链接认「行内片段」（接口附页口径）：
     分享口令里嵌着链接也一样 —— 从行里提取链接 token 再判域名白名单 */
  var LINK_HOST_RE = /https?:\/\/[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+/ig;   // URL 是 ASCII 字符集，遇到中文自然截断
  var LINK_HOST_OK = /(^|\.)weixin\.qq\.com$/i;                 // 微信域白名单
  var SCHEME_LINK_RE = /#(?:微信小店|小程序):\/\/[^\s，。；、！？”“【（()）]+/g;  // 分享面板短链形态（店名含中文，只断空白与标点）
  var NUM_RE = /^\d{10,}$/;                                     // ② 商品ID：纯数字 ≥10 位
  var CODE_RE = /^[A-Za-z0-9][A-Za-z0-9\-_/]{2,19}$/;           // ③ 款号：3~20 位字母数字

  /** 提取行里的链接 token（短链 scheme 优先；http 按白名单挑微信域的） */
  function extractLink(raw) {
    var sm = raw.match(SCHEME_LINK_RE);
    if (sm && sm.length) return sm[0].replace(/[），。；、！？””]+$/, '');
    var httpTokens = raw.match(LINK_HOST_RE) || [];
    for (var i = 0; i < httpTokens.length; i++) {
      var t = httpTokens[i].replace(/[.,;:)）】！？。、””]+$/, '');
      var host = '';
      try {
        var hm = t.match(/^https?:\/\/([^/\s]+)/i);
        host = String((hm && hm[1]) || '').split('@').pop().split(':')[0].toLowerCase();
      } catch (e) { host = ''; }
      if (LINK_HOST_OK.test(host)) return t;
    }
    return null;
  }

  /** 一行输入 → {type, raw}；type ∈ link|id|code|kw|no|skip */
  function classifyLine(rawLine) {
    var raw = clean(rawLine);
    if (!raw) return { type: 'skip', raw: raw };

    // ⑤/① 链接：行内提取 token（短链 scheme 或微信域 http），原样传入不改写
    var link = extractLink(raw);
    if (link) return { type: 'link', raw: link };
    // 有 http 但全非微信域 → 不支持（不猜、不跳转，报整行）
    if (/(^|[^A-Za-z0-9])https?:\/\//i.test(raw)) return { type: 'no', raw: raw };

    if (NUM_RE.test(raw)) return { type: 'id', raw: raw };       // ②
    if (/[A-Za-z]/.test(raw) && CODE_RE.test(raw)) return { type: 'code', raw: raw };  // ③
    return { type: 'kw', raw: raw };                              // ④
  }

  var ALREADY_IN_CART = '已加入直播';    // 平台原话（取样实证）

  /* 定位 + 闪烁（抖店 paste 同款：加完/已在车都滚到眼前闪一下，别让人自己找） */
  var ROW_SEL = '.table-row-wrap';
  var ROW_TITLE_SEL = '.textoverflow-popover-wrap';
  var GLOW_ID = 'dyc-wxcartpaste-glow';
  var GLOW_STYLE_ID = 'dyc-wxcartpaste-glow-style';
  var GLOW_MS = 2600;

  /* ---------- 小工具 ---------- */

  function clean(s) {
    return String(s == null ? '' : s).replace(/\u00a0/g, ' ').trim();
  }

  function visible(el) {
    try {
      if (!el || !el.getBoundingClientRect) return false;
      var r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0;
    } catch (e) { return false; }
  }

  /** 自己注入的节点（防自认锚点） */
  function isOwn(el) {
    for (var n = el; n; n = n.parentNode) {
      if (n.nodeType === 1) {
        var id = '';
        try { id = n.id || ''; } catch (e0) { /* 跨文档访问可能炸 */ }
        if (id === BTN_ID || id === GLOW_ID) return true;
        try {
          if (n.hasAttribute && n.hasAttribute('data-dyc-wxcartpaste')) return true;
        } catch (e1) { /* 同上 */ }
      }
    }
    return false;
  }

  /* ---------- shadow DOM 穿透（wujie 微前端，wx-onsale-copy 同款） ---------- */

  function collectRoots() {
    var out = [];
    var budget = 20000;
    var queue = [document];
    while (queue.length && out.length < budget) {
      var root = queue.shift();
      if (!root) continue;
      out.push(root);
      try {
        if (root.querySelectorAll) {
          var els = root.querySelectorAll('*');
          for (var i = 0; i < els.length && out.length < budget; i++) {
            var el = els[i];
            if (el.shadowRoot) queue.push(el.shadowRoot);
            if (el.tagName === 'IFRAME') {
              try {
                var d = el.contentDocument;
                if (d) queue.push(d);
              } catch (e) { /* 跨域 iframe 不看 */ }
            }
          }
        }
      } catch (e2) { /* 单根失败不影响其余 */ }
    }
    return out;
  }

  function deepQueryAll(sel, force) {
    var out = [];
    var roots = force === false ? [document] : collectRoots();
    for (var r = 0; r < roots.length; r++) {
      try {
        var list = roots[r].querySelectorAll(sel);
        for (var i = 0; i < list.length; i++) out.push(list[i]);
      } catch (e) { /* 单根失败不影响其余 */ }
    }
    return out;
  }

  /** 元素的「直属文本」（不含子孙）—— 精确匹配按钮文案用 */
  function ownText(el) {
    var s = '';
    try {
      var nodes = el.childNodes || [];
      for (var i = 0; i < nodes.length; i++) {
        if (nodes[i].nodeType === 3) s += nodes[i].textContent || '';
      }
    } catch (e) { /* 跨文档取文本失败 */ }
    return clean(s);
  }

  /**
   * 文案叶子：整块文字正好等于目标，且**没有更内层**的同文案子元素。
   * 只看「整块文字相等」不行 —— 一层层单子元素的包装（行 / 工具栏 / 车卡）
   * 整块文字都等于这句话，按文档序最先撞上的是最外层那个容器。
   * 2026-12-11「按钮看不见」就是这个坑：「添加商品」被认成整张车卡，
   * 于是退到全页找「设置」，最后挂到了车卡外面的 [0,744]。
   */
  function isTextLeaf(el, text) {
    try {
      if (clean(el.textContent) !== text) return false;
      var kids = el.children || [];
      for (var i = 0; i < kids.length; i++) {
        if (clean(kids[i].textContent) === text) return false;   // 还有更内层的
      }
      return true;
    } catch (e) { return false; }
  }

  /** 同文案的宿主元素：span 包在 button 里时以 button 为准（普通 div 包装不爬） */
  function textHost(el, text) {
    var host = el;
    try {
      var p = el.parentElement;
      while (p && !isOwn(p) && clean(p.textContent) === text) {
        var tag = (p.tagName || '').toLowerCase();
        if (tag !== 'button' && tag !== 'a'
          && !(p.getAttribute && p.getAttribute('role') === 'button')) break;
        host = p;
        p = p.parentElement;
      }
    } catch (e0) { /* 归属判定失败就用原元素 */ }
    return host;
  }

  /**
   * 文案命中：直属文本正好是这句（「添加商品 ▼」这种带图标尾巴的认），
   * 或者整块文字正好是这句且已是最内层（「设置」外面包了几层 span 的认）。
   * 只认「最内层」，所以不会顺着单子元素的包装一路认到整张车卡。
   */
  function isTextMatch(el, text) {
    return ownText(el) === text || isTextLeaf(el, text);
  }

  /**
   * 精确文案找按钮：「布局设置 / 批量删除」这类带前后缀的不算「设置」。
   */
  function deepTextButton(text) {
    var nodes = deepQueryAll('button,a,[role="button"],div,span');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (isOwn(el) || !visible(el)) continue;
      if (!isTextMatch(el, text)) continue;
      return textHost(el, text);
    }
    return null;
  }

  /**
   * 范围内所有同文案按钮宿主（不外扩）。
   * 挂点必须这么找：全页能找到好几枚「设置」（侧边栏、弹层里都有），
   * 认错了按钮就挂到看不见的地方去（2026-12-11 用户报「没看到按钮」）。
   */
  function textButtonsIn(scope, text) {
    var out = [];
    if (!scope || !scope.querySelectorAll) return out;
    var nodes;
    try { nodes = scope.querySelectorAll('button,a,[role="button"],div,span'); }
    catch (e) { return out; }
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (isOwn(el) || !visible(el)) continue;
      if (!isTextMatch(el, text)) continue;
      var host = textHost(el, text);
      if (out.indexOf(host) < 0) out.push(host);
    }
    return out;
  }

  /* ---------- 判型与匹配（纯函数，自测直接调用） ----------
   * classifyLine / extractLink 定义在判型常量区（第 76 行起），此处不再重复 */

  /** 款号独立段匹配：前后必须是非字母数字（或行首行尾），大小写不敏感 */
  function codeInTitle(code, title) {
    if (!code || !title) return false;
    try {
      var esc = String(code).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp('(?:^|[^A-Za-z0-9])' + esc + '(?=$|[^A-Za-z0-9])', 'i').test(String(title));
    } catch (e) { return false; }
  }

  function isAlreadyInCart(p) {
    try {
      var t = p && p.productRemindTips && p.productRemindTips.remindTitle;
      return !!t && String(t).indexOf(ALREADY_IN_CART) > -1;
    } catch (e) { return false; }
  }

  /**
   * 通道一限额决策（纯函数，自测直接调用）：已加数 < 上限才允许再加。
   * 用户 2026-12-12 补充定稿：搜索通道一次最多加 2 个 —— 关键词 / 货号 / ID
   * 都可能拉错（货号同号多商品、关键词泛匹配会把整店拉进车），链接通道
   * 点对点一链一货，不设此限。已在车 / 多命中 / 重复的行不占名额。
   */
  function searchAddAllowed(addedCount, max) {
    var cap = (max == null ? MAX_SEARCH_ADDS : max);
    return (addedCount | 0) < cap;
  }

  /**
   * 防误加匹配。返回 {hits: [...], titles: [...]}——
   * id 严格相等；code 独立段相等（可多个，由调用方拦下）；kw 取第一条。
   */
  function matchProducts(q, products) {
    var list = Array.isArray(products) ? products : [];
    var hits = [];
    if (q.type === 'id') {
      for (var i = 0; i < list.length; i++) {
        var p = list[i];
        if (String(p.productId || '') === q.raw || String(p.outProductId || '') === q.raw) hits.push(p);
      }
    } else if (q.type === 'code') {
      for (var j = 0; j < list.length; j++) {
        var t = (list[j] && (list[j].title || list[j].spuName || '')) || '';
        if (codeInTitle(q.raw, t)) hits.push(list[j]);
      }
    } else if (q.type === 'kw') {
      if (list.length) hits.push(list[0]);
    }
    var titles = [];
    for (var k = 0; k < hits.length && k < 3; k++) {
      titles.push(String((hits[k] && (hits[k].title || hits[k].spuName)) || '（无标题）').slice(0, 40));
    }
    return { hits: hits, titles: titles };
  }

  /* ---------- 请求构建（纯函数） ---------- */

  function newRid() {
    // 平台形态：xxxxxxxx-xxxxxxxx（16 位小写十六进制）
    var hex = '0123456789abcdef';
    var s = '';
    for (var i = 0; i < 16; i++) s += hex.charAt(Math.floor(Math.random() * 16));
    return s.slice(0, 8) + '-' + s.slice(8);
  }

  function newAid() {
    try {
      if (window.crypto && window.crypto.randomUUID) return window.crypto.randomUUID();
    } catch (e) { /* 老内核退手搓 */ }
    var hex = '0123456789abcdef';
    var s = '';
    for (var i = 0; i < 32; i++) s += hex.charAt(Math.floor(Math.random() * 16));
    return s.slice(0, 8) + '-' + s.slice(8, 12) + '-' + s.slice(12, 16) + '-' + s.slice(16, 20) + '-' + s.slice(20);
  }

  /** 业务 CGI URL：_aid / _pageUrl 照抄平台，_rid 每次新造（纯函数） */
  function buildUrl(env, cgiName) {
    var aid = (env && env.aid) || newAid();
    var pageUrl = (env && env.pageUrl) || DEFAULT_PAGE_URL;
    return CGI_BASE + cgiName + '?_aid=' + encodeURIComponent(aid)
      + '&_rid=' + encodeURIComponent(newRid())
      + '&_pageUrl=' + encodeURIComponent(pageUrl);
  }

  /**
   * 公共信封：能学的全从平台当轮请求抄（env），学不到的用取样定稿值兜底。
   * timestamp 每次现取 —— 平台会校验新鲜度。
   */
  function buildEnvelope(env) {
    var finder = (env && (env.finderUsername || env.logFinderId)) || '';
    var e = {
      baseReq: { finderUsername: finder },
      timestamp: String(Date.now()),
      _log_finder_id: finder,
      _log_finder_uin: (env && env.logFinderUin) || '',
      rawKeyBuff: '',
      pluginSessionId: null,
      scene: (env && env.scene != null) ? env.scene : 7,
      reqScene: (env && env.reqScene != null) ? env.reqScene : 7
    };
    return e;
  }

  /** 各接口请求体（公共信封 + 接口字段；字段以四轮取样为准） */
  function buildBody(env, cgiName, fields) {
    var body = buildEnvelope(env);
    for (var k in fields) {
      if (Object.prototype.hasOwnProperty.call(fields, k)) body[k] = fields[k];
    }
    return body;
  }

  /** 平台响应 → 商品数组（路径兜了几层，取样形态是 data.products） */
  function parseSearchResp(json) {
    try {
      if (json && json.data && Array.isArray(json.data.products)) return json.data.products;
      if (json && Array.isArray(json.products)) return json.products;
    } catch (e) { /* 形态变化就当没有 */ }
    return [];
  }

  /**
   * 链接解析响应 → 每条链接的结果。searchUrlRespList[] 每项带原 url 回显，
   * 先按 url 配对、对不上再按序号兜（评审稿⑤）。
   * 返回 [{link, ok, spuId, name, inCart, err}]
   */
  function pickLinkResult(resp, links) {
    var out = [];
    var list = (resp && (resp.searchUrlRespList || resp.data && resp.data.searchUrlRespList)) || [];
    for (var i = 0; i < links.length; i++) {
      var link = links[i];
      var it = null;
      for (var j = 0; j < list.length; j++) {
        if (String(list[j] && list[j].url || '') === link) { it = list[j]; break; }
      }
      if (!it && list[i]) it = list[i];

      var r = { link: link, ok: false, spuId: '', name: '', inCart: false, err: '' };
      var ret = it ? it.ret : undefined;
      var item = (it && (it.item || it)) || {};
      var remind = (it && it.productRemindTips && it.productRemindTips.remindTitle) || '';

      if (remind && remind.indexOf(ALREADY_IN_CART) > -1) r.inCart = true;

      var spu = String(item.spuId || (item.item && item.item.spuId) || '');
      var name = String((item.desc && item.desc.spuName) || item.spuName || item.title || '');

      if ((ret === 0 || ret === '0') && spu) {
        r.ok = true;
        r.spuId = spu;
        r.name = name;
      } else {
        r.err = remind || (item.errMsg || (it && it.errMsg) || '')
          || (ret != null ? '解析失败(ret=' + ret + ')' : '平台没有返回这条的解析结果');
      }
      out.push(r);
    }
    return out;
  }

  /** 平台失败响应 → 人话（数量类失败用母版口径） */
  function explainFail(json, status, text) {
    var msg = '';
    try {
      var d = json && json.data;
      msg = (d && (d.msg || d.errMsg || d.message))
        || (json && (json.errMsg || json.message || json.errmsg))
        || '';
    } catch (e) { msg = ''; }
    if (!msg) {
      try { msg = (text || '').slice(0, 120); } catch (e2) { msg = ''; }
    }
    if (!msg) msg = 'HTTP ' + status;
    if (/上限|已满|最多|超限|超出/.test(msg)) return '车满了先删几个：' + msg;
    return msg;
  }

  /* ---------- 自测钩子（只读纯函数，页面行为不依赖） ---------- */

  try {
    window.__dycWxCartPasteTest = {
      classifyLine: classifyLine,
      matchProducts: matchProducts,
      codeInTitle: codeInTitle,
      isAlreadyInCart: isAlreadyInCart,
      buildUrl: buildUrl,
      buildEnvelope: buildEnvelope,
      buildBody: buildBody,
      parseSearchResp: parseSearchResp,
      pickLinkResult: pickLinkResult,
      explainFail: explainFail,
      searchAddAllowed: searchAddAllowed,
      placementOk: placementOk,
      placementOkRight: placementOkRight,
      sameRowRect: sameRowRect,
      findAnchors: findAnchors,
      readToolLook: readToolLook,
      applyToolLook: applyToolLook,
      isLiveBuild: isLiveBuild,
      addGoodsCandidates: addGoodsCandidates,
      rowSetButton: rowSetButton,
      describe: describe,
      cardOf: cardOf,
      planFromText: planFromText,
      buildResultCopy: buildResultCopy,
      joinNames: joinNames,
      shortName: shortName,
      findRowByTitle: findRowByTitle,
      MAX_SEARCH_ADDS: MAX_SEARCH_ADDS,
      MAX_LINES: MAX_LINES,
      MAX_LINKS: MAX_LINKS,
      newRid: newRid,
      PAGE_RE: PAGE_RE
    };
  } catch (e) { /* 暴露不了只影响自测 */ }

  /* ---------- MAIN 中继客户端 ---------- */

  var seq = 0;
  var pending = {};          // id → {resolve, timer}
  var readyFrames = [];      // 报到过的沙箱帧窗口（优先级 ①）
  var relayChecked = false;  // 本会话已注入过（重注入幂等，成本低，允许重试）
  var relayBroken = false;   // 整轮注入都失败 → 直接走顶层/隔离兜底

  window.addEventListener('message', function (ev) {
    var m = ev.data;
    if (!m || m.source !== SRC_TAG) return;

    if (m.type === 'frameReady') {
      // 帧报到：记下来（去重）
      if (ev.source && readyFrames.indexOf(ev.source) < 0) readyFrames.push(ev.source);
      return;
    }

    var id = m.id;
    var p = pending[id];
    if (!p) return;
    clearTimeout(p.timer);
    delete pending[id];

    if (m.type === 'sendResult') p.resolve({ status: m.status, text: m.text });
    else p.resolve({ status: 0, text: '[无响应]', extra: m });
  });

  function callRelay(win, cmd, timeout) {
    var id = ++seq;
    cmd.id = id;
    return new Promise(function (resolve) {
      var timer = setTimeout(function () {
        if (pending[id]) { delete pending[id]; resolve({ status: 0, text: '[超时]' }); }
      }, timeout || SEND_TIMEOUT);
      pending[id] = { resolve: resolve, timer: timer };
      try { win.postMessage(cmd, '*'); }
      catch (e) {
        clearTimeout(timer);
        delete pending[id];
        resolve({ status: 0, text: '[postMessage 失败:' + (e && e.message) + ']' });
      }
    });
  }

  /** 同源沙箱帧集合（window.frames 直读；报到帧优先） */
  function frameWindows() {
    var out = readyFrames.slice();
    try {
      var fs = window.frames || [];
      for (var i = 0; i < fs.length; i++) {
        try {
          var w = fs[i];
          if (w && w.location && String(w.location.origin) === String(location.origin)
            && out.indexOf(w) < 0) out.push(w);
        } catch (e) { /* 跨域帧跳过 */ }
      }
    } catch (e2) { /* frames 读不到就算了 */ }
    return out;
  }

  /** 注入 MAIN 中继：script 标签（同源帧）+ 后台 allFrames 直注，双通道幂等 */
  function injectRelay() {
    if (relayChecked || relayBroken) return Promise.resolve();
    relayChecked = true;
    var tasks = [];

    // ① 同源帧写 script 标签（老内核可用；页面 CSP 可能拦，拦了有 ②）
    var iframes = deepQueryAll('iframe');
    for (var i = 0; i < iframes.length; i++) {
      (function (fr) {
        try {
          var d = fr.contentDocument;
          if (!d || !d.documentElement) return;
          if (d.getElementById('dyc-wxcartpaste-main-injected')) return;
          var s = d.createElement('script');
          s.id = 'dyc-wxcartpaste-main-injected';
          s.src = chrome.runtime.getURL(MAIN_FILE);
          d.documentElement.appendChild(s);
        } catch (e) { /* 跨域帧跳过 */ }
      })(iframes[i]);
    }

    // ② 后台 allFrames 直注（内核 95+；CSP 拦不住）
    try {
      tasks.push(new Promise(function (resolve) {
        var done = false;
        var t = setTimeout(function () { if (!done) { done = true; resolve(); } }, 4000);
        try {
          chrome.runtime.sendMessage({ type: 'dyc:wxPasteMainFrames' }, function (resp) {
            clearTimeout(t);
            if (!done) { done = true; resolve(); }
            if (!resp || !resp.ok) relayBroken = true;   // 后台也注不进 → 本会话别再试
          });
        } catch (e) { clearTimeout(t); if (!done) { done = true; resolve(); relayBroken = true; } }
      }));
    } catch (e2) { relayBroken = true; }

    return Promise.all(tasks);
  }

  /**
   * 学信封：帧 → 顶层，第一个带「我是谁」的胜出；字段互补合并。
   * 顺带把顶层 mmdata 的 _log_finder_id 补给帧信封（finderUsername 同形态）。
   */
  function getEnv() {
    var wins = frameWindows();
    var chain = [];
    for (var i = 0; i < wins.length; i++) chain.push(callRelay(wins[i], { source: CMD_TAG, type: 'env' }, ENV_WAIT));
    chain.push(callRelay(window, { source: CMD_TAG, type: 'env' }, 800));   // 顶层 MAIN 兜底

    return Promise.all(chain).then(function (rs) {
      var merged = {};
      for (var j = 0; j < rs.length; j++) {
        var e = rs[j] && rs[j].extra && rs[j].extra.env;
        if (!e) continue;
        for (var k in e) {
          if (Object.prototype.hasOwnProperty.call(e, k)
            && e[k] !== null && e[k] !== '' && merged[k] == null) merged[k] = e[k];
        }
      }
      if (!merged.finderUsername && merged.logFinderId) merged.finderUsername = merged.logFinderId;
      return merged;
    });
  }

  /** 链接映射（本地兜底）：帧 + 顶层合并 */
  function getLinkMaps() {
    var wins = frameWindows();
    var chain = [];
    for (var i = 0; i < wins.length; i++) chain.push(callRelay(wins[i], { source: CMD_TAG, type: 'links' }, ENV_WAIT));
    chain.push(callRelay(window, { source: CMD_TAG, type: 'links' }, 800));
    return Promise.all(chain).then(function (rs) {
      var merged = {};
      for (var j = 0; j < rs.length; j++) {
        var mp = rs[j] && rs[j].extra && rs[j].extra.map;
        if (!mp) continue;
        for (var k in mp) {
          if (Object.prototype.hasOwnProperty.call(mp, k) && !merged[k]) merged[k] = mp[k];
        }
      }
      return merged;
    });
  }

  /** 发请求：帧 → 顶层 → 隔离 fetch，逐梯队试到有 HTTP 响应为止 */
  function sendViaRelay(url, bodyText) {
    var wins = frameWindows();
    var attempts = [];
    for (var i = 0; i < wins.length; i++) attempts.push(wins[i]);
    attempts.push(window);

    var p = Promise.resolve({ status: 0, text: '[未发]' });
    for (var j = 0; j < attempts.length; j++) {
      (function (w) {
        p = p.then(function (last) {
          if (last && last.status >= 200 && last.status < 300) return last;
          return callRelay(w, { source: CMD_TAG, type: 'send', url: url, method: 'POST', body: bodyText });
        });
      })(attempts[j]);
    }
    return p.then(function (last) {
      if (last && last.status >= 200 && last.status < 300) return last;
      return isolatedFetch(url, bodyText);   // ③ 隔离世界兜底
    });
  }

  /** 隔离世界 fetch：同源、cookie 同带；缺平台注入头，所以排第三 */
  function isolatedFetch(url, bodyText) {
    return new Promise(function (resolve) {
      var done = false;
      var timer = setTimeout(function () { if (!done) { done = true; resolve({ status: 0, text: '[超时]' }); } }, SEND_TIMEOUT);
      try {
        fetch(url, {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json;charset=UTF-8' },
          body: bodyText
        }).then(function (r) {
          return r.text().then(function (t) {
            clearTimeout(timer);
            if (!done) { done = true; resolve({ status: r.status, text: t }); }
          });
        }, function () {
          clearTimeout(timer);
          if (!done) { done = true; resolve({ status: 0, text: '[网络失败]' }); }
        });
      } catch (e) {
        clearTimeout(timer);
        if (!done) { done = true; resolve({ status: 0, text: '[fetch 异常:' + (e && e.message) + ']' }); }
      }
    });
  }

  /** 一次业务调用：buildUrl + buildBody → 中继 → JSON */
  function callApi(envInfo, cgiName, fields) {
    var url = buildUrl(envInfo, cgiName);
    var body = buildBody(envInfo, cgiName, fields);
    var text = JSON.stringify(body);
    return sendViaRelay(url, text).then(function (r) {
      var json = null;
      try { json = JSON.parse(r.text); } catch (e) { json = null; }
      if (r.status >= 200 && r.status < 300 && json) return { ok: true, json: json, status: r.status, text: r.text };
      return { ok: false, status: r.status, text: r.text, json: json };
    });
  }

  /* ---------- 消息盒（dialog.js 全局，兜底降级 console） ---------- */

  function say(message, type, opts) {
    try {
      if (typeof setStatus === 'function') { setStatus(message, type, opts || {}); return; }
    } catch (e) { /* 消息盒异常不拦功能 */ }
    try { console.log('[粘贴加车]', type || '', message); } catch (e2) { /* 最后一道 */ }
  }

  /* 过程不占消息盒（用户 2026-12-12：一次加车只留一条结论）——
     进度只写在按钮上：转圈「读剪贴板」→「添加中 n/m」→ ✓ / ✗。 */

  /* ---------- 按钮 UI（无面板：点一下就直读剪贴板直提） ---------- */

  var btn = null;
  var busy = false;
  var resultTimer = null;

  var ICON_CLIP = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>';
  var ICON_SPIN = '<svg class="dyc-wxcartpaste-spin" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.2-8.56"/></svg>';
  var ICON_OK = '<svg class="dyc-wxcartpaste-result" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#07c160" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  var ICON_BAD = '<svg class="dyc-wxcartpaste-result" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f54a45" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  var STYLE_TEXT = [
    '#' + BTN_ID + '{',
    '  box-sizing: border-box; width: 96px; min-width: 96px; max-width: 96px;',
    '  height: 32px; padding: 0 10px; flex: 0 0 auto;',
    /* 2026-12-11 用户截图：按钮紧贴「设置」像连在一起 —— 右侧留 20px 断口，
       跟平台「设置 / 批量删除」之间的空档同量级 */
    '  margin: 0 20px 0 0;',
    '  display: inline-flex; align-items: center; justify-content: center; gap: 5px;',
    '  background: #ffffff; color: #07c160; border: 1px solid #07c160; border-radius: 4px;',
    '  font-size: 13px; line-height: 30px; white-space: nowrap; cursor: pointer;',
    '  font-family: "PingFang SC","Microsoft YaHei",sans-serif;',
    '}',
    /* 三控件共享集群：靠左排，结束直播按钮留在最右。
       右侧 12px 内边距是固定「断口」：集群靠 margin-right:auto 顶开结束直播，
       行里一挤（循环讲解贴片挂上后实测）auto 会缩成 0，加车就贴到结束直播上
       （2026-12-16 用户截图零间距）。内边距不随 auto 消失，最少留 12px。 */
    '#' + CLUSTER_ID + '{',
    '  display: inline-flex; align-items: center; gap: 8px; margin-right: auto; flex: 0 0 auto;',
    '  padding-right: 12px;',
    '}',
    /* 中控台顶栏模式（旧挂点保留）：跟搜索条 / 定位盒同一套紧凑高度 */
    '#' + BTN_ID + '.dyc-wx-tb{',
    '  width: auto; min-width: 96px; max-width: none; height: 36px; padding: 0 12px;',
    '  margin: 0; line-height: 34px; align-self: center;',
    '}',
    /* 中控台小黄车工具栏模式（2026-12-16 用户定）：插在「添加商品」右边、当原生按钮的
     * 同行兄弟，后面的原生按钮自然右移。圆角 / 高度 / 右边距按锚点计算样式现量抄过来
     * （--dyc-wxcart-tool-* 由 applyToolLook 写在内联变量里），弧度跟左右邻钮一致不出戏。 */
    '#' + BTN_ID + '.dyc-wx-tool{',
    '  width: auto; min-width: 96px; max-width: none;',
    '  height: var(--dyc-wxcart-tool-h, 40px); padding: 0 12px;',
    '  margin: 0 var(--dyc-wxcart-tool-mr, 0px) 0 0;',
    '  border-radius: var(--dyc-wxcart-tool-radius, 4px);',
    '  line-height: 1; align-self: center; vertical-align: middle;',
    '}',
    '#' + BTN_ID + ':hover{ background: #f0faf4; }',
    '#' + BTN_ID + ':active{ background: #e2f5ea; }',
    '#' + BTN_ID + '[disabled]{ opacity: .55; cursor: default; }',
    '#' + BTN_ID + ' .dyc-wxcartpaste-spin{ animation: dyc-wxcartpaste-rotate .8s linear infinite; }',
    '@keyframes dyc-wxcartpaste-rotate{ to{ transform: rotate(360deg); } }',
    /* 结果态整块换图标（抖店母版同款描边动画） */
    '.dyc-wxcartpaste-result path{ stroke-dasharray: 36; animation: dyc-wxcartpaste-draw .38s ease-out; }',
    '@keyframes dyc-wxcartpaste-draw{ from{ stroke-dashoffset: 36; } to{ stroke-dashoffset: 0; } }',
    '@media (prefers-reduced-motion: reduce){',
    '  #' + BTN_ID + ' .dyc-wxcartpaste-spin{ animation: none; }',
    '  .dyc-wxcartpaste-result path{ animation: none; }',
    '}'
  ].join('\n');

  function ensureStyle(root) {
    try {
      if (root.getElementById && root.getElementById('dyc-wxcartpaste-style')) return;
      var st = document.createElement('style');
      st.id = 'dyc-wxcartpaste-style';
      st.textContent = STYLE_TEXT;
      (root.head || root.documentElement || root).appendChild(st);
    } catch (e) { /* 样式失败只影响观感 */ }
  }

  function buttonHostRoot() {
    // 跟按钮同一渲染树（可能在 shadowRoot 里），样式也进同一处
    try {
      var n = btn && btn.getRootNode ? btn.getRootNode() : null;
      if (n && n !== document) return n;
    } catch (e) { /* 回退 document */ }
    return document;
  }

  /* ---------- 挂点（2026-12-11 第三版：车卡不再是门槛） ----------
   * 用户连报两轮「没看到粘贴加车的按钮」，诊断报告两轮都指向挂点：
   *   第一轮：全页兜底找「设置」，命中侧边栏那枚（实测按钮落在 [0,744]，页面左下角）；
   *   第二轮（08cbca0）：改成「必须落在车卡里」，可 `.live-ec__card` 是中控台
   *     （/platform/live/liveBuild）的类名，**在售页（commodity/onsale）没有**，
   *     于是「添加商品」一认到就被置空，anchors 永远为空
   *     （诊断原话：车卡里既没找到「设置」也没找到「添加商品」，试了 29 拍）。
   * 现在：车卡只用来量边界，**不作挂点门槛**；只认「可见的 添加商品」，
   * 同行找「设置」插到它左边，找不到就直接插「添加商品」左边；
   * 插完照旧量几何，不过就摘掉。 */

  var CARD_SEL = '.live-ec__card, .live-ec, .commodity-list-wrap';

  function cardOf(el) {
    try { return (el && el.closest) ? el.closest(CARD_SEL) : null; } catch (e) { return null; }
  }

  /** 两个矩形是否同一行（纵向中心差不过半行高）—— 纯函数 */
  function sameRowRect(ra, rb) {
    if (!ra || !rb || !(ra.height > 0) || !(rb.height > 0)) return false;
    var center = Math.abs((ra.top + ra.height / 2) - (rb.top + rb.height / 2));
    return center <= Math.max(12, Math.min(ra.height, rb.height) / 2);
  }

  function sameRow(a, b) {
    try {
      return sameRowRect(a.getBoundingClientRect(), b.getBoundingClientRect());
    } catch (e) { return false; }
  }

  /**
   * 挂点几何校验（纯函数，自测直接调用）：按「插在锚点左边」量。
   * 必须同一行、紧贴锚点左侧、整颗落在车卡与视口内 —— 任何一条不满足都不认。
   */
  function placementOk(b, a, card, vw) {
    if (!b || !a) return false;
    if (!(b.width > 0 && b.height > 0)) return false;
    if (!sameRowRect(b, a)) return false;
    if (b.right > a.left + 2) return false;            // 必须在锚点左边
    if (a.left - b.right > 260) return false;          // 离太远也是跑偏
    if (card && (b.left < card.left - 2 || b.right > card.right + 2)) return false;
    if (b.left < -1 || (vw > 0 && b.right > vw + 1)) return false;
    return true;
  }

  /**
   * 挂点几何校验（右侧版 · 2026-12-16 中控台小黄车工具栏）：
   * 必须跟「添加商品」同一行、紧贴其右侧（按钮在锚点右边），整颗在车卡与视口内。
   */
  function placementOkRight(b, a, card, vw) {
    if (!b || !a) return false;
    if (!(b.width > 0 && b.height > 0)) return false;
    if (!sameRowRect(b, a)) return false;
    if (b.left < a.right - 2) return false;            // 必须在锚点右边
    if (b.left - a.right > 120) return false;          // 离太远也是跑偏（正常 0~16px 间距）
    if (b.height > 60) return false;
    if (card && (b.left < card.left - 2 || b.right > card.right + 2)) return false;
    if (b.left < -1 || (vw > 0 && b.right > vw + 1)) return false;
    return true;
  }

  function describe(el) {
    try {
      if (!el) return '';
      var s = String(el.tagName || '?').toLowerCase();
      if (el.id) s += '#' + el.id;
      var c = String(el.className || '').split(/\s+/).filter(Boolean).slice(0, 3).join('.');
      if (c) s += '.' + c;
      return s;
    } catch (e) { return '?'; }
  }

  /**
   * 锚点必须压在可点击外壳上：span 包在 button 里就爬到最外层 button/a，
   * 绝不把我们的按钮插进别人的 button 内部（嵌套按钮真机点不动）。
   * 只往上爬 8 层，且祖先文字里还得含这句文案。
   */
  function clickableHost(el, text) {
    var host = el;
    try {
      var p = el;
      for (var up = 0; p && up < 8; up++) {
        var tag = String(p.tagName || '').toLowerCase();
        var role = (p.getAttribute && p.getAttribute('role')) || '';
        if (tag === 'button' || tag === 'a' || role === 'button') host = p;
        var parent = p.parentElement;
        if (!parent || clean(parent.textContent).indexOf(text) < 0) break;
        p = parent;
      }
    } catch (e) { /* 用原元素 */ }
    return host;
  }

  function isLiveBuild() {
    try { return LIVE_BUILD_RE.test(String(location.pathname || '')); } catch (e) { return false; }
  }

  /** 全页可见的「添加商品」宿主（去重）—— 平台的工具栏主按钮 */
  function addGoodsCandidates() {
    var out = [];
    var nodes = deepQueryAll('button,a,[role="button"],div,span');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (isOwn(el) || !visible(el)) continue;
      if (!isTextMatch(el, '添加商品')) continue;
      var host = clickableHost(textHost(el, '添加商品'), '添加商品');
      if (out.indexOf(host) < 0) out.push(host);
    }
    return out;
  }

  /**
   * 跟「添加商品」同一行的「设置」，横向间距不超过 maxGap（默认 400）。
   * 侧边栏 / 弹层里那些同名按钮都隔着好几行，sameRow 直接否掉 ——
   * 第一轮挂到 [0,744] 的根因就在这。
   */
  function rowSetButton(addBtn, maxGap) {
    var cap = (maxGap == null ? 400 : maxGap);
    var best = null;
    var bestGap = 1e9;
    var scope = addBtn && addBtn.parentElement;
    for (var up = 0; scope && up < 4; up++) {
      var sets = textButtonsIn(scope, '设置');
      for (var i = 0; i < sets.length; i++) {
        var s = sets[i];
        if (s === addBtn || (s.contains && s.contains(addBtn))) continue;
        if (!sameRow(s, addBtn)) continue;
        var gap = 0;
        try {
          var rs = s.getBoundingClientRect();
          var ra = addBtn.getBoundingClientRect();
          gap = rs.right <= ra.left ? (ra.left - rs.right)
            : (rs.left >= ra.right ? (rs.left - ra.right) : 0);
        } catch (e) { gap = 0; }
        if (gap > cap) continue;
        if (gap < bestGap) { best = s; bestGap = gap; }
      }
      if (best) break;
      scope = scope.parentElement;
    }
    return best;
  }

  /** 多枚「添加商品」时挑最像工具栏那枚：button 外壳 + weui 主按钮 + 同行有「设置」 */
  function anchorScore(el) {
    var s = 0;
    var tag = String(el.tagName || '').toLowerCase();
    var cls = String(el.className || '');
    if (tag === 'button') s += 6;
    if (/weui-desktop-btn/.test(cls)) s += 4;
    if (/ec-tool-item/.test(cls)) s += 4;   // 视频号中控台小黄车工具栏按钮
    if (/primary/i.test(cls)) s += 2;
    if (cardOf(el)) s += 2;                 // 在车卡里的那枚更像真入口
    if (rowSetButton(el, 400)) s += 4;
    return s;
  }

  /**
   * 兜底：整页认不到「添加商品」（平台改文案/改结构）时，
   * 退到工具栏铁三角的另一颗 —— 跟「批量删除」同一行的「设置」。
   * 只在「添加商品」彻底找不到时才走这里，正常情况不参与。
   */
  function toolbarSetFallback() {
    var nodes = deepQueryAll('button,a,[role="button"],div,span');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (isOwn(el) || !visible(el)) continue;
      if (!isTextMatch(el, '批量删除')) continue;
      var host = clickableHost(textHost(el, '批量删除'), '批量删除');
      var set = rowSetButton(host, 400);
      if (set) return set;
    }
    return null;
  }

  /**
   * 候选挂点：只认「添加商品」，不再要求车卡祖先。
   *   ① 同行有「设置」→ 插到「设置」左边（评审稿定稿挂点）；
   *   ② 没「设置」→ 插到「添加商品」左边，仍在工具栏那一行。
   */
  function findAnchors() {
    var out = [];
    var cands = addGoodsCandidates();
    if (!cands.length) {
      if (isLiveBuild()) return out;       // 中控台只认「添加商品」（不再退回别处）
      var fb = toolbarSetFallback();
      if (fb) out.push(fb);
      return out;
    }
    var best = null;
    var bestScore = -1;
    for (var i = 0; i < cands.length; i++) {
      var sc = anchorScore(cands[i]);
      if (sc > bestScore) { bestScore = sc; best = cands[i]; }
    }
    if (isLiveBuild()) {
      /* 2026-12-16 用户令：中控台「粘贴加车」插到小黄车工具栏【添加商品】右边，
       * 其他原生按钮（搜索 / 待播商品 / 优惠券 / 分类…）自然往右排。 */
      if (best) out.push(best);
      return out;
    }
    out.push(rowSetButton(best, 400) || best);
    return out;
  }

  /** 读锚点按钮的外观参数（纯读取）：圆角是用户明确点名的「弧度跟左右邻钮一致」，
   *  高度与右外边距一并抄，保证插进工具栏后与原生按钮同高、同间距。 */
  function readToolLook(anchor) {
    var out = { radius: '', height: '', marginRight: '' };
    if (!anchor) return out;
    try {
      var doc = anchor.ownerDocument || document;
      var w = doc.defaultView || window;
      var cs = w.getComputedStyle(anchor);
      if (!cs) return out;
      var radius = String(cs.borderRadius || '').trim();
      if (radius) out.radius = radius;
      var h = String(cs.height || '').trim();
      if (/^\d+(?:\.\d+)?px$/.test(h)) out.height = h;
      var mr = String(cs.marginRight || '').trim();
      if (/^-?\d+(?:\.\d+)?px$/.test(mr)) out.marginRight = mr;
    } catch (e) { /* 量不到就用样式表默认值 */ }
    return out;
  }

  /** 把锚点外观参数写到我们的按钮上（内联 CSS 变量 + `.dyc-wx-tool` 规则消费） */
  function applyToolLook(anchor) {
    if (!btn || !anchor) return;
    var look = readToolLook(anchor);
    try {
      btn.style.removeProperty('--dyc-wxcart-tool-radius');
      btn.style.removeProperty('--dyc-wxcart-tool-h');
      btn.style.removeProperty('--dyc-wxcart-tool-mr');
      if (look.radius) btn.style.setProperty('--dyc-wxcart-tool-radius', look.radius);
      if (look.height) btn.style.setProperty('--dyc-wxcart-tool-h', look.height);
      if (look.marginRight) btn.style.setProperty('--dyc-wxcart-tool-mr', look.marginRight);
    } catch (e) { /* 忽略 */ }
  }

  function buildButton() {
    var b = document.createElement('button');
    b.type = 'button';
    b.id = BTN_ID;
    b.setAttribute('data-dyc-wxcartpaste', '1');
    b.title = '粘贴加车：先复制链接 / 商品ID / 货号 / 关键词，点一下自动读剪贴板分流加入购物车（不打开平台弹窗）';
    b.innerHTML = ICON_CLIP + '<span>粘贴加车</span>';
    b.addEventListener('mousedown', function (e) { if (e) e.preventDefault(); });
    b.addEventListener('dblclick', function (e) { if (e) { e.preventDefault(); e.stopPropagation(); } });
    b.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      run();          // 点了就读剪贴板直提：不弹面板、不要二次确认（母版同款）
    });
    return b;
  }


  /** 读剪贴板阶段的状态：图标转起来、文案说清在干什么 */
  function setBtnReading() {
    if (!btn) return;
    if (resultTimer) { clearTimeout(resultTimer); resultTimer = null; }   // 上一轮的结果还原定时器别来抢按钮
    btn.disabled = true;
    btn.innerHTML = ICON_SPIN + '<span>读剪贴板</span>';
  }

  function setBtnRunning(cur, total) {
    if (!btn) return;
    if (resultTimer) { clearTimeout(resultTimer); resultTimer = null; }
    btn.disabled = true;
    btn.innerHTML = ICON_SPIN + '<span>添加中 ' + (total > 0 ? cur + '/' + total : '') + '</span>';
  }

  function setBtnResult(ok) {
    if (!btn) return;
    btn.innerHTML = ok ? ICON_OK : ICON_BAD;
    if (resultTimer) clearTimeout(resultTimer);
    resultTimer = setTimeout(function () {
      if (!btn) return;
      btn.disabled = false;
      btn.innerHTML = ICON_CLIP + '<span>粘贴加车</span>';
    }, 2500);
  }

  /* ---------- 剪贴板（后台离屏文档代读，页面直读兜底） ---------- */

  /**
   * 读剪贴板：内容脚本直读受页面 clipboard-read 约束（多数页面拒绝或一直悬着），
   * 走后台离屏文档代读（扩展 clipboardRead 权限，shop-paste 同款）；失败退回直读；
   * 3 秒兜底，绝不挂死（按钮卡在「读剪贴板」比报错更难查）。
   */
  function readClipboardText() {
    return new Promise(function (resolve, reject) {
      var done = false;
      var timer = setTimeout(function () {
        if (done) return;
        done = true;
        reject(new Error('读取超时'));
      }, 3000);

      function finish(ok, text, why) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        if (ok) resolve(text);
        else reject(new Error(why || '读取失败'));
      }

      function directFallback(whyFirst) {
        if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
          navigator.clipboard.readText().then(function (t) {
            finish(true, t);
          }, function (e) {
            finish(false, '', (e && e.message) || whyFirst);
          });
          return;
        }
        finish(false, '', whyFirst);
      }

      try {
        chrome.runtime.sendMessage({ type: 'dyc:readClipboard' }, function (r) {
          var err = chrome.runtime.lastError;
          if (err) { directFallback(err.message); return; }
          if (r && r.ok) { finish(true, r.text || ''); return; }
          directFallback((r && r.error) || '后台读取失败');
        });
      } catch (e) {
        directFallback(e && e.message);
      }
    });
  }

  /**
   * 剪贴板文本 → 待执行清单（纯函数，自测直接调用）。
   * 逐行判型 + 批内去重（完全相同的行只处理一次），顺带给出链接条数、行数是否超限 ——
   * 超限在 run() 里整批拦下先报数，绝不半批乱加。
   */
  function planFromText(text) {
    var lines = String(text == null ? '' : text).split(/\r?\n/);
    var items = [];
    var seen = {};
    var linkCount = 0;
    for (var i = 0; i < lines.length; i++) {
      var q = classifyLine(lines[i]);
      if (q.type === 'skip' || seen[q.raw]) continue;
      seen[q.raw] = true;
      q.index = items.length;
      if (q.type === 'link') linkCount++;
      items.push(q);
    }
    return {
      items: items,
      linkCount: linkCount,
      overLines: items.length > MAX_LINES,
      overLinks: linkCount > MAX_LINKS
    };
  }

  /* ---------- 结果文案（纯函数，自测直接调用） ----------
   * 2026-12-12 用户定稿：学抖店粘贴加车 ——
   *   值段写**商品名**（人一眼认得出的主体），右段写结果词（'已加入购物车' / '已在车' /
   *   '失败'，不堆数字），逐条明细进 full。不再是「N 条 ｜ 成功 N」那种只剩数字的口径。 */

  function joinNames(list) {
    if (!list || !list.length) return '';
    if (list.length <= 2) return list.join('、');
    return list.slice(0, 2).join('、') + ' 等 ' + list.length + ' 个';
  }

  /**
   * 消息里露脸的商品名（用户 2026-12-12：真名能有 60 字，全塞进去一条就占满屏）。
   * 状态条本身是单行 + 省略号（.dyb-status 的 nowrap/ellipsis），但省略号会把
   * 右段的「结果词」挤出去，所以这里先自己收短：去【店铺】前缀，超过 14 字截断。
   * 完整名字仍然进 full（盒子里点开能看全，还能按它定位）。
   */
  function shortName(title) {
    var n = clean(title || '').replace(/^【[^】]*】/, '').replace(/^\[[^\]]*\]/, '').trim();
    if (!n) return '（无标题）';
    return n.length > 14 ? (n.slice(0, 14) + '…') : n;
  }

  function buildResultCopy(o) {
    var okNames = o.okNames || [];
    var inNames = o.inNames || [];
    var failNames = o.failNames || [];
    var nameList = function (list) {
      return joinNames(list.map(shortName));   // 条上只留识别用的短名，全名进 full
    };

    var extra = [];
    if (o.multi) extra.push('多命中 ' + o.multi + ' 个未加入');
    if (o.over) extra.push('超限 ' + o.over + ' 个未加入');
    if (o.no) extra.push('不支持 ' + o.no + ' 个');
    if (failNames.length) extra.push('失败 ' + failNames.length + ' 个');

    if (okNames.length) {
      var t1 = '已加入购物车';
      if (inNames.length) t1 += ' · 另 ' + inNames.length + ' 个已在车';
      if (extra.length) t1 += ' · ' + extra.join(' · ');
      return { message: nameList(okNames), count: t1, type: 'success', ok: extra.length === 0 };
    }
    if (inNames.length) {
      var t2 = '已在车';
      if (extra.length) t2 += ' · ' + extra.join(' · ');
      return {
        message: nameList(inNames), count: t2,
        type: extra.length ? 'alert' : 'warning', ok: extra.length === 0
      };
    }
    var why = extra.length ? extra.join(' · ') : '失败';
    return {
      message: nameList(failNames) || shortName(o.firstRaw || '本次输入'),
      count: why,
      type: (o.multi || o.over || o.no) ? 'alert' : 'error',
      ok: false
    };
  }

  /* ---------- 定位 + 闪烁（抖店 paste 的 ④：刷新后滚到眼前闪一下） ---------- */

  var glowEl = null;
  var glowTimer = null;
  var glowPatched = null;
  var glowBackup = '';

  var GLOW_CSS = [
    '#' + GLOW_ID + '{',
    '  position: absolute; inset: 0; pointer-events: none; border-radius: 10px;',
    '  border: 2px solid #07c160;',
    '  box-shadow: 0 0 0 3px rgba(7,193,96,.22), 0 0 18px rgba(7,193,96,.5);',
    '  animation: dyc-wxcartpaste-breathe 1.1s ease-in-out infinite;',
    '}',
    '@keyframes dyc-wxcartpaste-breathe{ 0%,100%{ opacity: .2; } 50%{ opacity: 1; } }',
    '@media (prefers-reduced-motion: reduce){ #' + GLOW_ID + '{ animation: none; opacity: 1; } }'
  ].join('\n');

  function ensureGlowStyle(root) {
    var holder = (root && root.nodeType === 9) ? (root.head || root.documentElement) : (root || document);
    if (!holder) return;
    try {
      if (holder.querySelector('style#' + GLOW_STYLE_ID)) return;
    } catch (e) { /* 跨文档读不到就当没有 */ }
    var st = document.createElement('style');
    st.id = GLOW_STYLE_ID;
    st.setAttribute('data-dyc-wxcartpaste', '1');
    st.textContent = GLOW_CSS;
    try { holder.appendChild(st); } catch (e2) { /* 注入失败就不闪，功能照走 */ }
  }

  function rootOfEl(el) {
    try { return el.getRootNode ? el.getRootNode() : document; } catch (e) { return document; }
  }

  function rowTextOf(row) {
    var t = '';
    try { t = row.innerText || row.textContent || ''; } catch (e) { t = ''; }
    return clean(t);
  }

  function findRowByTitle(title) {
    var want = clean(title || '').slice(0, 14);
    if (!want) return null;
    var list;
    try { list = deepQueryAll(ROW_SEL); } catch (e) { return null; }
    for (var i = 0; i < list.length; i++) {
      if (isOwn(list[i])) continue;
      var cell = null;
      try { cell = list[i].querySelector(ROW_TITLE_SEL); } catch (e2) { cell = null; }
      var text = cell ? rowTextOf(cell) : rowTextOf(list[i]);
      if (text.indexOf(want) > -1) return list[i];
    }
    return null;
  }

  function revealRow(row) {
    if (typeof window.dycWxRevealRow === 'function') {
      try { window.dycWxRevealRow(row, function () {}); return; } catch (e) { /* 退到自己滚 */ }
    }
    try {
      var r = row.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) row.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } catch (e2) { /* 滚不动就算了，别拦结果 */ }
  }

  function glowOff() {
    if (glowTimer) { try { clearTimeout(glowTimer); } catch (e) { /* 忽略 */ } glowTimer = null; }
    if (glowEl && glowEl.parentNode) {
      try { glowEl.parentNode.removeChild(glowEl); } catch (e2) { /* 忽略 */ }
    }
    glowEl = null;
    if (glowPatched) {
      try {
        if (glowBackup) glowPatched.style.position = glowBackup;
        else glowPatched.style.removeProperty('position');
      } catch (e3) { /* 节点已被换掉 */ }
      glowPatched = null;
      glowBackup = '';
    }
  }

  function glowOn(row) {
    glowOff();
    if (!row || !row.isConnected) return;
    var root = rootOfEl(row);
    ensureGlowStyle(root);
    var g = document.createElement('div');
    g.id = GLOW_ID;
    g.setAttribute('data-dyc-wxcartpaste', '1');
    try {
      var radius = getComputedStyle(row).borderRadius;
      g.style.borderRadius = (radius && radius !== '0px') ? radius : '10px';
    } catch (e) { g.style.borderRadius = '10px'; }
    try {
      if (getComputedStyle(row).position === 'static') {
        glowBackup = row.style.position || '';
        row.style.position = 'relative';
        glowPatched = row;
      }
    } catch (e2) { /* 读不到就赌 inset:0 */ }
    try { row.appendChild(g); } catch (e3) { return; }
    glowEl = g;
    glowTimer = setTimeout(glowOff, GLOW_MS);
  }

  /** 逐个滚到眼前闪一下（多个商品相隔 700ms，别抢同一帧） */
  function locateAndFlash(names) {
    var list = (names || []).filter(function (t) { return !!clean(t); });
    if (!list.length) return;
    var i = 0;
    function step() {
      if (i >= list.length) return;
      var row = findRowByTitle(list[i]);
      i++;
      if (row) { revealRow(row); glowOn(row); }
      if (i < list.length) setTimeout(step, 700);
    }
    step();
  }

  /* ---------- 执行器 ---------- */

  /** 点一下就走这里：读剪贴板 → 判型 → 两通道直提（无面板、无二次确认） */
  function run() {
    if (busy) return;
    busy = true;
    setBtnReading();          // 回音只在按钮上，消息盒留给最后那一条结论

    readClipboardText().then(function (text) {
      var plan = planFromText(text);

      if (!plan.items.length) {
        finishEarly('剪贴板 空', 'warning', '0 条',
          '剪贴板里没有可用内容（空行不算）。先复制商品链接 / 商品ID / 货号 / 关键词，再点一次「粘贴加车」。');
        return;
      }
      if (plan.overLines) {
        finishEarly('剪贴板 超行', 'alert', plan.items.length + ' 行',
          '剪贴板有 ' + plan.items.length + ' 行，超过一次 ' + MAX_LINES + ' 行的上限 —— 整批不执行。'
          + '多半是把整段文档复制进来了：只留要加的那几行，再点一次。');
        return;
      }
      if (plan.overLinks) {
        finishEarly('链接超限', 'alert', plan.linkCount + ' 条',
          '链接最多 ' + MAX_LINKS + ' 条（你的定稿），这次剪贴板里有 ' + plan.linkCount
          + ' 条 —— 整批拦下不执行。删掉几条再点一次。');
        return;
      }
      executeItems(plan.items);
    }).catch(function (e) {
      finishEarly('读不到剪贴板', 'warning', '0 条',
        '剪贴板读不出来：' + String((e && e.message) || e)
        + '。确认已经复制了内容（Ctrl+C）再点一次；一直这样就看一眼浏览器是否把剪贴板权限挡了。');
    });

    /** 前置就没过：一句话说清，按钮还原成 ✗，一个请求都不发 */
    function finishEarly(msg, type, count, full) {
      busy = false;
      say(msg, type, { source: '粘贴加车', count: count, full: full });
      setBtnResult(false);
    }
  }

  /** 真正的执行：判型结果分两通道，各自一次批量提交 */
  function executeItems(items) {
    var stats = { ok: 0, inCart: 0, no: 0, fail: 0, multi: 0, over: 0 };
    var detail = [];            // full 文案逐行
    var searchIds = [];         // 通道一提交批次（平台 productId）
    var linkPairs = [];         // 通道二提交批次 {spuId, link, title}
    // 消息值段用：真商品名 / 已在这几个 / 没加上的（款号、链接这类人写的主体）
    var okNames = [];
    var inNames = [];
    var failNames = [];

    /* 过程不进消息盒，全写在按钮上：读剪贴板 → 添加中 n/m → ✓ / ✗ */
    var doneCount = 0;
    function tick(n) {
      doneCount += (n || 1);
      if (doneCount > items.length) doneCount = items.length;
      try { setBtnRunning(doneCount, items.length); } catch (e) { /* 按钮异常不拦功能 */ }
    }
    setBtnRunning(0, items.length);

    function itemDetail(tag, raw, msg) {
      detail.push('[' + tag + '] ' + raw + ' —— ' + msg);
    }

    function titleOf(p) {
      return clean(String((p && (p.title || p.spuName)) || ''));
    }

    /** 搜不到 / 解析不了时，值段写人输入的那个主体（款号 / 商品ID / 关键词 / 链接） */
    function subjectOf(q) {
      if (!q) return '';
      var label = q.type === 'code' ? '款号' : q.type === 'id' ? '商品ID' : q.type === 'kw' ? '关键词' : '链接';
      return label + ' ' + clean(q.raw);
    }

    /** 通道二批次入列：同商品（两条链接、短链+商店链接）只提一次，计入成功 */
    function pushLinkPair(spuId, link, note, title) {
      for (var i = 0; i < linkPairs.length; i++) {
        if (linkPairs[i].spuId === spuId) {
          itemDetail('重复', link, '解析到与前面重复的商品（' + spuId + '），本批只提交一次');
          return;
        }
      }
      var name = clean(title || '') || ('商品 ' + spuId);
      linkPairs.push({ spuId: spuId, link: link, title: name });
      stats.ok++;   // 乐观记成功，提交失败时在提交环节统一修正
      okNames.push(name);
      itemDetail('待提交', link, note);
    }

    /**
     * 一次点击 = 一条消息（用户 2026-12-12：一个车弹好几条太吵；同日再定稿：
     * 值段必须是**商品名**，学抖店那套，不是只剩数字）。
     * 过程只体现在按钮上；结论一条说完，逐条明细全进 full。
     * dropRunning：顺手收掉可能残存的过程条，不跟结果同列挂着。
     */
    function finishRun() {
      busy = false;
      var copy = buildResultCopy({
        okNames: okNames,
        inNames: inNames,
        failNames: failNames,
        multi: stats.multi,
        over: stats.over,
        no: stats.no,
        firstRaw: items.length ? subjectOf(items[0]) : ''
      });
      say(copy.message, copy.type, {
        source: '粘贴加车', count: copy.count,
        full: detail.join('\n'), keepHistory: true, dropRunning: true
      });
      setBtnResult(copy.ok);
    }

    // 先把「不支持」记掉（不发任何请求）
    items.forEach(function (q) {
      if (q.type !== 'no') return;
      stats.no++;
      itemDetail('不支持', q.raw, '外站链接 / 口令不猜不跳（评审稿口径）');
    });

    // 中继就绪 + 信封
    injectRelay()
      .then(getEnv)
      .then(function (envInfo) {
        // 通道一：逐行搜索（固定节奏不并发）
        var chain = Promise.resolve();
        items.forEach(function (q) {
          if (q.type !== 'id' && q.type !== 'code' && q.type !== 'kw') return;
          chain = chain.then(function () {
            return callApi(envInfo, 'search_products', {
              queryWords: q.raw,
              status: 1,
              lastBuffer: '',
              notNeedTestProduct: 1,
              order: 1,
              orderType: 2,
              branchId: 0,
              notNeedProductOn: 1,
              sourceType: 1,
              previewProductFilterStatus: 0,
              fromScene: 1
            }).then(function (r) {
              tick();
              if (!r.ok) {
                stats.fail++;
                failNames.push(subjectOf(q));
                itemDetail('失败', q.raw, '搜索接口 ' + explainFail(r.json, r.status, r.text));
                return;
              }
              var products = parseSearchResp(r.json);
              var m = matchProducts(q, products);
              if (!m.hits.length) {
                stats.fail++;
                failNames.push(subjectOf(q));
                itemDetail('搜不到', q.raw, '平台没搜到这个' + (q.type === 'id' ? '商品ID' : q.type === 'code' ? '货号' : '关键词'));
                return;
              }
              if (q.type === 'code' && m.hits.length > 1) {
                stats.multi++;
                failNames.push('款号 ' + clean(q.raw));
                itemDetail('多命中', q.raw, '命中 ' + m.hits.length + ' 个 · 未添加：' + m.titles.join(' / '));
                return;
              }
              var p = m.hits[0];
              if (isAlreadyInCart(p)) {
                stats.inCart++;
                inNames.push(titleOf(p) || subjectOf(q));
                itemDetail('已在车', q.raw, titleOf(p) || '（无标题）');
                return;
              }
              var pid = String(p.productId || '');
              if (!pid) {
                stats.fail++;
                failNames.push(subjectOf(q));
                itemDetail('失败', q.raw, '命中商品没有 productId 字段，接口形态变了');
                return;
              }
              // 批内去重：不同的行（款号 + 它的商品ID）命中同一商品只提一次
              if (searchIds.indexOf(pid) >= 0) {
                itemDetail('重复', q.raw, '与前面的行命中同一商品，本批只提交一次');
                return;
              }
              // 通道一限额（用户 2026-12-12 补充定稿）：一次最多加 2 个，防关键词/货号泛拉整店
              if (!searchAddAllowed(searchIds.length)) {
                stats.over++;
                itemDetail('超限未加', q.raw, '搜索通道一次最多加 2 个，这条没提交 —— 要加请分批跑');
                return;
              }
              searchIds.push(pid);
              stats.ok++;   // 乐观记成功，提交失败时在提交环节统一修正
              okNames.push(titleOf(p) || subjectOf(q));
              itemDetail('待提交', q.raw, titleOf(p) || '（无标题）');
            });
          });
        });

        // 通道二：一次解析 → 一次提交
        var links = items.filter(function (q) { return q.type === 'link'; }).map(function (q) { return q.raw; });
        if (links.length) {
          chain = chain.then(function () {
            return callApi(envInfo, 'ec_batch_search_url', {
              urls: links, reqCnt: 0, urlType: 3, fromScene: 1
            }).then(function (r) {
              tick(links.length);   // 链接是一次批量解析，一次把这几条都记进按钮进度
              if (!r.ok) {
                // 解析接口整体失败：本地映射兜底，兜不住逐条记失败
                return getLinkMaps().then(function (map) {
                  var fallback = [];
                  links.forEach(function (lk) {
                    if (map[lk]) fallback.push({ link: lk, spuId: map[lk] });
                  });
                  if (!fallback.length) {
                    stats.fail++;
                    failNames.push('链接 ' + links[0]);
                    itemDetail('解析失败', links[0] + (links.length > 1 ? ' 等 ' + links.length + ' 条' : ''),
                      '解析接口 ' + explainFail(r.json, r.status, r.text) + '，本地映射也没有');
                    return;
                  }
                  fallback.forEach(function (e) {
                    pushLinkPair(e.spuId, e.link, '解析接口失灵，本地映射兜住 → ' + e.spuId);
                  });
                });
              }
              var rs = pickLinkResult(r.json, links);
              var needMap = [];
              rs.forEach(function (e) {
                if (e.inCart) {
                  stats.inCart++;
                  inNames.push(clean(e.name || '') || ('链接 ' + e.link));
                  itemDetail('已在车', e.link, e.name || '（无标题）');
                  return;
                }
                if (e.ok) {
                  pushLinkPair(e.spuId, e.link, e.name || e.spuId, e.name);
                } else {
                  needMap.push(e);
                }
              });
              if (needMap.length) {
                return getLinkMaps().then(function (map) {
                  needMap.forEach(function (e) {
                    if (map[e.link]) {
                      pushLinkPair(map[e.link], e.link, '解析没过（' + e.err + '），本地映射兜住 → ' + map[e.link]);
                    } else {
                      stats.fail++;
                      failNames.push('链接 ' + e.link);
                      itemDetail('解析失败', e.link, e.err);
                    }
                  });
                });
              }
            });
          });
        }

        // 合并提交：两个通道各自的提交接口，各一次批量
        return chain.then(function () {
          var sub = Promise.resolve();
          if (searchIds.length) {
            sub = sub.then(function () {
              return callApi(envInfo, 'add_product_to_shelf', {
                objectId: '',
                productId: searchIds,
                productIds: searchIds,
                fromScene: 1,
                sourceType: 1
              }).then(function (r) {
                if (!r.ok || (r.json && !(r.json.data && r.json.data.code === 0))) {
                  // 提交驳回：通道一乐观记的成功翻成失败
                  stats.ok -= searchIds.length;
                  stats.fail += searchIds.length;
                  // 值段里这几个名字要从「已加入」挪到「没加上」
                  var moved = okNames.splice(0, searchIds.length);
                  for (var mi = 0; mi < moved.length; mi++) failNames.push(moved[mi]);
                  itemDetail('提交失败', searchIds[0] + (searchIds.length > 1 ? ' 等 ' + searchIds.length + ' 个' : ''),
                    '提交接口 ' + explainFail(r.json, r.status, r.text));
                }
              });
            });
          }
          if (linkPairs.length) {
            sub = sub.then(function () {
              return callApi(envInfo, 'add_product_to_shelf_from_cps', {
                objectId: '',
                spuIds: linkPairs.map(function (e) { return e.spuId; }),
                isHideForWindow: 0,
                infoList: linkPairs.map(function (e) { return { spuId: e.spuId, headsupplierItemlink: e.link }; }),
                fromScene: 1,
                sourceType: 1
              }).then(function (r) {
                if (!r.ok || (r.json && !(r.json.data && r.json.data.code === 0))) {
                  stats.ok -= linkPairs.length;
                  stats.fail += linkPairs.length;
                  var movedL = okNames.splice(okNames.length - linkPairs.length, linkPairs.length);
                  for (var ml = 0; ml < movedL.length; ml++) failNames.push(movedL[ml]);
                  itemDetail('提交失败', linkPairs[0].link + (linkPairs.length > 1 ? ' 等 ' + linkPairs.length + ' 条' : ''),
                    '提交接口 ' + explainFail(r.json, r.status, r.text));
                }
              });
            });
          }
          return sub.then(function () {
            // 提交成功顺手点平台的「刷新」，让列表立刻显出刚加的商品（有就点，没有不找）
            var showed = okNames.length + inNames.length;
            if (stats.ok > 0) tryClickRefresh();
            /* ④ 定位 + 闪烁（抖店 paste 同款）：刷新要一点时间，等 900ms 再滚过去，
               加进去的和「已在车」的都闪；找不到行就安静跳过，不拦结果消息 */
            if (!showed) { finishRun(); return; }
            setTimeout(function () {
              locateAndFlash(okNames.concat(inNames));
              finishRun();
            }, stats.ok > 0 ? 900 : 0);
          });
        });
      })
      .catch(function (e) {
        busy = false;
        say('添加异常', 'error', {
          source: '粘贴加车', count: '失败',
          full: String(e && e.message || e) + '\n若反复出现，先手动点一次「添加商品」再试（让平台把会话参数发出来）。'
        });
        setBtnResult(false);
      });
  }

  /** 提交成功后点平台「刷新」让在售列表立刻更新（找不到按钮就静默跳过） */
  function tryClickRefresh() {
    try {
      var el = deepTextButton('刷新');
      if (el) el.click();
    } catch (e) { /* 纯顺手的动作，失败无所谓 */ }
  }

  /* ---------- 挂载巡检（shop-paste 同款） ---------- */

  var ensureTimer = null;
  var flagOn = false;

  /* 挂点现场（诊断用）：最后一次挂载认到谁、几何校验过不过、为什么不过 */
  var mountInfo = { anchor: '', placed: false, tries: 0, note: '' };

  function removeUi() {
    if (btn && typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.unbind(btn);
    if (btn && btn.parentNode) {
      var gone = btn.parentNode;
      try { btn.parentNode.removeChild(btn); } catch (e0) { /* 已不在 */ }
      if (gone && gone.id === CLUSTER_ID) dropClusterIfEmpty(gone);
    }
    btn = null;
    mountInfo.placed = false;
  }

  function dropClusterIfEmpty(w) {
    if (w && w.parentNode && (!w.children || !w.children.length)) {
      try { w.parentNode.removeChild(w); } catch (e) { /* 忽略 */ }
    }
  }

  /** 插到锚点（中控台：添加商品右边；在售页：设置左边）→ 补样式 → 量几何；不过就摘掉 */
  function mountAt(anchor) {
    if (!btn) btn = buildButton();
    var parent = anchor && anchor.parentNode;
    if (!parent) return false;
    var live = isLiveBuild();
    if (live) {
      btn.classList.remove('dyc-wx-tb');
      btn.classList.add('dyc-wx-tool');
      applyToolLook(anchor);
      /* 插成「添加商品」的下一个兄弟：后面的原生按钮留在原位、按文档流自然右移 */
      try {
        if (anchor.nextSibling) parent.insertBefore(btn, anchor.nextSibling);
        else parent.appendChild(btn);
      } catch (e) { return false; }
    } else {
      btn.classList.remove('dyc-wx-tool');
      btn.classList.remove('dyc-wx-tb');
      try { parent.insertBefore(btn, anchor); } catch (e) { return false; }
    }
    // 样式要跟着按钮进同一棵树：按钮在 shadowRoot 里时，head 里的样式管不到它
    // （2026-12-11 实测没补这一下，按钮顶着浏览器默认样式 82×24）
    ensureStyle(buttonHostRoot());
    var ok = false;
    var note = '';
    try {
      var b = btn.getBoundingClientRect();
      var a = anchor.getBoundingClientRect();
      var card = cardOf(anchor);
      var cardRect = card ? card.getBoundingClientRect() : null;
      ok = live ? placementOkRight(b, a, cardRect, window.innerWidth)
        : placementOk(b, a, cardRect, window.innerWidth);
      note = describe(anchor) + ' @' + Math.round(a.left) + ',' + Math.round(a.top)
        + ' → 钮 ' + Math.round(b.left) + ',' + Math.round(b.top)
        + ' ' + Math.round(b.width) + '×' + Math.round(b.height);
    } catch (e2) { ok = false; }
    if (!ok) {
      try { parent.removeChild(btn); } catch (e3) { /* 已不在 */ }
      mountInfo.note = '挂点校验不过：' + (note || describe(anchor));
      return false;
    }
    mountInfo.anchor = describe(anchor);
    mountInfo.note = '';
    if (typeof dycOverlayGuard !== 'undefined' && dycOverlayGuard) dycOverlayGuard.bind(btn);
    return true;
  }

  function ensureUi() {
    if (!flagOn || !isPage()) return;
    if (btn && btn.isConnected) return;   // 巡检只管「在不在」，运行态不重挂
    var anchors = findAnchors();
    mountInfo.tries++;
    for (var i = 0; i < anchors.length; i++) {
      if (mountAt(anchors[i])) { mountInfo.placed = true; return; }
    }
    mountInfo.placed = false;
    if (!anchors.length) mountInfo.note = '全页没找到可见的「添加商品」（工具栏可能改版）';
  }

  function isPage() {
    try { return PAGE_RE.test(String(location.pathname || '')); } catch (e) { return false; }
  }

  function startLoop() {
    if (ensureTimer) return;
    ensureTimer = setInterval(function () {
      if (!flagOn) return;
      if (!isPage()) { if (btn) removeUi(); return; }
      ensureUi();
    }, 1500);
  }

  /* ---------- 启动 ---------- */

  try {
    dycReadFlags().then(function (flags) {
      flagOn = !!flags.wxCartPaste;
      if (flagOn) { startLoop(); ensureUi(); }
      else removeUi();
    });
    dycWatchFlags(function (flags) {
      var on = !!flags.wxCartPaste;
      if (on === flagOn) return;
      flagOn = on;
      if (on) { startLoop(); ensureUi(); }
      else removeUi();
    });
  } catch (e) {
    // flags 基建缺席（理论上不会）：按默认开跑，别让功能静默失踪
    flagOn = true;
    startLoop();
    ensureUi();
  }

  /* 诊断钩子（调试面板「一键诊断」用） */
  try {
    window.dycWxCartPasteDiag = function () {
      var out = {
        page: isPage(),
        on: flagOn,
        button: !!(btn && btn.isConnected),
        mode: 'clipboard',          // 点一下直读剪贴板直提，没有输入面板
        busy: busy,
        relay: { frames: readyFrames.length, broken: relayBroken },
        anchor: mountInfo.anchor,
        placed: mountInfo.placed,
        tries: mountInfo.tries,
        note: mountInfo.note
      };
      /* 按钮现在到底在哪：坐标 + 在不在车卡里 + 父节点 —— 一眼看出挂歪没挂歪 */
      try {
        if (btn) {
          var r = btn.getBoundingClientRect();
          out.rect = [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
          out.inCard = !!cardOf(btn);
          out.parent = describe(btn.parentNode);
          var host = buttonHostRoot();
          out.host = (host === document) ? 'document' : 'shadowRoot';
        }
      } catch (e) { /* 读不到不影响其余 */ }
      try { out.candidates = findAnchors().map(describe); } catch (e2) { out.candidates = []; }
      /* 认到了什么：几枚「添加商品」、各自在哪、同行有没有「设置」——
         下一轮再挂丢，一眼看出是「没认到添加商品」还是「认到了但几何不过」 */
      try {
        out.addButtons = addGoodsCandidates().map(function (el) {
          var rr = el.getBoundingClientRect();
          return describe(el) + ' @' + Math.round(rr.left) + ',' + Math.round(rr.top)
            + ' ' + Math.round(rr.width) + '×' + Math.round(rr.height);
        });
      } catch (e4) { out.addButtons = []; }
      return out;
    };
  } catch (e3) { /* 暴露不了只影响诊断 */ }
})();
