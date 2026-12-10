/**
 * 视频号「直播商品 · 在售」· 搜索后高亮（2026-12-10 建）
 * ============================================================
 * 被测文件：src/content/wx-search-flash.js、src/content/flags.js、manifest.json
 *
 * 母版是抖店「原生搜索补闪烁」，断言只盯那几条硬口径：
 *   · 只做两件事：关键词涂底 + 命中行闪三下；**不改结果集、不造命中**；
 *   · 优先认「平台自己高亮的那一行」，认不到才按标题文本找，再不行取第一个可见行；
 *   · 一行都没有 ⇒ 明说，不闪、不报成功；
 *   · 涂色走 CSS Custom Highlight API，**一个字节的 DOM 都不许改**
 *     （内核对不上时只闪不涂，也不许谎报「已涂色」）。
 *
 * 做法：jsdom + 受控几何 + 自建 CSS.highlights / Highlight 替身。
 *
 * 用法：node scripts/自测-视频号搜索后高亮.js   （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const FLASH = read('src/content/wx-search-flash.js');
const FLAGS = read('src/content/flags.js');

const PAGE_URL = 'https://channels.weixin.qq.com/platform/live/commodity/onsale/index';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
function ok(name) { pass++; console.log('  ✓ ' + name); }
async function check(name, fn) {
  try { await fn(); ok(name); }
  catch (e) { console.log('  ✗ ' + name + '\n     ' + (e && e.message)); throw e; }
}

function geo(el, o) {
  ['clientHeight', 'scrollHeight', 'clientWidth', 'scrollWidth'].forEach((k) => {
    Object.defineProperty(el, k, { value: o[k] || 0, configurable: true });
  });
  if (o.scrollTop !== undefined) el.scrollTop = o.scrollTop;
  return el;
}

function rect(top, height, width) {
  const w = width || 800;
  return {
    top, bottom: top + height, height, left: 0, right: w, width: w,
    x: 0, y: top, toJSON() { return this; }
  };
}

/** CSS.highlights 替身：只实现本功能用到的 set / get / delete 与 size */
function fakeHighlights() {
  const store = new Map();
  return {
    store,
    set(k, v) { store.set(k, v); },
    get(k) { return store.get(k); },
    delete(k) { store.delete(k); }
  };
}

function makeDom(html, opts) {
  const o = opts || {};
  const dom = new JSDOM(html, { url: PAGE_URL, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  const doc = win.document;

  win.__watchers = [];
  win.__flags = {};
  win.__msgs = [];
  win.setStatus = (message, type, opts2) => {
    win.__msgs.push(Object.assign({ message, type }, opts2 || {}));
  };
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = (cb) => { win.__watchers.push(cb); };

  if (o.highlight !== false) {
    win.CSS = win.CSS || {};
    Object.defineProperty(win.CSS, 'highlights', { value: fakeHighlights(), configurable: true });
    win.Highlight = class Highlight {
      constructor() { this.ranges = []; }
      add(r) { this.ranges.push(r); }
      get size() { return this.ranges.length; }
    };
  }

  const list = doc.getElementById('list');
  if (list) list.style.overflowY = 'auto';

  win.Element.prototype.getBoundingClientRect = function () {
    if (this.id === 'list') return rect(94, 600, 1112);
    if (this.id === 'q') return rect(14, 30, 260);
    if (this.id === 'go') return rect(14, 30, 52);
    if (this.classList && this.classList.contains('table-row-wrap')) {
      const i = parseInt(this.getAttribute('data-i') || '0', 10);
      const st = list ? list.scrollTop : 0;
      return rect(94 + i * 137 - st, 137, 1112);
    }
    if (this.id === 'dyc-wx-flash-glow') return rect(0, 0);
    return rect(0, 0);
  };

  return { dom, win, doc, list };
}

function row(i, title, cls) {
  return '<div class="table-row-wrap ' + (cls || '') + '" data-i="' + i + '">'
    + '<div class="index-count-wrap"><span class="text-area">' + (i + 1) + '</span></div>'
    + '<div class="commodity-abstract">'
    + '<div class="textoverflow-popover-wrap">' + title + '</div>'
    + '<div class="commodity-interact-line">库存 12</div></div>'
    + '<div class="cell-item cell-prop-action"><span>¥399</span></div></div>';
}

function pageHtml(rows) {
  return '<!doctype html><body>'
    + '<div class="toolbar"><input id="q" placeholder="搜索商品名称 / ID">'
    + '<button id="go">搜索</button></div>'
    + '<div id="list">' + rows + '</div></body>';
}

function pressEnter(win, doc, word) {
  const q = doc.getElementById('q');
  q.value = word;
  q.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}

/* ============================================================
 * A. 触发与目标行
 * ============================================================ */
async function testFlash() {
  console.log('\nA. 触发与目标行');

  await check('回车后：命中行闪 + 三段式消息 + 关键词涂色', async () => {
    const { win, doc, list } = makeDom(pageHtml(
      row(0, 'AW 云朵绒羽绒服') + row(1, 'PM 直筒牛仔裤') + row(2, 'AW 针织开衫')));
    geo(list, { clientHeight: 600, scrollHeight: 3 * 137, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxSearchFlash: true };
    win.eval(FLASH);
    await sleep(40);

    pressEnter(win, doc, '牛仔裤');
    await sleep(220);

    const target = doc.querySelectorAll('.table-row-wrap')[1];
    assert.ok(target.querySelector('#dyc-wx-flash-glow'), '命中行应有呼吸灯');

    const hl = win.CSS.highlights.get('dyc-wx-kw');
    assert.ok(hl && hl.size >= 1, '关键词应被涂成高亮段（CSS Highlight）');

    const msg = win.__msgs[win.__msgs.length - 1];
    assert.equal(msg.source, '搜索高亮', '来源词必须是「搜索高亮」');
    assert.equal(msg.message, '“牛仔裤”');
    assert.ok(/已闪/.test(msg.count), '结果段应写明已闪，实际：' + msg.count);
    assert.ok(/涂色/.test(msg.count), '涂上了就该写涂色，实际：' + msg.count);
    win.close();
  });

  await check('平台自己高亮的那一行优先（两行都含关键词时也不抢）', async () => {
    const { win, doc, list } = makeDom(pageHtml(
      row(0, 'AW 羽绒服 短款') + row(1, 'AW 羽绒服 长款', 'is-highlight')));
    geo(list, { clientHeight: 600, scrollHeight: 2 * 137, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxSearchFlash: true };
    win.eval(FLASH);
    await sleep(40);

    pressEnter(win, doc, '羽绒服');
    await sleep(220);

    const rows = doc.querySelectorAll('.table-row-wrap');
    assert.ok(rows[1].querySelector('#dyc-wx-flash-glow'), '应认平台高亮的那一行（第 2 行）');
    assert.equal(rows[0].querySelector('#dyc-wx-flash-glow'), null, '不许抢先闪第一个文本命中');
    win.close();
  });

  await check('没有文本命中：取第一个可见行，不凭空造命中', async () => {
    const { win, doc, list } = makeDom(pageHtml(row(0, 'AW 羽绒服') + row(1, 'PM 牛仔裤')));
    geo(list, { clientHeight: 600, scrollHeight: 2 * 137, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxSearchFlash: true };
    win.eval(FLASH);
    await sleep(40);

    pressEnter(win, doc, '风衣');
    await sleep(1900);                 // 等超时兜底（POLL_MAX 1.6s）

    const rows = doc.querySelectorAll('.table-row-wrap');
    assert.ok(rows[0].querySelector('#dyc-wx-flash-glow'), '应闪第一个可见行（过滤式搜索里它就是结果）');
    const msg = win.__msgs[win.__msgs.length - 1];
    assert.equal(msg.source, '搜索高亮');
    assert.ok(!/涂色/.test(msg.count), '一个关键词都没涂上时不许写涂色');
    win.close();
  });

  await check('一行都没有：明说，不闪、不报成功', async () => {
    const { win, doc, list } = makeDom(pageHtml(''));
    geo(list, { clientHeight: 600, scrollHeight: 0, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxSearchFlash: true };
    win.eval(FLASH);
    await sleep(40);

    pressEnter(win, doc, '羽绒服');
    await sleep(1900);

    const msg = win.__msgs[win.__msgs.length - 1];
    assert.ok(msg, '至少要说明一句');
    assert.ok(/没读到商品行|没找到商品行/.test(msg.message), '实际：' + msg.message);
    assert.notEqual(msg.type, 'success', '没闪到就不许报成功');
    assert.equal(doc.querySelector('#dyc-wx-flash-glow'), null);
    win.close();
  });

  await check('点「搜索」按钮也触发（不依赖回车）', async () => {
    const { win, doc, list } = makeDom(pageHtml(row(0, 'AW 羽绒服') + row(1, 'PM 牛仔裤')));
    geo(list, { clientHeight: 600, scrollHeight: 2 * 137, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxSearchFlash: true };
    win.eval(FLASH);
    await sleep(40);

    const q = doc.getElementById('q');
    q.value = '羽绒';
    doc.getElementById('go').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    await sleep(320);

    assert.ok(doc.querySelectorAll('.table-row-wrap')[0].querySelector('#dyc-wx-flash-glow'),
      '点搜索按钮后应闪命中行');
    win.close();
  });
}

/* ============================================================
 * B. 不许做的事
 * ============================================================ */
async function testNoSideEffects() {
  console.log('\nB. 不许做的事');

  await check('一个字节的 DOM 都不改（涂色走 Highlight，不插 span）', async () => {
    const { win, doc, list } = makeDom(pageHtml(row(0, 'AW 云朵绒羽绒服 短款')));
    geo(list, { clientHeight: 600, scrollHeight: 137, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxSearchFlash: true };
    win.eval(FLASH);
    await sleep(40);

    const htmlBefore = list.innerHTML;
    const textBefore = list.textContent;

    pressEnter(win, doc, '羽绒服');
    await sleep(220);

    assert.equal(list.textContent, textBefore, '列表文字被改动了 —— 不许插标记节点');
    /* 呼吸灯是我们自己的节点、行上临时补的 relative 是挂载前提（抖店同做法、
       3 秒后还原，见下一条用例）；除这两样，结构必须一字不差。 */
    const strip = (root) => {
      const clone = root.cloneNode(true);
      clone.querySelectorAll('#dyc-wx-flash-glow').forEach((n) => n.remove());
      clone.querySelectorAll('[style]').forEach((n) => {
        if (/^position:\s*relative;?$/.test(n.getAttribute('style'))) n.removeAttribute('style');
      });
      return clone.innerHTML;
    };
    assert.equal(strip(list), htmlBefore, '除呼吸灯与临时 relative 外 DOM 结构必须原样');
    assert.equal(list.querySelectorAll('.kw, [class*="kw"]').length, 0, '不许往文本节点里插标记 span');
    win.close();
  });

  await check('内核对不上 Highlight：只闪不涂，也不谎报涂色', async () => {
    const { win, doc, list } = makeDom(pageHtml(row(0, 'AW 羽绒服')), { highlight: false });
    geo(list, { clientHeight: 600, scrollHeight: 137, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxSearchFlash: true };
    win.eval(FLASH);
    await sleep(40);

    pressEnter(win, doc, '羽绒服');
    await sleep(220);

    assert.ok(doc.querySelector('#dyc-wx-flash-glow'), '不支持涂色也要闪');
    const msg = win.__msgs[win.__msgs.length - 1];
    assert.ok(!/涂色/.test(msg.count), '不许写「已涂色」');
    assert.ok(/不支持/.test(msg.full || ''), '要说明内核不支持涂底，实际：' + msg.full);
    win.close();
  });

  await check('呼吸灯 3 秒后自己收掉，行样式还原', async () => {
    const { win, doc, list } = makeDom(pageHtml(row(0, 'AW 羽绒服')));
    geo(list, { clientHeight: 600, scrollHeight: 137, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxSearchFlash: true };
    win.eval(FLASH);
    await sleep(40);

    pressEnter(win, doc, '羽绒服');
    await sleep(200);
    const target = doc.querySelector('.table-row-wrap');
    assert.ok(target.querySelector('#dyc-wx-flash-glow'), '先要有呼吸灯');

    await sleep(3200);
    assert.equal(target.querySelector('#dyc-wx-flash-glow'), null, '3 秒后必须自己收掉，不许常亮');
    assert.equal(target.style.position, '', '临时补的 relative 要写回去');
    win.close();
  });

  await check('开关关：回车完全没反应（不闪、不发消息）', async () => {
    const { win, doc, list } = makeDom(pageHtml(row(0, 'AW 羽绒服')));
    geo(list, { clientHeight: 600, scrollHeight: 137, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxSearchFlash: false };
    win.eval(FLASH);
    await sleep(40);

    pressEnter(win, doc, '羽绒服');
    await sleep(300);

    assert.equal(doc.querySelector('#dyc-wx-flash-glow'), null, '关掉后不许闪');
    assert.equal(win.__msgs.length, 0, '关掉后不许发消息');

    win.__flags = { wxSearchFlash: true };
    win.__watchers.forEach((cb) => cb(win.__flags));
    await sleep(40);
    pressEnter(win, doc, '羽绒服');
    await sleep(220);
    assert.ok(doc.querySelector('#dyc-wx-flash-glow'), '打开后应恢复');
    win.close();
  });

  await check('开关元数据：wxSearchFlash 归 wxChannels、默认开、与 wxLocate 各自独立', () => {
    const at = FLAGS.indexOf("key: 'wxSearchFlash'");
    assert.ok(at > -1, '开关缺失：wxSearchFlash');
    const block = FLAGS.slice(at, at + 420);
    assert.ok(/group: 'wxChannels'/.test(block));
    assert.ok(/pages: \['wxChannelsPlatform'\]/.test(block));
    assert.ok(/default: true/.test(block));
    /* 两个功能各自一个开关：关一个不许连坐 */
    const flashBody = FLASH;
    assert.ok(/flags\.wxSearchFlash/.test(flashBody), '本脚本只认自己的开关');
    assert.ok(!/flags\.wxLocate/.test(flashBody), '搜索高亮不许被序号定位的开关连坐');
  });
}

(async function main() {
  console.log('视频号 · 搜索后高亮 自测');
  await testFlash();
  await testNoSideEffects();
  console.log('\n共 ' + pass + ' 条全部通过。');
})().catch((e) => {
  console.error('\n自测失败：' + (e && e.stack || e));
  process.exit(1);
});
