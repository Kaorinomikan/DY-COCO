/**
 * 小红书 · 搜索后高亮（2026-12-05 建；2026-12-06 三轮改口径）
 * ============================================================
 * 被测文件：src/live/xhs-search-flash.js、src/content/flags.js（xhsSearchFlash）、
 *           manifest.json（注入顺序）
 *
 * 覆盖：
 *   A. 开关与注入 —— xhsSearchFlash 归 xhsLive、默认开、作用页 xhsCtrl；
 *      manifest 里排在 xhs-locate 之后、xhs-auto-refresh 之前
 *   B. 触发 —— 回车（下拉第一项）/ 焦点在下拉项上回车 / 点搜索按钮各触发一次；
 *      空词、浮层同名框不触发；搜索框不带 placeholder 时走几何路照样触发
 *   C. 取哪张卡 —— **下拉里的商品 ID**优先；没读到 ID 时等列表变化取首卡；
 *      有 ID 无卡必须明说「没找到对应商品」；列表空明说「没有匹配」；
 *      没读到 ID 且列表没变 → 明说，不闪错卡
 *   D. 闪烁 —— 不调序号定位的滚动入口（它会动外框）；3 秒后自清；
 *      覆盖层只盖卡片的可见部分
 *   E. 涂色 —— 关键词命中时 CSS.highlights 有对应 Range；同名多次全部涂
 *   F. 状态条 —— 三段式：来源「搜索定位」｜ 商品名 ｜ 位置/总数；关开关不动作
 *   G. 点下拉结果 —— 点哪项闪哪张卡；按下后下拉被收起也能闪；点标题不触发；
 *      「商品ID:」与值拆成两个文本节点照样读得到；全程不派发合成点击
 *   H. 回车直接跳转 —— 首个结果不在眼前且平台没动 → 对那张卡 scrollIntoView；
 *      平台自己在滚 → 不插手、滚完才闪；已在眼前 → 不滚直接闪；
 *      跳了还到不了眼前 → 不闪、不报成功
 *   J. 点清空钮不算搜索
 *
 * 做法：jsdom + mock（CSS Custom Highlight API、scrollIntoView 在 jsdom 里都没有，
 *   必须显式给），与 scripts/自测-小红书序号定位.js 同风格。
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

const PH = '请输入商品名称、序号或ID';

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

/** 搜索下拉：平台在输入后弹出「符合条件商品（N个）」；split = 「商品ID:」与值拆成两个文本节点 */
function dropHtml(items, split) {
  const idLine = (id) => (split
    ? '<div class="drop-id"><span>商品ID:</span> <span>' + id + '</span></div>'
    : '<div class="drop-id">商品ID: ' + id + '</div>');
  return '<div class="d-popover"><div class="drop">'
    + '<div class="drop-head">符合条件商品（' + items.length + '个）</div>'
    + items.map((it) => '<div class="drop-item">'
      + '<div class="drop-name">' + it.name + '</div>'
      + idLine(it.id)
      + '</div>').join('')
    + '</div></div>';
}

/**
 * bare = 真机形态：搜索框 input 不带 placeholder，占位文案由独立元素画（输入后隐藏）。
 * clear = 搜索框里带一枚清空钮。
 */
function pageHtml(cards, opts) {
  const o = opts || {};
  return '<!doctype html><body>'
    /* 抽屉里的同名搜索框放最前面：querySelectorAll 先命中它 */
    + '<div class="d-drawer"><div id="dph">' + PH + '</div>'
    + '<input id="dq" placeholder="' + PH + '"></div>'
    + '<div id="row"><div id="searchbox" class="d-input-wrapper">'
    + '<input id="q"' + (o.bare ? '' : ' placeholder="' + PH + '"') + '>'
    + (o.bare ? '<span id="qph" style="display:none">' + PH + '</span>' : '')
    + (o.clear ? '<span id="qclear">x</span>' : '')
    + '<button id="qbtn" type="button">搜索</button>'
    + '</div></div>'
    + (o.drop ? dropHtml(o.drop, o.split) : '')
    + '<div class="goods-card-list">' + (cards || []).join('') + '</div>'
    + '</body>';
}

const cardsOf = (doc) => Array.from(doc.querySelectorAll('.goods-card'));

function makeDom(html, flags, opts) {
  const o = opts || {};
  const dom = new JSDOM(html, { url: CTRL_URL, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  const doc = win.document;

  win.DYC_PAGE_PATTERNS = { xhsCtrl: /^https:\/\/pgy\.xiaohongshu\.com\/commerce\/redlive\// };
  win.__flags = Object.assign({ xhsSearchFlash: true }, flags || {});
  win.__status = [];
  win.__reveals = [];
  win.setStatus = (m, t, o2) => { win.__status.push({ m, t, o: o2 || {} }); };
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = () => {};

  /* CSS Custom Highlight API：jsdom 没有，按真实形态给一个最小实现 */
  win.CSS = win.CSS || {};
  win.CSS.highlights = new Map();
  win.Highlight = class Highlight {
    constructor() { this.ranges = []; }
    add(r) { this.ranges.push(r); }
  };

  /* 序号定位的滚动入口：它会动外框，本功能一次都不许调，这里只记录 */
  win.dycRevealXhsGoodsCard = (card, cb) => {
    win.__reveals.push(card);
    if (cb) cb(true);
  };

  /* 点选收底入口（2026-12-07）：点下拉结果时，本功能应调它做「外框收底 + 列表居中」，
   * 到位后再闪。回车 / 搜索按钮不该调它（外框不动）。这里只记录 + 立即回 ok。 */
  win.__settles = [];
  win.dycXhsScrollToCard = (card, cb) => {
    win.__settles.push(card);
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
  const place = (el, top) => rect(el, 0, top, 1080, 195);

  /* 直接跳转 = 对卡片调 scrollIntoView；默认把它挪到滚动区顶部下方 50px 处 */
  win.__jumps = [];
  win.Element.prototype.scrollIntoView = function (opts) {
    win.__jumps.push({ el: this, opts: opts || {} });
    if (win.__jumpTo) win.__jumpTo(this);
  };
  win.__jumpTo = (el) => place(el, 150);

  /* 滚动容器标记：被标记的元素 overflowY 按可滚动算 */
  const origGCS = win.getComputedStyle.bind(win);
  win.getComputedStyle = (el, pseudo) => {
    if (el && el.__clipY) return { overflowY: 'scroll', overflowX: 'visible', borderRadius: '' };
    return origGCS(el, pseudo);
  };
  win.__clip = (el, top, height, width) => { el.__clipY = true; rect(el, 0, top, width || 1080, height); };

  /* 合成事件哨兵：被测脚本若自己派发点击类事件 / 调 .click()，一律记下 */
  win.__spyOn = false;
  win.__dispatched = [];
  win.__clicks = [];
  const origDispatch = win.EventTarget.prototype.dispatchEvent;
  win.EventTarget.prototype.dispatchEvent = function (ev) {
    if (win.__spyOn && /^(click|mousedown|mouseup|pointerdown|pointerup|keydown)$/.test(ev.type)) {
      win.__dispatched.push(ev.type);
    }
    return origDispatch.call(this, ev);
  };
  const origClick = win.HTMLElement.prototype.click;
  win.HTMLElement.prototype.click = function () {
    if (win.__spyOn) win.__clicks.push(this);
    return origClick.apply(this, arguments);
  };

  rect(doc.getElementById('q'), 200, 20, 300, 32);
  rect(doc.getElementById('dq'), 1300, 56, 180, 32);
  rect(doc.getElementById('dph'), 1300, 58, 170, 28);
  rect(doc.getElementById('searchbox'), 196, 18, 364, 36);
  rect(doc.getElementById('qbtn'), 500, 22, 50, 28);
  rect(doc.getElementById('qclear'), 480, 26, 14, 14);

  /* 下拉面板：紧贴在搜索框正下方（真机截图：左缘对齐、间距约 8px），比搜索框略宽 */
  rect(doc.querySelector('.drop'), 200, 60, 400, 120);
  rect(doc.querySelector('.drop-head'), 210, 68, 140, 20);
  doc.querySelectorAll('.drop-item').forEach((it, i) => {
    rect(it, 210, 92 + i * 60, 380, 56);
    rect(it.querySelector('.drop-id'), 230, 120 + i * 60, 300, 20);
  });

  const tops = o.tops || [100, 295, 490];
  cardsOf(doc).forEach((c, i) => place(c, tops[i] === undefined ? 100 + i * 195 : tops[i]));
  if (o.list) win.__clip(doc.querySelector('.goods-card-list'), o.list[0], o.list[1]);

  return { dom, win, doc, rect, place };
}

function enter(win, el, value) {
  if (value !== undefined) el.value = value;
  el.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
}

const mouse = (win, el, type) => el.dispatchEvent(new win.MouseEvent(type, { bubbles: true, cancelable: true }));

function lastStatus(win) { return win.__status[win.__status.length - 1]; }

/** 把列表内容整体换成新的（模拟平台过滤/重排） */
function setCards(doc, win, cards) {
  doc.querySelector('.goods-card-list').innerHTML = cards.join('');
  cardsOf(doc).forEach((c, i) => {
    const top = 100 + i * 195;
    c.getBoundingClientRect = () => ({ left: 0, top, right: 1080, bottom: top + 195, width: 1080, height: 195, x: 0, y: top });
  });
  return cardsOf(doc);
}

/** 「不许模拟点击」的统一断言：被测脚本全程没派发点击类事件、没调 .click() */
function assertNoSynthetic(win) {
  assert.equal(win.__dispatched.join(','), '', '不许派发合成点击类事件，实际派发：' + win.__dispatched.join(','));
  assert.equal(win.__clicks.length, 0, '不许对任何元素调 .click()');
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
    win.__spyOn = true;
    await sleep(600);

    const glow = doc.getElementById('dyc-xhs-search-glow');
    assert.ok(glow, '应出现闪烁覆盖层');
    const st = lastStatus(win);
    assert.ok(st, '必须有状态提示');
    assert.ok(/复古费尔岛提花/.test(st.m), '闪的应是下拉第一项那张卡，实际播报：' + st.m);
    assert.ok(/^3\/3$/.test(st.o.count || ''), '结果数应是它在列表里的位置 3/3，实际：' + st.o.count);
    assertNoSynthetic(win);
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
    mouse(win, doc.getElementById('qbtn'), 'click');
    win.__spyOn = true;
    await sleep(600);

    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '点搜索按钮应触发一次闪烁');
    assertNoSynthetic(win);
    win.close();
  });

  await check('B5 真机形态：搜索框不带 placeholder、占位元素已隐藏 → 回车照样触发（几何路）', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('复古费尔岛提花', ID_C, '2')
    ], { bare: true, drop: [{ name: '复古费尔岛提花', id: ID_C }] }));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '费尔岛');
    await sleep(600);

    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '下拉开在搜索框正下方 = 这枚 input 就是搜索框，应触发');
    assert.ok(/复古费尔岛提花/.test(lastStatus(win).m), '应闪下拉第一项那张卡，实际：' + lastStatus(win).m);
    win.close();
  });

  await check('B6 真机形态：不带 placeholder 的 input，下拉没开 → 不认作搜索框，不触发', async () => {
    const { win, doc } = makeDom(pageHtml([CARD('粉色蛋糕裙', ID_A, '1')], { bare: true }));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '蛋糕裙');
    await sleep(600);
    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '分不清是不是搜索框时不动');
    assert.equal(win.__status.length, 0, '也不该报任何消息');
    win.close();
  });

  await check('B7 焦点在下拉第 2 项上按回车 → 闪第 2 项那张卡', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('蓝色牛仔裤', ID_B, '2'),
      CARD('复古费尔岛提花', ID_C, '3')
    ], { drop: [{ name: '复古费尔岛提花', id: ID_C }, { name: '蓝色牛仔裤', id: ID_B }] }));
    win.eval(CODE);
    await sleep(40);

    doc.getElementById('q').value = '牛仔裤';
    const item2 = doc.querySelectorAll('.drop-item')[1];
    enter(win, item2.querySelector('.drop-name'));
    await sleep(600);

    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '应出现闪烁覆盖层');
    const st = lastStatus(win);
    assert.ok(/蓝色牛仔裤/.test(st.m), '应闪第 2 项那张卡，实际：' + st.m);
    assert.ok(/^2\/3$/.test(st.o.count || ''), '结果数应是 2/3，实际：' + st.o.count);
    win.close();
  });
}

/* ============================================================
 * C. 取哪张卡
 * ============================================================ */
async function testPick() {
  console.log('\nC. 取哪张卡');

  await check('C1 没读到 ID、列表随后变了（平台过滤）→ 取过滤后的首卡', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('蓝色牛仔裤', ID_B, '2')
    ]));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '蛋糕裙');
    setCards(doc, win, [CARD('粉色蛋糕裙', ID_A, '1')]);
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
    setCards(doc, win, []);
    await sleep(700);

    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '没有结果不许闪');
    const st = lastStatus(win);
    assert.equal(st.m, '没有匹配的商品');
    assert.equal(st.o.source, '搜索定位');
    win.close();
  });

  await check('C4 没读到 ID、列表到点也没变 → 明说一声，不闪任何卡（首卡不等于搜索结果）', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('蓝色牛仔裤', ID_B, '2')
    ]));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '牛仔裤');
    await sleep(3000);   // 等观察窗超时

    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '不知道哪张是结果时，不许闪首卡充数');
    const st = lastStatus(win);
    assert.equal(st.t, 'warning', '应是一条提醒，实际类型：' + st.t);
    assert.equal(st.o.source, '搜索定位');
    assert.equal(st.o.count, '0 条');
    win.close();
  });
}

/* ============================================================
 * D. 闪烁
 * ============================================================ */
async function testGlow() {
  console.log('\nD. 闪烁');

  await check('D1 全程不调序号定位的滚动入口（它会动外框）', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('复古费尔岛提花', ID_C, '2')
    ], { drop: [{ name: '复古费尔岛提花', id: ID_C }] }));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '费尔岛');
    await sleep(600);

    assert.equal(win.__reveals.length, 0, 'dycRevealXhsGoodsCard 一次都不该被调用');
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

  await check('D3 覆盖层挂进卡片内部（共层），不再按可见区裁切', async () => {
    const { win, doc } = makeDom(pageHtml([CARD('粉色蛋糕裙', ID_A, '1')], { drop: [{ name: '粉色蛋糕裙', id: ID_A }] }),
      null, { tops: [250], list: [100, 300] });
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '蛋糕裙');
    await sleep(500);

    const glow = doc.getElementById('dyc-xhs-search-glow');
    assert.ok(glow, '露出 150px 已够「到了眼前」，应闪');
    /* 共层方案：覆盖层是卡片的子元素，靠 inset:0 铺满卡片；
     * 父级滚动容器的 overflow 会自动把它裁到可见区，不必自己算坐标。 */
    assert.equal(glow.parentNode, cardsOf(doc)[0], '覆盖层必须挂进卡片内部（与卡片同层）');
    assert.equal(win.__jumps.length, 0, '已露出足够多，不该再滚');
    win.close();
  });

  await check('D4 覆盖层 absolute + inset:0，不逐帧写坐标（拖影根因）', async () => {
    const { win, doc } = makeDom(pageHtml([CARD('粉色蛋糕裙', ID_A, '1')], { drop: [{ name: '粉色蛋糕裙', id: ID_A }] }));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '蛋糕裙');
    await sleep(400);

    const glow = doc.getElementById('dyc-xhs-search-glow');
    assert.ok(glow, '应出现闪烁覆盖层');
    assert.equal(glow.parentNode, cardsOf(doc)[0], '覆盖层必须挂进卡片内部');
    const css = doc.getElementById('dyc-xhs-search-flash-style');
    assert.ok(css, '缺样式表');
    assert.ok(/#dyc-xhs-search-glow \{[^}]*position:\s*absolute/.test(css.textContent), '必须 absolute 定位');
    assert.ok(/inset:\s*0/.test(css.textContent), '必须 inset:0 铺满卡片');
    assert.equal(glow.style.left, '', '不得再写 left（共层后不需要逐帧坐标）');
    assert.equal(glow.style.top, '', '不得再写 top');
    assert.equal(glow.style.transform, '', '不得再写 transform（不再跟随）');
    win.close();
  });

  await check('D5 卡片 static 时临时补 relative，收了写回原值', async () => {
    const { win, doc } = makeDom(pageHtml([CARD('粉色蛋糕裙', ID_A, '1')], { drop: [{ name: '粉色蛋糕裙', id: ID_A }] }));
    win.eval(CODE);
    await sleep(40);

    const card = cardsOf(doc)[0];
    assert.equal(win.getComputedStyle(card).position, 'static', '前置：测试卡片默认 static');

    enter(win, doc.getElementById('q'), '蛋糕裙');
    await sleep(400);
    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '应闪烁');
    assert.equal(card.style.position, 'relative', '闪烁期间必须给卡片补 relative 当定位祖先');

    await sleep(3200);
    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '应已收');
    assert.equal(card.style.position, '', '收完必须把 position 写回（不留 relative 残留）');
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

/* ============================================================
 * G. 点下拉结果
 * ============================================================ */
async function testPickByClick() {
  console.log('\nG. 点下拉结果');

  const three = () => [
    CARD('粉色蛋糕裙', ID_A, '1'),
    CARD('蓝色牛仔裤', ID_B, '2'),
    CARD('复古费尔岛提花', ID_C, '3')
  ];
  const twoItems = () => [{ name: '复古费尔岛提花', id: ID_C }, { name: '蓝色牛仔裤', id: ID_B }];

  await check('G1 点下拉第 2 项 → 闪第 2 项那张卡；全程不派发合成点击', async () => {
    const { win, doc } = makeDom(pageHtml(three(), { drop: twoItems() }));
    win.eval(CODE);
    await sleep(40);

    doc.getElementById('q').value = '牛仔裤';
    const name2 = doc.querySelectorAll('.drop-item')[1].querySelector('.drop-name');
    mouse(win, name2, 'mousedown');
    mouse(win, name2, 'click');
    win.__spyOn = true;
    await sleep(600);

    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '点下拉项后应闪');
    const st = lastStatus(win);
    assert.ok(/蓝色牛仔裤/.test(st.m), '点的是第 2 项，就该闪第 2 项那张卡，实际：' + st.m);
    assert.ok(/^2\/3$/.test(st.o.count || ''), '结果数应是 2/3，实际：' + st.o.count);
    assertNoSynthetic(win);
    win.close();
  });

  await check('G2 按下后平台立刻收起下拉、没有 click 事件 → 照样闪（按下那刻已记下 ID）', async () => {
    const { win, doc } = makeDom(pageHtml(three(), { drop: [{ name: '复古费尔岛提花', id: ID_C }] }));
    win.eval(CODE);
    await sleep(40);

    doc.getElementById('q').value = '费尔岛';
    const name1 = doc.querySelector('.drop-item .drop-name');
    mouse(win, name1, 'mousedown');
    doc.querySelector('.d-popover').remove();          // 平台在 mousedown 就收起下拉
    win.__spyOn = true;
    await sleep(1400);

    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '没有 click 也该闪');
    assert.ok(/复古费尔岛提花/.test(lastStatus(win).m), '应闪第 1 项那张卡，实际：' + lastStatus(win).m);
    assertNoSynthetic(win);
    win.close();
  });

  await check('G3 点在下拉标题上（不属于任何一项）→ 不触发', async () => {
    const { win, doc } = makeDom(pageHtml(three(), { drop: twoItems() }));
    win.eval(CODE);
    await sleep(40);

    doc.getElementById('q').value = '牛仔裤';
    const head = doc.querySelector('.drop-head');
    mouse(win, head, 'mousedown');
    mouse(win, head, 'click');
    await sleep(1200);   // 越过「等 click」的上限也不该触发

    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '点标题不是选结果');
    assert.equal(win.__status.length, 0, '也不该报任何消息');
    win.close();
  });

  await check('G4 「商品ID:」与值拆成两个文本节点 → 回车、点选都读得到 ID', async () => {
    const a = makeDom(pageHtml(three(), { drop: twoItems(), split: true }));
    a.win.eval(CODE);
    await sleep(40);
    enter(a.win, a.doc.getElementById('q'), '费尔岛');
    a.win.__spyOn = true;
    await sleep(600);
    assert.ok(a.doc.getElementById('dyc-xhs-search-glow'), '回车：拆开的 ID 也该读到并闪');
    assert.ok(/复古费尔岛提花/.test(lastStatus(a.win).m), '回车应闪第一项，实际：' + lastStatus(a.win).m);
    assertNoSynthetic(a.win);
    a.win.close();

    const b = makeDom(pageHtml(three(), { drop: twoItems(), split: true }));
    b.win.eval(CODE);
    await sleep(40);
    b.doc.getElementById('q').value = '牛仔裤';
    mouse(b.win, b.doc.querySelectorAll('.drop-item')[1].querySelector('.drop-id'), 'mousedown');
    mouse(b.win, b.doc.querySelectorAll('.drop-item')[1].querySelector('.drop-id'), 'click');
    b.win.__spyOn = true;
    await sleep(600);
    assert.ok(b.doc.getElementById('dyc-xhs-search-glow'), '点选：拆开的 ID 也该读到并闪');
    assert.ok(/蓝色牛仔裤/.test(lastStatus(b.win).m), '点选应闪第 2 项，实际：' + lastStatus(b.win).m);
    assertNoSynthetic(b.win);
    b.win.close();
  });
}

/* ============================================================
 * H. 回车直接跳转
 * ============================================================ */
async function testJump() {
  console.log('\nH. 回车直接跳转');

  /* 首个结果（第 3 张卡）排在滚动区外；列表区 100~400，卡片高 195 */
  const farCards = () => [
    CARD('粉色蛋糕裙', ID_A, '1'),
    CARD('蓝色牛仔裤', ID_B, '2'),
    CARD('复古费尔岛提花', ID_C, '3')
  ];
  const FAR = { tops: [100, 3000, 3200], list: [100, 300] };

  await check('H1 首个结果在滚动区外、平台没动 → 对那张卡 scrollIntoView，到位后闪；不派发合成点击', async () => {
    const { win, doc } = makeDom(pageHtml(farCards(), { drop: [{ name: '复古费尔岛提花', id: ID_C }] }), null, FAR);
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '费尔岛');
    win.__spyOn = true;
    await sleep(250);
    assert.equal(win.__jumps.length, 0, '先给平台留出自己滚的时间，不该立刻插手');

    await sleep(850);
    const target = cardsOf(doc)[2];
    assert.equal(win.__jumps.length, 1, '平台没动就该直接跳转一次，实际 ' + win.__jumps.length + ' 次');
    assert.equal(win.__jumps[0].el, target, '跳转的必须是下拉第一项那张卡');
    assert.equal(win.__jumps[0].opts.block, 'center', '应滚到滚动区中间');
    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '到位后应闪');
    const st = lastStatus(win);
    assert.ok(/复古费尔岛提花/.test(st.m), '实际播报：' + st.m);
    assert.ok(/^3\/3$/.test(st.o.count || ''), '结果数应是 3/3，实际：' + st.o.count);
    assertNoSynthetic(win);
    win.close();
  });

  await check('H2 平台自己在滚 → 扩展不插手（0 次跳转），滚完才闪', async () => {
    const { win, doc, place } = makeDom(pageHtml(farCards(), { drop: [{ name: '复古费尔岛提花', id: ID_C }] }), null, FAR);
    win.eval(CODE);
    await sleep(40);

    const target = cardsOf(doc)[2];
    enter(win, doc.getElementById('q'), '费尔岛');
    [50, 110, 200].forEach((ms, i) => setTimeout(() => place(target, [2400, 1200, 150][i]), ms));

    await sleep(200);
    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '卡片还在滚，不该提前闪');
    assert.equal(win.__jumps.length, 0, '平台正在滚，不许插手');

    await sleep(700);
    assert.equal(win.__jumps.length, 0, '平台滚完了，全程不该扩展跳转');
    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '滚完应闪');
    win.close();
  });

  await check('H3 首个结果已在眼前 → 不滚，直接闪', async () => {
    const { win, doc } = makeDom(pageHtml(farCards(), { drop: [{ name: '粉色蛋糕裙', id: ID_A }] }), null, FAR);
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '蛋糕裙');
    await sleep(600);

    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '已在眼前应直接闪');
    assert.equal(win.__jumps.length, 0, '已在眼前不该滚');
    win.close();
  });

  await check('H4 跳了仍到不了眼前（scrollIntoView 没生效）→ 不闪、报提醒、不报成功', async () => {
    const { win, doc } = makeDom(pageHtml(farCards(), { drop: [{ name: '复古费尔岛提花', id: ID_C }] }), null, FAR);
    win.__jumpTo = () => {};       // 模拟滚动没生效
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '费尔岛');
    await sleep(2300);             // 越过「等到位」上限

    assert.equal(win.__jumps.length, 1, '应尝试过一次直接跳转');
    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '没到眼前不许闪');
    const st = lastStatus(win);
    assert.equal(st.t, 'warning', '应报提醒而不是成功，实际类型：' + st.t);
    assert.ok(/^3\/3$/.test(st.o.count || ''), '仍应报它在列表里的位置，实际：' + st.o.count);
    win.close();
  });

  await check('H5 点下拉结果 → 走「外框收底 + 列表居中」入口一次（不自己 scrollIntoView）', async () => {
    const { win, doc } = makeDom(pageHtml(farCards(), { drop: [{ name: '复古费尔岛提花', id: ID_C }] }), null, FAR);
    win.eval(CODE);
    await sleep(40);

    doc.getElementById('q').value = '费尔岛';
    const name1 = doc.querySelector('.drop-item .drop-name');
    mouse(win, name1, 'mousedown');
    mouse(win, name1, 'click');
    win.__spyOn = true;
    await sleep(600);

    /* 2026-12-07：点选结果 = 外框收底 + 列表居中，交给 dycXhsScrollToCard，
     * 不再走「等平台滚→没动就 scrollIntoView」那条回车逻辑。 */
    assert.equal(win.__settles.length, 1, '点选应调一次收底入口，实际 ' + win.__settles.length + ' 次');
    assert.equal(win.__settles[0], cardsOf(doc)[2], '收底定位的必须是点中的那张卡');
    assert.equal(win.__jumps.length, 0, '点选不应再自己 scrollIntoView（收底入口负责滚）');
    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '到位后应闪');
    assertNoSynthetic(win);
    win.close();
  });
}

/* ============================================================
 * K. 点选收底（2026-12-07 用户令）
 * ============================================================ */
async function testSettleOnPick() {
  console.log('\nK. 点选收底');

  await check('K1 点下拉结果 → 调「外框收底+列表居中」入口一次，再闪；不碰序号定位的 reveal', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('蓝色牛仔裤', ID_B, '2'),
      CARD('复古费尔岛提花', ID_C, '3')
    ], { drop: [{ name: '复古费尔岛提花', id: ID_C }, { name: '蓝色牛仔裤', id: ID_B }] }));
    win.eval(CODE);
    await sleep(40);

    doc.getElementById('q').value = '牛仔裤';
    const name2 = doc.querySelectorAll('.drop-item')[1].querySelector('.drop-name');
    mouse(win, name2, 'mousedown');
    mouse(win, name2, 'click');
    await sleep(600);

    assert.equal(win.__settles.length, 1, '点选应调一次收底入口，实际 ' + win.__settles.length + ' 次');
    assert.equal(win.__settles[0], cardsOf(doc)[1], '收底定位的应是点中的第 2 项那张卡');
    assert.equal(win.__reveals.length, 0, '不许调序号定位的 reveal（会重复滚外框）');
    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '收底到位后必须闪');
    assert.ok(/蓝色牛仔裤/.test(lastStatus(win).m), '播报应是点中的卡，实际：' + lastStatus(win).m);
    win.close();
  });

  await check('K2 回车 → 绝不调收底入口（外框不动），仍闪（2026-12-05 口径保持）', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('复古费尔岛提花', ID_C, '2')
    ], { drop: [{ name: '复古费尔岛提花', id: ID_C }] }));
    win.eval(CODE);
    await sleep(40);

    enter(win, doc.getElementById('q'), '费尔岛');
    await sleep(600);

    assert.equal(win.__settles.length, 0, '回车不许调收底入口（搜索不收底，外框保持原位）');
    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '回车仍要闪');
    win.close();
  });

  await check('K3 点搜索按钮 → 绝不调收底入口（外框不动），仍闪', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('蓝色牛仔裤', ID_B, '2')
    ], { drop: [{ name: '蓝色牛仔裤', id: ID_B }] }));
    win.eval(CODE);
    await sleep(40);

    doc.getElementById('q').value = '牛仔裤';
    mouse(win, doc.getElementById('qbtn'), 'click');
    await sleep(600);

    assert.equal(win.__settles.length, 0, '点搜索按钮不许调收底入口（外框不动）');
    assert.ok(doc.getElementById('dyc-xhs-search-glow'), '仍要闪');
    win.close();
  });
}

/* ============================================================
 * J. 清空钮
 * ============================================================ */
async function testClearButton() {
  console.log('\nJ. 清空钮');

  await check('J1 点搜索框里的清空钮（值随后被清空）→ 不算搜索，不闪', async () => {
    const { win, doc } = makeDom(pageHtml([
      CARD('粉色蛋糕裙', ID_A, '1'),
      CARD('复古费尔岛提花', ID_C, '2')
    ], { drop: [{ name: '复古费尔岛提花', id: ID_C }], clear: true }));
    doc.getElementById('qclear').addEventListener('click', () => { doc.getElementById('q').value = ''; });
    win.eval(CODE);
    await sleep(40);

    doc.getElementById('q').value = '费尔岛';
    mouse(win, doc.getElementById('qclear'), 'click');
    await sleep(600);

    assert.equal(doc.getElementById('dyc-xhs-search-glow'), null, '清空不是搜索，不该闪');
    assert.equal(win.__status.length, 0, '也不该报任何消息');
    win.close();
  });
}

/* ============================================================ */
(async function main() {
  console.log('小红书 · 搜索后高亮 · 自测');
  await testMeta();
  await testTrigger();
  await testPick();
  await testGlow();
  await testPaint();
  await testStatusAndFlag();
  await testPickByClick();
  await testJump();
  await testSettleOnPick();
  await testClearButton();
  console.log('\n全部通过：' + pass + ' 项');
})().catch((e) => {
  console.error('\n[失败] ' + (e && e.stack || e));
  process.exit(1);
});
