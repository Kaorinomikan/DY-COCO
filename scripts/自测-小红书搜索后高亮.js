/**
 * 小红书 · 搜索后高亮（2026-12-05 建；同日二轮改口径）
 * ============================================================
 * 被测文件：src/live/xhs-search-flash.js、src/content/flags.js（xhsSearchFlash）、
 *           manifest.json（注入顺序）
 *
 * 覆盖：
 *   A. 开关与注入 —— xhsSearchFlash 归 xhsLive、默认开、作用页 xhsCtrl；
 *      manifest 里排在 xhs-locate 之后、xhs-auto-refresh 之前
 *   B. 触发 —— 回车 / 点搜索按钮各触发一次；空词、浮层同名框不触发
 *   C. 取哪张卡 —— **下拉第一项的商品 ID**优先（即使它排在第 3 位）；
 *      无下拉退列表首卡；下拉有 ID 但列表无此卡必须明说「没找到对应商品」；
 *      列表空必须明说「没有匹配」
 *   D. 只闪不滚 —— 全程不得调用 dycRevealXhsGoodsCard（平台自己定位）；
 *      闪烁覆盖层 #dyc-xhs-search-glow 必须出现，3 秒后自清
 *   E. 涂色 —— 关键词命中时 CSS.highlights 有对应 Range；同名多次全部涂
 *   F. 状态条 —— 三段式：来源「搜索定位」｜ 商品名 ｜ 位置/总数
 *
 * 做法：jsdom + mock（CSS Custom Highlight API 在 jsdom 里不存在，必须显式给），
 *   与 scripts/自测-小红书序号定位.js 同风格。
 *
 * 用法：node scripts/自测-小红书搜索后高亮.js  （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CODE = read('src/live/xhs-search-flash.js');
const MANIFEST = JSON.parse(read('manifest.json'));
const FLAGS_CODE = read('src/content/flags.js');
const DOC_RULES = read('docs/agents/用户要求.md');

const CTRL_URL = 'https://pgy.xiaohongshu.com/commerce/redlive/live_center_control';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* 平台商品 ID 是 24 位十六进制（用户截图实测） */
const ID_A = '6b05672dff3a1c00155e1e2c';
const ID_B = '6b05672435be8c0015997ee8';
const ID_C = '6b05672dff3a1c00155e1e30';

let pass = 0;
const done = [];
function ok(name) { pass++; done.push(name); console.log('  ✓ ' + name); }
async function check(name, fn) {
  try { await fn(); ok(name); }
  catch (e) { console.log('  ✗ ' + name + '\n     ' + (e && e.message)); throw e; }
}

/* ---------------- 页面 ---------------- */

const CARD = (name, id, serial) =>
  '<div class="goods-card">'
  + '<div class="goods-card__index"><input value="' + serial + '"></div>'
  + '<div class="goods-card__title-block">'
  + '<span class="d-text --color-static --color-text-title">' + name + '</span>'
  + '</div>'
  + '<div class="goods-card__subtitle-row"><a href="#">' + id + '</a>'
  + '<button class="dyc-xhs-copyid" data-dyc-xhs-copyid="1">ID</button>'
  + '<button class="dyc-xhs-copycode" data-dyc-xhs-copycode="1">货号</button>'
  + '</div></div>';

/** 搜索下拉：平台在输入后弹出「符合条件商品（N个）」 */
function dropHtml(items) {
  return '<div class="d-popover"><div class="drop">'
    + '<div class="drop-head">符合条件商品（' + items.length + '个）</div>'
    + items.map((it) => '<div class="drop-item">'
      + '<div class="drop-name">' + it.name + '</div>'
      + '<div class="drop-id">商品ID: ' + it.id + '</div>'
      + '</div>').join('')
    + '</div></div>';
}

function pageHtml(cards, opts) {
  const o = opts || {};
  return '<!doctype html><body>'
    /* 抽屉里的同名搜索框放最前面：querySelectorAll 先命中它，
     * 正是真机上「搜错框」的成因 */
    + '<div class="d-drawer"><div id="dph">请输入商品名称、序号或ID</div>'
    + '<input id="dq" placeholder="请输入商品名称、序号或ID"></div>'
    + '<div id="row"><div id="searchbox" class="d-input-wrapper">'
    + '<input id="q" placeholder="请输入商品名称、序号或ID">'
    + '<button id="qbtn" type="button">搜索</button>'
    + '</div></div>'
    + (o.drop ? dropHtml(o.drop) : '')
    + '<div class="goods-card-list">' + (cards || []).join('') + '</div>'
    + '</body>';
}

function makeDom(html, flags) {
  const dom = new JSDOM(html, { url: CTRL_URL, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  const doc = win.document;

  win.DYC_PAGE_PATTERNS = { xhsCtrl: /^https:\/\/pgy\.xiaohongshu\.com\/commerce\/redlive\// };
  win.__flags = Object.assign({ xhsSearchFlash: true }, flags || {});
  win.__status = [];
  win.__reveals = [];
  win.setStatus = (m, t, o) => { win.__status.push({ m, t, o: o || {} }); };
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = () => {};

  /* CSS Custom Highlight API：jsdom 没有，按真实形态给一个最小实现 */
  win.CSS = win.CSS || {};
  win.CSS.highlights = new Map();
  win.Highlight = class Highlight {
    constructor() { this.ranges = []; }
    add(r) { this.ranges.push(r); }
  };

  /* 「滚动定位」入口：二轮口径要求**一次都不许调**，这里只记录 */
  win.dycRevealXhsGoodsCard = (card, cb) => {
    win.__reveals.push(card);
    if (cb) cb(true);
  };

  /* 商品 ID 取值：真实环境由 xhs-copy-code.js 暴露，这里按同一契约 mock */
  win.__DYC_XHS_READ_ID__ = (card) => {
    const a = card.querySelector('.goods-card__subtitle-row a');
    return { id: a ? a.textContent.trim() : '', from: 'text' };
  };

  const rect = (el, x, y, w, h) => {
    if (!el) return;
    el.getBoundingClientRect = () => ({ left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y });
  };

  rect(doc.getElementById('q'), 200, 20, 300, 32);
  rect(doc.getElementById('dq'), 1300, 56, 180, 32);
  rect(doc.getElementById('dph'), 1300, 58, 170, 28);
  rect(doc.getElementById('searchbox'), 196, 18, 364, 36);
  rect(doc.getElementById('qbtn'), 500, 22, 50, 28);

  /* 下拉面板：与搜索框同宽（400px），标题窄 */
  rect(doc.querySelector('.drop'), 200, 60, 400, 120);
  rect(doc.querySelector('.drop-head'), 210, 68, 140, 20);
  const dropItems = doc.querySelectorAll('.drop-item');
  dropItems.forEach((it, i) => {
    rect(it, 210, 92 + i * 60, 380, 56);
    rect(it.querySelector('.drop-id'), 230, 120 + i * 60, 300, 20);
  });

  Array.from(doc.querySelectorAll('.goods-card')).forEach((c, i) => {
    rect(c, 0, 100 + i * 195, 1080, 195);
  });

  return { dom, win, doc };
}

function enter(win, el, value) {
  if (value !== undefined) el.value = value;
  el.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}

function lastStatus(win) { return win.__status[win.__status.length - 1]; }

/** 把列表内容整体换成新的（模拟平台过滤/重排） */
function setCards(doc, cards) {
  doc.querySelector('.goods-card-list').innerHTML = cards.join('');
  Array.from(doc.querySelectorAll('.goods-card')).forEach((c, i) => {
    c.getBoundingClientRect = () => ({ left: 0, top: 100 + i * 195, right: 1080, bottom: 295 + i * 195, width: 1080, height: 195, x: 0, y: 100 + i * 195 });
  });
}

/* ============================================================
 * A. 开关与注入
 * ============================================================ */
function testMeta() {
  console.log('\nA. 开关与注入');

  const ctx = {};
  require('vm').runInNewContext(FLAGS_CODE, ctx, { timeout: 2000, filename: 'flags.js' });
  const meta = ctx.DYC_FLAGS_META.find((m) => m.key === 'xhsSearchFlash');
  const entry = MANIFEST.content_scripts.find((cs) => cs.js.includes('src/live/xhs-search-flash.js'));

  return (async () => {
    await check('A1 开关 xhsSearchFlash：归小红书中控台、默认开、作用页 xhsCtrl', () => {
      assert.ok(meta, 'flags.js 里没有 xhsSearchFlash');
      assert.equal(meta.group, 'xhsLive', '分组必须是小红书中控台');
      assert.equal(meta.default, true, '默认应开启');
      assert.equal(meta.pages.join(','), 'xhsCtrl', '作用页只能是小红书中控台');
    });

    await check('A2 manifest：排在 xhs-locate 之后、xhs-auto-refresh（入口）之前', () => {
      assert.ok(entry, 'manifest 里没有注入本脚本');
      const js = entry.js;
      assert.ok(js.indexOf('src/live/xhs-locate.js') < js.indexOf('src/live/xhs-search-flash.js'),
        '必须排在 xhs-locate 之后');
      assert.equal(js.indexOf('src/live/xhs-search-flash.js') + 1, js.indexOf('src/live/xhs-auto-refresh.js'),
        '必须紧挨在入口脚本 xhs-auto-refresh 之前');
    });

    await check('A3 来源词「搜索定位」已登记在第 21 条词表', () => {
      assert.ok(DOC_RULES.indexOf('搜索定位') > -1, '来源词必须先登记再写码');
    });
  })();
}

/* ============================================================
 * B. 触发
 * ============================================================ */
async function testTrigger() {
  console.log('\nB. 触发');

  await check('B1 回车 → 闪「下拉第一项」那张卡（它排第 3 位也要命中）', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('蓝色牛仔裤', ID_B, '2'),
      CARD('复古费尔岛提花', ID_C, '3')
    ], { drop: [{ name: '复古费尔岛提花', id: ID_C }] }));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '费尔岛');
    await sleep(600);

    const glow = doc.getElementById('dyc-xhs-search-glow');
    assert.ok(glow, '应出现闪烁覆盖层');
    const st = lastStatus(win);
    assert.ok(st, '必须有状态提示');
    assert.ok(/复古费尔岛提花/.test(st.m), '闪的应是下拉第一项那张卡，实际播报：' + st.m);
    assert.ok(/^3\/3$/.test(st.o.count || ''), '结果数应是它在列表里的位置 3/3，实际：' + st.o.count);
    win.close();
  });

  await check('B2 空词回车不触发（平台清空筛选，不是搜索）', async () => {
    const { win, doc } = makeDom(pageHtml([CARD('粉色蛋糕裙', ID_A, '1')]));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '   ');
    await sleep(500);
    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '空词不该闪');
    win.close();
  });

  await check('B3 抽屉里的同名搜索框回车不触发', async () => {
    const { win, doc } = makeDom(pageHtml([CARD('粉色蛋糕裙', ID_A, '1')]));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('dq'), '粉色');
    await sleep(500);
    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '浮层里的搜索框不是列表头那一枚');
    win.close();
  });

  await check('B4 点搜索框内的搜索按钮也能触发', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('蓝色牛仔裤', ID_B, '2')
    ], { drop: [{ name: '蓝色牛仔裤', id: ID_B }] }));
    win.eval(CODE);
    await sleep(40);

    doc.getElementById('q').value = '牛仔裤';
    doc.getElementById('qbtn').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    await sleep(600);

    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '点搜索按钮应触发一次闪烁');
    win.close();
  });
}

/* ============================================================
 * C. 取哪张卡
 * ============================================================ */
async function testPick() {
  console.log('\nC. 取哪张卡');

  await check('C1 下拉没弹（读不到 ID）→ 退列表首卡', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('蓝色牛仔裤', ID_B, '2')
    ]));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '蛋糕裙');
    setCards(doc, [CARD('粉色蛋糕裙', ID_A, '1')]);
    await sleep(700);

    const st = lastStatus(win);
    assert.ok(/粉色蛋糕裙/.test(st.m), '应闪首卡，实际：' + st.m);
    assert.ok(/^1\/1$/.test(st.o.count || ''), '结果数应是 1/1，实际：' + st.o.count);
    win.close();
  });

  await check('C2 下拉有 ID 但列表里没有该卡 → 明说「没找到对应商品」，不闪错卡', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('蓝色牛仔裤', ID_B, '2')
    ], { drop: [{ name: '已下架商品', id: 'ffffffffffffffffffffffff' }] }));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '已下架');
    await sleep(3000);   // 等观察窗超时

    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '找不到对应卡时不许闪任何一张');
    const st = lastStatus(win);
    assert.equal(st.m, '没找到对应商品');
    assert.equal(st.o.source, '搜索定位');
    win.close();
  });

  await check('C3 列表被过滤空 → 明说「没有匹配的商品」，不闪', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('蓝色牛仔裤', ID_B, '2')
    ]));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '不存在的商品');
    setCards(doc, []);
    await sleep(700);

    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '没有结果不许闪');
    const st = lastStatus(win);
    assert.equal(st.m, '没有匹配的商品');
    assert.equal(st.o.source, '搜索定位');
    win.close();
  });
}

/* ============================================================
 * D. 只闪不滚
 * ============================================================ */
async function testNoScroll() {
  console.log('\nD. 只闪不滚');

  await check('D1 全程不调用滚动定位入口（平台自己定位）', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('复古费尔岛提花', ID_C, '2')
    ], { drop: [{ name: '复古费尔岛提花', id: ID_C }] }));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '费尔岛');
    await sleep(600);

    assert.equal(win.__reveals.length, 0, '二轮口径：扩展不再滚动，dycRevealXhsGoodsCard 一次都不该被调用');
    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '但闪烁必须发生');
    win.close();
  });

  await check('D2 闪烁覆盖层 3 秒后自动移除', async () => {
    const { win, doc } = makeDom(pageHtml([CARD('粉色蛋糕裙', ID_A, '1')], { drop: [{ name: '粉色蛋糕裙', id: ID_A }] }));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '蛋糕裙');
    await sleep(300);
    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '3 秒内应在');

    await sleep(3200);
    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '3 秒后应自清，不留残影');
    win.close();
  });
}

/* ============================================================
 * E. 涂色
 * ============================================================ */
async function testPaint() {
  console.log('\nE. 关键词涂色');

  await check('E1 命中的关键词在名称里涂黄底（CSS Highlight，不改 DOM）', async () => {
    const { win, doc } = makeDom(pageHtml([CARD('粉色蛋糕裙 NE1C0021W', ID_A, '1')], { drop: [{ name: '粉色蛋糕裙 NE1C0021W', id: ID_A }] }));
    win.eval(CODE);
    await sleep(40);

    const before = doc.querySelector('.goods-card__title-block').innerHTML;

    enter(win, doc.getElementById('q'), 'NE1C0021');
    await sleep(600);

    const hl = win.CSS.highlights.get('dyc-xhs-search-kw');
    assert.ok(hl, '应设置关键词高亮');
    assert.equal(hl.ranges.length, 1, '一个命中词应产生一个 Range，实际 ' + hl.ranges.length);
    assert.equal(hl.ranges[0].toString(), 'NE1C0021', 'Range 内容应正好是关键词');
    assert.equal(doc.querySelector('.goods-card__title-block').innerHTML, before,
      '涂色不许改动 DOM（React 会冲掉）');
    win.close();
  });

  await check('E2 同一个词在名称里出现两次 → 两个 Range 都涂', async () => {
    const { win, doc } = makeDom(pageHtml([CARD('粉色 粉色蛋糕裙', ID_A, '1')], { drop: [{ name: '粉色 粉色蛋糕裙', id: ID_A }] }));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '粉色');
    await sleep(600);

    const hl = win.CSS.highlights.get('dyc-xhs-search-kw');
    assert.ok(hl, '应设置关键词高亮');
    assert.equal(hl.ranges.length, 2, '两处出现应产生两个 Range，实际 ' + hl.ranges.length);
    win.close();
  });
}

/* ============================================================
 * F. 状态条与开关
 * ============================================================ */
async function testStatusAndFlag() {
  console.log('\nF. 状态条与开关');

  await check('F1 成功播报三段式：来源「搜索定位」｜商品名｜位置/总数', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('蓝色牛仔裤', ID_B, '2')
    ], { drop: [{ name: '粉色蛋糕裙', id: ID_A }] }));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '蛋糕裙');
    await sleep(600);

    const st = lastStatus(win);
    assert.ok(st, '必须有状态提示');
    assert.equal(st.o.source, '搜索定位', '来源词必须是已登记的「搜索定位」');
    assert.ok(/蛋糕裙/.test(st.m), '值段应是商品名，实际：' + st.m);
    assert.ok(/^\d+\/\d+$/.test(st.o.count || ''), '结果数应是「位置/总数」，实际：' + st.o.count);
    assert.equal(st.o.standalone, true, '带结果数必须 standalone，防原地合并丢条');
    win.close();
  });

  await check('F2 开关关闭 → 回车不触发', async () => {
    const { win, doc } = makeDom(pageHtml([CARD('粉色蛋糕裙', ID_A, '1')], { drop: [{ name: '粉色蛋糕裙', id: ID_A }] }), { xhsSearchFlash: false });
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '蛋糕裙');
    await sleep(500);
    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '关掉开关后不许有任何动作');
    win.close();
  });
}

/* ============================================================ */
(async function main() {
  console.log('小红书 · 搜索后高亮 · 自测');
  await testMeta();
  await testTrigger();
  await testPick();
  await testNoScroll();
  await testPaint();
  await testStatusAndFlag();
  console.log('\n全部通过：' + pass + ' 项');
})().catch((e) => {
  console.error('\n[失败] ' + (e && e.stack || e));
  process.exit(1);
});
