/**
 * 视频号助手 · 粘贴加车（MAIN world 中继，2026-12-12）
 * ============================================================
 * 【职责】两个动作，分「顶层」与「沙箱帧」两种身份跑（同一份文件）：
 *
 *   ① 学信封：hook 页面自己的 XHR / fetch，把业务请求
 *      （/shop-faas/mmecfinderassistantnode/live/cgi/*）的公共参数抄下来 ——
 *      baseReq.finderUsername / scene / reqScene / _log_finder_id / _log_finder_uin，
 *      URL 上的 _aid / _pageUrl。这些值随账号与会话变，写死必翻车
 *      （家规：照抄平台自己的请求，平台改参数我们自动跟随）。
 *      顶层还有一路兜底：mmdata 埋点体顶层的 _log_finder_id 就是
 *      finderUsername 的形态（心跳几秒一发，几乎必学得到）。
 *
 *   ② 替发请求：隔离世界发来 send 命令时，在**本 realm** 用页面世界的 XHR
 *      发同一请求 —— 平台对 XMLHttpRequest.prototype 的全局注入（校验头等）
 *      自动作用到这个 XHR 上，与页面自己发的请求同权
 *      （工程先例：stock-net-probe-main.js doSend / cart-paste.js pageFetch）。
 *
 *   ③ 本地映射兜底：业务响应里「同一对象既带 store.weixin.qq.com/shop/a 短链
 *      又带商品ID」的组合记成 链接→商品ID 内存映射（wx-link-main 母版同款
 *      思路的反查方向）。链接解析接口失灵时兜一下，不外发、页面关即散。
 *
 * 【为什么帧和顶层都要装】视频号助手页是 wujie 微前端，业务 JS 在同源沙箱
 *   iframe 里跑 —— 业务请求只从那个 realm 发，平台的校验注入也在那
 *   （2026-12-12 四轮取样实证，评审稿接口附页）。帧实例是主通道；顶层实例
 *   兜底：帧没就绪时顶层 same-origin XHR 也能发（同 cookie），只是可能缺
 *   平台注入的校验头，所以只当第二梯队。
 *
 * 【怎么进来的】两条路，都到得了这里（与 stock-net-probe-main 同款）：
 *   ① manifest MAIN world 内容脚本（顶层；all_frames:false 只进顶层文档）
 *   ② 隔离世界按需注入沙箱帧：script 标签（web_accessible_resources）+
 *      后台 chrome.scripting.executeScript allFrames 直注，双通道幂等。
 *
 * 【消息协议】window.postMessage，source = 'DYC_WX_PASTE'：
 *   上行  {type:'frameReady'}                                  帧上线（每次注入都发）
 *         {type:'envResult',    id, env}                       信封回报（env 可为 null）
 *         {type:'linksResult',  id, map}                       链接映射回报
 *         {type:'sendResult',   id, status, text}              请求回报
 *   下行  source = 'DYC_WX_PASTE_CMD'：{type:'env'|'links'|'send', id, ...}
 *   帧内发给 window.parent 且只认父窗口、同源；顶层只听本窗口。
 *
 * 【安全口径】
 *   · 替发白名单：只发 https 且目标主机 == 本 realm 主机（业务接口全部同源），
 *     不做「任意地址都替我发」的通用代理（stock-net-probe-main 2026-12-07 口径）。
 *   · 不保存原始响应体 —— 只留信封字段与「链接→商品ID」映射（上限 400 条），
 *     内存即焚，不写存储、不外发。
 * ============================================================
 */
(function () {
  'use strict';

  // 沙箱帧判定：在子 iframe 里跑时结果发父窗口、命令只认父窗口
  var inFrame = false;
  try { inFrame = window !== window.top; } catch (e) { inFrame = false; }

  // 每次被注入都先报到场（防重入早退之前）—— 隔离世界用它确认注入通道活着；
  // 帧身份再向父窗口补发一条 frameReady（解决「命令发出后才被注入」的时序）
  try {
    if (inFrame) {
      window.parent.postMessage({ source: 'DYC_WX_PASTE', type: 'frameReady' }, '*');
    }
  } catch (e) { /* postMessage 理论上不会失败 */ }

  if (window.__DYC_WX_PASTE_MAIN__) return;   // 防重入
  window.__DYC_WX_PASTE_MAIN__ = true;

  var CGI_RE = /\/shop-faas\/mmecfinderassistantnode\/live\/cgi\//;
  var MMDATA_RE = /hepler_merlin_mmdata/;
  var SHOP_LINK_RE = /store\.weixin\.qq\.com\/shop\/a\/[A-Za-z0-9_-]+/g;
  var STRONG_ID_KEYS = ['spuId', 'outProductId', 'srcSpuId', 'productId', 'goodsId', 'cpsSpuId'];
  var MAX_LINK_MAP = 400;

  var selfSending = 0;     // 扩展自己发的请求不进采集，否则会用自己拼的信封回写钉死
  var env = null;          // 最近一次业务请求的公共参数
  var linkMap = {};        // 链接 → 商品ID（本地映射兜底）
  var linkMapCount = 0;

  function parseJson(s) {
    try { return JSON.parse(s); } catch (e) { return null; }
  }

  /* ---------- ① 信封采集 ---------- */

  /**
   * 从一条业务请求学信封。URL 与请求体都给才学得全 ——
   * finderUsername / scene / reqScene 在体里，_aid / _pageUrl 在 URL 上。
   * 只学业务 CGI；selfSending 挡住扩展自己发的（照抄来的参数回写会钉死默认值）。
   */
  function learn(url, bodyText) {
    if (selfSending) return;
    var u;
    try { u = new URL(String(url || ''), location.href); } catch (e) { return; }
    if (!CGI_RE.test(u.pathname)) return;
    var d = parseJson(bodyText) || {};
    var base = d.baseReq || {};
    var old = env || {};
    env = {
      aid: u.searchParams.get('_aid') || old.aid || '',
      pageUrl: u.searchParams.get('_pageUrl') || old.pageUrl || '',
      finderUsername: base.finderUsername || old.finderUsername || '',
      scene: d.scene != null ? d.scene : (old.scene != null ? old.scene : 7),
      reqScene: d.reqScene != null ? d.reqScene : (old.reqScene != null ? old.reqScene : 7),
      logFinderId: d._log_finder_id || old.logFinderId || '',
      logFinderUin: d._log_finder_uin != null ? d._log_finder_uin : (old.logFinderUin || ''),
      t: Date.now()
    };
  }

  /**
   * 顶层兜底：mmdata 埋点体顶层的 _log_finder_id 与业务信封的 finderUsername
   * 同形态（v2_…@finder）。业务请求一条都没发过时，至少把「我是谁」学出来。
   */
  function learnTop(url, bodyText) {
    if (inFrame || selfSending) return;
    if (!MMDATA_RE.test(String(url || ''))) return;
    var d = parseJson(bodyText);
    if (!d || !d._log_finder_id) return;
    if (!env) env = { finderUsername: '', logFinderId: String(d._log_finder_id), t: Date.now() };
    else if (!env.logFinderId) env.logFinderId = String(d._log_finder_id);
  }

  /* ---------- ③ 链接→商品ID 本地映射（解析接口失灵时的兜底） ---------- */

  /** 强 ID 形态：微信小店商品ID（1000 开头 14 位）或平台ID（14 位数字） */
  function strongId(v) {
    var s = v == null ? '' : String(v);
    if (/^1000\d{11}$/.test(s) || /^\d{14}$/.test(s)) return s;
    return '';
  }

  function rememberLink(id, link) {
    if (!id || !link || linkMap[link]) return;
    if (linkMapCount >= MAX_LINK_MAP) return;
    linkMap[link] = id;
    linkMapCount++;
  }

  /**
   * 逐对象扫一份 JSON：同一对象里既带 shop/a 短链又带强 ID 才记一对。
   * 逐对象判定（wx-link-main 同款口径）—— 列表响应里 N 个商品各有各的
   * ID 与链接，整份文本配对会串号。
   */
  function learnLinksFromJson(node, depth, found) {
    if (!node || typeof node !== 'object' || depth > 8) return;
    if (Array.isArray(node)) {
      for (var i = 0; i < node.length; i++) learnLinksFromJson(node[i], depth + 1, found);
      return;
    }
    var ids = [];
    for (var k = 0; k < STRONG_ID_KEYS.length; k++) {
      var v = strongId(node[STRONG_ID_KEYS[k]]);
      if (v) ids.push(v);
    }
    var links = [];
    for (var p in node) {
      if (!Object.prototype.hasOwnProperty.call(node, p)) continue;
      var s = node[p];
      if (typeof s !== 'string' || s.length < 24) continue;
      if (s.indexOf('store.weixin.qq.com/shop/a/') < 0) continue;
      var m = s.match(SHOP_LINK_RE);
      if (m) links = links.concat(m);
      if (links.length > 8) break;
    }
    if (ids.length && links.length) {
      for (var a = 0; a < ids.length; a++) {
        for (var b = 0; b < links.length; b++) {
          if (!found[links[b]]) { rememberLink(ids[a], links[b]); found[links[b]] = true; }
        }
      }
    }
    for (var q in node) {
      if (!Object.prototype.hasOwnProperty.call(node, q)) continue;
      var c = node[q];
      if (c && typeof c === 'object') learnLinksFromJson(c, depth + 1, found);
    }
  }

  function learnLinks(url, respText) {
    if (selfSending || !respText) return;
    var s = String(respText);
    if (s.length < 40 || s.indexOf('store.weixin.qq.com/shop/a/') < 0) return;
    var u;
    try { u = new URL(String(url || ''), location.href); } catch (e) { return; }
    if (u.hostname !== location.hostname) return;    // 只认本站响应
    var d = parseJson(s);
    if (!d) return;
    try { learnLinksFromJson(d, 0, {}); } catch (e2) { /* 映射是兜底，失败不影响页面 */ }
  }

  /** 本站业务 URL 才值得读响应体（省性能；别的请求一律不碰） */
  function worthReading(url) {
    var u;
    try { u = new URL(String(url || ''), location.href); } catch (e) { return false; }
    if (u.hostname !== location.hostname) return false;
    return CGI_RE.test(u.pathname) || /mmecfinderassistant/.test(u.pathname + u.search);
  }

  /* ---------- ② 替发请求 ---------- */

  function allowSendUrl(url) {
    var s = String(url == null ? '' : url);
    if (!s) return false;
    var u;
    try { u = new URL(s, location.href); } catch (e) { return false; }
    if (u.protocol !== 'https:') return false;
    try {
      if (u.hostname.toLowerCase() !== String(location.hostname || '').toLowerCase()) return false;
    } catch (e2) { return false; }
    return true;
  }
  // 只读暴露给自测；页面行为不依赖它
  try { window.__dycWxPasteSendAllowed = allowSendUrl; } catch (e) { /* 暴露不了只影响自测 */ }

  function reply(id, status, text) {
    var payload = {
      source: 'DYC_WX_PASTE', type: 'sendResult', id: id,
      status: status, text: String(text == null ? '' : text).slice(0, 300000)
    };
    try {
      if (inFrame) window.parent.postMessage(payload, '*');
      else window.postMessage(payload, '*');
    } catch (e) { /* 结构化克隆失败就丢 */ }
  }

  /** 在本 realm 用页面世界 XHR 发请求（结果经 postMessage 送回隔离世界） */
  function doSend(id, url, method, body) {
    try {
      var xhr = new XMLHttpRequest();
      // 自发请求的 open/send 是同步的，guard 罩住这一瞬即可（学习钩子在 open/send 上）
      selfSending++;
      try {
        xhr.open(method || 'POST', url, true);
        if (body != null && String(method || '').toUpperCase() !== 'GET') {
          try { xhr.setRequestHeader('Content-Type', 'application/json;charset=UTF-8'); } catch (e0) { /* 老内核忽略 */ }
        }
        xhr.onreadystatechange = function () {
          if (xhr.readyState !== 4) return;
          var text = '';
          try { text = xhr.responseText; } catch (e1) { text = '[读响应失败]'; }
          reply(id, xhr.status, text);
        };
        xhr.onerror = function () { reply(id, 0, '[网络失败]'); };
        if (String(method || '').toUpperCase() === 'GET' || body == null) xhr.send(null);
        else xhr.send(body);
      } finally {
        selfSending--;
      }
    } catch (e) {
      reply(id, 0, '[转发异常:' + (e && e.message) + ']');
    }
  }

  function sendToRequester(win, payload) {
    try { win.postMessage(payload, '*'); } catch (e) { /* 回不去就让隔离世界超时兜底 */ }
  }

  window.addEventListener('message', function (ev) {
    // 顶层：只听本窗口；帧模式：额外认父窗口（且必须同源）发来的命令
    if (inFrame) {
      if (ev.source !== window.parent) return;
      try { if (ev.origin !== location.origin) return; } catch (e0) { return; }
    } else {
      if (ev.source !== window) return;
    }
    var m = ev.data;
    if (!m || m.source !== 'DYC_WX_PASTE_CMD') return;

    if (m.type === 'env') {
      sendToRequester(ev.source, { source: 'DYC_WX_PASTE', type: 'envResult', id: m.id, env: env });
      return;
    }

    if (m.type === 'links') {
      sendToRequester(ev.source, { source: 'DYC_WX_PASTE', type: 'linksResult', id: m.id, map: linkMap });
      return;
    }

    if (m.type === 'send') {
      if (!allowSendUrl(m.url)) {
        // 明确回绝，不要让隔离世界干等到超时
        reply(m.id, 0, '[目标不在允许范围]');
        return;
      }
      doSend(m.id, m.url, m.method || 'POST', m.body);
      return;
    }
  });

  /* ---------- hook：XHR + fetch（学习信封 / 链接映射） ---------- */

  var _xhrOpen = XMLHttpRequest.prototype.open;
  var _xhrSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function (method, url) {
    try {
      this.__dycWxPaste = {
        method: String(method || 'GET').toUpperCase(),
        url: String(url == null ? '' : url)
      };
    } catch (e) { /* 不影响原 open */ }
    return _xhrOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function (body) {
    var xhr = this;
    var info = null;
    try { info = xhr.__dycWxPaste || null; } catch (e0) {}

    if (info) {
      var b = (typeof body === 'string') ? body : '';
      try {
        learn(info.url, b);       // 业务 CGI 信封（帧+顶层都学）
        learnTop(info.url, b);    // 顶层 mmdata 兜底（帧内是 no-op）
      } catch (e1) { /* 学习失败不影响原请求 */ }

      // 响应体只在「本站业务 URL」时读（链接映射是兜底，值这一读）
      if (worthReading(info.url)) {
        var finished = false;
        var once = function () {
          if (finished) return;
          finished = true;
          var text = '';
          try {
            var rt = xhr.responseType;
            if (!rt || rt === 'text') text = xhr.responseText;
            else if (rt === 'json') text = JSON.stringify(xhr.response);
          } catch (e2) { text = ''; }
          try { learnLinks(info.url, text); } catch (e3) { /* 兜底失败无所谓 */ }
        };
        try {
          xhr.addEventListener('load', once);
          xhr.addEventListener('error', once);
          xhr.addEventListener('timeout', once);
        } catch (e4) { /* 老内核 addEventListener 不可用就放弃映射 */ }
      }
    }

    return _xhrSend.apply(this, arguments);
  };

  var _fetch = window.fetch;
  if (typeof _fetch === 'function') {
    window.fetch = function (input, init) {
      try {
        var url = (typeof input === 'string') ? input : ((input && input.url) || '');
        var rb = init && init.body;
        var b = (typeof rb === 'string') ? rb : '';
        learn(url, b);
        learnTop(url, b);
        if (worthReading(url)) {
          var p = _fetch.apply(this, arguments);
          try {
            p.then(function (res) {
              var tp;
              try { tp = res.clone().text(); } catch (e0) { tp = Promise.resolve(''); }
              tp.then(function (t) { try { learnLinks(url, t); } catch (e1) { /* 兜底失败无所谓 */ }
              }, function () { /* 响应读不到就算了 */ });
            }, function () { /* 网络失败不学 */ });
          } catch (e2) { /* 不影响原请求 */ }
          return p;
        }
      } catch (e3) { /* 学习失败不影响原请求 */ }
      return _fetch.apply(this, arguments);
    };
  }
})();
