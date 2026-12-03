/**
 * 小红书中控台 · 弹卡接口回执探针（MAIN world，2026-12-03）
 * ============================================================
 * 【为什么需要它】
 *   真机取证：手动点「弹卡」后平台发出
 *     POST https://ark.xiaohongshu.com/api/edith/live/commerce/v1/live_goods/card/popup
 *   并返回 200 —— 点击是有效的。但按钮的文案/尺寸/禁用态在 3 秒后一字不差，
 *   连续 10 次自动点击也全都没有任何界面回显。也就是说：
 *     **这个动作不存在"冷却标注"这种凭据，靠 DOM 判断成功永远判不出来。**
 *   唯一权威的成功凭据是这条接口自己的回执（data.result.success / code / message）。
 *
 * 【干什么】
 *   在页面世界包装 fetch 与 XMLHttpRequest，命中弹卡接口就把回执
 *   「成功与否 / 业务码 / 提示语」用 postMessage 送给隔离世界（内容脚本）。
 *   只读响应，不改请求、不改响应、不重发，异常一律吞掉，绝不影响页面。
 *
 * 【消息】window.postMessage，source = 'DYC_XHS_POPUP'
 *   { t, status, ok, code, msg }   ok = true/false，读不到结构时为 null
 *
 * 【注入】manifest 中 world: "MAIN"（内核 Chromium 95+；工程内已有同口径先例）
 * ============================================================
 */
(function () {
  'use strict';

  if (window.__dycXhsPopupNet) return;   // 防重入（页面脚本重跑 / 双注入）
  window.__dycXhsPopupNet = true;

  var PAT = /\/live_goods\/card\/popup/i;

  function post(payload) {
    try {
      window.postMessage({
        source: 'DYC_XHS_POPUP', kind: payload.kind || 'recv', t: Date.now(),
        status: payload.status, ok: payload.ok, code: payload.code, msg: payload.msg,
        req: payload.req || null
      }, '*');
    } catch (e) { /* postMessage 失败只丢这一条，不影响页面 */ }
  }

  /* ★ 就绪握手（2026-12-03 补）：
   *   内容脚本在隔离世界里**看不到** MAIN world 的全局变量，
   *   所以"探针到底装上了没有"只能靠它自己报一声。没有这声，
   *   诊断里「没收到回执」就分不清是注入失败还是 hook 没命中。
   *   命中率证明同理：每条回执都带 kind:'recv'，内容侧计数。 */
  post({ kind: 'ready' });

  /* ready 在 document_start 就发了，而内容脚本是 document_idle 才挂监听 ——
   * 那一嗓子大概率没人听见。所以再听一个「hello」，谁问就答谁。 */
  try {
    window.addEventListener('message', function (ev) {
      if (ev.source && ev.source !== window) return;
      var m = ev.data;
      if (!m || m.source !== 'DYC_XHS_POPUP_CMD' || m.type !== 'hello') return;
      post({ kind: 'ready' });
    });
  } catch (e) { /* 挂不上就只靠开场那一声 */ }

  /* ---------- 接管平台自己的处理函数（2026-12-03） ----------
   * 「弹卡」在页面上是 **div**（`div.goods-card__action-btn` + 内部 span），
   * 不是 <button>，事件由组件自己接管。真机连续取证：hover+合成 click 全套下去，
   * 这条 /card/popup 请求一次都没发出 —— 事件层这条路过不去。
   * 所以改在页面世界直接取该节点的 React props，调用它自己的 on* 处理器。
   *
   * 不伪造 isTrusted：若平台内部校验它，我们要能在现场看出来
   * （轨迹会显示 react:onClick 但 api 无回执），再决定下一步。
   */
  /* 主世界不依赖隔离世界传来的 key —— 那个 key 可能是 data-goods-id 或标题文本，
   * 与 href 对不上就会「没找到卡片」（2026-12-03 r6 真机就是这么失败的）。
   * 改为自己按平台语义定位：有「结束讲解」的卡 + 卡内有「弹卡」按钮。 */
  function lectureCards() {
    var out = [];
    var list;
    try { list = document.querySelectorAll('[class*="goods-card__action-btn"]'); } catch (e) { return out; }
    for (var i = 0; i < list.length; i++) {
      var t = String(list[i].textContent || '').replace(/\s+/g, '');
      if (t.indexOf('结束讲解') !== 0) continue;
      var c = null;
      try { c = list[i].closest && list[i].closest('.goods-card'); } catch (e1) { c = null; }
      if (c && out.indexOf(c) < 0) out.push(c);
    }
    return out;
  }

  function pickTarget(key) {
    var cands = lectureCards();
    /* key 命中优先（同场多张卡时更准），但只是**优先**，找不到照样靠语义兜底 */
    if (key) {
      var byKey = findCard(key);
      if (byKey && cands.indexOf(byKey) < 0) cands.unshift(byKey);
    }
    for (var i = 0; i < cands.length; i++) {
      var b = findBtn(cands[i], '弹卡');
      if (b) return { card: cands[i], btn: b };
    }
    /* 兜底：讲解区的卡与我们认的那张可能是同一个 .goods-card（真机 2026-11-18 的形态），
     * 这时「结束讲解」可能只出现在讲解区那张上。整页只有一张卡带「弹卡」时它必然是目标；
     * 多于一张就分不清，宁可不点，绝不猜。 */
    var all;
    try { all = document.querySelectorAll('.goods-card'); } catch (e) { return null; }
    var only = null;
    for (var j = 0; j < all.length; j++) {
      var b2 = findBtn(all[j], '弹卡');
      if (!b2) continue;
      if (only) return null;
      only = { card: all[j], btn: b2 };
    }
    return only;
  }

  function findCard(key) {
    if (!key) return null;
    var links;
    try { links = document.querySelectorAll('a[href]'); } catch (e) { return null; }
    for (var i = 0; i < links.length; i++) {
      var href = '';
      try { href = links[i].getAttribute('href') || ''; } catch (e1) { href = ''; }
      if (!href || href.indexOf(String(key)) < 0) continue;
      try {
        var c = links[i].closest && links[i].closest('.goods-card');
        if (c) return c;
      } catch (e2) { /* 继续找下一根 */ }
    }
    return null;
  }

  function findBtn(card, text) {
    if (!card) return null;
    var list;
    try { list = card.querySelectorAll('[class*="goods-card__action-btn"]'); } catch (e) { return null; }
    for (var i = 0; i < list.length; i++) {
      var t = String(list[i].textContent || '').replace(/\s+/g, '');
      if (t.indexOf(text) === 0) return list[i];
    }
    return null;
  }

  function keysOf(el) {
    try { return Object.keys(el); } catch (e) { return []; }
  }

  function reactPropsOf(el) {
    var keys = keysOf(el);
    for (var i = 0; i < keys.length; i++) {
      if (/^__reactProps\$/.test(keys[i])) return el[keys[i]];
    }
    return null;
  }

  /** 机制指纹：这页到底是 React 还是 Vue、事件挂在哪一层。
   *  2026-12-03 r7 现场是「没有 React props」—— 说明不能只认 React，
   *  所以先取指纹（它同时进诊断），再按指纹选接管方式。 */
  function tagsOf(el) {
    if (!el) return '';
    var keys = keysOf(el);
    var tags = [];
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (/^__reactProps\$/.test(k)) tags.push('reactProps');
      else if (/^__reactFiber\$/.test(k)) tags.push('fiber');
      else if (k === '_vei') tags.push('vei');
      else if (k === '__vue__') tags.push('vue2');
      else if (k === '__vnode' || k === '_vnode') tags.push('vnode');
    }
    try { if (el.getAttribute && el.getAttribute('onclick')) tags.push('onclick'); } catch (e) { /* 无属性 */ }
    var pe = '';
    try {
      var st = window.getComputedStyle(el);
      if (st && st.pointerEvents && st.pointerEvents !== 'auto') pe = ',pe=' + st.pointerEvents;
    } catch (e) { /* 读不到样式 */ }
    return (tags.join('+') || (keys.length + '键')) + pe;
  }

  /** 按钮层与祖先层的标记链：`btn:0键>row:vei>card:0键`
   *  2026-12-03 r8 现场是 btn:无标记/0键 —— 说明事件是遍历委托在祖先上处理的，
   *  只看按钮自己永远判断不出该调谁。 */
  function fpChain(btn) {
    var out = [];
    var el = btn;
    for (var i = 0; i < 4 && el && el.tagName; i++) {
      out.push((i === 0 ? 'btn' : 'up' + i) + ':' + tagsOf(el));
      el = el.parentElement;
    }
    return out.join('>').slice(0, 40);
  }

  function fakeEvent(type, el) {
    var noop = function () {};
    return {
      type: type, target: el, currentTarget: el, isTrusted: false,
      nativeEvent: { type: type, target: el, isTrusted: false },
      button: 0, buttons: 0, clientX: 0, clientY: 0,
      stopPropagation: noop, preventDefault: noop, persist: noop,
      defaultPrevented: false
    };
  }

  var HANDLER_NAMES = ['onClick', 'onMouseUp', 'onPointerUp', 'onMouseDown', 'onPointerDown'];

  /** 从一批 props 里挑一个 on* 调用 */
  function callProps(props, el) {
    if (!props || typeof props !== 'object') return null;
    for (var i = 0; i < HANDLER_NAMES.length; i++) {
      var n = HANDLER_NAMES[i];
      if (typeof props[n] !== 'function') continue;
      try { props[n](fakeEvent(n.slice(2).toLowerCase(), el)); }
      catch (e) { return { ok: false, why: n + ' 抛异常' }; }
      return { ok: true, why: n };
    }
    return null;
  }

  /** React 路径：节点自身 props → fiber 上的 memoizedProps（逐层往上找） */
  function callViaReactOn(el, target) {
    var direct = callProps(reactPropsOf(el), target || el);
    if (direct) return direct;
    return null;
  }

  function callViaReact(el) {
    var direct = callProps(reactPropsOf(el), el);
    if (direct) return direct;
    var keys = keysOf(el);
    for (var i = 0; i < keys.length; i++) {
      if (!/^__reactFiber\$/.test(keys[i])) continue;
      var f = el[keys[i]];
      for (var d = 0; f && d < 4; d++, f = f.return) {
        var r = callProps(f.memoizedProps, el);
        if (r) return r;
      }
    }
    return null;
  }

  /** Vue3 路径：事件监听器缓存在 el._vei[type]（invoker），真正的 handler 在 .value 上 */
  function callViaVei(el, target) {
    var vei = null;
    try { vei = el._vei; } catch (e) { return null; }
    if (!vei || typeof vei !== 'object') return null;
    var types = ['click', 'mouseup', 'pointerup', 'mousedown', 'pointerdown'];
    for (var i = 0; i < types.length; i++) {
      var t = types[i];
      var inv = vei[t] || vei['on' + t];
      if (!inv) continue;
      /* Vue3 存的是 invoker 函数（invoker.value = 真 handler）：
       * 直接调 invoker 最稳，它自己会把事件转给 value。 */
      var fn = (typeof inv === 'function') ? inv : (inv && inv.value);
      if (typeof fn !== 'function') continue;
      try { fn(fakeEvent(t, target || el)); }
      catch (e) { return { ok: false, why: 'vei.' + t + ' 抛异常' }; }
      return { ok: true, why: 'vei.' + t };
    }
    return null;
  }

  /** 接管：先看按钮自己（含内部 span），再看祖先的**委托层**。
   *  2026-12-03 r8：按钮上 `fp:0键`，说明这套组件把事件委托在容器上，
   *  所以祖先层要能用「target 指向按钮」的假事件调用 —— 委托 handler 认的是 e.target，
   *  这样它处理的就是我们想点的那枚按钮，而不是别的商品。 */
  function callHandler(btn) {
    var self = [btn];
    try { if (btn.firstElementChild) self.push(btn.firstElementChild); } catch (e) { /* 无子节点 */ }
    for (var i = 0; i < self.length; i++) {
      var el = self[i];
      if (!el) continue;
      var r = callViaReact(el) || callViaVei(el);
      if (r) { if (i) r.why += '@span'; return r; }
    }
    /* 委托层：向上最多 3 层，只调第一处找到的处理器 */
    var up = btn.parentElement;
    for (var d = 1; up && d < 4; d++, up = up.parentElement) {
      var vr = callViaVei(up, btn) || callViaReactOn(up, btn);
      if (vr) { vr.why += '@up' + d; return vr; }
    }
    return { ok: false, why: '无处理器', fp: fpChain(btn) };
  }

  try {
    window.addEventListener('message', function (ev) {
      if (ev.source && ev.source !== window) return;
      var m = ev.data;
      if (!m || m.source !== 'DYC_XHS_POPUP_CMD' || m.type !== 'reactClick') return;
      var res = { ok: false, why: '没找到卡片' };
      try {
        var hit = pickTarget(m.key);
        res = hit ? callHandler(hit.btn)
          : { ok: false, why: '没找到卡片(讲解' + lectureCards().length + '张)' };
      } catch (e) { res = { ok: false, why: '执行异常' }; }
      try {
        window.postMessage({
          source: 'DYC_XHS_POPUP', kind: 'reactResult', t: Date.now(),
          id: m.id, ok: res.ok, why: res.why, fp: res.fp || ''
        }, '*');
      } catch (e2) { /* 回不去就让内容侧超时兜底 */ }
    });
  } catch (e) { /* 挂不上就只走合成点击 */ }

  /* 自测探针（只读，页面行为不依赖它）：把「找卡找按钮」的规则单独暴露出来，
   * 否则这条规则只能靠真机验，一错就是一整轮。 */
  try { window.__dycXhsPopupPick = pickTarget; } catch (e) { /* 暴露不了只影响自测 */ }

  /**
   * 从回执里摘判定字段。
   * 实测结构：{success, msg, code, data:{result:{success, code, message}}}
   * 但字段位置可能变，所以按「就近的 success 布尔」取，取不到就给 null（不瞎猜）。
   */
  function pick(text) {
    var out = { ok: null, code: '', msg: '' };
    var j;
    try { j = JSON.parse(String(text == null ? '' : text)); } catch (e) {
      out.msg = '[回执不是 JSON]';
      return out;
    }
    if (!j || typeof j !== 'object') { out.msg = '[回执为空]'; return out; }
    var boxes = [];
    try { if (j.data && j.data.result) boxes.push(j.data.result); } catch (e) { /* 继续找下一个 */ }
    try { if (j.result) boxes.push(j.result); } catch (e) { /* 同上 */ }
    boxes.push(j);
    try { if (j.data) boxes.push(j.data); } catch (e) { /* 同上 */ }

    for (var i = 0; i < boxes.length; i++) {
      var b = boxes[i];
      if (b && typeof b === 'object' && typeof b.success === 'boolean') { out.ok = b.success; break; }
    }
    var head = boxes[0] || j;
    try {
      var c = (head && head.code != null) ? head.code : j.code;
      out.code = (c == null) ? '' : String(c).slice(0, 16);
    } catch (e) { /* 没码就算了 */ }
    try {
      var m = (head && (head.message || head.msg)) || j.msg || j.message || '';
      out.msg = String(m).slice(0, 80);
    } catch (e) { /* 没话就算了 */ }
    return out;
  }

  /** 请求体参数学习：直提接口需要 room_id / contract_id / operate_source 三个字段，
   *  其中 operate_source 只出现在**平台自己发出的请求**里 —— 合成点击根本发不出请求，
   *  所以这三个值只能从平台真实请求里学（用户手动点一次即可）。
   *  存 sessionStorage（与本页 stock-net-probe-main 存 plan_id 同口径），不外传。 */
  function reqShape(bodyText) {
    try {
      var j = (bodyText && typeof bodyText === 'object')
        ? bodyText : JSON.parse(String(bodyText || ''));
      if (!j || typeof j !== 'object') return null;
      return {
        os: j.operate_source == null ? '' : String(j.operate_source).slice(0, 8),
        room_id: j.room_id ? String(j.room_id).slice(0, 40) : '',
        contract_id: j.contract_id ? String(j.contract_id).slice(0, 40) : ''
      };
    } catch (e) { return null; }
  }

  function report(status, text, req) {
    var p = pick(text);
    p.status = status;
    p.req = req || null;
    post(p);
  }

  function reportReqOnly(req) {
    try {
      window.postMessage({
        source: 'DYC_XHS_POPUP', kind: 'learn', t: Date.now(), req: req
      }, '*');
    } catch (e) { /* 学习失败只影响直提，不影响页面 */ }
  }

  /* ---------- fetch ---------- */
  var _fetch = window.fetch;
  if (typeof _fetch === 'function') {
    window.fetch = function (input, init) {
      var p = _fetch.apply(this, arguments);
      var url = '';
      try {
        url = (typeof input === 'string') ? input : ((input && input.url) || '');
      } catch (e) { url = ''; }
      if (!url || !PAT.test(String(url))) return p;
      try {
        var req0 = null;
        if (init && typeof init.body === 'string') req0 = reqShape(init.body);
        else if (init && init.body && typeof init.body === 'object'
                 && Object.prototype.toString.call(init.body) === '[object Object]') req0 = reqShape(init.body);
        if (req0 && req0.os) reportReqOnly(req0);
      } catch (e0) { /* 学习失败不影响原请求 */ }
      try {
        p.then(function (res) {
          var st = 0;
          try { st = res.status; } catch (e1) { st = 0; }
          var tp;
          try { tp = res.clone().text(); } catch (e2) { tp = Promise.resolve(''); }
          var req = null;
          try {
            if (init && typeof init.body === 'string') req = reqShape(init.body);
            else if (init && init.body && typeof init.body === 'object' && typeof init.body.toString === 'function'
                     && Object.prototype.toString.call(init.body) === '[object Object]') req = reqShape(JSON.stringify(init.body));
          } catch (e4) { req = null; }
          if (tp && typeof tp.then === 'function') {
            tp.then(function (t) { report(st, t, req); }, function () { report(st, '', req); });
          } else {
            report(st, '', req);
          }
        }, function () { report(0, ''); });
      } catch (e3) { /* 观察失败不影响原请求 */ }
      return p;
    };
  }

  /* ---------- XHR（axios 等主流请求库走这条） ---------- */
  if (typeof XMLHttpRequest === 'function' && XMLHttpRequest.prototype) {
    var _open = XMLHttpRequest.prototype.open;
    var _send = XMLHttpRequest.prototype.send;

    XMLHttpRequest.prototype.open = function (method, url) {
      try { this.__dycPopupUrl = String(url == null ? '' : url); } catch (e) { /* 记不下就靠 send 兜底 */ }
      return _open.apply(this, arguments);
    };

    XMLHttpRequest.prototype.send = function (body) {
      var xhr = this;
      var reqInfo = reqShape(body);
      var url = '';
      try { url = xhr.__dycPopupUrl || ''; } catch (e) { url = ''; }
      if (url && PAT.test(url)) {
        try { if (reqInfo && reqInfo.os) reportReqOnly(reqInfo); } catch (e0) { /* 同上 */ }
        try {
          var done = false;
          var finish = function () {
            if (done) return;
            done = true;
            var st = 0, tx = '';
            try { st = xhr.status; } catch (e1) { st = 0; }
            try {
              var rt = xhr.responseType;
              if (!rt || rt === 'text') tx = xhr.responseText;
              else if (rt === 'json') tx = JSON.stringify(xhr.response);
              else tx = '';
            } catch (e2) { tx = ''; }
            report(st, tx, reqInfo);
          };
          xhr.addEventListener('load', finish);
          xhr.addEventListener('error', finish);
          xhr.addEventListener('timeout', finish);
          xhr.addEventListener('abort', finish);
        } catch (e3) { /* 挂不上监听就算了，页面照常跑 */ }
      }
      return _send.apply(this, arguments);
    };
  }

  /* 保留一行标记：诊断里能看出探针在不在场（不打印、不打扰页面） */
  try { window.__dycXhsPopupNetReady = true; } catch (e) { /* 忽略 */ }
})();
