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

/* ---------- 六·五、点一下直读剪贴板：清单规划与整批闸门（2026-12-12 用户纠正） ---------- */

console.log('六·五、剪贴板直提的清单规划');

check('入口是「点一下读剪贴板」，不许再长出输入面板 / 「开始添加」二次确认', () => {
  assert.equal(/dyc-wxcartpaste-panel/.test(SRC), false, '面板又回来了：用户明确要读剪贴板直提');
  assert.equal(/dyc-wxcartpaste-go/.test(SRC), false, '「开始添加」按钮又回来了：点按钮就应该直接跑');
  assert.ok(/dyc:readClipboard/.test(SRC), '必须走后台离屏文档代读剪贴板');
});

check('planFromText：混着粘也照行判型，空行跳过、完全重复只留一次', () => {
  const plan = T.planFromText([
    'https://store.weixin.qq.com/shop/a/AbCdEfGh1',
    '',
    'V609Y0673',
    'V609Y0673',
    'https://v.douyin.com/iRxKmp/',
    '14000919857241'
  ].join('\n'));
  assert.equal(JSON.stringify(plan.items.map((q) => q.type)), JSON.stringify(['link', 'code', 'no', 'id']));
  assert.equal(JSON.stringify(plan.items.map((q) => q.index)), JSON.stringify([0, 1, 2, 3]));
  assert.equal(plan.linkCount, 1);
  assert.equal(plan.overLines, false);
  assert.equal(plan.overLinks, false);
});

check('planFromText：剪贴板空 / 全空白 → 空清单（run 据此报「剪贴板 空」）', () => {
  assert.equal(T.planFromText('').items.length, 0);
  assert.equal(T.planFromText(null).items.length, 0);
  assert.equal(T.planFromText('  \n\n\t ').items.length, 0);
});

const mkIds = (n) => Array.from({ length: n }, (_, i) => '140009198572' + String(10 + i));
const mkLinks = (n) => Array.from({ length: n }, (_, i) => 'https://store.weixin.qq.com/shop/a/Link' + i);

check('行数闸门：40 行放行，41 行整批拦下（防整段文档被复制进来）', () => {
  assert.equal(T.MAX_LINES, 40);
  assert.equal(T.planFromText(mkIds(40).join('\n')).overLines, false);
  const over = T.planFromText(mkIds(41).join('\n'));
  assert.equal(over.overLines, true);
  assert.equal(over.items.length, 41);
});

check('链接闸门：30 条放行，31 条整批拦下', () => {
  assert.equal(T.MAX_LINKS, 30);
  assert.equal(T.planFromText(mkLinks(30).join('\n')).overLinks, false);
  const over = T.planFromText(mkLinks(31).join('\n'));
  assert.equal(over.overLinks, true);
  assert.equal(over.linkCount, 31);
});

/* ---------- 六·六、一次加车只留一条结论（2026-12-12 用户：一个车弹好几条太吵） ---------- */

console.log('六·六、一次加车只留一条结论');

check('过程不占消息盒：源码不再发进度 / running 消息', () => {
  assert.equal(/updateProgress\(/.test(SRC), false, 'updateProgress 又回来了：过程会多挂一条');
  assert.equal(/[^A-Za-z]progress\(/.test(SRC), false, '进度函数又回来了：过程会多挂一条');
  assert.equal(/'(读剪贴板)', 'running'/.test(SRC), false, '点击回声又回来了：点一下就该只出一条结果');
});

check('结果只报一条：带 dropRunning，值段是商品名不是条数', () => {
  assert.ok(/dropRunning: true/.test(SRC), '结果消息必须顺手收掉过程条');
  assert.equal(/total \+ ' 条'/.test(SRC), false, '值段又退回「N 条」了：用户要的是商品名');
  assert.equal(/' 条输入'/.test(SRC), false, '「N 条输入」旧口径又回来了');
  assert.ok(/say\(copy\.message/.test(SRC), '结论必须走 buildResultCopy 的 message 与结果词');
});

/* ---------- 六·七、结果文案：值段写商品名，右段写结果词（学抖店，2026-12-12 用户定稿） ---------- */

console.log('六·七、结果文案（值段=商品名，右段=结果词）');

check('单个加成功：中间写商品名，右段「已加入购物车」', () => {
  const c = T.buildResultCopy({ okNames: ['2024新款羽绒服'], inNames: [], failNames: [] });
  assert.equal(c.message, '2024新款羽绒服');
  assert.equal(c.count, '已加入购物车');
  assert.equal(c.type, 'success');
  assert.equal(c.ok, true);
});

check('已在车：值段写商品名，橙色「已在车」，按钮仍算成功', () => {
  const c = T.buildResultCopy({ okNames: [], inNames: ['加绒卫衣'], failNames: [] });
  assert.equal(c.message, '加绒卫衣');
  assert.equal(c.count, '已在车');
  assert.equal(c.type, 'warning');
  assert.equal(c.ok, true);
});

check('加进去 1 个 + 另 1 个已在车 → 右段补「另 1 个已在车」', () => {
  const c = T.buildResultCopy({ okNames: ['羽绒服'], inNames: ['卫衣'], failNames: [] });
  assert.equal(c.message, '羽绒服');
  assert.equal(c.count, '已加入购物车 · 另 1 个已在车');
});

check('搜不到：值段写用户输入的款号，右段「失败」', () => {
  const c = T.buildResultCopy({ okNames: [], inNames: [], failNames: ['款号 V609Y0673'] });
  assert.equal(c.message, '款号 V609Y0673');
  assert.equal(c.count, '失败 1 个');
  assert.equal(c.type, 'error');
  assert.equal(c.ok, false);
});

check('多命中 / 超限：右段说清是哪种异常，值段仍是主体', () => {
  const c = T.buildResultCopy({ okNames: [], inNames: [], failNames: ['款号 V609Y0673'], multi: 1 });
  assert.equal(c.message, '款号 V609Y0673');
  assert.ok(c.count.indexOf('多命中 1 个未加入') > -1, c.count);
  assert.equal(c.type, 'alert');
});

check('joinNames：≤2 个全列，3 个起「等 N 个」', () => {
  assert.equal(T.joinNames(['a', 'b']), 'a、b');
  assert.equal(T.joinNames(['a', 'b', 'c', 'd']), 'a、b 等 4 个');
  assert.equal(T.joinNames([]), '');
});

check('shortName：60 字真名收成 14 字 + 省略号，去【店铺】前缀（条上不许占满屏）', () => {
  const long = '【COCOZONE】2024冬季新款女装加厚白鸭绒中长款连帽羽绒服外套保暖显瘦XL码';
  const s = T.shortName(long);
  assert.ok(s.length <= 15, 'shortName 长度必须 ≤15，实际 ' + s.length);
  assert.ok(s.endsWith('…'), s);
  assert.equal(T.shortName('【COCOZONE】加绒卫衣'), '加绒卫衣');
  assert.equal(T.shortName(''), '（无标题）');
});

check('长商品名的成功提示：值段被收短，右段结果词仍在（不会被省略号挤掉）', () => {
  const c = T.buildResultCopy({
    okNames: ['【COCOZONE】2024冬季新款女装加厚白鸭绒中长款连帽羽绒服外套'], inNames: [], failNames: []
  });
  assert.ok(c.message.length <= 15, c.message);
  assert.equal(c.count, '已加入购物车');
});

check('findRowByTitle：按标题栏文本认行（定位滚错行等于没定位）', () => {
  const wrap = win.document.createElement('div');
  wrap.className = 'table-row-wrap';
  const cell = win.document.createElement('span');
  cell.className = 'textoverflow-popover-wrap';
  cell.textContent = '2024 新款加厚羽绒服（黑）';
  wrap.appendChild(cell);
  win.document.body.appendChild(wrap);
  try {
    assert.equal(T.findRowByTitle('2024 新款加厚羽绒服'), wrap);
    assert.equal(T.findRowByTitle('不存在的商品名'), null);
  } finally { wrap.remove(); }
});

/* ---------- 七、挂点（2026-12-11 用户报「没看到按钮」的回归） ---------- */

console.log('七、挂点：只在车卡工具栏里挂');

const R = (left, top, width, height) => ({ left, top, width, height, right: left + width, bottom: top + height });
function stubRect(el, x, y, w, h) {
  el.getBoundingClientRect = () => R(x, y, w, h);
  return el;
}

/* 按真机报告的形状造一页：车卡外也有一枚「设置」（侧边栏/弹层里就有），
   旧代码全页兜底时认的就是它 —— 按钮被挂到 [0,744]，用户看不见。 */
const doc = win.document;
const decoy = stubRect(doc.createElement('div'), 0, 744, 82, 24);
decoy.id = 'set-decoy';
decoy.textContent = '设置';
doc.body.appendChild(decoy);

const card = stubRect(doc.createElement('div'), 500, 200, 681, 725);
card.className = 'live-ec__card';
doc.body.appendChild(card);

const bar = stubRect(doc.createElement('div'), 500, 300, 681, 64);
bar.className = 'live-ec__toolbar-area';
card.appendChild(bar);

const row = stubRect(doc.createElement('div'), 700, 310, 460, 40);
bar.appendChild(row);

const setBtn = stubRect(doc.createElement('div'), 700, 314, 60, 32);
setBtn.id = 'set-in-toolbar';
setBtn.textContent = '设置';
row.appendChild(setBtn);

const addBtnEl = stubRect(doc.createElement('div'), 770, 314, 96, 32);
addBtnEl.id = 'add-btn';
addBtnEl.textContent = '添加商品';
row.appendChild(addBtnEl);

check('车卡外的「设置」不认，只认工具栏那一枚（按钮失踪的根因）', () => {
  assert.equal(T.findAnchors().length, 1);
  assert.equal(T.findAnchors()[0].id, 'set-in-toolbar');
});
check('车卡里没有「设置」时退回「添加商品」左边', () => {
  setBtn.remove();
  assert.equal(T.findAnchors().length, 1);
  assert.equal(T.findAnchors()[0].id, 'add-btn');
  row.insertBefore(setBtn, addBtnEl);
});
check('placementOk：同排紧贴锚点左侧、在车卡内 → 通过', () => {
  assert.equal(T.placementOk(R(604, 314, 96, 32), R(700, 314, 60, 32), R(500, 200, 681, 725), 1707), true);
});
check('placementOk：跑到车卡外左下角 → 不通过', () => {
  assert.equal(T.placementOk(R(0, 744, 82, 24), R(700, 314, 60, 32), R(500, 200, 681, 725), 1707), false);
});
check('placementOk：跟锚点不同行 → 不通过', () => {
  assert.equal(T.placementOk(R(604, 380, 96, 32), R(700, 314, 60, 32), R(500, 200, 681, 725), 1707), false);
});
check('placementOk：插到锚点右边 → 不通过', () => {
  assert.equal(T.placementOk(R(760, 314, 96, 32), R(700, 314, 60, 32), R(500, 200, 681, 725), 1707), false);
});
check('sameRowRect：纵向中心差 ≤ 半行高算同一行', () => {
  assert.equal(T.sameRowRect(R(0, 300, 60, 32), R(100, 302, 90, 30)), true);
  assert.equal(T.sameRowRect(R(0, 300, 60, 32), R(100, 340, 90, 20)), false);
});
check('「添加商品 ▼」这种带图标尾巴的照样认（直属文本口径）', () => {
  setBtn.remove();
  addBtnEl.remove();
  const caretBtn = stubRect(doc.createElement('div'), 900, 314, 120, 32);
  caretBtn.id = 'add-caret';
  caretBtn.appendChild(doc.createTextNode('添加商品 '));
  const caret = doc.createElement('span');
  caret.textContent = '▼';
  caretBtn.appendChild(caret);
  row.appendChild(caretBtn);
  assert.equal(T.findAnchors()[0].id, 'add-caret');
});

/* ---------- 八、在售页（没有车卡祖先）必须照样挂上 ----------
   2026-12-11 第二轮：08cbca0 把挂点收成「必须落在车卡里」，
   可 .live-ec__card 只在 /platform/live/liveBuild 中控台有，
   在售页 /platform/live/commodity/onsale 根本没有 —— 按钮 29 拍一次没挂上。
   这里造一个「没有车卡」的工具栏，断言照样能挂到「设置」左边。 */

console.log('八、在售页没有车卡祖先类，照样挂「设置」左边');

check('没有车卡祖先时仍认到同行「设置」（29 拍没挂上的回归）', () => {
  setBtn.remove();
  const oldCaret = doc.getElementById('add-caret');
  if (oldCaret) oldCaret.remove();
  const plain = stubRect(doc.createElement('div'), 1200, 240, 500, 60);
  plain.className = 'table-toolbar-holder';
  doc.body.appendChild(plain);
  const prow = stubRect(doc.createElement('div'), 1300, 250, 380, 40);
  plain.appendChild(prow);
  const pset = stubRect(doc.createElement('button'), 1400, 254, 52, 32);
  pset.id = 'set-plain';
  pset.textContent = '设置';
  prow.appendChild(pset);
  const padd = stubRect(doc.createElement('button'), 1480, 254, 96, 32);
  padd.id = 'add-plain';
  padd.className = 'weui-desktop-btn weui-desktop-btn_primary';
  padd.textContent = '添加商品';
  prow.appendChild(padd);
  assert.equal(T.findAnchors().length, 1);
  assert.equal(T.findAnchors()[0].id, 'set-plain');
});

check('「添加商品」候选认得出、且压在 button 外壳上（不会插进别人按钮里）', () => {
  const ids = T.addGoodsCandidates().map((el) => el.id);
  assert.ok(ids.indexOf('add-plain') > -1, '候选里应有 add-plain，实际：' + ids.join(','));
  assert.equal(T.cardOf(doc.getElementById('add-plain')), null);   // 在售页没有车卡
});

/* ---------- 九、中控台 liveBuild：插到「添加商品」右边（2026-12-16 用户定） ---------- */

console.log('\n九、liveBuild 中控台：插到「添加商品」右边、圆角抄原生');

const BUILD_URL = 'https://channels.weixin.qq.com/platform/live/liveBuild';
const buildDom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: BUILD_URL, pretendToBeVisual: true, runScripts: 'outside-only'
});
const bwin = buildDom.window;
bwin.__msgs = [];
bwin.setStatus = () => {};
bwin.updateProgress = () => {};
bwin.dycReadFlags = () => Promise.resolve({ wxCartPaste: true });
bwin.dycWatchFlags = () => {};
bwin.eval(SRC_MAIN);
bwin.eval(SRC);
const BT = bwin.__dycWxCartPasteTest;

check('liveBuild 路径认作中控台', () => {
  assert.equal(BT.isLiveBuild(), true);
});

check('placementOkRight：同排紧贴锚点右侧、在车卡内 → 通过', () => {
  assert.equal(BT.placementOkRight(R(761, 156, 96, 40), R(661, 156, 92, 40), R(645, 144, 681, 725), 1707), true);
});
check('placementOkRight：落在锚点左边 → 不通过', () => {
  assert.equal(BT.placementOkRight(R(560, 156, 96, 40), R(661, 156, 92, 40), R(645, 144, 681, 725), 1707), false);
});
check('placementOkRight：不同行 / 离太远 / 出车卡 → 不通过', () => {
  assert.equal(BT.placementOkRight(R(761, 300, 96, 40), R(661, 156, 92, 40), R(645, 144, 681, 725), 1707), false);
  assert.equal(BT.placementOkRight(R(1200, 156, 96, 40), R(661, 156, 92, 40), R(645, 144, 681, 725), 1707), false);
  assert.equal(BT.placementOkRight(R(761, 156, 96, 40), R(661, 156, 92, 40), R(900, 144, 200, 725), 1707), false);
});

(async function () {
  const doc = bwin.document;
  /* 原型级桩：我们自己的按钮挂上来后按「添加商品右侧 8px」给盒子 */
  const origProto = bwin.Element.prototype.getBoundingClientRect;
  bwin.Element.prototype.getBoundingClientRect = function () {
    if (this.id === 'dyc-wxcartpaste-btn') return R(761, 156, 96, 40);
    return origProto.call(this);
  };

  const card = stubRect(doc.createElement('div'), 645, 144, 681, 725);
  card.className = 'live-ec__card';
  doc.body.appendChild(card);
  const row = stubRect(doc.createElement('div'), 661, 156, 420, 40);
  row.className = 'ec-toolbar';
  card.appendChild(row);
  const add = stubRect(doc.createElement('button'), 661, 156, 92, 40);
  add.className = 'ec-tool-item ec-tool-item--icon ec-tool-item--add';
  add.id = 'add-goods';
  add.textContent = '添加商品';
  add.style.borderRadius = '8px';
  add.style.height = '40px';
  add.style.marginRight = '8px';
  row.appendChild(add);
  const search = stubRect(doc.createElement('button'), 761, 156, 92, 40);
  search.className = 'ec-tool-item ec-tool-item--icon ec-tool-item--search';
  search.id = 'search-goods';
  search.textContent = '搜索';
  row.appendChild(search);

  check('中控台锚点认「添加商品」（不再认结束直播）', () => {
    const anchors = BT.findAnchors();
    assert.equal(anchors.length, 1);
    assert.equal(anchors[0].id, 'add-goods');
  });
  check('readToolLook：圆角 / 高度 / 右间距从锚点计算样式现量抄', () => {
    const look = BT.readToolLook(add);
    assert.equal(look.radius, '8px');
    assert.equal(look.height, '40px');
    assert.equal(look.marginRight, '8px');
  });

  await new Promise((r) => setTimeout(r, 1700));   // 等 1.5s 巡检拍挂上

  check('按钮插在「添加商品」正右边、原生「搜索」排在它后面（文档流右移）', () => {
    const btn = doc.getElementById('dyc-wxcartpaste-btn');
    assert.ok(btn, '按钮应挂上');
    assert.equal(btn.parentNode, row, '应插进工具栏同一行容器');
    assert.equal(add.nextElementSibling, btn, '紧跟在「添加商品」后面');
    assert.equal(btn.nextElementSibling, search, '原生按钮排在它右边');
    assert.ok(btn.textContent.indexOf('粘贴加车') > -1);
    assert.ok(!doc.getElementById('dyc-wx-tb-cluster'), '不再在顶栏建集群');
  });
  check('按钮样式：dyc-wx-tool + 抄来的圆角/高度/间距变量', () => {
    const btn = doc.getElementById('dyc-wxcartpaste-btn');
    assert.ok(btn.classList.contains('dyc-wx-tool'), '工具栏模式类');
    assert.ok(!btn.classList.contains('dyc-wx-tb'), '不再是顶栏紧凑类');
    assert.equal(btn.style.getPropertyValue('--dyc-wxcart-tool-radius'), '8px');
    assert.equal(btn.style.getPropertyValue('--dyc-wxcart-tool-h'), '40px');
    assert.equal(btn.style.getPropertyValue('--dyc-wxcart-tool-mr'), '8px');
    assert.ok(SRC.includes('border-radius: var(--dyc-wxcart-tool-radius, 4px)'),
      '样式表要有按变量吃圆角的中控台工具栏规则');
    assert.ok(SRC.includes('height: var(--dyc-wxcart-tool-h, 40px)'),
      '高度也要跟锚点一致');
  });

  console.log('\n通过 ' + pass + ' 项');
  if (process.exitCode) {
    console.log('存在失败断言');
    process.exit(1);
  } else {
    process.exit(0);
  }
})();
