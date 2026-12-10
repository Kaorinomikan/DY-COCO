/**
 * 视频号「直播商品 · 在售」· 粘贴加车（2026-12-12 建）
 * ============================================================
 * 被测文件：src/content/wx-cart-paste.js、src/content/wx-cart-paste-main.js
 *
 * 断言只盯评审稿定死的那几条硬口径：
 *   · 判型五类边界：微信域链接 / 短链 scheme / 商品ID（数字≥10）/
 *     货号（3~20 字母数字）/ 关键词 / 外站链接不支持；命中即停；
 *   · 防误加：商品ID 与 productId / outProductId **完全相等**；
 *     款号按标题**独立段**完全相等（带色号后缀 Y8913-8 也能命中 Y8913）；
 *     多命中由调用方拦下；
 *   · 已在车 = productRemindTips.remindTitle 含「已加入直播」；
 *   · 链接解析结果按原链接配对，对不上按序兜；已在车 / 失败各有去向；
 *   · 信封照抄：finderUsername / _aid / _pageUrl 来自平台当轮请求（env），
 *     _rid 每次新造、timestamp 现取，scene 缺省 7（取样定稿值）；
 *   · 失败口径：数量类失败报「车满了先删几个」，不报笼统失败；
 *   · MAIN 中继替发白名单：只发 https 且同主机，不是任意地址代理。
 *
 * 做法：jsdom 直跑源码，取 window.__dycWxCartPasteTest / __dycWxPasteSendAllowed。
 *
 * 用法：node scripts/自测-视频号粘贴加车判型.js   （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SRC = read('src/content/wx-cart-paste.js');
const SRC_MAIN = read('src/content/wx-cart-paste-main.js');

const PAGE_URL = 'https://channels.weixin.qq.com/platform/live/commodity/onsale/index';

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: PAGE_URL, pretendToBeVisual: true, runScripts: 'outside-only'
});
const win = dom.window;

/* 开关与消息盒走桩：脚本按「开关开」的正规路径启动，消息进 __msgs 可断言 */
win.__msgs = [];
win.setStatus = (message, type, opts2) => {
  win.__msgs.push(Object.assign({ message, type }, opts2 || {}));
};
win.updateProgress = (cur, total, msg, opts2) => {
  win.__msgs.push(Object.assign({ message: msg, type: 'running', count: cur + '/' + total }, opts2 || {}));
};
win.dycReadFlags = () => Promise.resolve({ wxCartPaste: true });
win.dycWatchFlags = () => { /* 自测期间不翻开关 */ };

win.eval(SRC_MAIN);
win.eval(SRC);

const T = win.__dycWxCartPasteTest;
const ALLOW = win.__dycWxPasteSendAllowed;

assert.ok(T, 'wx-cart-paste.js 必须暴露 __dycWxCartPasteTest（自测钩子丢了）');
assert.ok(typeof ALLOW === 'function', 'wx-cart-paste-main.js 必须暴露 __dycWxPasteSendAllowed');

let pass = 0;
function check(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) {
    console.log('  ✗ ' + name + '\n     ' + (e && e.message));
    process.exitCode = 1;
  }
}

/* ---------- 一、判型（评审稿第三节：逐级命中即停） ---------- */

console.log('一、判型五类边界');

check('微信域商店链接 → link', () => {
  assert.equal(T.classifyLine('https://store.weixin.qq.com/shop/a/AbCdEfGh1').type, 'link');
});
check('微信域 channels 链接 → link', () => {
  assert.equal(T.classifyLine('https://channels.weixin.qq.com/x/abc').type, 'link');
});
check('微信短链 #微信小店:// → link（原样，不改写）', () => {
  const q = T.classifyLine('#微信小店://KIKI红人店/Qr1azTFO3qnImVH');
  assert.equal(q.type, 'link');
  assert.equal(q.raw, '#微信小店://KIKI红人店/Qr1azTFO3qnImVH');
});
check('短链 #小程序:// → link', () => {
  assert.equal(T.classifyLine('#小程序://某某店/AbCd1234').type, 'link');
});
check('外站链接（抖音）→ 不支持，不猜不跳', () => {
  assert.equal(T.classifyLine('https://v.douyin.com/iRxKmp/').type, 'no');
});
check('外站口令整行（链接嵌在中间）→ 不支持', () => {
  assert.equal(T.classifyLine('6.9 复制打开抖音 https://v.douyin.com/xxx/ 看视频').type, 'no');
});
check('分享口令里嵌微信商店链接 → 提取链接 token 本身', () => {
  const q = T.classifyLine('快看这件 https://store.weixin.qq.com/shop/a/AbCdEfGh1 很好看');
  assert.equal(q.type, 'link');
  assert.equal(q.raw, 'https://store.weixin.qq.com/shop/a/AbCdEfGh1');
});
check('链接 token 尾部粘着中文 / 标点 → 截断干净', () => {
  const q = T.classifyLine('https://store.weixin.qq.com/shop/a/AbCdEfGh1，超好看！！');
  assert.equal(q.type, 'link');
  assert.equal(q.raw, 'https://store.weixin.qq.com/shop/a/AbCdEfGh1');
});
check('微信短链嵌在分享文案里 → 提取 token（店名中文保留）', () => {
  const q = T.classifyLine('复制这条信息 #微信小店://KIKI红人店/Qr1azTFO3qnImVH 打开微信小店');
  assert.equal(q.type, 'link');
  assert.equal(q.raw, '#微信小店://KIKI红人店/Qr1azTFO3qnImVH');
});
check('14 位平台ID → 商品ID', () => {
  assert.equal(T.classifyLine('14000919857241').type, 'id');
});
check('1000 开头商品ID → 商品ID', () => {
  assert.equal(T.classifyLine('10001990417870').type, 'id');
});
check('9 位纯数字（<10 位）不算商品ID → 关键词', () => {
  assert.equal(T.classifyLine('123456789').type, 'kw');
});
check('款号 V609Y0673 → 货号', () => {
  assert.equal(T.classifyLine('V609Y0673').type, 'code');
});
check('款号带 - 色号段 Y8913-8 → 货号', () => {
  assert.equal(T.classifyLine('Y8913-8').type, 'code');
});
check('20 位字母数字 → 货号；21 位 → 关键词', () => {
  assert.equal(T.classifyLine('A1234567890123456789').type, 'code');   // 20 位
  assert.equal(T.classifyLine('A12345678901234567890').type, 'kw');    // 21 位
});
check('中文关键词 → kw', () => {
  assert.equal(T.classifyLine('羽绒服女冬季').type, 'kw');
});
check('英文词组 → kw', () => {
  assert.equal(T.classifyLine('down jacket winter').type, 'kw');
});
check('空行 / 纯空白 → skip', () => {
  assert.equal(T.classifyLine('').type, 'skip');
  assert.equal(T.classifyLine('   ').type, 'skip');
});
check('判型优先级：链接形态命中即停，不再看数字', () => {
  // store 链接里带一串数字也判 link
  assert.equal(T.classifyLine('https://store.weixin.qq.com/shop/a/12345678901234').type, 'link');
});

/* ---------- 二、防误加匹配 ---------- */

console.log('二、防误加匹配');

const P1 = { productId: '14000919857241', outProductId: '10001990417870', title: '【绒绒包】百搭显瘦新贵风拼接小众马甲V609Y0673' };
const P2 = { productId: '14000919857299', outProductId: '10001990417899', title: '【纷染】重磅进口羊驼毛慵懒撞色菱格纹针织毛衣Y8913-8' };
const P3 = { productId: '14000919857000', outProductId: '10001990417000', title: '【纷染】重磅进口羊驼毛慵懒撞色菱格纹针织毛衣Y8913-2' };

check('商品ID 按 productId 完全相等命中', () => {
  const m = T.matchProducts({ type: 'id', raw: '14000919857241' }, [P1, P2]);
  assert.equal(m.hits.length, 1);
  assert.equal(m.hits[0], P1);
});
check('商品ID 按 outProductId 完全相等命中', () => {
  const m = T.matchProducts({ type: 'id', raw: '10001990417870' }, [P1, P2]);
  assert.equal(m.hits.length, 1);
  assert.equal(m.hits[0], P1);
});
check('商品ID 前缀 / 包含都不算命中（模糊不占便宜）', () => {
  assert.equal(T.matchProducts({ type: 'id', raw: '1400091985724' }, [P1]).hits.length, 0);
  assert.equal(T.matchProducts({ type: 'id', raw: '140009198572411' }, [P1]).hits.length, 0);
});
check('款号按标题独立段完全相等（行尾）命中', () => {
  const m = T.matchProducts({ type: 'code', raw: 'V609Y0673' }, [P1, P2]);
  assert.equal(m.hits.length, 1);
  assert.equal(m.hits[0], P1);
});
check('款号 Y8913 在 Y8913-8 里是独立段 → 命中（含色号后缀）', () => {
  const m = T.matchProducts({ type: 'code', raw: 'Y8913' }, [P2, P3]);
  assert.equal(m.hits.length, 2);   // 两色都算命中，由调用方拦下
});
check('款号完整到色号 Y8913-8 → 唯一命中', () => {
  const m = T.matchProducts({ type: 'code', raw: 'Y8913-8' }, [P2, P3]);
  assert.equal(m.hits.length, 1);
  assert.equal(m.hits[0], P2);
});
check('款号大小写不敏感', () => {
  const m = T.matchProducts({ type: 'code', raw: 'v609y0673' }, [P1]);
  assert.equal(m.hits.length, 1);
});
check('款号数字段包含不算命中（073 不是独立段）', () => {
  assert.equal(T.matchProducts({ type: 'code', raw: '073' }, [P1]).hits.length, 0);
});
check('关键词取第一条', () => {
  const m = T.matchProducts({ type: 'kw', raw: '毛衣' }, [P2, P3]);
  assert.equal(m.hits.length, 1);
  assert.equal(m.hits[0], P2);
});
check('已在车判据：remindTitle 含「已加入直播」', () => {
  assert.equal(T.isAlreadyInCart({ productRemindTips: { remindTitle: '已加入直播' } }), true);
  assert.equal(T.isAlreadyInCart({ productRemindTips: { remindTitle: '已加入直播购物袋，无需重复添加。' } }), true);
  assert.equal(T.isAlreadyInCart({ productRemindTips: {} }), false);
  assert.equal(T.isAlreadyInCart({}), false);
});

/* ---------- 三、链接解析结果配对 ---------- */

console.log('三、链接解析结果配对');

check('按原链接回显配对：短链 + 商店链接两种形式各得其所', () => {
  const resp = {
    searchUrlRespList: [
      { ret: 0, url: '#微信小店://KIKI红人店/Qr1azTFO3qnImVH', item: { spuId: '10001990417870', desc: { spuName: '小众马甲V609Y0673' } } },
      { ret: 0, url: 'https://store.weixin.qq.com/shop/a/dYAAPmjGxpJbkms', item: { spuId: '10001990417870', desc: { spuName: '小众马甲V609Y0673' } } }
    ]
  };
  const rs = T.pickLinkResult(resp, [
    'https://store.weixin.qq.com/shop/a/dYAAPmjGxpJbkms',
    '#微信小店://KIKI红人店/Qr1azTFO3qnImVH'
  ]);
  assert.equal(rs.length, 2);
  assert.equal(rs[0].ok, true);
  assert.equal(rs[0].spuId, '10001990417870');
  assert.equal(rs[1].ok, true);
  assert.equal(rs[1].spuId, '10001990417870');
});
check('已在车：productRemindTips 挂在解析项上', () => {
  const resp = {
    searchUrlRespList: [
      { ret: 0, url: 'https://store.weixin.qq.com/shop/a/Xx1', productRemindTips: { remindTitle: '已加入直播' }, item: { spuId: '10001990417870' } }
    ]
  };
  const rs = T.pickLinkResult(resp, ['https://store.weixin.qq.com/shop/a/Xx1']);
  assert.equal(rs[0].inCart, true);
});
check('解析失败：报平台原文（remindTitle / ret）', () => {
  const resp = {
    searchUrlRespList: [
      { ret: 1, url: 'https://store.weixin.qq.com/shop/a/Bad1' },
      { ret: 0, url: 'https://store.weixin.qq.com/shop/a/Bad2' }
    ]
  };
  const rs = T.pickLinkResult(resp, ['https://store.weixin.qq.com/shop/a/Bad1', 'https://store.weixin.qq.com/shop/a/Bad2']);
  assert.equal(rs[0].ok, false);
  assert.match(rs[0].err, /ret=1/);
  assert.equal(rs[1].ok, false);
  assert.match(rs[1].err, /没有返回|解析失败/);
});
check('平台少回一条：对不上也不串号（只兜有结果的序）', () => {
  const resp = {
    searchUrlRespList: [
      { ret: 0, url: 'https://store.weixin.qq.com/shop/a/Good', item: { spuId: '10001990411111' } }
    ]
  };
  const rs = T.pickLinkResult(resp, ['https://store.weixin.qq.com/shop/a/Good', 'https://store.weixin.qq.com/shop/a/Missing']);
  assert.equal(rs[0].ok, true);
  assert.equal(rs[0].spuId, '10001990411111');
  assert.equal(rs[1].ok, false);
});

/* ---------- 四、搜索响应与提交信封 ---------- */

console.log('四、响应与信封');

check('parseSearchResp：data.products 为主路径', () => {
  const ps = T.parseSearchResp({ data: { code: 0, products: [P1] } });
  assert.equal(ps.length, 1);
  assert.equal(T.parseSearchResp({ data: {} }).length, 0);
  assert.equal(T.parseSearchResp(null).length, 0);
});

const ENV = {
  aid: '8da72c0f-8f71-4dc8-ad28-bf9b28276eed',
  pageUrl: 'https://channels.weixin.qq.com/micro/eccommerce/live/commodity/onsale/index',
  finderUsername: 'v2_060000231003b20faec8cae3881ec6d3cd0ced37b07760276deddc5065c053611a7fc5cdd33a@finder',
  scene: 7,
  reqScene: 7,
  logFinderId: 'v2_060000231003b20faec8cae3881ec6d3cd0ced37b07760276deddc5065c053611a7fc5cdd33a@finder',
  logFinderUin: ''
};

check('buildUrl：CGI 路径 + _aid 照抄 + _rid 16 位新造 + _pageUrl 编码', () => {
  const u1 = T.buildUrl(ENV, 'search_products');
  const u2 = T.buildUrl(ENV, 'search_products');
  assert.ok(u1.indexOf('shop-faas/mmecfinderassistantnode/live/cgi/search_products') > -1);
  assert.ok(u1.indexOf('_aid=8da72c0f-8f71-4dc8-ad28-bf9b28276eed') > -1);
  assert.ok(u1.indexOf('_pageUrl=https%3A%2F%2Fchannels.weixin.qq.com') > -1);
  const rid1 = (u1.match(/_rid=([0-9a-f]{8}-[0-9a-f]{8})/) || [])[1];
  const rid2 = (u2.match(/_rid=([0-9a-f]{8}-[0-9a-f]{8})/) || [])[1];
  assert.ok(rid1 && rid2, '_rid 形态必须是 8hex-8hex');
  assert.notEqual(rid1, rid2, '_rid 必须每次新造');
});
check('buildUrl：没有 env 时 _aid 自造（照样发出）', () => {
  const u = T.buildUrl(null, 'add_product_to_shelf');
  assert.ok(u.indexOf('_aid=') > -1);
  assert.ok(u.indexOf(DEFAULT_PAGE_URL_ENCODED()) > -1);
  function DEFAULT_PAGE_URL_ENCODED() {
    return encodeURIComponent('https://channels.weixin.qq.com/micro/eccommerce/live/commodity/onsale/index');
  }
});
check('buildEnvelope：finderUsername 照抄，timestamp 现取，rawKeyBuff 空、pluginSessionId null', () => {
  const e = T.buildEnvelope(ENV);
  assert.equal(e.baseReq.finderUsername, ENV.finderUsername);
  assert.match(e.timestamp, /^\d{13}$/);
  assert.equal(e.rawKeyBuff, '');
  assert.equal(e.pluginSessionId, null);
  assert.equal(e.scene, 7);
  assert.equal(e.reqScene, 7);
  assert.equal(e._log_finder_id, ENV.logFinderId);
});
check('buildEnvelope：信封空时 scene 缺省 7、finderUsername 留空（能发，失败有报）', () => {
  const e = T.buildEnvelope({});
  assert.equal(e.scene, 7);
  assert.equal(e.baseReq.finderUsername, '');
});
check('buildBody：接口字段叠在信封上，productId 是数组（原生批量）', () => {
  const b = T.buildBody(ENV, 'add_product_to_shelf', { objectId: '', productId: ['1', '2'], productIds: ['1', '2'], fromScene: 1, sourceType: 1 });
  assert.deepEqual(b.productId, ['1', '2']);
  assert.equal(b.fromScene, 1);
  assert.equal(b.baseReq.finderUsername, ENV.finderUsername);
});
check('explainFail：数量类失败报「车满了先删几个」', () => {
  const msg = T.explainFail({ data: { code: -1, msg: '直播购物袋商品数量已达上限' } }, 200, '');
  assert.match(msg, /^车满了先删几个/);
});
check('explainFail：普通失败报平台原文', () => {
  const msg = T.explainFail({ data: { code: -1, msg: '商品不存在' } }, 200, '');
  assert.equal(msg, '商品不存在');
});
check('explainFail：响应不可解析时报 HTTP 状态', () => {
  const msg = T.explainFail(null, 502, '');
  assert.equal(msg, 'HTTP 502');
});

/* ---------- 五、MAIN 中继替发白名单 ---------- */

console.log('五、MAIN 中继替发白名单');

check('同主机 https → 允许', () => {
  assert.equal(ALLOW('https://channels.weixin.qq.com/shop-faas/mmecfinderassistantnode/live/cgi/search_products?_aid=x'), true);
});
check('外站 → 拒绝（不是通用代理）', () => {
  assert.equal(ALLOW('https://evil.example.com/api'), false);
});
check('http 明文 → 拒绝', () => {
  assert.equal(ALLOW('http://channels.weixin.qq.com/x'), false);
});
check('缺 URL → 拒绝', () => {
  assert.equal(ALLOW(''), false);
  assert.equal(ALLOW(null), false);
});

/* ---------- 六、搜索通道限额（用户 12-12 补充定稿） ---------- */

console.log('六、搜索通道限额');

check('限额默认 2：加到 2 个后不再放行', () => {
  assert.equal(T.MAX_SEARCH_ADDS, 2, 'MAX_SEARCH_ADDS 必须是 2');
  assert.equal(T.searchAddAllowed(0), true);
  assert.equal(T.searchAddAllowed(1), true);
  assert.equal(T.searchAddAllowed(2), false, '已加 2 个必须拦下');
  assert.equal(T.searchAddAllowed(5), false);
});
check('限额可显式传参（分批口径不受写死影响）', () => {
  assert.equal(T.searchAddAllowed(2, 3), true);
  assert.equal(T.searchAddAllowed(3, 3), false);
});
check('非数字 / 0 起步照常放行', () => {
  assert.equal(T.searchAddAllowed(undefined), true);
  assert.equal(T.searchAddAllowed(0, 2), true);
});

console.log('\n通过 ' + pass + ' 项');
if (process.exitCode) {
  console.log('存在失败断言');
  process.exit(1);
} else {
  process.exit(0);
}
