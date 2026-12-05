/**
 * 小红书中控台 · 弹卡直提（2026-12-03）
 * ============================================================
 * 【为什么存在】
 *   中控台的「弹卡」按钮是自绘 div（div.goods-card__action-btn），
 *   按钮与祖先链上都没有任何框架标记（fp:0键>0键>…），事件委托在最外层
 *   且校验 isTrusted —— 扩展的合成点击无论如何都发不出请求
 *   （真机连续取证：手动点有 POST /card/popup，自动点零请求）。
 *   所以不再碰按钮，直接复刻平台这条请求。
 *
 * 【参数三件套】
 *   room_id        照抄页面最近一次商品池请求（stock-net-probe 的 apiParams，
 *                  与「粘贴加车」同一来源，真机验证过）
 *   contract_id    按当前讲解商品的 ID 查 cps_goods/search，
 *                  响应里 goods_id.contract_id 就是（与加车同款查询）
 *   operate_source 从平台真实请求里学（探针把用户手动点弹卡的请求体
 *                  存进 sessionStorage，真机 2026-12-03 学到 os=3）
 *
 * 【通道】stock-net-probe 的 sendRequest：页面世界 XHR，自动带平台要求的安全头。
 * 【判据】响应 data.result.success === true 才算成功，失败带平台原话。
 * 【兜底】通道未就绪 / 参数不全 / search 没搜到 → 返回 null，调用方退回点击路径。
 *
 * 【对外】window.__DYC_XHS_CARD_DIRECT__ =
 *          { pop(cardKey, title, cardEl) -> Promise<result|null> }
 * ============================================================
 */
(function () {
  'use strict';

  if (window.__DYC_XHS_CARD_DIRECT__) return;
  window.__DYC_XHS_CARD_DIRECT__ = { pop: pop };

  var API_HOST = 'https://ark.xiaohongshu.com';
  var API_SEARCH = '/api/edith/live/commerce/v1/cps_goods/search';
  var API_POPUP = '/api/edith/live/commerce/v1/live_goods/card/popup';
  var DEFAULT_SCENE = '6';
  var LEARN_KEY = 'dycXhsPopupParams';

  /* 本页装载时刻：学习值里的 room_id 只有「本次装载之后」学的才可信。
   * ★ 2026-12-05 用户问对了一个真坑：room_id 每场直播都变，而学习值存
   *   sessionStorage（标签页不关就能活到第二天）—— 昨天学的场次号今天还在，
   *   它优先级又压过页面实时采集的场次，新场次第一发直提就打错房间。
   * ⇒ room_id 跨会话一律作废；os 不随场次变，可以跨会话用。 */
  var BOOT = Date.now();

  function learned() {
    try {
      var raw = sessionStorage.getItem(LEARN_KEY);
      var j = raw ? JSON.parse(raw) : null;
      if (!j || !(j.os || j.room_id)) return null;
      /* room_id 有学习值就算有料 —— os 可以缺省 3，不再因为「没手动点过
       * 弹卡」把整条直提路堵死（2026-12-05）。 */
      if (j.room_id && !(j.t >= BOOT)) j = { os: j.os };   // 跨会话的场次号作废
      return j;
    } catch (e) { return null; }
  }

  function searchUrl(id, params) {
    var query = new URLSearchParams();
    /* 照抄平台自己的 search：只带 room_id，不硬塞 source（2026-12-03 取样，
     * 平台已不带 source，硬塞会分池）。 */
    if (params && params.source) query.set('source', params.source);
    query.set('scene_id', (params && params.scene_id) || DEFAULT_SCENE);
    if (params && params.plan_id) query.set('plan_id', params.plan_id);
    if (params && params.room_id) query.set('room_id', params.room_id);
    query.set('query', id);
    query.set('query_param', JSON.stringify({ page: 1, limit: 10 }));
    return API_HOST + API_SEARCH + '?' + query.toString();
  }

  /** 按 ID 精确匹配；ID 对不上（key 其实是标题之类）再按标题前缀兜一次 */
  function findItem(root, id, title) {
    var items = (root && root.data && root.data.items) || [];
    var hit = null;
    for (var i = 0; i < items.length; i++) {
      var it = items[i];
      if (!it || !it.goods_id) continue;
      if (String(it.goods_id.new_item_id || '').toLowerCase() === String(id).toLowerCase()) return it;
      if (!hit && title && String((it.goods_view_info || {}).title || '')
          .indexOf(String(title).slice(0, 10)) === 0) hit = it;
    }
    return hit;
  }

  function parseReply(res) {
    if (!res || res.status === 0) return null;
    try { return JSON.parse(res.text || ''); } catch (e) { return null; }
  }

  /**
   * 直提一次弹卡。
   * @returns {Promise<null|{ok:boolean, status:number, why:string}>}
   *          null = 通道没就绪（连 search 都发不出，调用方静默退回点击）；
   *          其余失败一律带 why —— 2026-12-03 r11 的教训：直提内部哪个条件
   *          缺了不回传，现场只剩「直提条件不足」，又是一轮盲猜。 */
  async function pop(cardKey, title, cardEl) {
    var probe = window.__DYC_STOCK_PROBE__;
    var learn = learned();
    if (!probe || typeof probe.sendRequest !== 'function') return null;
    /* ★ 2026-12-05 摘掉「必须学过 os」的闸：os 学不到用缺省 3（2026-12-03
     *   真机从真实弹卡请求里学到的值），room_id 由 stock 探针从页面本场请求
     *   里持续采集。弹卡按钮已变成无处理器的 div，学习值不再是直提的前提。 */

    var params = (typeof probe.apiParams === 'function') ? await probe.apiParams() : null;

    /* ★ 优先按**精确商品ID**查（真机 2026-12-03：按标题搜 YIHOUSE 系列命中一大片，
     *   响应撞上通道 6 万字符截断，JSON 解析必失败）。ID 从卡片 DOM 多源读取
     *   （readId 与「复制商品ID」按钮同一套，真机验证过）。ID 读不到才退标题搜。 */
    var query = cardKey;
    var idFrom = '';
    try {
      var r = window.__DYC_XHS_READ_ID__ && cardEl && window.__DYC_XHS_READ_ID__(cardEl);
      if (r && r.id) { query = r.id; idFrom = r.from; }
    } catch (e) { /* 读不到就按原 key 查 */ }

    /* room_id 优先**学习值**（来自用户真实弹卡请求 = 本场直播），apiParams 兜底。
     * 真机 2026-12-03：直提回执 success 但观众端无弹卡效果 —— 当时 apiParams 抄的
     * 是开播前的商品池参数（备播池 room_id）；stock 探针 2026-12-03 起已改成
     * 「从任意本站请求里抓 room_id，开播瞬间就有」，兜底值同样是本场数据。
     * 用了哪个来源必须写进现场 —— 再出「success 但没效果」一眼就能对上号。 */
    var roomId = (learn && learn.room_id) || (params && params.room_id) || '';
    var roomSrc = (learn && learn.room_id) ? 'learn'
      : (params && params.room_id) ? 'page' : '无';
    if (params && roomId) params.room_id = roomId;      // search 与 popup 必须同一场次
    var searched = await probe.sendRequest(searchUrl(query, params), { credentials: true });
    var root = parseReply(searched);
    /* cond:true = 我们没条件直提（退回点击路径）；不带 cond = 平台真的拒绝了（按拒绝计） */
    if (!root) {
      /* HTTP200 却不是 JSON：风控页/登录页是 HTML，超长响应会被通道截到 6 万字符，
       * 空响应同样到不了这。把长度与前 40 字符带回现场，一眼分辨是哪种。 */
      var raw = (searched && searched.text) || '';
      var head = String(raw).slice(0, 40).replace(/\s+/g, ' ');
      return { ok: false, cond: true,
        why: 'search非JSON:len=' + raw.length + ',前:' + head + ',id:' + (idFrom || '无') };
    }
    var items = (root.data && root.data.items) || [];
    var hit = findItem(root, query, title);
    if (!hit) return { ok: false, cond: true,
      why: 'search无此商品(items=' + items.length + ',id:' + (idFrom || '无') + ')' };
    var gid = hit.goods_id || {};
    var contractId = gid.contract_id || '';
    if (!contractId) return { ok: false, cond: true, why: '响应缺contract_id' };
    if (!roomId) return { ok: false, cond: true, why: '缺room_id(学习值与页面请求都没有)' };

    var reply = await probe.sendRequest(API_HOST + API_POPUP, {
      method: 'POST',
      body: JSON.stringify({
        room_id: roomId,
        contract_id: contractId,
        operate_source: (learn && learn.os) ? Number(learn.os) : 3   // 学不到用缺省 3
      }),
      credentials: true
    });
    var pj = parseReply(reply);
    if (!pj) return { ok: false, status: (reply && reply.status) || 0, why: '回执不是 JSON' };
    var box = (pj.data && pj.data.result) || null;
    var ok = (box && box.success === true) || pj.success === true;
    var why = (box && (box.message || box.code)) || pj.msg || '';
    /* room 来源跟在现场：再出「success 但观众端没效果」，一眼对上是哪个来源 */
    return { ok: ok === true, status: (reply && reply.status) || 0,
      why: String(why).slice(0, 60), room: roomSrc };
  }
})();
