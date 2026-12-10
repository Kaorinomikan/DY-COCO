/**
 * 视频号「直播商品 · 在售」· wujie shadow 穿透（2026-12-10 建）
 * ============================================================
 * 真机教训（诊断报告 v26.12.10.2 · 构建号 r18）：
 *   这一页是 wujie 微前端，商品区整块在 <wujie-app> 的 shadowRoot 里
 *   （「页面元素约 6466 个，其中 shadow 内 5000 个」）。第一版三个脚本都用
 *   document.querySelectorAll 在顶层文档查，于是：
 *     · #dyb-wx-scroll 判「不可滚」自己藏了；
 *     · 序号定位「没找到搜索框」退到右上角 fixed 胶囊；
 *     · 搜索高亮拿不到行。
 * 所以这组断言只盯一件事：**行 / 搜索框 / 滚动容器都在 shadow 里时，四个功能照旧**。
 *
 * 用法：node scripts/自测-视频号shadow穿透.js   （退出码 0 = 全绿）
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
const FLASH = read('src/content/wx-search-flash.js');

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

function rowsHtml(n) {
  let rows = '';
  for (let i = 0; i < n; i++) {
    rows += '<div class="table-row-wrap" data-i="' + i + '">'
      + '<div class="cell-item cell-prop-index"><div class="index-count-wrap">'
      + '<input class="index-input" value="">'
      + '<span class="text-area">' + (i + 1) + '</span>'
      + '</div></div>'
      + '<div class="cell-item cell-prop-productinfo"><div class="commodity-abstract">'
      + '<div class="textoverflow-popover-wrap">AW 第 ' + (i + 1) + ' 款</div>'
      + '<div class="commodity-interact-line">商品ID 6b05</div></div></div>'
      + '<div class="cell-item cell-prop-action"><span class="price">¥399</span></div>'
      + '</div>';
  }
  return rows;
}

/**
 * 整块页面塞进 <wujie-app> 的 shadowRoot；顶层 document 只剩外壳 —— 真机就是这样。
 */
function makeShadowDom(n) {
  const dom = new JSDOM('<!doctype html><body><div id="app"><wujie-app id="wj"></wujie-app></div></body>',
    { url: PAGE_URL, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  const doc = win.document;
  const sr = doc.getElementById('wj').attachShadow({ mode: 'open' });
  sr.innerHTML = '<div class="finder-page LiveCommodityOnSale">'
    + '<ul id="side" class="menu-bar"><li>首页</li><li>直播商品</li></ul>'
    + '<div class="toolbar"><input id="q" placeholder="输入商品名称/商品ID搜索">'
    + '<button id="go">搜索</button></div>'
    + '<div id="list" class="table-body">' + rowsHtml(n) + '</div>'
    + '</div>';

  win.__flags = {};
  win.__msgs = [];
  win.setStatus = (message, type, opts) => {
    win.__msgs.push(Object.assign({ message, type }, opts || {}));
  };
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = () => {};

  const list = sr.getElementById('list');
  const side = sr.getElementById('side');
  list.style.overflowY = 'auto';
  side.style.overflowY = 'auto';

  win.Element.prototype.getBoundingClientRect = function () {
    if (this.id === 'list') return rect(LIST_TOP, 600);
    if (this.id === 'side') return rect(LIST_TOP, 657, 0, 132);
    if (this.id === 'q') return rect(LIST_TOP - 34, 30, 200, 260);
    if (this.classList && this.classList.contains('table-row-wrap')) {
      const i = parseInt(this.getAttribute('data-i') || '0', 10);
      const st = list ? list.scrollTop : 0;
      return rect(LIST_TOP + i * ROW_H - st, ROW_H);
    }
    if (this.id === 'dyc-wx-locate') return rect(LIST_TOP - 32, 28, 470, 300);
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
  console.log('视频号 · wujie shadow 穿透 自测');

  console.log('\nA. 滚动按钮（行与滚动容器都在 shadow 里）');

  await check('shadow 里的表格能滚：两枚显出来，点下滑滚的是 shadow 容器', async () => {
    const { win, doc, sr, list, side } = makeShadowDom(20);
    geo(list, { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    geo(side, { clientHeight: 657, scrollHeight: 1400, clientWidth: 132, scrollWidth: 132, scrollTop: 120 });
    flagsFor(win);
    win.eval(SCROLL);
    await sleep(60);

    const host = doc.getElementById('dyb-wx-scroll');
    assert.ok(host, '宿主节点没建出来（按钮会彻底消失）');
    assert.equal(host.style.display, 'flex', 'shadow 里能滚就必须露出按钮 —— 真机 bug 就是这里 none');
    assert.equal(host.parentNode, doc.body, '按钮宿主留在顶层 document：fixed 才跟视口对齐');

    host.querySelector('[data-dir="down"]').click();
    await sleep(430);
    assert.equal(list.scrollTop, 20 * ROW_H - 600, 'shadow 里的容器要滚到底');
    assert.equal(side.scrollTop, 120, 'shadow 里的左侧菜单同样不许被带着滚');

    host.querySelector('[data-dir="up"]').click();
    await sleep(430);
    assert.equal(list.scrollTop, 0, '上滑归零');
    assert.equal(side.scrollTop, 120);
    win.close();
  });

  await check('内部滚动条贴着视口右缘：按钮固定 20px，不压在条上', async () => {
    const { win, doc, sr, list } = makeShadowDom(20);
    const vw = win.innerWidth;
    /* 外壳宽 = 视口宽，内容宽少 15px（真机 app-body 1435 宽就贴在 1707 上） */
    geo(list, { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: vw - 15, scrollWidth: vw, scrollTop: 0 });
    win.Element.prototype.getBoundingClientRect = (function (old) {
      return function () {
        if (this.id === 'list') return rect(LIST_TOP, 600, 0, vw);
        if (this.id === 'side') return rect(LIST_TOP, 657, 0, 132);
        return old.call(this);
      };
    })(win.Element.prototype.getBoundingClientRect);
    flagsFor(win);
    win.eval(SCROLL);
    await sleep(60);

    const host = doc.getElementById('dyb-wx-scroll');
    assert.equal(host.style.display, 'flex');
    const right = parseFloat(host.style.right);
    assert.equal(right, 20, '距浏览器右缘固定 20px（抖店母版 CSS right:20px，不随页面滚动条变）');
    win.close();
  });

  console.log('\nB. 序号定位（搜索框在 shadow 里）');

  await check('控件插到 shadow 里搜索框右侧，样式也跟进去', async () => {
    const { win, doc, sr, list } = makeShadowDom(20);
    geo(list, { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    flagsFor(win);
    win.eval(SCROLL);
    await sleep(30);
    win.eval(LOCATE);
    await sleep(120);

    const box = sr.querySelector('#dyc-wx-locate');
    assert.ok(box, '控件必须落在 shadow 里、搜索框旁边');
    assert.equal(doc.querySelector('#dyc-wx-locate'), null, '不许再退到顶层右上角那套 fixed 兜底');
    assert.ok(!box.classList.contains('dyc-wx-locate-fixed'), '不该挂 fixed 兜底类');
    assert.ok(sr.querySelector('style#dyc-wx-locate-style'), 'document 的 <style> 进不了 shadow，样式必须注入 shadowRoot');
    assert.equal(doc.querySelector('style#dyc-wx-locate-style'), null, '不该往顶层 document 里塞一份没用的样式');
    win.close();
  });

  await check('序号定位：滚到该行 + 呼吸灯挂在 shadow 里的那一行', async () => {
    const { win, sr, list } = makeShadowDom(20);
    geo(list, { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    flagsFor(win);
    win.eval(SCROLL);
    await sleep(30);
    win.eval(LOCATE);
    await sleep(120);

    const box = sr.querySelector('#dyc-wx-locate');
    const inp = box.querySelector('#dyc-wx-locate-input');
    inp.value = '9';
    box.querySelector('#dyc-wx-locate-go').click();
    await sleep(600);

    assert.ok(list.scrollTop > 0, '应把列表滚起来');
    const glow = sr.querySelector('#dyc-wx-glow');
    assert.ok(glow, '呼吸灯要在 shadow 里出现');
    const row = glow.parentElement;
    assert.ok(row && row.classList.contains('table-row-wrap'), '呼吸灯必须挂在行里（行内 absolute）');
    assert.equal(row.getAttribute('data-i'), '8', '要落在第 9 行（data-i=8）');
    win.close();
  });

  console.log('\nC. 搜索后高亮（回车事件从 shadow 冒上来 + shadow 里插 <mark>）');

  await check('shadow 里回车：命中行闪 + 关键词用 <mark> 涂（Highlight 不跨 shadow）', async () => {
    const { win, doc, sr } = makeShadowDom(20);
    geo(sr.getElementById('list'),
      { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    flagsFor(win);
    win.eval(SCROLL);
    await sleep(30);
    win.eval(FLASH);
    await sleep(120);

    const q = sr.getElementById('q');
    q.value = 'AW 第 3 款';
    q.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    await sleep(500);

    const marks = sr.querySelectorAll('mark.dyc-wx-mark');
    assert.ok(marks.length >= 1, 'shadow 里必须看到 <mark> 涂色（::highlight 不跨 shadow 边界）');
    assert.equal(marks[0].textContent, 'AW 第 3 款', '涂的必须是关键词本身');
    assert.equal(doc.querySelectorAll('mark.dyc-wx-mark').length, 0, '顶层 document 不该被动过');
    assert.ok(sr.querySelector('#dyc-wx-flash-glow'), '命中行要有呼吸灯');
    win.close();
  });

  await check('<mark> 是临时的：闪完自己拆干净，行文本还原', async () => {
    const { win, sr } = makeShadowDom(6);
    geo(sr.getElementById('list'),
      { clientHeight: 600, scrollHeight: 6 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    flagsFor(win);
    win.eval(SCROLL);
    await sleep(30);
    win.eval(FLASH);
    await sleep(120);

    const q = sr.getElementById('q');
    q.value = 'AW 第 2 款';
    q.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, composed: true }));
    await sleep(600);
    assert.ok(sr.querySelectorAll('mark.dyc-wx-mark').length >= 1, '先要有涂色');

    await sleep(3400);
    assert.equal(sr.querySelectorAll('mark.dyc-wx-mark').length, 0, '3 秒后 <mark> 必须拆干净');
    assert.equal(sr.querySelectorAll('#dyc-wx-flash-glow').length, 0, '呼吸灯也要收掉');
    const txt = sr.querySelector('[data-i="1"] .textoverflow-popover-wrap').textContent;
    assert.equal(txt, 'AW 第 2 款', '拆完要还原成原文，不许留碎文本节点');
    win.close();
  });

  console.log('\nD. 外观与落点（2026-12-10 用户令：样子/动效/右侧留白都照抖店）');

  await check('细线环平时不显示，指上去才显形绕圈；按钮过渡与抖店同款', async () => {
    const { win, doc, list } = makeShadowDom(20);
    geo(list, { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    flagsFor(win);
    win.eval(SCROLL);
    await sleep(80);

    const css = doc.getElementById('dyc-wx-scroll-style').textContent;
    assert.ok(/\.dyc-wx-ring\{\s*opacity:\s*0/.test(css),
      '环必须有「平时 opacity:0」的基础规则 —— 漏了它环会一直挂在那儿不动（用户报「样子和动效都不一样」）');
    assert.ok(/\.dyc-wx-sb:hover \.dyc-wx-ring\{[^}]*animation:\s*dyc-wx-ring 2\.6s linear infinite/.test(css),
      '指上去才绕圈，且 2.6s 一圈（抖店节奏）');
    assert.ok(/@keyframes dyc-wx-ring/.test(css), '变速绕圈关键帧要在');
    assert.ok(/animation-play-state:\s*paused/.test(css), '滚动进行中冻住环（抖店 2026-10-21 方案二）');

    const btn = doc.querySelector('.dyc-wx-sb');
    assert.equal(btn.style.width, '52.8px', '直径 52.8（抖店 66×0.8）');
    assert.equal(btn.style.borderRadius, '50%');
    assert.equal(btn.style.background, 'rgb(255, 255, 255)', '白底');
    assert.equal(btn.style.boxShadow, '0 2px 8px rgba(0,0,0,.18)', '投影与抖店一致');
    assert.ok(/visibility \.2s/.test(btn.style.transition), '过渡要含 visibility .2s（抖店原样）');
    assert.ok(btn.querySelector('svg').getAttribute('width') === '48', 'SVG 48 显示 / 44 画布');
    win.close();
  });

  await check('悬停黑色气泡：平时不显示、指上去显形；不许有任何内联 opacity 压住它', async () => {
    const { win, doc } = makeShadowDom(20);
    flagsFor(win);
    win.eval(SCROLL);
    await sleep(60);

    const css = doc.getElementById('dyc-wx-scroll-style').textContent;
    assert.ok(/\.dyc-wx-tip\{[^}]*opacity:\s*0/.test(css), '气泡默认隐藏要写在样式表里');
    assert.ok(/\.dyc-wx-sb:hover \.dyc-wx-tip\{ opacity: 1; \}/.test(css), '悬停显形规则要在');
    assert.ok(/rgba\(20,20,20,\.92\)/.test(css), '黑底 rgba(20,20,20,.92)（抖店 .dyc-tip 同款）');
    assert.ok(/font-size: 12\.5px/.test(css) && /border-radius: 6px/.test(css), '字号/圆角照抖店');
    assert.ok(/\[data-dir="down"\] \.dyc-wx-tip\{ bottom: auto; top: calc\(100% \+ 10px\); \}/.test(css),
      '下面那枚气泡朝下（抖店 2026-10-13 定）');

    const tips = [...doc.querySelectorAll('.dyc-wx-tip')];
    assert.equal(tips.length, 2, '两枚钮各带一个气泡');
    assert.equal(tips[0].textContent, '上滑到顶');
    assert.equal(tips[1].textContent, '下滑到底');
    /* 关键回归点：内联样式优先级高于样式表，一旦内联写了 opacity，hover 就永远显不出来 */
    tips.forEach((t) => assert.equal(t.style.opacity, '', '气泡不许内联 opacity（会让 hover 失效）'));
    win.close();
  });

  await check('右侧留白：固定 20px（抖店母版 right:20px），任何环境下都不贴死最右缘', async () => {
    const { win, doc, list, side } = makeShadowDom(20);
    /* 这一页整页高度 = 视口，拿不到窗口滚动条，也没有内部条带（overlay 滚动条） */
    geo(list, { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: 800, scrollWidth: 800, scrollTop: 0 });
    geo(side, { clientHeight: 657, scrollHeight: 1400, clientWidth: 132, scrollWidth: 132, scrollTop: 0 });
    flagsFor(win);
    win.eval(SCROLL);
    await sleep(80);

    const host = doc.getElementById('dyb-wx-scroll');
    assert.equal(host.style.display, 'flex');
    const right = parseFloat(host.style.right);
    assert.equal(right, 20, '量不到滚动条也固定 20px，不贴死最右缘（实际 ' + host.style.right + '）');
    win.close();
  });

  console.log('\n共 ' + pass + ' 条全部通过。');
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

