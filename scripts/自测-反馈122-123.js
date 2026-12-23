'use strict';
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const locate = fs.readFileSync('src/live/locate.js', 'utf8');
const code = locate.slice(locate.indexOf('const NAME_PRICE_WORDS'), locate.indexOf('// ==================== 卖点段切取'));
const ctx = {}; vm.runInNewContext(code + '\nthis.nameOf = getProductName;', ctx);
let failures = 0;
for (const [input, want] of [
 ['真皮休闲鞋厚底百搭增高松糕饼干鞋29694 ID 高点击率','真皮休闲鞋厚底百搭增高松糕饼干鞋29694'],
 ['高点击率 休闲鞋29694 ID 货号 高成交','休闲鞋29694'],
 ['休闲鞋29694 货号 ID 讲解中','休闲鞋29694'],
 ['ANDROID ID','ANDROID ID'],['NIKE ID','NIKE ID'],
 ['休闲鞋29694 ID 123456 库存 999','休闲鞋29694'],
 ['库存 999 高点击率 休闲鞋29694 ￥99 设置卖点 轻便','休闲鞋29694'],
 // ★ 2026-12-21（#178/#179 同族）：ID 按钮闪「已复制」/ 款号以字母结尾
 ['PM王囡囡 蓝色复古水洗牛仔裤 NE1C1221 ID 已复制 高点击率 ¥129 库存 50','PM王囡囡 蓝色复古水洗牛仔裤 NE1C1221'],
 ['PM王囡囡 蓝色细闪牛仔裤 NE1C1293W ID 已复制 高成交 ¥159 库存 30','PM王囡囡 蓝色细闪牛仔裤 NE1C1293W'],
 ['PM王囡囡 蓝色细闪牛仔裤 NE1C1293W ID 已复制','PM王囡囡 蓝色细闪牛仔裤 NE1C1293W'],
 // ★ 2026-12-23（#180/#181）：平台商品标签 7 词全量；标题中间含「高价值」不误切
 ['PM王囡囡 紫金鱼戏水藻中式国风外套 ND1A0080 高成交 高价值 高转化 高点击率 低点击率 低下单率 低支付率','PM王囡囡 紫金鱼戏水藻中式国风外套 ND1A0080'],
 ['高价值感V领针织衫 M001','高价值感V领针织衫 M001']
]) {
 try { assert.equal(ctx.nameOf({innerText:input}),want); }
 catch(e) { failures++; console.error(e.message); }
}
const loop = fs.readFileSync('src/live/auto-loop-lecture.js','utf8');
const short = loop.slice(loop.indexOf('  function shortName('),loop.indexOf('  /** 距最近档位'));
// 2026-12-22：shortName 现在会再走一遍 cleanName 清尾标，装载时把 cleanName 一并带进来。
const clean = loop.slice(loop.indexOf('  function cleanName('),loop.indexOf('  /** 行 → 商品名'));
const c={}; vm.runInNewContext(clean+'\n'+short+'\nthis.nameOf=shortName;',c);
for(const [name, want] of [
  ['简约松紧腰休闲裤通勤风纯色长裤C1977','简约松紧腰休闲裤通勤风纯色长裤C1977'],
  ['简约松紧腰休闲裤通勤风纯色长裤C1978','简约松紧腰休闲裤通勤风纯色长裤C1978'],
  // 2026-12-22：消息值段最后一道关口 shortName 也要剥掉尾标（含零宽字符尾巴）
  ['简约松紧腰休闲裤通勤风纯色长裤C1977 高点击率\u200b','简约松紧腰休闲裤通勤风纯色长裤C1977']
]) {
 try { assert.equal(c.nameOf('【店铺】'+name),want); }
 catch(e) { failures++; console.error(e.message); }
}
if(failures) process.exit(1);
console.log('PASS: 7 name-cleaning and 2 full-name cases');
