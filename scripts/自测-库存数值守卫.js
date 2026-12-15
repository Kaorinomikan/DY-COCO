'use strict';
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const source = fs.readFileSync(path.join(__dirname, '../src/content/stock-direct.js'), 'utf8');
const start = source.indexOf('  function buildClearBody(');
const end = source.indexOf('\n  /** 提交', start);
const context = vm.createContext({ SCENE: 1 });
vm.runInContext(source.slice(start, end), context);
const build = (stock, arrive = 0) => context.buildClearBody('1234567', [{ sku_id: '123456789', batch_stock_list: [{ stock_num: stock, arrive_time: arrive }] }], {});
assert.equal(JSON.parse(build(12)).stock_list[0].batch_stock_list[0].stock_incr_num, -12);
assert.equal(JSON.parse(build('12')).stock_list[0].batch_stock_list[0].stock_incr_num, -12);
for (const stock of ['unknown', Infinity, -1]) assert.equal(build(stock), null);
for (const arrive of ['unknown', Infinity, -1]) assert.equal(build(12, arrive), null);
assert.equal(context.buildClearBody('1234567', [{ sku_id: '123456789', stock_type: 1, total_stock_num: 0 }], {}), null);

/* 2026-12-16:仅现货形态(batch_stock_list 为 null/空)改发扁平体,不再发批次体 */
const flat = (sku) => context.buildClearBody('1234567', [Object.assign({ sku_id: '123456789', stock_type: 0, total_stock_num: 12 }, sku)], {});
for (const noBatch of [{}, { batch_stock_list: null }, { batch_stock_list: [] }]) {
  const out = JSON.parse(flat(noBatch));
  const item = out.stock_list[0];
  assert.equal(item.batch_stock_list, undefined, '仅现货形态不应带 batch_stock_list');
  assert.equal(item.sku_id, '123456789');
  assert.equal(item.product_id, '1234567');
  assert.equal(item.stock_base_num, 12, '基准应为当前库存');
  assert.equal(item.stock_incr_num, -12, '增量应为负的当前库存');
  assert.equal(out.appid, 1);
}
const zeroFlat = JSON.parse(flat({ total_stock_num: 0 })).stock_list[0];
assert.equal(zeroFlat.stock_base_num, 0);
assert.equal(zeroFlat.stock_incr_num, 0);
for (const bad of ['unknown', Infinity, -1]) {
  assert.equal(context.buildClearBody('1234567', [{ sku_id: '1', stock_type: 0, total_stock_num: bad }], {}), null, '非法库存 ' + bad + ' 不应通过');
}
assert.equal(context.buildClearBody('1234567', [{ sku_id: '1', stock_type: 0, total_stock_num: 12, warehouse_stock_list: [{ stock_num: 3 }] }], {}), null);

/* 混合形态(部分 SKU 带批次):整单仍走原批次体,不混入扁平字段 */
{
  const out = JSON.parse(context.buildClearBody('1234567', [
    { sku_id: 'a', stock_type: 0, total_stock_num: 5, batch_stock_list: [{ stock_num: 5, arrive_time: 0 }] },
    { sku_id: 'b', stock_type: 0, total_stock_num: 3, batch_stock_list: null }
  ], {}));
  assert.ok(Array.isArray(out.stock_list[0].batch_stock_list) && out.stock_list[0].batch_stock_list.length === 1);
  assert.ok(Array.isArray(out.stock_list[1].batch_stock_list) && out.stock_list[1].batch_stock_list.length === 1, '混合形态无批次那条应按单一现货批次体补齐');
  assert.equal(out.stock_list[1].batch_stock_list[0].stock_incr_num, -3);
  assert.equal(out.stock_list[1].stock_base_num, undefined, '混合形态不应混入扁平字段');
}
console.log('库存数值守卫自测：通过；非法数量与特殊库存拒绝直提,仅现货走扁平体,混合仍走批次体。');
