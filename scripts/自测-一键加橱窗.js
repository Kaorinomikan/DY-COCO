/**
 * 微信小店带货助手 · 全场商品一键加橱窗（2026-12-01 建）
 * ============================================================
 * 被测文件：src/content/wx-pool-add-all.js、
 *           src/content/flags.js（页面键 wxTalentPool / 开关 wxPoolAddAll）、
 *           src/content/diag.js（KIND_CN）、
 *           manifest.json（注入位置）
 *
 * 为什么这份自测的重点在「判据」而不是「跑通」：
 *   这是批量代点功能，最贵的错误是**点错按钮**（把页面别处的同名按钮
 *   当成加橱窗，或在已加过的卡上重复点，甚至把扩展自己的按钮点掉）。
 *   所以 A~C 段全部围绕「认不认错」，E 段才跑一遍完整小批量。
 *
 * 覆盖：
 *   A. 页面作用域 —— 只认 /talent/pool/，其它微信页不挂；开关关掉不挂
 *   B. 挂载位置 —— 优先「返回店铺列表」同一行最右；退化到列表容器顶部
 *   C. 按钮判据 —— 卡片内「加橱窗」才算；页面外同名按钮、已加态、disabled 都不点
 *   D. 确认框 —— 点按钮先弹确认，取消不执行（用户定稿口径）
 *   E. 全流程 —— 确认后逐个点，完成消息三段式数字对得上
 *   F. 接线 —— 页面键 / 开关元数据 / 诊断中文名 / manifest 位置
 *
 * 做法：jsdom + 受控几何（jsdom 没有布局，rect 恒为 0，必须显式给值）
 *   + dialog.js 真身（确认框与消息都走真实组件，不 mock）。
 *   与 scripts/自测-千帆商品名.js 同风格：断言只约束最终行为。
 *
 * 用法：node scripts/自测-一键加橱窗.js  （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const vm = require('vm');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SRC = read('src/content/wx-pool-add-all.js');
const DIALOG = read('src/content/dialog.js');
const FLAGS_SRC = read('src/content/flags.js');
const DIAG_SRC = read('src/content/diag.js');
const MANIFEST = JSON.parse(read('manifest.json'));

const POOL_URL = 'https://store.weixin.qq.com/talent/pool/cooperation';
const SHOP_URL = 'https://store.weixin.qq.com/shop/goods/list';
const BTN_TEXT = '全场商品一键加橱窗';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
function ok(name) { pass++; console.log('  ✓ ' + name); }
async function check(name, fn) {
  try { await fn(); ok(name); }
  catch (e) { console.log('  ✗ ' + name + '\n     ' + (e && e.message)); throw e; }
}

/* ============================================================
 * 造页面
 * ============================================================ */

/** 受控几何：jsdom 里 rect 恒为 0，显式给尺寸，让 visible() 与排序可判 */
function setRect(el, w, h, top, left) {
  el.getBoundingClientRect = function () {
    const t = top || 0, l = left || 0;
    return {
      width: w, height: h, top: t, left: l,
      right: l + w, bottom: t + h, x: l, y: t,
      toJSON() { return this; }
    };
  };
  return el;
}

function makeDom(html, url) {
  const dom = new JSDOM(html, {
    url: url || POOL_URL,
    pretendToBeVisual: true,
    runScripts: 'outside-only'
  });
  const win = dom.window;
  const doc = win.document;

  /* 页面自带的能力：jsdom 不实现滚动与 scrollIntoView，stub 掉免得刷警告 */
  win.scrollBy = function () {};
  win.scrollTo = function () {};
  win.Element.prototype.scrollIntoView = function () {};

  win.__flags = { wxPoolAddAll: true };
  win.__watchers = [];
  win.__logs = [];
  win.dycReadFlags = () => Promise.resolve(Object.assign({}, win.__flags));
  win.dycWatchFlags = (cb) => { win.__watchers.push(cb); };
  win.debugLog = (msg) => { win.__logs.push(String(msg)); };
  win.__dycDiag = { note: () => {} };

  /* 全局默认几何：能过 visible()，避免每个元素都要手工设 */
  const proto = win.Element.prototype;
  const realRect = proto.getBoundingClientRect;
  proto.getBoundingClientRect = function () {
    if (this.__rect) return this.__rect;
    return { width: 245, height: 422, top: 0, left: 0, right: 245, bottom: 422, x: 0, y: 0 };
  };
  win.__restoreRect = () => { proto.getBoundingClientRect = realRect; };

  /* dialog.js 真身：确认框与三段式消息都用真实组件 */
  win.eval(DIALOG);
  return { dom, win, doc };
}

/** 造一张真机形态的卡片：.card-slot > .card > 封面 + 标题 + 按钮行 */
function buildCard(doc, opts) {
  const o = opts || {};
  const slot = doc.createElement('div');
  slot.className = 'card-slot font-pf';
  const card = doc.createElement('div');
  card.className = 'card';
  card.innerHTML =
    '<div class="cover"><img class="cover-image" src="' + (o.img || ('c' + (o.id || 1) + '.jpg')) + '"></div>'
    + '<div class="info">'
    + '<div class="flex flex-col gap-[4px]"><div class="title">'
    + (o.title || '2026秋冬新款加厚羊毛混纺大衣女中长款过膝显瘦外套')
    + '</div></div>'
    + '<div class="flex items-center justify-end"></div>'
    + '</div>';
  const row = card.querySelector('.justify-end');
  const btn = doc.createElement('button');
  btn.className = 'weui-desktop-btn weui-desktop-btn_default weui-desktop-btn_mini';
  if (o.state === 'already') btn.textContent = '已加橱窗';
  else if (o.state === 'added') btn.textContent = '已添加';   // 真机实测的另一种已加态
  else btn.textContent = '加橱窗';
  if (o.state === 'disabled') btn.disabled = true;
  if (o.state === 'already' || o.state === 'added') btn.disabled = true;
  row.appendChild(btn);
  /* 每张卡给一个商品链接，卡片身份靠它稳定（重渲染也不变） */
  const a = doc.createElement('a');
  a.setAttribute('href', '/talent/pool/product?id=' + (o.id || 1));
  card.appendChild(a);
  slot.appendChild(card);
  doc.body.appendChild(slot);
  setRect(btn, 72, 28, (o.id || 1) * 500, 0);
  setRect(card, 245, 422, (o.id || 1) * 500, 0);
  return { slot, card, btn };
}

/** 页面顶部那一条工具行：左「返回店铺列表」，右侧留给我们的按钮 */
function buildTopBar(doc) {
  const bar = doc.createElement('div');
  bar.className = 'toolbar';
  bar.style.display = 'flex';
  const back = doc.createElement('div');
  back.className = 'back-entry';
  back.textContent = '返回店铺列表';
  bar.appendChild(back);
  doc.body.appendChild(bar);
  setRect(bar, 1200, 40, 0, 0);
  setRect(back, 120, 40, 0, 0);
  return { bar, back };
}

/** 让按钮点一下就变「已加橱窗」——模拟平台真机反应 */
function autoAddOnClick(btn, delay) {
  btn.addEventListener('click', function () {
    setTimeout(function () { btn.textContent = '已加橱窗'; btn.disabled = true; }, delay || 50);
  });
}

/**
 * 外层「合作管理」视图（2026-12-01 用户截图里的那一层）：
 * 店铺卡 + 「联系」「查看」按钮，**没有**「加橱窗」。
 * 结构与真机报告一致：.shop-card-list > .shop-card > .spu-thumbnail-list > .spu-mini-card
 */
function buildShopCard(doc) {
  const wrap = doc.createElement('div');
  wrap.className = 'shop-card-list';
  const card = doc.createElement('div');
  card.className = 'shop-card';
  card.innerHTML =
    '<div class="spu-thumbnail-list">'
    + '<div class="spu-mini-card"><div class="cover"><img class="spu-img" src="s.jpg"></div>'
    + '<div class="spu-name">某商品名占位</div></div>'
    + '</div>'
    + '<div class="actions"></div>';
  const actions = card.querySelector('.actions');
  ['联系', '查看'].forEach(function (t) {
    const b = doc.createElement('button');
    b.className = 'weui-desktop-btn weui-desktop-btn_default weui-desktop-btn_mini';
    b.textContent = t;
    actions.appendChild(b);
    setRect(b, 60, 28, 144, 600);
  });
  wrap.appendChild(card);
  doc.body.appendChild(wrap);
  setRect(card, 1200, 200, 100, 0);
  return { wrap, card };
}

function findOurButton(doc) {
  return doc.getElementById('dyb-pool-add-all')
    || (doc.body ? doc.body.querySelector('[data-dyc-pool-btn] button') : null);
}

function statusText(doc) {
  const col = doc.querySelector('.dyb-status-col') || doc.body;
  return (col.textContent || '').replace(/\s+/g, ' ').trim();
}

/* ============================================================
 * A. 页面作用域
 * ============================================================ */
async function testPageScope() {
  console.log('\nA. 页面作用域');

  await check('合作选品页：开关开时出现「全场商品一键加橱窗」', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildTopBar(doc);
    buildCard(doc, { id: 1 });
    win.eval(SRC);
    await sleep(60);
    const btn = findOurButton(doc);
    assert.ok(btn, '按钮没挂出来');
    assert.equal(btn.textContent, BTN_TEXT, '按钮名不对');
    win.close();
  });

  await check('其它微信页（商品列表）：不挂按钮', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', SHOP_URL);
    buildTopBar(doc);
    buildCard(doc, { id: 1 });
    win.eval(SRC);
    await sleep(60);
    assert.equal(findOurButton(doc), null, '不该在商品列表页挂按钮');
    win.close();
  });

  await check('选品池首页 /talent/pool/home：不挂按钮（用户 2026-12-01 明确要求）', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>',
      'https://store.weixin.qq.com/talent/pool/home');
    buildTopBar(doc);
    buildCard(doc, { id: 1 });
    win.eval(SRC);
    await sleep(60);
    assert.equal(findOurButton(doc), null, '选品池首页不该挂按钮');
    win.close();
  });

  await check('开关关掉：不挂按钮，且改动开关后立即摘掉', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    win.__flags = { wxPoolAddAll: false };
    buildTopBar(doc);
    buildCard(doc, { id: 1 });
    win.eval(SRC);
    await sleep(60);
    assert.equal(findOurButton(doc), null, '开关关着还挂按钮');

    win.__flags = { wxPoolAddAll: true };
    win.__watchers.forEach((cb) => cb({ wxPoolAddAll: true }));
    await sleep(40);
    assert.ok(findOurButton(doc), '重新打开开关后按钮没回来');

    win.__flags = { wxPoolAddAll: false };
    win.__watchers.forEach((cb) => cb({ wxPoolAddAll: false }));
    await sleep(40);
    assert.equal(findOurButton(doc), null, '关掉开关后按钮没摘掉');
    win.close();
  });
}

/* ============================================================
 * A2. 视图判定（同一个 URL 下的两层页面）
 * ============================================================ */
async function testView() {
  console.log('\nA2. 视图判定');

  await check('合作管理视图（只有联系/查看）不挂；点进去出现商品卡自动挂上；退回自动摘掉', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildTopBar(doc);
    buildShopCard(doc);              // 外层合作管理列表

    win.eval(SRC);
    await sleep(300);
    assert.equal(findOurButton(doc), null, '合作管理视图不该挂按钮（用户 2026-12-01 要求）');

    /* 模拟点进某个合作：同一 URL 下 DOM 换成商品列表 */
    const cards = [buildCard(doc, { id: 11 }), buildCard(doc, { id: 12 })];
    await sleep(1600);
    assert.ok(findOurButton(doc), '进入商品列表后按钮没自动出来');

    /* 模拟退回：商品卡消失（轮询 800ms + 确认窗口 500ms，留 2.2s 余量） */
    cards.forEach((c) => c.slot.remove());
    await sleep(2200);
    assert.equal(findOurButton(doc), null, '退回合作管理视图后按钮没自动摘掉');
    win.close();
  });
}

/* ============================================================
 * A2b. 全部已添加也要显示按钮
 * ============================================================ */
async function testAllAdded() {
  console.log('\nA2b. 全部已添加');

  await check('商品全部为「已添加」时按钮仍显示，跑完如实报「加入 0 · 已有 N」', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildTopBar(doc);
    buildCard(doc, { id: 1, state: 'added' });
    buildCard(doc, { id: 2, state: 'added' });
    buildCard(doc, { id: 3, state: 'already' });

    win.eval(SRC);
    await sleep(300);
    const btn = findOurButton(doc);
    assert.ok(btn, '全部已添加时按钮不该消失（判据看卡片容器，不看能否点）');
    assert.equal(btn.style.getPropertyValue('position'), 'absolute', '没落到行右端');

    /* 跑一遍：一个都不该点，数字要如实 */
    btn.click();
    await sleep(40);
    [...doc.querySelectorAll('.dyb-btn')].find((b) => b.textContent === '开始加橱窗').click();
    await sleep(3000);

    assert.ok(findOurButton(doc), '跑完按钮不该消失');
    const txt = statusText(doc);
    assert.ok(/3 个商品/.test(txt), '总数应为 3，实际：' + txt);
    assert.ok(/加入 0/.test(txt), '加入数应为 0，实际：' + txt);
    assert.ok(/已有 3/.test(txt), '已有数应为 3，实际：' + txt);
    win.close();
  });
}

/* ============================================================
 * A3. 影子树感知（真机「按钮出来得非常慢」的回归点）
 * ============================================================ */
async function testShadowTiming() {
  console.log('\nA3. 影子树感知');

  await check('商品卡渲染在 micro-app 的影子树里时，500ms 内挂上按钮', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildTopBar(doc);
    const host = doc.createElement('micro-app');
    doc.body.appendChild(host);
    const shadow = host.attachShadow({ mode: 'open' });

    win.eval(SRC);
    await sleep(200);
    assert.equal(findOurButton(doc), null, '影子树还没商品卡，不该挂');

    /* 模拟列表在影子树里渲染完成 —— 这个变化不会冒泡到 body 的 MutationObserver */
    const slot = doc.createElement('div');
    slot.className = 'card-slot font-pf';
    slot.innerHTML = '<div class="card"><div class="cover"><img src="s1.jpg"></div>'
      + '<div class="info"><div class="justify-end"></div></div></div>';
    const addBtn = doc.createElement('button');
    addBtn.className = 'weui-desktop-btn weui-desktop-btn_mini';
    addBtn.textContent = '加橱窗';
    slot.querySelector('.justify-end').appendChild(addBtn);
    setRect(slot, 245, 422, 500, 0);
    setRect(addBtn, 72, 28, 900, 0);
    shadow.appendChild(slot);

    await sleep(500);
    const btn = findOurButton(doc);
    assert.ok(btn, '影子树里出现商品卡后没有及时挂上按钮（观察器没覆盖 shadowRoot）');
    assert.equal(btn.style.getPropertyValue('position'), 'absolute', '没落到「返回店铺列表」行右端');
    win.close();
  });
}

/* ============================================================
 * A4. 防闪（加载期列表反复重渲染）
 * ============================================================ */
async function testNoFlicker() {
  console.log('\nA4. 防闪');

  await check('列表重渲染（卡片反复增删）期间：按钮不重建、不消失', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildTopBar(doc);
    const c1 = buildCard(doc, { id: 1 });

    win.eval(SRC);
    await sleep(300);
    const first = findOurButton(doc);
    assert.ok(first, '按钮没挂出来');

    /* 模拟加载期列表重渲染：卡片搬走再搬回，重复 5 轮（每轮 150ms 空窗） */
    for (let i = 0; i < 5; i++) {
      c1.slot.remove();
      await sleep(150);
      doc.body.appendChild(c1.slot);
      await sleep(150);
    }
    await sleep(400);

    const now = findOurButton(doc);
    assert.ok(now, '重渲染期间按钮被摘掉了（会闪）');
    assert.equal(now, first, '按钮被重建了（每次重建都是一次闪烁）');
    win.close();
  });
}

/* ============================================================
 * B. 挂载位置
 * ============================================================ */
async function testMount() {
  console.log('\nB. 挂载位置');

  await check('按钮挂 body、按坐标贴到「返回店铺列表」那一行右端', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildTopBar(doc);            // bar 1200×40，锚点 left:0 top:0
    buildCard(doc, { id: 1 });
    win.eval(SRC);
    await sleep(120);
    const btn = findOurButton(doc);
    assert.ok(btn, '按钮没挂出来');
    assert.equal(btn.parentElement, doc.body, '按钮应挂在 body 上（平台重渲染才不会把它带走）');
    assert.equal(btn.style.getPropertyValue('position'), 'absolute', '没用绝对定位');
    /* right = 1200；按钮宽在 jsdom 里量不到，按兜底 150 算 ⇒ left = 1200-150-8 = 1042 */
    assert.equal(btn.style.getPropertyValue('left'), '1042px', '没贴到行右端，实际：' + btn.style.getPropertyValue('left'));
    /* 垂直：锚点 top 0、高 40 ⇒ top = 0 + (40-30)/2 = 5 */
    assert.equal(btn.style.getPropertyValue('top'), '5px', '没和那一行垂直居中，实际：' + btn.style.getPropertyValue('top'));
    assert.equal(btn.style.getPropertyPriority('left'), 'important', '坐标没用 important');
    win.close();
  });

  await check('按钮自带完整样式（不靠 cssText，逐条 important 写入）', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildTopBar(doc);
    buildCard(doc, { id: 1 });
    win.eval(SRC);
    await sleep(120);
    const btn = findOurButton(doc);
    assert.ok(btn, '按钮没挂出来');
    const css = btn.style;
    assert.equal(css.getPropertyValue('height'), '30px', '高度没写进去');
    assert.equal(css.getPropertyValue('border-radius'), '4px', '圆角没写进去');
    assert.ok(/13px/.test(css.getPropertyValue('font')), '字号没写进去');
    const bg = css.getPropertyValue('background') || css.getPropertyValue('background-color');
    assert.ok(/07c160|7,\s*193,\s*96/i.test(bg), '主色没写进去，实际：' + bg);
    assert.equal(css.getPropertyPriority('height'), 'important', '没用 important，会被平台样式盖掉');
    win.close();
  });

  await check('那一行是 inline-flex（收缩到文字宽）时：仍按整行右边缘落位', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    /* 真机形态：外层内容区 1200 宽，里面一行 inline-flex 收缩到 230 */
    const outer = doc.createElement('div');
    outer.style.display = 'block';
    const row = doc.createElement('div');
    row.style.display = 'inline-flex';
    const back = doc.createElement('span');
    back.textContent = '返回店铺列表';
    row.appendChild(back);
    outer.appendChild(row);
    doc.body.appendChild(outer);
    setRect(outer, 1200, 2000, 0, 0);
    setRect(row, 230, 30, 20, 20);
    setRect(back, 110, 20, 25, 40);
    buildCard(doc, { id: 1 });

    win.eval(SRC);
    await sleep(120);
    const btn = findOurButton(doc);
    assert.ok(btn, '按钮没挂出来');
    assert.equal(btn.parentElement, doc.body, '不该再挂进平台容器');
    /* 右边界取 1200（不是收缩后的 230+20） */
    assert.equal(btn.style.getPropertyValue('left'), '1042px', '右边界算错了，实际：' + btn.style.getPropertyValue('left'));
    /* 垂直：锚点 top 25、高 20 ⇒ 25 + (20-30)/2 = 20 */
    assert.equal(btn.style.getPropertyValue('top'), '20px', '垂直没对准那一行，实际：' + btn.style.getPropertyValue('top'));
    win.close();
  });

  await check('页面还没有「返回店铺列表」时：先挂右上角，锚点出现后自动挪过去', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildCard(doc, { id: 1 });       // 只有商品卡，没有锚点
    win.eval(SRC);
    await sleep(150);
    const btn = findOurButton(doc);
    assert.ok(btn, '按钮没挂出来');
    assert.equal(btn.style.getPropertyValue('position'), 'fixed', '没锚点时应先固定悬浮');

    buildTopBar(doc);                // 锚点这时才渲染出来
    await sleep(1600);
    /* 升级时按钮是重建的，必须重新取（旧引用已经被摘掉） */
    const moved = findOurButton(doc);
    assert.ok(moved, '升级后按钮不见了');
    assert.equal(moved.style.getPropertyValue('position'), 'absolute', '锚点出现后没挪到正位');
    assert.equal(moved.style.getPropertyValue('left'), '1042px', '挪位后坐标不对，实际：' + moved.style.getPropertyValue('left'));
    win.close();
  });

}

/* ============================================================
 * C. 按钮判据
 * ============================================================ */
async function testCriteria() {
  console.log('\nC. 按钮判据');

  await check('只点卡片内的「加橱窗」：页面别处的同名按钮一次都不点', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildTopBar(doc);
    /* 页面别处的同名按钮（工具栏里的批量添加入口），必须不碰 */
    const stray = doc.createElement('button');
    stray.textContent = '加橱窗';
    doc.body.appendChild(stray);
    setRect(stray, 100, 28, 10, 900);
    let strayClicks = 0;
    stray.addEventListener('click', () => { strayClicks++; });

    const a = buildCard(doc, { id: 1 });
    autoAddOnClick(a.btn);

    win.eval(SRC);
    await sleep(60);
    doc.getElementById('dyb-pool-add-all').click();
    await sleep(30);
    /* 确认框里点「开始加橱窗」 */
    const confirmBtn = [...doc.querySelectorAll('.dyb-btn')].find((b) => b.textContent === '开始加橱窗');
    assert.ok(confirmBtn, '没弹确认框');
    confirmBtn.click();
    await sleep(2600);

    assert.equal(strayClicks, 0, '点了卡片外那枚同名按钮');
    assert.equal(a.btn.textContent, '已加橱窗', '卡片内的按钮没被点');
    win.close();
  });

  await check('已加橱窗 / disabled 的按钮不点，只计「已有」', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildTopBar(doc);
    const done = buildCard(doc, { id: 1, state: 'already' });
    const off = buildCard(doc, { id: 2, state: 'disabled' });
    let clicks = 0;
    done.btn.addEventListener('click', () => { clicks++; });
    off.btn.addEventListener('click', () => { clicks++; });
    const live = buildCard(doc, { id: 3 });
    autoAddOnClick(live.btn);

    win.eval(SRC);
    await sleep(60);
    doc.getElementById('dyb-pool-add-all').click();
    await sleep(30);
    [...doc.querySelectorAll('.dyb-btn')].find((b) => b.textContent === '开始加橱窗').click();
    await sleep(2600);

    assert.equal(clicks, 0, '点了已加 / 置灰的按钮');
    assert.equal(live.btn.textContent, '已加橱窗', '该点的那张没点');
    const txt = statusText(doc);
    assert.ok(/3 个商品/.test(txt), '总数应为 3（含已有的），实际：' + txt);
    assert.ok(/加入 1/.test(txt), '成功数应为 1，实际：' + txt);
    assert.ok(/已有 2/.test(txt), '已有数应为 2，实际：' + txt);
    win.close();
  });
}

/* ============================================================
 * D. 确认框
 * ============================================================ */
async function testConfirm() {
  console.log('\nD. 确认框');

  await check('点按钮只弹确认框，不直接开跑；取消后一张都没点', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildTopBar(doc);
    const c = buildCard(doc, { id: 1 });
    let clicks = 0;
    c.btn.addEventListener('click', () => { clicks++; });

    win.eval(SRC);
    await sleep(60);
    doc.getElementById('dyb-pool-add-all').click();
    await sleep(40);

    const root = doc.getElementById('dyb-dialog-root');
    assert.ok(root && /全场商品一键加橱窗/.test(root.textContent), '没弹出对应标题的确认框');
    assert.ok(/开始加橱窗/.test(root.textContent), '缺确认按钮文案');
    const cancel = [...root.querySelectorAll('.dyb-btn')].find((b) => b.textContent === '取消');
    cancel.click();
    await sleep(600);
    assert.equal(clicks, 0, '取消之后仍然执行了');
    win.close();
  });

  await check('执行期间再点按钮 = 停止，消息写明「已停」', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildTopBar(doc);
    /* 三张慢卡：每张 700ms 才变已加，留出点击「停止」的窗口 */
    for (let i = 1; i <= 3; i++) autoAddOnClick(buildCard(doc, { id: i }).btn, 700);

    win.eval(SRC);
    await sleep(60);
    const btn = doc.getElementById('dyb-pool-add-all');
    btn.click();
    await sleep(30);
    [...doc.querySelectorAll('.dyb-btn')].find((b) => b.textContent === '开始加橱窗').click();
    await sleep(900);                 // 第一张正在跑
    btn.click();                      // 停止
    await sleep(2200);

    const txt = statusText(doc);
    assert.ok(/已停/.test(txt), '没出「已停」消息，实际：' + txt);
    assert.equal(btn.textContent, BTN_TEXT, '停止后按钮文案没复原');
    win.close();
  });
}

/* ============================================================
 * E. 全流程
 * ============================================================ */
async function testFullRun() {
  console.log('\nE. 全流程');

  await check('确认后逐个点完，完成消息是「N 个商品 ｜ 加入 x · 已有 y」', async () => {
    const { win, doc } = makeDom('<!doctype html><body></body>', POOL_URL);
    buildTopBar(doc);
    const cards = [];
    for (let i = 1; i <= 3; i++) {
      const c = buildCard(doc, { id: i });
      autoAddOnClick(c.btn);
      cards.push(c);
    }
    buildCard(doc, { id: 9, state: 'already' });

    win.eval(SRC);
    await sleep(60);
    doc.getElementById('dyb-pool-add-all').click();
    await sleep(30);
    [...doc.querySelectorAll('.dyb-btn')].find((b) => b.textContent === '开始加橱窗').click();
    await sleep(3600);

    cards.forEach((c, i) => assert.equal(c.btn.textContent, '已加橱窗', '第 ' + (i + 1) + ' 张没点上'));
    const txt = statusText(doc);
    assert.ok(/4 个商品/.test(txt), '总数应为 4，实际：' + txt);
    assert.ok(/加入 3/.test(txt), '加入数应为 3，实际：' + txt);
    assert.ok(/已有 1/.test(txt), '已有数应为 1，实际：' + txt);
    win.close();
  });
}

/* ============================================================
 * F. 接线
 * ============================================================ */
function testWiring() {
  console.log('\nF. 接线');

  const ctx = vm.createContext({ console, window: {}, document: { addEventListener() {} } });
  vm.runInContext(FLAGS_SRC, ctx, { timeout: 2000 });

  const meta = ctx.DYC_FLAGS_META.find((m) => m.key === 'wxPoolAddAll');
  assert.ok(meta, 'flags.js 里没有 wxPoolAddAll');
  assert.equal(meta.label, BTN_TEXT, '开关名与按钮名不一致');
  assert.deepEqual(Array.from(meta.pages), ['wxTalentPool'], '作用页写错');
  assert.notEqual(meta.default, false, '新功能应默认开');
  assert.ok(!meta.hidden, '不该隐藏');
  // 2026-12-01 用户令：带货助手是达人侧另一套后台，「跟微信小店不是一个概念」
  // ⇒ 归「带货助手」卡片，不许混进「微信小店」。
  assert.equal(meta.group, 'wxTalent', '应归「带货助手」分组，实际 ' + meta.group);
  const plat = ctx.DYC_PLATFORMS.find((p) => p.id === 'wx');
  assert.ok(plat.groups.indexOf(meta.group) !== -1, '「带货助手」分组没被微信平台认领');
  ok('flags.js：开关 wxPoolAddAll 存在，名/作用页/默认值/分组正确');

  const pat = ctx.DYC_PAGE_PATTERNS.wxTalentPool;
  assert.ok(pat, 'flags.js 里没有 wxTalentPool 页面键');
  assert.ok(pat.test(POOL_URL), '页面键匹配不到合作选品页');
  assert.ok(pat.test('https://store.weixin.qq.com/talent/pool/cooperation?tab=2'), '查询串没覆盖');
  assert.ok(pat.test('https://store.weixin.qq.com/talent/pool/cooperation/detail'), '子路径没覆盖');
  assert.ok(!pat.test('https://store.weixin.qq.com/talent/pool/home'), '页面键误吃选品池首页');
  assert.ok(!pat.test('https://store.weixin.qq.com/talent/pool'), '页面键误吃选品池根路径');
  assert.ok(!pat.test('https://store.weixin.qq.com/talent/pool/selection'), '页面键误吃同级的其它子路由');
  assert.ok(!pat.test(SHOP_URL), '页面键误吃商品列表页');
  assert.ok(!pat.test('https://store.weixin.qq.com/talent/channel/window'), '页面键误吃橱窗页');
  ok('flags.js：wxTalentPool 只认合作选品页，不认选品池首页');

  /* 顺序：wxTalentPool 必须排在 wxShop 之前，否则永远只报「微信小店后台」 */
  const keys = Object.keys(ctx.DYC_PAGE_PATTERNS);
  assert.ok(keys.indexOf('wxTalentPool') < keys.indexOf('wxShop'), 'wxTalentPool 必须排在 wxShop 之前');
  ok('flags.js：wxTalentPool 排在 wxShop 之前');

  assert.ok(/wxTalentPool:\s*'带货助手选品池'/.test(DIAG_SRC), 'diag.js 缺中文页名');
  ok('diag.js：KIND_CN 登记了 wxTalentPool');

  const wxEntry = MANIFEST.content_scripts.find(
    (cs) => cs.matches.includes('https://store.weixin.qq.com/*') && cs.js.includes('src/content/flags.js')
  );
  assert.ok(wxEntry, '找不到微信域条目');
  assert.ok(wxEntry.js.includes('src/content/wx-pool-add-all.js'), 'manifest 里没登记新脚本');
  assert.ok(
    wxEntry.js.indexOf('src/content/wx-pool-add-all.js') > wxEntry.js.indexOf('src/content/dialog.js'),
    '脚本必须排在 dialog.js 之后（要借用确认框与消息组件）'
  );
  ok('manifest.json：微信域条目已登记，顺序在 dialog.js 之后');
}

/* ============================================================
 * 主入口
 * ============================================================ */
(async function main() {
  console.log('自测：一键全场加橱窗');
  try {
    await testPageScope();
    await testView();
    await testAllAdded();
    await testNoFlicker();
    await testShadowTiming();
    await testMount();
    await testCriteria();
    await testConfirm();
    await testFullRun();
    testWiring();
  } catch (e) {
    console.log('\n[红] 自测未通过：' + (e && e.message));
    process.exit(1);
  }
  console.log('\n全部通过（' + pass + ' 项）');
  process.exit(0);
})();
