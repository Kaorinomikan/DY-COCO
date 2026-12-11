/**
 * 视频号 · 商品名完整显示 自测（2026-12-11 建）
 * ============================================================
 * 作用页：/platform/live/commodity/onsale（在售）与 /platform/live/liveBuild（中控台）
 * 结构依据：2026-12-11 诊断报告 —— 行 .table-row-wrap，名字是
 *   .textoverflow-popover-wrap.title（单行 nowrap + ellipsis 截断）。
 *
 * 这组断言只盯用户看得见的结果：
 *   A. 名字被解开（不再单行省略号），名字以外的文本一个字节都不动
 *   B. 折成两行以上才加留白，单行保持平台原样
 *   C. 关开关按备份还原，标记清干净
 *   D. 中控台 liveBuild 生效、别的页面不生效
 *   E. 幂等：平台重渲染后再补涂，备份不被覆盖
 *
 * 用法：node scripts/自测-视频号商品名折行.js   （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const SRC = fs.readFileSync(path.join(ROOT, 'src/content/wx-onsale-name-wrap.js'), 'utf8');

const PAGE_URL = 'https://channels.weixin.qq.com/platform/live/commodity/onsale/index';
const LIVE_URL = 'https://channels.weixin.qq.com/platform/live/liveBuild';
const OTHER_URL = 'https://channels.weixin.qq.com/platform/live/commodity/offline/index';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n     ' + (e && e.message)); throw e; }
}

// 平台的截断写法：单行 + 省略号 + 固定 20px 高
const CLIP_STYLE = 'white-space:nowrap;text-overflow:ellipsis;overflow:hidden;height:20px;';

function rowHtml(o) {
  return '<div class="table-row-wrap">'
    + '<div class="cell-item cell-prop-index"><div class="index-count-wrap">'
    + '<span class="text-area">' + (o.idx || 1) + '</span></div></div>'
    + '<div class="cell-item cell-prop-productinfo"><div class="commodity-info-wrap">'
    + '<div class="commodity-info-core-wrap"><div class="commodity-abstract">'
    + (o.rawName
      ? '<div class="some-renamed-box">' + o.rawName + '</div>'
      : '<div class="textoverflow-popover-wrap title" style="' + CLIP_STYLE + '">' + o.name + '</div>')
    + '<div class="commodity-meta-line">' + (o.meta || '商品ID：10001816614795 · 库存 128') + '</div>'
    + '<div class="commodity-interact-line">讲解 · 更多</div>'
    + '</div></div></div></div>'
    + '<div class="cell-item cell-prop-action"><span class="price">¥399</span></div>'
    + '</div>';
}

function makePage(opts) {
  const o = opts || {};
  const dom = new JSDOM('<!doctype html><body><div id="app"><wujie-app id="wj"></wujie-app></div></body>',
    { url: o.url || PAGE_URL, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  const doc = win.document;
  const sr = doc.getElementById('wj').attachShadow({ mode: 'open' });

  const rows = (o.rows || [
    { idx: 1, name: 'AW 云朵绒立领羽绒服 短款 显瘦 三色可选 A2311' },
    { idx: 2, name: 'PM 直筒加绒牛仔裤 高腰 九分 NE1C1142W-35-38' },
    { idx: 3, name: 'PM 羊羔毛外套 短款 焦糖 均码' }
  ]).map(rowHtml).join('');

  // 行外也放一枚同款省略号文本：侧边菜单里的长标题，绝不能被当成商品名
  sr.innerHTML = '<div class="finder-page"><div class="side-menu">'
    + '<div class="textoverflow-popover-wrap" style="' + CLIP_STYLE + '">直播间名称很长很长很长很长</div>'
    + '</div><div class="table-body">' + rows + '</div></div>';

  win.__flags = { wxOnsaleNameWrap: o.on !== false };
  win.__toasts = [];
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = (cb) => { win.__watchFlags = cb; };
  win.toast = (text, type, opt) => win.__toasts.push({ text, type, opt });

  return { dom, win, doc, sr };
}

async function boot(opts) {
  const page = makePage(opts);
  page.win.eval(SRC);
  await sleep(60);
  return page;
}

const names = (sr) => Array.from(sr.querySelectorAll('.textoverflow-popover-wrap.title'));

/* ============================================================ */
async function main() {
  console.log('视频号 · 商品名完整显示 自测');

  console.log('\nA. 名字解开 / 别的不动');

  await check('3 行商品名都解开：不再单行省略号、高度交给内容', async () => {
    const { win, sr } = await boot({});
    const list = names(sr);
    assert.equal(list.length, 3);
    list.forEach((el, i) => {
      assert.equal(el.style.whiteSpace, 'normal', '第 ' + (i + 1) + ' 行要解除 nowrap');
      assert.equal(el.style.textOverflow, 'clip', '要去掉省略号');
      assert.equal(el.style.height, 'auto', '高度要交给内容');
      assert.equal(el.getAttribute('data-dyc-wxname'), '1', '要打上处理标记');
      assert.ok(el.textContent.length > 10, '文本本身不许被删');
    });
    win.close();
  });

  await check('ID/库存行、讲解行原样不动（没写 style、没打标记）', async () => {
    const { win, sr } = await boot({});
    sr.querySelectorAll('.commodity-meta-line, .commodity-interact-line').forEach((el) => {
      assert.equal(el.getAttribute('style'), null, '别的行不许被改样式');
      assert.equal(el.hasAttribute('data-dyc-wxname'), false);
    });
    win.close();
  });

  await check('行外的同款省略号文本（侧边菜单）一律不碰', async () => {
    const { win, sr } = await boot({});
    const menu = sr.querySelector('.side-menu .textoverflow-popover-wrap');
    assert.equal(menu.hasAttribute('data-dyc-wxname'), false, '菜单不许打标记');
    assert.match(menu.getAttribute('style') || '', /nowrap/, '菜单样式保持原样');
    win.close();
  });

  console.log('\nB. 留白只在真的折行时才加');

  await check('单行名字不加留白（保持平台原样）', async () => {
    const { win, sr } = await boot({});
    names(sr).forEach((el) => {
      assert.equal(el.style.lineHeight, '', '单行不许加行距');
      assert.equal(el.style.paddingBottom, '', '单行不许加底部留白');
    });
    win.close();
  });

  await check('折成两行以上才加行距、balance、底部留白', async () => {
    const { win, sr } = await boot({});
    const el = names(sr)[0];
    // jsdom 不排版：把 scrollHeight 造成两行的高度，模拟真机折行
    Object.defineProperty(el, 'scrollHeight', { value: 40, configurable: true });
    // 触发一次补涂（类名失效那条不走，这里用 childList 变动拉起）
    sr.querySelector('.table-body').appendChild(win.document.createElement('div'));
    await sleep(400);
    assert.equal(el.style.lineHeight, '1.55', '两行要有行距');
    assert.equal(el.style.paddingBottom, '2px', '与 ID 行留缝');
    win.close();
  });

  console.log('\nC. 开关门控与还原');

  await check('默认关（flags 里 false）→ 一个名字都不动', async () => {
    const { win, sr } = await boot({ on: false });
    names(sr).forEach((el) => assert.equal(el.hasAttribute('data-dyc-wxname'), false));
    win.close();
  });

  await check('关掉开关 → 样式按备份还原、标记清干净，并报「已关闭」', async () => {
    const { win, sr } = await boot({});
    const el = names(sr)[1];
    assert.equal(el.style.whiteSpace, 'normal');

    win.__watchFlags({ wxOnsaleNameWrap: false });
    await sleep(80);

    assert.equal(el.style.whiteSpace, 'nowrap', '要还原成平台的 nowrap');
    assert.equal(el.style.textOverflow, 'ellipsis', '要还原省略号');
    assert.equal(el.style.height, '20px', '要还原固定高');
    assert.equal(el.hasAttribute('data-dyc-wxname'), false, '标记要清掉');
    assert.equal(el.hasAttribute('data-dyc-wxname-orig'), false, '备份要清掉');
    const t = win.__toasts[win.__toasts.length - 1] || {};
    assert.equal(t.text, '已关闭');
    assert.equal(t.opt.source, '商品全名');
    win.close();
  });

  await check('打开开关 → 名字重新折行', async () => {
    const { win, sr } = await boot({ on: false });
    win.__flags = { wxOnsaleNameWrap: true };
    win.__watchFlags({ wxOnsaleNameWrap: true });
    await sleep(80);
    names(sr).forEach((el) => assert.equal(el.style.whiteSpace, 'normal', '打开后要折行'));
    win.close();
  });

  await check('离开作用页（切到别的视频号页）按备份还原、标记清干净', async () => {
    const { win, sr } = await boot({});
    const el = names(sr)[1];
    assert.equal(el.style.whiteSpace, 'normal');

    win.history.replaceState({}, '', OTHER_URL);
    await sleep(2200);   // 2 秒心跳

    assert.equal(el.style.whiteSpace, 'nowrap', '要还原成平台的 nowrap');
    assert.equal(el.style.textOverflow, 'ellipsis', '要还原省略号');
    assert.equal(el.style.height, '20px', '要还原固定高');
    assert.equal(el.hasAttribute('data-dyc-wxname'), false, '标记要清掉');
    assert.equal(el.hasAttribute('data-dyc-wxname-orig'), false, '备份要清掉');
    win.close();
  });

  console.log('\nD. 页面判定');

  await check('中控台 liveBuild 生效', async () => {
    const { win, sr } = await boot({ url: LIVE_URL });
    assert.equal(win.dycWxOnsaleNameDiag().page, true);
    assert.equal(win.dycWxOnsaleNameDiag().marked, 3, '中控台 3 行都要处理');
    names(sr).forEach((el) => assert.equal(el.style.whiteSpace, 'normal'));
    win.close();
  });

  await check('别的视频号页（下架商品）不生效', async () => {
    const { win, sr } = await boot({ url: OTHER_URL });
    assert.equal(win.dycWxOnsaleNameDiag().page, false);
    assert.equal(sr.querySelectorAll('[data-dyc-wxname]').length, 0);
    win.close();
  });

  console.log('\nE. 兜底与幂等');

  await check('类名失效时按行为特征认出被截断的名字', async () => {
    const { win, sr } = await boot({ rows: [
      { idx: 1, rawName: 'AW 加厚打底衫 半高领 黑色 A2321 赠腰带' }
    ] });
    const box = sr.querySelector('.some-renamed-box');
    Object.defineProperty(box, 'clientWidth', { value: 100, configurable: true });
    Object.defineProperty(box, 'clientHeight', { value: 20, configurable: true });
    Object.defineProperty(box, 'scrollWidth', { value: 320, configurable: true });

    sr.querySelector('.table-body').appendChild(win.document.createElement('div'));
    await sleep(400);
    assert.equal(box.style.whiteSpace, 'normal', '特征兜底要认出它是被截断的名字');
    assert.equal(box.getAttribute('data-dyc-wxname'), '1');
    win.close();
  });

  await check('补涂幂等：备份不被自己写的值覆盖', async () => {
    const { win, sr } = await boot({});
    const el = names(sr)[0];
    const before = el.getAttribute('data-dyc-wxname-orig');
    assert.match(before, /nowrap/, '备份里存的应是平台原值');

    sr.querySelector('.table-body').appendChild(win.document.createElement('div'));
    await sleep(400);

    assert.equal(el.getAttribute('data-dyc-wxname-orig'), before, '第二次补涂不许重写备份');
    assert.equal(el.style.whiteSpace, 'normal');
    win.close();
  });

  console.log('\n全绿：' + pass + ' 条断言通过');
  process.exit(0);
}

main().catch((e) => {
  console.error('\n自测失败：' + (e && e.message));
  process.exit(1);
});
