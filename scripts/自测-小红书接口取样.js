'use strict';
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { resolve } = require('node:path');
const vm = require('node:vm');
const main = readFileSync(resolve(__dirname, '../src/content/stock-net-probe-main.js'), 'utf8');
const clipboard = [];
const itemId = '0123456789abcdef01234567';
let listener;
let fetches = 0;
const location = new URL('https://pgy.xiaohongshu.com/commerce/redlive/live_center_control');
class MockXHR {
  open() { throw new Error('取样器不能转发请求'); }
  send() { throw new Error('取样器不能转发请求'); }
}
const window = {
  addEventListener: (_, fn) => { listener = fn; },
  postMessage: (packet) => clipboard.push(packet),
  fetch: async (url) => {
    fetches++;
    if (url.includes('/cps_goods/search')) {
      return new Response(JSON.stringify({ data: { items: [{
        goods_id: { new_item_id: itemId, contract_id: 'private-contract' }, type: 4
      }] }, success: true }));
    }
    return new Response(JSON.stringify({ data: { items: [{ id: 'private-id' }] }, success: true }));
  }
};
const store = new Map();
window.top = window;   // 顶层帧语义:探针按 window !== window.top 判定是否沙箱帧
const sessionStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); }
};
vm.runInNewContext(main, { window, location, URL, URLSearchParams, XMLHttpRequest: MockXHR, sessionStorage });
function command(type) {
  listener({ source: window, data: { source: 'DYC_STOCK_PROBE_CMD', type } });
}
(async () => {
  const body = JSON.stringify({ productId: 'private-id', token: 'private-token' });
  const url = '/api/live/submit?roomId=private-room';
  await window.fetch(url, { method: 'POST', body });
  assert.equal(clipboard.filter((m) => m.type === 'record').length, 0);
  command('arm');
  command('send');
  await window.fetch(url, { method: 'POST', body });
  await window.fetch('https://example.org/unrelated');
  await new Promise((r) => setImmediate(r));
  const records = clipboard.filter((m) => m.type === 'record');
  assert.equal(fetches, 3);
  assert.equal(records.length, 1);
  const record = records[0].data;
  assert.equal(record.method, 'POST');
  assert.equal(record.status, 200);
  assert.match(record.url, /\/api\/live\/submit.*"roomId":"string"/);
  assert.deepEqual(JSON.parse(record.reqBody), { productId: 'string', token: 'string' });
  assert.deepEqual(JSON.parse(record.respText), { data: { items: [{ id: 'string' }] }, success: 'boolean' });
  assert.doesNotMatch(JSON.stringify(clipboard), /private-/);
  const base = 'https://ark.xiaohongshu.com/api/edith/live/commerce';
  await window.fetch(base + '/v1/cps_goods/search?' + new URLSearchParams({
    query: itemId, source: '2', scene_id: '13', plan_id: '2026111800000001',
    query_param: JSON.stringify({ page: 1, token: 'private-token' })
  }));
  await window.fetch(base + '/live/center/goods/add', { method: 'POST', body: JSON.stringify({
    type: 'live', goods_list: [{ new_item_id: itemId, goods_type: 4, contract_id: 'private-contract' }]
  }) });
  await new Promise((r) => setImmediate(r));
  const business = clipboard.filter((m) => m.type === 'record' && m.data.business)
    .map((m) => JSON.parse(JSON.stringify(m.data.business)));
  assert.deepEqual(business, [
    { source: '2', scene_id: '13', plan_id: '2026111800000001', query_param: { page: 'number', token: 'string' }, queryMatchesNewItemId: true, matchedType: 4 },
    { type: 'live', goodsCount: 1, goodsType: 4, success: true, code: null }
  ]);
  // pgy 中控台（达人/买手侧）：同一 path 换 host 也必须采到业务参数，
  // 否则直提参数在 pgy 页面上永远为空。
  const before = clipboard.length;
  await window.fetch('https://pgy.xiaohongshu.com/api/edith/live/commerce/live/center/goods/add', {
    method: 'POST', body: JSON.stringify({ type: 'live', goods_list: [{ new_item_id: itemId, goods_type: 4 }] })
  });
  await new Promise((r) => setImmediate(r));
  const pgyBusiness = clipboard.slice(before).filter((m) => m.type === 'record' && m.data.business)
    .map((m) => JSON.parse(JSON.stringify(m.data.business)));
  assert.deepEqual(pgyBusiness, [{ type: 'live', goodsCount: 1, goodsType: 4, success: true, code: null }]);
  assert.doesNotMatch(JSON.stringify(clipboard), /private-|0123456789abcdef01234567/);

  /* 场次 room_id（2026-12-03 真机 4020）：开播后加车必须带，但它不在商品池接口里，
   * 小黄车列表每轮都带 —— 所以要从「任意本站请求」采集。 */
  function paramsNow() {
    command('params');
    return clipboard.filter((m) => m.type === 'paramsResult').at(-1).params;
  }
  await window.fetch(base + '/v1/live_center/goods/list?room_id=88880001&type=on_sale&source=3&page=1&page_size=500');
  let params = paramsNow();
  assert.equal(params.room_id, '88880001', '小黄车列表带的 room_id 必须被采到');
  // goods/list 的 source=3 是「列表来源」，与商品池 source 语义不同，不许混进来
  assert.equal(params.source, '2');
  assert.equal(params.scene_id, '13');
  assert.equal(params.plan_id, '2026111800000001');

  // room_id=0 等同于「没有场次」，不能覆盖已知场次，更不能原样发给服务端
  await window.fetch(base + '/v1/live_center/goods/list?room_id=0&type=on_sale');
  assert.equal(paramsNow().room_id, '88880001');

  // 请求体里的 room_id 也要认（平台加车就是 POST 体里带）
  await window.fetch(base + '/live/center/goods/list', {
    method: 'POST', body: JSON.stringify({ room_id: 88880002 })
  });
  assert.equal(paramsNow().room_id, '88880002');

  // 扩展自己直提的请求不能回写参数：否则默认值会把真实场次钉花两小时
  listener({ source: window, data: {
    source: 'DYC_STOCK_PROBE_CMD', type: 'send', id: 1,
    url: base + '/v1/cps_goods/search?query=' + itemId + '&source=9&scene_id=99&plan_id=999&room_id=12345678',
    method: 'GET'
  } });
  params = paramsNow();
  assert.equal(params.source, '2');
  assert.equal(params.room_id, '88880002');
  assert.equal(params.plan_id, '2026111800000001');

  // 刷新页面后从会话缓存恢复，room_id 必须一起写进去，否则刷新一次就又变回 4020
  // 先让上面几次 fetch 的 record 落地，免得延迟消息串到后面的计数里
  await new Promise((r) => setImmediate(r));
  const cached = JSON.parse(store.get('dycXhsApiParams') || '{}');
  assert.equal(cached.room_id, '88880002');
  assert.equal(cached.plan_id, '2026111800000001');
  const screenBefore = clipboard.length;
  location.pathname = '/commerce/redlive/live_screen/operation';
  await window.fetch(url, { method: 'POST', body });
  await new Promise((r) => setImmediate(r));
  assert.equal(clipboard.slice(screenBefore).filter((m) => m.type === 'record').length, 0,
    '从中控台切到直播大屏后，已开启的取样窗口也不能继续记录');
  const screenStart = clipboard.length;
  command('arm');
  await window.fetch(base + '/live/center/goods/add', { method: 'POST', body });
  await new Promise((r) => setImmediate(r));
  const screenRecords = clipboard.slice(screenStart).filter((m) => m.type === 'record');
  assert.equal(screenRecords.length, 1, '直播大屏应能单独开启接口取样');
  assert.equal(screenRecords[0].data.business, undefined, '中控台专用业务参数不进入大屏报告');
  assert.deepEqual(JSON.parse(screenRecords[0].data.reqBody), { productId: 'string', token: 'string' });
  assert.doesNotMatch(JSON.stringify(screenRecords), /private-/);
  console.log('小红书接口取样：手动开窗、业务参数、脱敏与跨页面覆盖通过');
})().catch((e) => { console.error(e); process.exitCode = 1; });
