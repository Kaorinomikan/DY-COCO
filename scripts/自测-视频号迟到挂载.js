/**
 * 视频号「直播商品 · 在售」· 迟到挂载与兜底自救（2026-12-10 建）
 * ============================================================
 * 真机两轮都没生效，最后在现场量清楚了才明白不是「够不着 shadow」：
 *   在页面里直接探到 <wujie-app>.shadowRoot 有 8483 个节点、120 行
 *   div.table-row-wrap、div.app-body 也在里面 —— 深查是通的。
 * 真正卡住的是两件事：
 *   ① 序号定位在页面还没挂出搜索框时就先跑了，旧版先兜底挂到右上角，然后
 *      **再也不回头**（旧版 placedFixed 一旦为真就跳过整段自愈）。
 *      2026-12-10 用户报「一刷新就出现在屏幕上」＝这个兜底位露馅，
 *      已按内嵌口径改掉：**锚点没来就一个节点都不挂**，只等心跳重试；
 *   ② 两枚滚动钮的扫描只要抛一次错就停在 display:none，且心跳挂在 bind 里，
 *      bind 不走到就没人再补扫。
 * 这组断言只盯：**锚点/表格迟到时，能不能自己回来**。
 *
 * 用法：node scripts/自测-视频号迟到挂载.js   （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SCROLL = read('src/content/wx-scroll.js');
const LOCATE = read('src/content/wx-locate.js');

const PAGE_URL = 'https://channels.weixin.qq.com/platform/live/commodity/onsale/index';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
function ok(name) { pass++; console.log('  ✓ ' + name); }
async function check(name, fn) {
  try { await fn(); ok(name); }
  catch (e) { console.log('  ✗ ' + name + '\n     ' + (e && e.message)); throw e; }
}

const ROW_H = 137;
const LIST_TOP = 94;
const LIST_LEFT = 272;     // 真机 app-body 的左缘（左侧菜单 272 宽）

function geo(el, o) {
  ['clientHeight', 'scrollHeight', 'clientWidth', 'scrollWidth'].forEach((k) => {
    Object.defineProperty(el, k, { value: o[k] || 0, configurable: true });
  });
  if (o.scrollTop !== undefined) el.scrollTop = o.scrollTop;
  return el;
}

function rect(top, height, left, width) {
  const t = top, h = height, l = left || 0, w = width || 800;
  return {
    top: t, bottom: t + h, height: h, left: l, right: l + w, width: w,
    x: l, y: t, toJSON() { return this; }
  };
}

/** 页面骨架：左侧菜单 + 工具栏 + 列表，全在 wujie-app 的 shadowRoot 里 */
function makePage(opts) {
  const o = opts || {};
  const dom = new JSDOM('<!doctype html><body><div id="app"><wujie-app id="wj"></wujie-app></div></body>',
    { url: PAGE_URL, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  const doc = win.document;
  const sr = doc.getElementById('wj').attachShadow({ mode: 'open' });

  let rows = '';
  for (let i = 0; i < (o.rows || 20); i++) {
    const cls = o.rowClass || 'table-row-wrap';
    rows += '<div class="' + cls + '" data-i="' + i + '">'
      + '<div class="cell-item cell-prop-index"><div class="index-count-wrap">'
      + '<span class="text-area">' + (i + 1) + '</span></div></div>'
      + '<div class="textoverflow-popover-wrap">AW 第 ' + (i + 1) + ' 款</div>'
      + '</div>';
  }

  sr.innerHTML = '<div class="finder-page LiveCommodityOnSale">'
    + '<ul id="side" class="menu-bar"><li>首页</li><li>直播商品</li></ul>'
    + '<div class="toolbar">' + (o.withSearch === false ? '' : '<input id="q" placeholder="输入商品名称/商品ID搜索">') + '</div>'
    + '<div id="list" class="table-body">' + rows + '</div>'
    + '</div>';

  win.__flags = {};
  win.setStatus = () => {};
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = () => {};

  const list = sr.getElementById('list');
  const side = sr.getElementById('side');
  list.style.overflowY = 'auto';
  side.style.overflowY = 'auto';

  win.Element.prototype.getBoundingClientRect = function () {
    if (this.id === 'list') return rect(LIST_TOP, 600, LIST_LEFT, 1112);
    if (this.id === 'side') return rect(LIST_TOP, 657, 0, 272);
    if (this.id === 'q') return rect(LIST_TOP - 34, 30, 700, 260);
    if (this.classList && /table-row-wrap/.test(this.className)) {
      const i = parseInt(this.getAttribute('data-i') || '0', 10);
      return rect(LIST_TOP + i * ROW_H - list.scrollTop, ROW_H, LIST_LEFT, 1112);
    }
    if (this.id === 'dyc-wx-locate') return rect(LIST_TOP - 32, 28, 970, 300);
    return rect(0, 0, 0, 0);
  };

  return { dom, win, doc, sr, list, side };
}

function flagsFor(win, extra) {
  win.__flags = Object.assign({
    wxScrollBtns: true, wxBackToTop: true, wxBackToBottom: true,
    wxLocate: true, wxSearchFlash: true
  }, extra || {});
}

/* ============================================================ */
async function main() {
  console.log('视频号 · 迟到挂载与兜底自救 自测');

  console.log('\nA. 序号定位（搜索框比我们晚到）');

  await check('搜索框还没到：一个节点都不提前挂；框挂上来后 4 拍内内嵌到框右侧', async () => {
    const { win, doc, sr, list } = makePage({ withSearch: false });
    geo(list, { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    flagsFor(win);
    win.eval(SCROLL);
    await sleep(30);
    win.eval(LOCATE);
    await sleep(120);

    /* 刷新那一刻锚点还没渲染：不许有任何控件冒到屏幕上（用户报的就是这个闪一下） */
    assert.equal(doc.querySelector('#dyc-wx-locate'), null, '搜索框还没到，顶层 document 里不许有控件');
    assert.equal(sr.querySelector('#dyc-wx-locate'), null, '搜索框还没到，shadow 里也不许有控件');
    const d0 = win.dycWxLocateDiag();
    assert.equal(d0.mounted, false, '自查要如实报「还没挂」');
    assert.equal(d0.anchor, null, '锚点认不到就报 null');

    /* 平台这时候才把工具栏渲染出来 —— 真机就是这个时序 */
    sr.querySelector('.toolbar').innerHTML = '<input id="q" placeholder="输入商品名称/商品ID搜索">';
    await sleep(4600);          // 心跳 1s × 4 拍

    const box = sr.querySelector('#dyc-wx-locate');
    assert.ok(box, '搜索框出现后控件必须内嵌进 shadow（旧版就卡在右上角不回来）');
    assert.equal(doc.querySelector('#dyc-wx-locate'), null, '顶层 document 里不该再留一份');
    assert.ok(!box.classList.contains('dyc-wx-locate-fixed'), '不该还有固定兜底态这个类');
    assert.equal(win.dycWxLocateDiag().anchor, 'placeholder', '这一拍要认出框来');
    win.close();
  });

  console.log('\nB. 滚动按钮（行选择器失配时的兜底链）');

  await check('行一个都认不到，但右侧有可滚容器：钮照常显出来，滚的是它', async () => {
    const { win, doc, list, side } = makePage({ rowClass: 'commodity-card' });   // 平台改版：行类名变了
    geo(list, { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    geo(side, { clientHeight: 657, scrollHeight: 1400, clientWidth: 272, scrollWidth: 272, scrollTop: 120 });
    flagsFor(win);
    win.eval(SCROLL);
    await sleep(80);

    const host = doc.getElementById('dyb-wx-scroll');
    assert.ok(host, '宿主节点要在');
    assert.equal(host.style.display, 'flex', '认不到行也必须靠兜底链把钮露出来 —— 真机 bug 就是这里 none');

    host.querySelector('[data-dir="down"]').click();
    await sleep(430);
    assert.equal(list.scrollTop, 20 * ROW_H - 600, '兜底链要能滚到内容底');
    assert.equal(side.scrollTop, 120, '左侧菜单在链外，不许被带着滚');

    host.querySelector('[data-dir="up"]').click();
    await sleep(430);
    assert.equal(list.scrollTop, 0, '上滑归零');
    assert.equal(side.scrollTop, 120);
    win.close();
  });

  console.log('\nC. 自查出口（诊断报告靠它说清原因）');

  await check('两份自查都能报出「深查看到几棵树/几行」「锚点认没认到」', async () => {
    const { win, list } = makePage({});
    geo(list, { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    flagsFor(win);
    win.eval(SCROLL);
    await sleep(30);
    win.eval(LOCATE);
    await sleep(150);

    const s = win.dycWxScrollDiag();
    assert.ok(s && typeof s === 'object', 'dycWxScrollDiag 必须存在');
    assert.ok(s.roots >= 2, '深查树至少 document + wujie shadow（实际 ' + s.roots + '）');
    assert.equal(s.rows, 20, '行数要如实报出来');
    assert.ok(Array.isArray(s.chain) && s.chain.length >= 1, '链上要有容器');
    assert.equal(s.host, 'flex', '钮的显隐状态要如实报');
    assert.equal(typeof s.err, 'string');

    const l = win.dycWxLocateDiag();
    assert.ok(l && typeof l === 'object', 'dycWxLocateDiag 必须存在');
    assert.equal(l.mounted, true);
    assert.equal(l.anchor, 'placeholder', '搜索框要靠 placeholder 认到');
    assert.equal(l.fixed, undefined, '已无右上角兜底位，自查不该再报这个字段');
    win.close();
  });

  console.log('\n全绿：' + pass + ' 条断言通过');
  process.exit(0);
}

main().catch((e) => {
  console.error('\n自测失败：' + (e && e.message));
  process.exit(1);
});
