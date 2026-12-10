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

  var PAGE_RE = /^\/platform\/live\/commodity\/onsale(?:\/|[?#]|$)/;
  var CGI_BASE = 'https://channels.weixin.qq.com/shop-faas/mmecfinderassistantnode/live/cgi/';
  var DEFAULT_PAGE_URL = 'https://channels.weixin.qq.com/micro/eccommerce/live/commodity/onsale/index';
  var MAIN_FILE = 'src/content/wx-cart-paste-main.js';

  var SRC_TAG = 'DYC_WX_PASTE';          // MAIN 中继上行 source
  var CMD_TAG = 'DYC_WX_PASTE_CMD';      // 隔离世界下行 source

  var BTN_ID = 'dyc-wxcartpaste-btn';
  var PANEL_ID = 'dyc-wxcartpaste-panel';
  var TA_ID = 'dyc-wxcartpaste-ta';
  var LIST_ID = 'dyc-wxcartpaste-list';
  var CNT_ID = 'dyc-wxcartpaste-cnt';

  var MAX_LINKS = 30;                    // 用户定稿：链接最多 30 条
  var MAX_SEARCH_ADDS = 2;               // 用户 2026-12-12 补充定稿：搜索通道一次最多加 2 个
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
        if (id === BTN_ID || id === PANEL_ID) return true;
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
    s = clean(s);
    if (s) return s;
    // 图标按钮（svg + span）会把文案放进 span，退一层取「唯一文本子元素」
    try {
      var spans = [];
      var kids = el.children || [];
      for (var k = 0; k < kids.length; k++) {
        var t = clean(kids[k].textContent);
        if (t) spans.push(t);
      }
      if (spans.length === 1) return spans[0];
    } catch (e2) { /* 兜底失败就当没有 */ }
    return '';
  }

  /**
   * 精确文案找按钮：直属文本（或唯一文本子元素）与目标完全相等才认。
   * 「布局设置 / 批量删除」这类带前后缀的不算「设置」。
   */
  function deepTextButton(text) {
    var nodes = deepQueryAll('button,a,[role="button"],div,span');
    for (var i = 0; i < nodes.length; i++) {
      var el = nodes[i];
      if (isOwn(el) || !visible(el)) continue;
      if (ownText(el) !== text) continue;
      // 有 button/role 祖先就归它（span 包在 button 里时以 button 为准）
      var host = el;
      try {
        var p = el.parentElement;
        while (p && !isOwn(p)) {
          var tag = (p.tagName || '').toLowerCase();
          if (tag === 'button' || (p.getAttribute && p.getAttribute('role') === 'button')) host = p;
          else if (ownText(p) !== text) break;   // 一旦超出同文案范围就停
          p = p.parentElement;
        }
      } catch (e0) { /* 归属判定失败就用原元素 */ }
      return host;
    }
    return null;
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
      MAX_SEARCH_ADDS: MAX_SEARCH_ADDS,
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

  function progress(cur, total, msg) {
    try {
      if (typeof updateProgress === 'function') { updateProgress(cur, total, msg, { source: '粘贴加车' }); return; }
    } catch (e) { /* 同上 */ }
    say(msg, 'running', { source: '粘贴加车', count: total > 0 ? (cur + '/' + total) : '' });
  }

  /* ---------- 按钮 + 面板 UI ---------- */

  var btn = null;
  var panel = null;
  var taEl = null;
  var listEl = null;
  var cntEl = null;
  var busy = false;
  var panelOpen = false;
  var resultTimer = null;

  var ICON_CLIP = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><rect x="8" y="2" width="8" height="4" rx="1"/></svg>';
  var ICON_SPIN = '<svg class="dyc-wxcartpaste-spin" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 12a9 9 0 1 1-6.2-8.56"/></svg>';
  var ICON_OK = '<svg class="dyc-wxcartpaste-result" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#07c160" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>';
  var ICON_BAD = '<svg class="dyc-wxcartpaste-result" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#f54a45" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  var STYLE_TEXT = [
    '#' + BTN_ID + '{',
    '  box-sizing: border-box; width: 96px; min-width: 96px; max-width: 96px;',
    '  height: 32px; padding: 0 10px; flex: 0 0 auto;',
    '  display: inline-flex; align-items: center; justify-content: center; gap: 5px;',
    '  background: #ffffff; color: #07c160; border: 1px solid #07c160; border-radius: 4px;',
    '  font-size: 13px; line-height: 30px; white-space: nowrap; cursor: pointer;',
    '  font-family: "PingFang SC","Microsoft YaHei",sans-serif;',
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
    '}',
    /* ---------- 输入面板 ---------- */
    '#' + PANEL_ID + '{',
    '  position: fixed; z-index: 2147482000; width: 460px; box-sizing: border-box;',
    '  background: #fff; border: 1px solid #e5e6eb; border-radius: 8px;',
    '  box-shadow: 0 6px 24px rgba(0,0,0,.12); padding: 12px;',
    '  font-family: "PingFang SC","Microsoft YaHei",sans-serif;',
    '}',
    '#' + TA_ID + '{',
    '  width: 100%; height: 110px; box-sizing: border-box;',
    '  border: 1px solid #d9dce1; border-radius: 6px; padding: 8px 10px;',
    '  font: 12.5px/1.7 Consolas,"Microsoft YaHei",monospace; color: #1f2329;',
    '  resize: vertical; background: #fff; outline: none;',
    '}',
    '#' + TA_ID + ':focus{ border-color: #07c160; }',
    '#' + LIST_ID + '{ margin-top: 8px; max-height: 130px; overflow: auto; }',
    '#' + LIST_ID + ' .dyc-wxcartpaste-row{',
    '  display: flex; align-items: center; gap: 6px;',
    '  font-size: 12px; color: #4e5969; padding: 2px 0;',
    '}',
    '#' + LIST_ID + ' .dyc-wxcartpaste-tag{',
    '  flex: 0 0 auto; min-width: 40px; text-align: center;',
    '  font-size: 11px; line-height: 18px; border-radius: 3px; padding: 0 5px;',
    '  background: #f2f3f5; color: #4e5969;',
    '}',
    '#' + LIST_ID + ' .dyc-wxcartpaste-tag.link{ background: #e8f7ee; color: #07c160; }',
    '#' + LIST_ID + ' .dyc-wxcartpaste-tag.id{ background: #eef4ff; color: #2f6bff; }',
    '#' + LIST_ID + ' .dyc-wxcartpaste-tag.code{ background: #fff7e8; color: #b26b00; }',
    '#' + LIST_ID + ' .dyc-wxcartpaste-tag.kw{ background: #f2f3f5; color: #4e5969; }',
    '#' + LIST_ID + ' .dyc-wxcartpaste-tag.no{ background: #fdeeee; color: #f54a45; }',
    '#' + LIST_ID + ' .dyc-wxcartpaste-txt{ flex: 1 1 auto; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }',
    '#' + PANEL_ID + ' .dyc-wxcartpaste-btns{ margin-top: 10px; display: flex; align-items: center; gap: 8px; }',
    '#' + PANEL_ID + ' .dyc-wxcartpaste-go{',
    '  height: 30px; padding: 0 14px; border: 0; border-radius: 4px; cursor: pointer;',
    '  background: #07c160; color: #fff; font-size: 12.5px;',
    '}',
    '#' + PANEL_ID + ' .dyc-wxcartpaste-go[disabled]{ opacity: .55; cursor: default; }',
    '#' + PANEL_ID + ' .dyc-wxcartpaste-rst{',
    '  height: 30px; padding: 0 12px; border: 1px solid #e5e6eb; border-radius: 4px;',
    '  background: #fff; color: #4e5969; font-size: 12.5px; cursor: pointer;',
    '}',
    '#' + CNT_ID + '{ font-size: 12px; color: #86909c; margin-left: auto; }',
    '#' + PANEL_ID + ' .dyc-wxcartpaste-pt{',
    '  font-size: 12.5px; color: #1f2329; margin-bottom: 8px;',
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

  /** 锚点：工具栏「设置」按钮（评审稿定稿挂点）。找不到才报空，重试交给巡检。 */
  function findAnchor() {
    // 优先：与「添加商品」同容器的「设置」——把别的页面的设置按钮排除掉
    var addBtn = deepTextButton('添加商品');
    if (addBtn) {
      try {
        var scope = addBtn.parentElement;
        for (var up = 0; scope && up < 3; up++) {
          var kids = scope.querySelectorAll('*');
          for (var i = 0; i < kids.length; i++) {
            var el = kids[i];
            if (isOwn(el) || !visible(el)) continue;
            if (ownText(el) !== '设置') continue;
            var host = el;
            var p = el.parentElement;
            while (p && scope.contains(p)) {
              var tag = (p.tagName || '').toLowerCase();
              if (tag === 'button' || (p.getAttribute && p.getAttribute('role') === 'button')) host = p;
              else if (ownText(p) !== '设置') break;
              p = p.parentElement;
            }
            return host;
          }
          scope = scope.parentElement;
        }
      } catch (e0) { /* 局部没找到就走全局 */ }
    }
    return deepTextButton('设置');   // 兜底：全页精确文案「设置」
  }

  function buildButton() {
    var b = document.createElement('button');
    b.type = 'button';
    b.id = BTN_ID;
    b.setAttribute('data-dyc-wxcartpaste', '1');
    b.title = '粘贴加车：粘贴链接 / 商品ID / 货号 / 关键词，自动分流直接加入购物车（不打开平台弹窗）';
    b.innerHTML = ICON_CLIP + '<span>粘贴加车</span>';
    b.addEventListener('mousedown', function (e) { if (e) e.preventDefault(); });
    b.addEventListener('dblclick', function (e) { if (e) { e.preventDefault(); e.stopPropagation(); } });
    b.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      if (busy) return;
      if (panelOpen) closePanel();
      else openPanel();
    });
    return b;
  }

  function buildPanel() {
    var p = document.createElement('div');
    p.id = PANEL_ID;
    p.setAttribute('data-dyc-wxcartpaste', '1');

    var pt = document.createElement('div');
    pt.className = 'dyc-wxcartpaste-pt';
    pt.textContent = '粘贴加车 · 一行一个目标（链接 / 商品ID / 货号 / 关键词 混着粘也行）';
    p.appendChild(pt);

    taEl = document.createElement('textarea');
    taEl.id = TA_ID;
    taEl.setAttribute('placeholder', 'https://store.weixin.qq.com/shop/a/…（或 #微信小店://…）\nV609Y0673\n14000919857241\n羽绒服女冬季');
    taEl.addEventListener('input', renderPreview);
    p.appendChild(taEl);

    listEl = document.createElement('div');
    listEl.id = LIST_ID;
    p.appendChild(listEl);

    var btns = document.createElement('div');
    btns.className = 'dyc-wxcartpaste-btns';

    var go = document.createElement('button');
    go.type = 'button';
    go.className = 'dyc-wxcartpaste-go';
    go.textContent = '开始添加';
    go.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      run();
    });
    btns.appendChild(go);
    goBtn = go;

    var rst = document.createElement('button');
    rst.type = 'button';
    rst.className = 'dyc-wxcartpaste-rst';
    rst.textContent = '清空';
    rst.title = '清空输入框（输入面板自己的按钮，不碰平台）';
    rst.addEventListener('click', function (e) {
      if (e) { e.preventDefault(); e.stopPropagation(); }
      taEl.value = '';
      renderPreview();
    });
    btns.appendChild(rst);

    cntEl = document.createElement('span');
    cntEl.id = CNT_ID;
    btns.appendChild(cntEl);

    p.appendChild(btns);

    // 面板里的点击别冒泡进平台 React
    ['click', 'mousedown', 'pointerdown', 'dblclick', 'keyup', 'keydown'].forEach(function (t) {
      p.addEventListener(t, function (e) { e.stopPropagation(); });
    });
    return p;
  }

  var goBtn = null;

  /** 逐行判型实时预览（评审稿：粘完就能看出来会走哪条道） */
  function renderPreview() {
    if (!listEl || !cntEl) return;
    var lines = String(taEl.value || '').split(/\r?\n/);
    var html = [];
    var n = 0;
    var seen = {};
    var links = 0;
    for (var i = 0; i < lines.length; i++) {
      var q = classifyLine(lines[i]);
      if (q.type === 'skip') continue;
      if (seen[q.raw]) continue;
      seen[q.raw] = true;
      n++;
      if (q.type === 'link') links++;
      var label = q.type === 'link' ? '链接' : q.type === 'id' ? '商品ID'
        : q.type === 'code' ? '货号' : q.type === 'kw' ? '关键词' : '不支持';
      html.push('<div class="dyc-wxcartpaste-row"><span class="dyc-wxcartpaste-tag ' + q.type + '">'
        + label + '</span><span class="dyc-wxcartpaste-txt">' + escHtml(q.raw) + '</span></div>');
    }
    listEl.innerHTML = html.join('');
    cntEl.textContent = (n ? ('共 ' + n + ' 行' + (links ? ' · 链接 ' + links + ' 条' : '')) : '');
    if (links > MAX_LINKS) cntEl.textContent += '（链接超 ' + MAX_LINKS + ' 条，整批不执行）';
  }

  function escHtml(s) {
    return String(s).replace(/[&<>"]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c];
    });
  }

  function placePanel() {
    if (!panel || !btn) return;
    try {
      var r = btn.getBoundingClientRect();
      var pw = 460;
      var left = r.right - pw;
      if (left < 8) left = 8;
      panel.style.left = Math.round(left) + 'px';
      panel.style.top = Math.round(r.bottom + 6) + 'px';
    } catch (e) { /* 定位失败就让它停在原地 */ }
  }

  function openPanel() {
    if (panelOpen) return;
    if (!panel) {
      panel = buildPanel();
      var root = buttonHostRoot();
      ensureStyle(root);
      try { (root.body || root.documentElement || root).appendChild(panel); }
      catch (e) { document.body.appendChild(panel); }
    }
    renderPreview();
    panel.style.display = 'block';
    placePanel();
    panelOpen = true;
    try { taEl.focus(); } catch (e2) { /* 聚焦失败无所谓 */ }
    // 点面板外收起（capture 才能穿过 shadow DOM 边界）
    setTimeout(function () {
      document.addEventListener('mousedown', outsideClose, true);
      window.addEventListener('resize', placePanel, true);
      window.addEventListener('scroll', placePanel, true);
    }, 0);
  }

  function outsideClose(e) {
    if (!panelOpen) return;
    var t = e.target;
    if (panel && (panel === t || panel.contains(t))) return;
    if (btn && (btn === t || btn.contains(t))) return;
    closePanel();
  }

  function closePanel() {
    if (!panelOpen) return;
    panelOpen = false;
    try { panel.style.display = 'none'; } catch (e) { /* 收起失败忽略 */ }
    document.removeEventListener('mousedown', outsideClose, true);
    window.removeEventListener('resize', placePanel, true);
    window.removeEventListener('scroll', placePanel, true);
  }

  function setBtnRunning(cur, total) {
    if (!btn) return;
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

  /* ---------- 执行器 ---------- */

  function run() {
    if (busy) return;
    var raw = String((taEl && taEl.value) || '');
    var lines = raw.split(/\r?\n/);

    // 判型 + 批内去重（评审稿：完全相同的行只处理一次）
    var items = [];
    var seen = {};
    for (var i = 0; i < lines.length; i++) {
      var q = classifyLine(lines[i]);
      if (q.type === 'skip' || seen[q.raw]) continue;
      seen[q.raw] = true;
      q.index = items.length;
      items.push(q);
    }

    if (!items.length) {
      say('请先粘贴内容', 'warning', { source: '粘贴加车' });
      return;
    }

    // 链接上限（评审稿：超出整批拦下不执行、先报数）
    var linkCount = 0;
    for (var a = 0; a < items.length; a++) if (items[a].type === 'link') linkCount++;
    if (linkCount > MAX_LINKS) {
      say('链接超限', 'alert', {
        source: '粘贴加车', count: linkCount + ' 条',
        full: '链接最多 ' + MAX_LINKS + ' 条（你的定稿），这次粘了 ' + linkCount
          + ' 条 —— 整批拦下不执行。删掉几条再点「开始添加」。'
      });
      setBtnResult(false);
      return;
    }

    busy = true;
    if (goBtn) goBtn.disabled = true;
    closePanel();

    var stats = { ok: 0, inCart: 0, no: 0, fail: 0, multi: 0, over: 0 };
    var detail = [];            // full 文案逐行
    var searchIds = [];         // 通道一提交批次（平台 productId）
    var linkPairs = [];         // 通道二提交批次 {spuId, link}
    var searchTotal = 0;
    for (var b = 0; b < items.length; b++) if (items[b].type !== 'link' && items[b].type !== 'no') searchTotal++;
    var searchDone = 0;

    function itemDetail(tag, raw, msg) {
      detail.push('[' + tag + '] ' + raw + ' —— ' + msg);
    }

    /** 通道二批次入列：同商品（两条链接、短链+商店链接）只提一次，计入成功 */
    function pushLinkPair(spuId, link, note) {
      for (var i = 0; i < linkPairs.length; i++) {
        if (linkPairs[i].spuId === spuId) {
          itemDetail('重复', link, '解析到与前面重复的商品（' + spuId + '），本批只提交一次');
          return;
        }
      }
      linkPairs.push({ spuId: spuId, link: link });
      stats.ok++;   // 乐观记成功，提交失败时在提交环节统一修正
      itemDetail('待提交', link, note);
    }

    function finishRun() {
      busy = false;
      if (goBtn) goBtn.disabled = false;
      var total = items.length;
      var bad = stats.no + stats.fail + stats.multi + stats.over;
      var count = '成功 ' + stats.ok + ' · 已在车 ' + stats.inCart
        + (stats.multi ? ' · 多命中 ' + stats.multi : '')
        + (stats.over ? ' · 超限 ' + stats.over : '')
        + (stats.no ? ' · 不支持 ' + stats.no : '')
        + (stats.fail ? ' · 失败 ' + stats.fail : '');
      var full = detail.join('\n');
      if (bad === 0 && stats.ok + stats.inCart > 0) {
        say(total + ' 条输入', 'success', { source: '粘贴加车', count: count, full: full });
        setBtnResult(true);
      } else if (stats.ok + stats.inCart > 0) {
        say(total + ' 条输入', 'alert', { source: '粘贴加车', count: count, full: full });
        setBtnResult(false);
      } else {
        say(total + ' 条输入', 'error', { source: '粘贴加车', count: count, full: full });
        setBtnResult(false);
      }
    }

    function bumpSearch() {
      searchDone++;
      progress(searchDone, searchTotal, '正在添加');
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
            progress(searchDone, searchTotal, '正在添加');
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
              bumpSearch();
              if (!r.ok) {
                stats.fail++;
                itemDetail('失败', q.raw, '搜索接口 ' + explainFail(r.json, r.status, r.text));
                return;
              }
              var products = parseSearchResp(r.json);
              var m = matchProducts(q, products);
              if (!m.hits.length) {
                stats.fail++;
                itemDetail('搜不到', q.raw, '平台没搜到这个' + (q.type === 'id' ? '商品ID' : q.type === 'code' ? '货号' : '关键词'));
                return;
              }
              if (q.type === 'code' && m.hits.length > 1) {
                stats.multi++;
                itemDetail('多命中', q.raw, '命中 ' + m.hits.length + ' 个 · 未添加：' + m.titles.join(' / '));
                return;
              }
              var p = m.hits[0];
              if (isAlreadyInCart(p)) {
                stats.inCart++;
                itemDetail('已在车', q.raw, String(p.title || p.spuName || '（无标题）').slice(0, 40));
                return;
              }
              var pid = String(p.productId || '');
              if (!pid) {
                stats.fail++;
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
              itemDetail('待提交', q.raw, String(p.title || p.spuName || '（无标题）').slice(0, 40));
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
              if (!r.ok) {
                // 解析接口整体失败：本地映射兜底，兜不住逐条记失败
                return getLinkMaps().then(function (map) {
                  var fallback = [];
                  links.forEach(function (lk) {
                    if (map[lk]) fallback.push({ link: lk, spuId: map[lk] });
                  });
                  if (!fallback.length) {
                    stats.fail++;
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
                if (e.inCart) { stats.inCart++; itemDetail('已在车', e.link, e.name || '（无标题）'); return; }
                if (e.ok) {
                  pushLinkPair(e.spuId, e.link, e.name || e.spuId);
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
                  itemDetail('提交失败', linkPairs[0].link + (linkPairs.length > 1 ? ' 等 ' + linkPairs.length + ' 条' : ''),
                    '提交接口 ' + explainFail(r.json, r.status, r.text));
                }
              });
            });
          }
          return sub.then(function () {
            // 提交成功顺手点平台的「刷新」，让列表立刻显出刚加的商品（有就点，没有不找）
            if (stats.ok > 0) tryClickRefresh();
            finishRun();
          });
        });
      })
      .catch(function (e) {
        busy = false;
        if (goBtn) goBtn.disabled = false;
        say('添加异常', 'error', {
          source: '粘贴加车',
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

  function removeUi() {
    try { if (btn && btn.parentNode) btn.parentNode.removeChild(btn); } catch (e0) { /* 已不在 */ }
    try { if (panel && panel.parentNode) panel.parentNode.removeChild(panel); } catch (e1) { /* 已不在 */ }
    btn = null;
    panel = null;
    panelOpen = false;
    closePanel();
  }

  function ensureUi() {
    if (!flagOn || !isPage()) return;
    if (btn && btn.isConnected) return;   // 巡检只管「在不在」，运行态不重挂
    var anchor = findAnchor();
    if (!anchor) return;
    if (!btn) btn = buildButton();
    try {
      anchor.parentNode.insertBefore(btn, anchor);   // 「设置」左侧空档
    } catch (e) {
      try { anchor.parentNode.appendChild(btn); } catch (e2) { return; }
    }
  }

  function isPage() {
    try { return PAGE_RE.test(String(location.pathname || '')); } catch (e) { return false; }
  }

  function startLoop() {
    if (ensureTimer) return;
    ensureTimer = setInterval(function () {
      if (!flagOn) return;
      if (!isPage()) { if (btn || panel) removeUi(); return; }
      ensureUi();
      // 面板开着的话跟随按钮重定位（页面重渲染可能挤走按钮）
      if (panelOpen && btn && btn.isConnected) placePanel();
      else if (panelOpen && (!btn || !btn.isConnected)) closePanel();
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
      return {
        page: isPage(),
        on: flagOn,
        button: !!(btn && btn.isConnected),
        panel: panelOpen,
        relay: { frames: readyFrames.length, broken: relayBroken }
      };
    };
  } catch (e2) { /* 暴露不了只影响诊断 */ }
})();
