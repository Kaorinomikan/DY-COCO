/**
 * 视频号「直播商品 · 在售」· 滚动钮与序号定位（2026-12-10 建）
 * ============================================================
 * 被测文件：src/content/wx-scroll.js、src/content/wx-locate.js、
 *           src/content/flags.js（五个新开关）、manifest.json（注入顺序）
 *
 * 母版是抖店（2026-12-10 用户令「从抖店学过来吧，其他平台做的不好」），
 *   所以断言盯着抖店那几条硬口径，而不是小红书版的做法：
 *   · 滚动走「页面滚动链」：表格容器 + 含它的可滚祖先一起动，
 *     **链外容器（左侧菜单）一格都不许动**；
 *   · 两枚常显、几何全部内联（样式表挂了也不许退回浏览器默认排布）；
 *   · 序号只认序号框的值，读不到就明说，绝不按位次猜；
 *   · 定位只滚 + 闪，不改排序、不点商品。
 *
 * 做法：jsdom + 受控几何（scrollHeight/clientHeight 恒为 0，必须显式给值）+
 *   受控 getBoundingClientRect（让「同一行判定」与「居中滚动」可算）。
 *
 * 用法：node scripts/自测-视频号滚钮与序号定位.js   （退出码 0 = 全绿）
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
const OMNI = read('src/content/wx-omni-search.js');
const DIAG = read('src/content/diag.js');
const FLAGS = read('src/content/flags.js');
const MANIFEST = JSON.parse(read('manifest.json'));

const PAGE_URL = 'https://channels.weixin.qq.com/platform/live/commodity/onsale/index';
const BUILD_URL = 'https://channels.weixin.qq.com/platform/live/liveBuild';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
function ok(name) { pass++; console.log('  ✓ ' + name); }
async function check(name, fn) {
  try { await fn(); ok(name); }
  catch (e) { console.log('  ✗ ' + name + '\n     ' + (e && e.message)); throw e; }
}

/** 给元素设受控几何（jsdom 里这些属性恒为 0） */
function geo(el, o) {
  ['clientHeight', 'scrollHeight', 'clientWidth', 'scrollWidth'].forEach((k) => {
    Object.defineProperty(el, k, { value: o[k] || 0, configurable: true });
  });
  if (o.scrollTop !== undefined) el.scrollTop = o.scrollTop;
  return el;
}

/** 受控矩形：让「同一行」「行在容器里的位置」可算 */
function rect(top, height, left, width) {
  const t = top, h = height, l = left || 0, w = width || 800;
  return {
    top: t, bottom: t + h, height: h, left: l, right: l + w, width: w,
    x: l, y: t, toJSON() { return this; }
  };
}

const ROW_H = 137;
const LIST_TOP = 94;          // 表头 34 + 工具栏 46 + 页顶 14

function makeDom(html, opts) {
  const o = opts || {};
  const dom = new JSDOM(html, { url: o.url || PAGE_URL, pretendToBeVisual: true, runScripts: 'outside-only' });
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

  /* 受控矩形：行随 list.scrollTop 走，保证 reveal 算得出真实偏移 */
  const list = doc.getElementById('list');
  const side = doc.getElementById('side');
  /* jsdom 不算布局：overflow 要显式给，否则 canScroll 判不出「可滚容器」 */
  if (list) list.style.overflowY = 'auto';
  if (side) side.style.overflowY = 'auto';

  win.Element.prototype.getBoundingClientRect = function () {
    if (this.id === 'list') return rect(LIST_TOP, 600);
    if (this.id === 'side') return rect(LIST_TOP, 657, 0, 132);
    if (this.id === 'q') return rect(LIST_TOP - 34, 30, 200, 260);
    if (this.classList && this.classList.contains('table-row-wrap')) {
      const i = parseInt(this.getAttribute('data-i') || '0', 10);
      const st = list ? list.scrollTop : 0;
      return rect(LIST_TOP + i * ROW_H - st, ROW_H);
    }
    if (this.id === 'dyc-wx-locate') {
      if (o.url === BUILD_URL) return rect(30, 28, 220, 1300);
      return rect(LIST_TOP - 32, 28, 470, 260);
    }
    if (this.classList && this.classList.contains('lc-basic-info__btn--danger')) {
      return rect(30, 32, 96, 1500);
    }
    return rect(0, 0);
  };

  return { dom, win, doc, list, side };
}

/** 67 行表格 + 左侧菜单（链外容器） */
function tableHtml(n) {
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
  return '<!doctype html><body>'
    + '<ul id="side" class="menu-bar"><li>首页</li><li>直播管理</li><li>直播商品</li></ul>'
    + '<div class="page">'
    + '<div class="toolbar"><input id="q" placeholder="搜索商品名称 / ID">'
    + '<button id="go">搜索</button></div>'
    + '<div id="list" class="table-body">' + rows + '</div>'
    + '</div></body>';
}

/* ============================================================
 * A. 滚动按钮
 * ============================================================ */
async function testScroll() {
  console.log('\nA. 滚动按钮');

  await check('没有表格行 / 页面不可滚：宿主隐藏，不出空壳按钮', async () => {
    const { win, doc } = makeDom('<!doctype html><body><div class="empty"></div></body>');
    win.__flags = { wxScrollBtns: true, wxBackToTop: true, wxBackToBottom: true };
    win.eval(SCROLL);
    await sleep(40);
    const host = doc.getElementById('dyb-wx-scroll');
    assert.ok(host, '宿主节点没建出来');
    assert.equal(host.style.display, 'none', '不可滚时不该露出按钮');
    win.close();
  });

  await check('表格能滚：两枚常显，点下滑到底滚到 max', async () => {
    const { win, doc, list } = makeDom(tableHtml(67));
    geo(list, { clientHeight: 600, scrollHeight: 67 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxScrollBtns: true, wxBackToTop: true, wxBackToBottom: true };
    win.eval(SCROLL);
    await sleep(40);

    const host = doc.getElementById('dyb-wx-scroll');
    const up = host.querySelector('[data-dir="up"]');
    const down = host.querySelector('[data-dir="down"]');
    assert.equal(up.style.display, 'flex', '在顶部也要显示上滑钮');
    assert.equal(down.style.display, 'flex', '在顶部也要显示下滑钮');

    down.click();
    await sleep(430);
    assert.equal(list.scrollTop, 67 * ROW_H - 600, '应滚到 scrollHeight - clientHeight');

    up.click();
    await sleep(430);
    assert.equal(list.scrollTop, 0, '上滑应归零');
    win.close();
  });

  await check('几何全内联：样式表挂了也不许退回浏览器默认排布', async () => {
    const { win, doc, list } = makeDom(tableHtml(67));
    geo(list, { clientHeight: 600, scrollHeight: 67 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 120 });
    win.__flags = { wxScrollBtns: true, wxBackToTop: true, wxBackToBottom: true };
    win.eval(SCROLL);
    await sleep(40);

    const host = doc.getElementById('dyb-wx-scroll');
    assert.equal(host.style.position, 'fixed', '宿主必须内联 fixed');
    assert.equal(host.style.display, 'flex');
    assert.equal(host.style.flexDirection, 'column', '两枚必须纵排');
    assert.ok(/px$/.test(host.style.right), 'right 必须落成像素值');
    assert.equal(host.style.bottom, '56px', '下面那枚距底 56（抖店口径）');
    assert.ok(!host.shadowRoot, '不该用 shadow：普通 DOM 才能被开发者工具直接选中');

    const up = host.querySelector('[data-dir="up"]');
    const down = host.querySelector('[data-dir="down"]');
    assert.equal(up.style.width, '52.8px', '直径对齐抖店 52.8');
    assert.equal(up.style.height, '52.8px');
    assert.equal(up.style.height, down.style.height, '两枚尺寸必须一致');
    assert.equal(up.style.flex, '0 0 52.8px', '要防 flex 压缩，否则两枚会被挤成不同高度');
    assert.equal(up.style.opacity, '0.55', '常态半透明对齐抖店');
    assert.ok(/0 2px 8px/.test(up.style.boxShadow), '要有抖店同款阴影');
    win.close();
  });

  await check('链外容器（左侧菜单）一格都不许动', async () => {
    const { win, doc, list, side } = makeDom(tableHtml(20));
    geo(list, { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    geo(side, { clientHeight: 657, scrollHeight: 1300, clientWidth: 132, scrollWidth: 132, scrollTop: 240 });
    win.__flags = { wxScrollBtns: true, wxBackToTop: true, wxBackToBottom: true };
    win.eval(SCROLL);
    await sleep(40);

    const host = doc.getElementById('dyb-wx-scroll');
    host.querySelector('[data-dir="down"]').click();
    await sleep(430);
    assert.equal(list.scrollTop, 20 * ROW_H - 600, '表格要到底');
    assert.equal(side.scrollTop, 240, '左侧菜单被带着滚了 —— 抖店 2026-10-14 明确不许');

    host.querySelector('[data-dir="up"]').click();
    await sleep(430);
    assert.equal(list.scrollTop, 0);
    assert.equal(side.scrollTop, 240, '上滑也不许动左侧菜单');
    win.close();
  });

  await check('总闸关：宿主被移除（不是仅隐藏）', async () => {
    const { win, doc, list } = makeDom(tableHtml(10));
    geo(list, { clientHeight: 600, scrollHeight: 10 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 100 });
    win.__flags = { wxScrollBtns: true, wxBackToTop: true, wxBackToBottom: true };
    win.eval(SCROLL);
    await sleep(40);
    assert.ok(doc.getElementById('dyb-wx-scroll'), '总闸开时应挂上');

    win.__flags = { wxScrollBtns: false, wxBackToTop: true, wxBackToBottom: true };
    win.__watchers.forEach((cb) => cb(win.__flags));
    await sleep(40);
    assert.equal(doc.getElementById('dyb-wx-scroll'), null, '总闸关应移除宿主，避免残留空壳');
    win.close();
  });

  await check('子开关独立：关掉上滑不影响下滑', async () => {
    const { win, doc, list } = makeDom(tableHtml(10));
    geo(list, { clientHeight: 600, scrollHeight: 10 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 300 });
    win.__flags = { wxScrollBtns: true, wxBackToTop: false, wxBackToBottom: true };
    win.eval(SCROLL);
    await sleep(40);
    const host = doc.getElementById('dyb-wx-scroll');
    assert.equal(host.querySelector('[data-dir="up"]').style.display, 'none');
    assert.equal(host.querySelector('[data-dir="down"]').style.display, 'flex');
    win.close();
  });
}

/* ============================================================
 * B. 序号定位
 * ============================================================ */
async function testLocate() {
  console.log('\nB. 序号定位');

  await check('控件插在搜索框右侧同一行，读数是行数', async () => {
    const { win, doc, list } = makeDom(tableHtml(67));
    geo(list, { clientHeight: 600, scrollHeight: 67 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxLocate: true };
    win.eval(LOCATE);
    await sleep(60);

    const box = doc.getElementById('dyc-wx-locate');
    assert.ok(box, '控件没注入');
    assert.ok(!box.classList.contains('dyc-wx-locate-fixed'), '有搜索框时不许退到浮动胶囊');
    assert.equal(box.parentElement, doc.getElementById('q').parentElement, '应插在搜索框所在那一行');
    assert.equal(box.previousElementSibling.id, 'q', '应紧贴搜索框右侧');
    assert.ok(/共 67 个商品/.test(box.textContent), '读数应为「共 67 个商品」，实际：' + box.textContent);
    win.close();
  });

  await check('搜索框迟迟没渲染：控件一个节点都不许提前冒到屏幕上', async () => {
    const { win, doc } = makeDom('<!doctype html><body><div class="page"></div></body>');
    win.__flags = { wxLocate: true };
    win.eval(LOCATE);
    await sleep(200);                        // 跨过头两拍

    assert.equal(doc.getElementById('dyc-wx-locate'), null,
      '没找到搜索框就不许挂控件（旧版这时会挂到右上角，刷新一眼就看见）');
    assert.equal(doc.body.querySelectorAll('*').length, 1, 'body 里不该多出任何节点');

    /* 微前端把工具栏渲染出来了：下一拍就该内嵌出现 */
    const page = doc.querySelector('.page');
    const tools = doc.createElement('div');
    tools.className = 'toolbar';
    tools.innerHTML = '<input id="q" placeholder="搜索商品名称 / ID">';
    page.appendChild(tools);
    await sleep(900);
    const box = doc.getElementById('dyc-wx-locate');
    assert.ok(box, '搜索框到了应该把控件内嵌出来');
    assert.equal(box.parentElement, tools, '应嵌进搜索框那个容器，而不是 body 右上角');
    assert.ok(!box.classList.contains('dyc-wx-tb'), '在售页不挂顶栏紧凑标记');
    win.close();
  });

  await check('序号定位：滚到该行居中 + 行内呼吸灯（不进 fixed 覆盖层）', async () => {
    const { win, doc, list } = makeDom(tableHtml(67));
    geo(list, { clientHeight: 600, scrollHeight: 67 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxLocate: true };
    win.eval(LOCATE);
    await sleep(60);

    doc.getElementById('dyc-wx-locate-input').value = '12';
    doc.getElementById('dyc-wx-locate-go').click();
    await sleep(560);

    const rows = doc.querySelectorAll('.table-row-wrap');
    const target = rows[11];
    const expect = 11 * ROW_H - (600 - ROW_H) / 2;
    assert.ok(Math.abs(list.scrollTop - expect) <= 3,
      '应把第 12 行滚到可见区中间，期望 ' + expect + ' 实际 ' + list.scrollTop);

    const glow = target.querySelector('#dyc-wx-glow');
    assert.ok(glow, '呼吸灯必须挂在进行内部');
    assert.equal(glow.parentElement, target, '呼吸灯必须在行内（absolute + inset:0），不许是 body 上的 fixed 层');
    assert.equal(glow.style.position, '', '行内叠加层不该再写 position:fixed');
    const styleText = doc.getElementById('dyc-wx-locate-style').textContent;
    assert.ok(/rgba\(255, ?160, ?60/.test(styleText), '呼吸灯底色应为淡橙（抖店同款）');
    assert.ok(/inset: ?0/.test(styleText), '呼吸灯要铺满行盒');

    const msg = win.__msgs[win.__msgs.length - 1];
    assert.equal(msg.source, '序号定位');
    assert.equal(msg.message, 'AW 第 12 款', '值段应是商品名');
    assert.equal(msg.count, '12/67', '结果段应是 N/总数');
    win.close();
  });

  await check('序号超范围：明说共几个，不瞎滚', async () => {
    const { win, doc, list } = makeDom(tableHtml(20));
    geo(list, { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxLocate: true };
    win.eval(LOCATE);
    await sleep(60);

    doc.getElementById('dyc-wx-locate-input').value = '999';
    doc.getElementById('dyc-wx-locate-go').click();
    await sleep(200);

    const msg = win.__msgs[win.__msgs.length - 1];
    assert.ok(/序号超出范围，当前共 20 个商品/.test(msg.message), '实际：' + msg.message);
    assert.equal(list.scrollTop, 0, '超范围不许乱滚');
    assert.equal(doc.querySelector('#dyc-wx-glow'), null, '超范围不许闪');
    win.close();
  });

  await check('读不到行序号：明说，绝不按位次猜', async () => {
    /* 序号框全空 —— 这时按位次「第 3 行就是 3 号」猜，会把定位错了
       伪装成定位成功（抖店也明确不许这么做）。 */
    const html = '<!doctype html><body><div class="toolbar">'
      + '<input id="q" placeholder="搜索商品名称 / ID"></div>'
      + '<div id="list">'
      + [0, 1, 2].map((i) => '<div class="table-row-wrap" data-i="' + i + '">'
        + '<div class="index-count-wrap"><input class="index-input" value=""><span class="text-area"></span></div>'
        + '<div class="commodity-abstract"><div class="textoverflow-popover-wrap">款 ' + i + '</div></div></div>').join('')
      + '</div></body>';
    const { win, doc, list } = makeDom(html);
    geo(list, { clientHeight: 600, scrollHeight: 3 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxLocate: true };
    win.eval(LOCATE);
    await sleep(60);

    doc.getElementById('dyc-wx-locate-input').value = '2';
    doc.getElementById('dyc-wx-locate-go').click();
    await sleep(200);

    const msg = win.__msgs[win.__msgs.length - 1];
    assert.equal(msg.message, '没读到行序号', '实际：' + msg.message);
    assert.equal(msg.type, 'error');
    assert.equal(doc.querySelector('#dyc-wx-glow'), null, '读不到序号不许闪「假装找到了」');
    win.close();
  });

  await check('开关关：控件与呼吸灯都不出现', async () => {
    const { win, doc, list } = makeDom(tableHtml(10));
    geo(list, { clientHeight: 600, scrollHeight: 10 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxLocate: false };
    win.eval(LOCATE);
    await sleep(60);
    assert.equal(doc.getElementById('dyc-wx-locate'), null, '关掉后不许有控件');

    win.__flags = { wxLocate: true };
    win.__watchers.forEach((cb) => cb(win.__flags));
    await sleep(60);
    assert.ok(doc.getElementById('dyc-wx-locate'), '打开后应挂回');
    win.close();
  });

  await check('不改列表内容：定位前后行文本一致', async () => {
    const { win, doc, list } = makeDom(tableHtml(20));
    geo(list, { clientHeight: 600, scrollHeight: 20 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxLocate: true };
    win.eval(LOCATE);
    await sleep(60);

    const before = list.textContent;
    doc.getElementById('dyc-wx-locate-input').value = '7';
    doc.getElementById('dyc-wx-locate-go').click();
    await sleep(560);
    /* 呼吸灯是叠加层、button/svg 会带文字；比对去掉我们自己的节点后的页面文本 */
    const strip = (root) => {
      const clone = root.cloneNode(true);
      clone.querySelectorAll('#dyc-wx-glow,[data-dyc-skip]').forEach((n) => n.remove());
      return clone.textContent;
    };
    assert.equal(strip(list), before, '定位不许改商品名 / 价格 / 序号');
    win.close();
  });

  await check('liveBuild 中控台：序号定位挂到顶栏「结束直播」按钮左边', async () => {
    let rows = '';
    for (let i = 0; i < 12; i++) {
      rows += '<div class="table-row-wrap" data-i="' + i + '">'
        + '<div class="index-count-wrap"><span class="text-area">' + (i + 1) + '</span></div>'
        + '<div class="commodity-abstract"><div class="textoverflow-popover-wrap">款 ' + (i + 1) + '</div></div>'
        + '</div>';
    }
    const html = '<!doctype html><body>'
      + '<div class="lc-basic-info">'
      + '<span class="lc-basic-info__title">菱格大上新</span>'
      + '<button class="lc-basic-info__btn lc-basic-info__btn--danger" id="end-live">结束直播</button>'
      + '</div>'
      + '<div id="list" class="table-body-wrap">' + rows + '</div></body>';
    const { win, doc, list } = makeDom(html, { url: BUILD_URL });
    geo(list, { clientHeight: 600, scrollHeight: 12 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxLocate: true };
    win.eval(LOCATE);
    await sleep(60);

    const box = doc.getElementById('dyc-wx-locate');
    const bar = doc.querySelector('.lc-basic-info');
    const btn = doc.getElementById('end-live');
    const cluster = doc.getElementById('dyc-wx-tb-cluster');
    assert.ok(box, '中控台也应挂上定位控件');
    assert.ok(cluster, '三控件要进共享集群容器');
    assert.equal(box.parentElement, cluster, '定位盒要落在集群里，不是 body 浮动');
    assert.equal(cluster.parentElement, bar, '集群要进顶部信息栏');
    assert.equal(cluster.nextElementSibling, btn, '集群要插在结束直播按钮左边');
    assert.ok(box.classList.contains('dyc-wx-tb'), '顶栏模式要挂紧凑标记');
    assert.ok(/共 12 个商品/.test(box.textContent), '读数应为 12，实际：' + box.textContent);
    win.close();
  });

  await check('liveBuild 嵌套分组：按钮包在 lc-basic-info__actions 里时，控件跟它同组', async () => {
    let rows = '';
    for (let i = 0; i < 6; i++) {
      rows += '<div class="table-row-wrap" data-i="' + i + '">'
        + '<div class="index-count-wrap"><span class="text-area">' + (i + 1) + '</span></div>'
        + '<div class="commodity-abstract"><div class="textoverflow-popover-wrap">款 ' + (i + 1) + '</div></div>'
        + '</div>';
    }
    const html = '<!doctype html><body>'
      + '<div class="lc-basic-info">'
      + '<span class="lc-basic-info__title">菱格大上新</span>'
      + '<div class="lc-basic-info__actions">'
      + '<button class="lc-basic-info__btn lc-basic-info__btn--danger" id="end-live">结束直播</button>'
      + '</div></div>'
      + '<div id="list" class="table-body-wrap">' + rows + '</div></body>';
    const { win, doc, list } = makeDom(html, { url: BUILD_URL });
    geo(list, { clientHeight: 600, scrollHeight: 6 * ROW_H, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });
    win.__flags = { wxLocate: true };
    win.eval(LOCATE);
    await sleep(60);

    const box = doc.getElementById('dyc-wx-locate');
    const group = doc.querySelector('.lc-basic-info__actions');
    const btn = doc.getElementById('end-live');
    const cluster = doc.getElementById('dyc-wx-tb-cluster');
    assert.ok(box, '嵌套分组里也应挂上定位控件');
    assert.ok(cluster, '三控件要进共享集群容器');
    assert.equal(box.parentElement, cluster, '定位盒要落在集群里');
    assert.equal(cluster.parentElement, group, '集群要跟按钮同在 actions 分组里');
    assert.equal(cluster.nextElementSibling, btn, '集群要插在结束直播按钮左边');
    assert.ok(box.classList.contains('dyc-wx-tb'), '顶栏模式要挂紧凑标记');
    const diag = win.dycWxLocateDiag ? win.dycWxLocateDiag() : null;
    assert.ok(diag && diag.chain && diag.chain.length >= 1, '诊断要带出顶栏祖先链');
    assert.ok(diag.btnRect, '诊断要带出结束直播按钮矩形');
    win.close();
  });
}

/* ============================================================
 * C. 开关与注入
 * ============================================================ */
async function testWiring() {
  console.log('\nC. 开关与注入');

  await check('五个开关：归 wxChannels 组、作用页 wxChannelsPlatform、默认全开', () => {
    const need = ['wxScrollBtns', 'wxBackToTop', 'wxBackToBottom', 'wxLocate', 'wxSearchFlash'];
    need.forEach((k) => {
      const m = new RegExp('key: \'' + k + '\'').test(FLAGS);
      assert.ok(m, '开关缺失：' + k + '（在 flags.js 的 DYC_FLAGS_META 里）');
    });
    const seg = FLAGS.slice(FLAGS.indexOf("key: 'wxScrollBtns'"));
    need.forEach((k) => {
      const at = seg.indexOf("key: '" + k + "'");
      assert.ok(at > -1, k + ' 不在末尾那一段里');
      const block = seg.slice(at, at + 420);
      assert.ok(/group: 'wxChannels'/.test(block), k + ' 应归 wxChannels 组');
      assert.ok(/pages: \['wxChannelsPlatform'\]/.test(block), k + ' 作用页应是 wxChannelsPlatform');
      assert.ok(/default: true/.test(block), k + ' 应默认开启');
    });
  });

  await check('折叠组：滚动总闸在前、两枚按钮挂在它下面', () => {
    const master = FLAGS.indexOf("key: 'wxScrollBtns'");
    const up = FLAGS.indexOf("key: 'wxBackToTop'");
    const down = FLAGS.indexOf("key: 'wxBackToBottom'");
    assert.ok(master > -1 && up > master && down > up, '总闸必须排在两枚之前（弹窗按数组顺序建折叠区）');
    assert.ok(/foldHost: 'wxScroll'/.test(FLAGS.slice(master, master + 420)), '总闸要声明 foldHost');
    assert.ok(/foldGroup: 'wxScroll'/.test(FLAGS.slice(up, up + 300)), '上滑要挂进折叠区');
    assert.ok(/foldGroup: 'wxScroll'/.test(FLAGS.slice(down, down + 300)), '下滑要挂进折叠区');
  });

  await check('切页通知：视频号域路径变化也要发 dyc:pagechange（切回本页模块才会重新启动）', () => {
    /* 2026-12-11 用户报：从隔壁页切回直播列表，滚钮 / 序号定位 / 搜索全没启动。
       这些模块都是「加载时判一次 + 收到 dyc:pagechange 后重判」，而通知只在
       小红书域发 —— 视频号是 SPA，切页不重载，就永远停在加载那一拍的判定。 */
    const at = DIAG.indexOf("dispatchEvent(new Event('dyc:pagechange'))");
    assert.ok(at > -1, 'diag.js 里找不到页面切换通知');
    const cond = DIAG.slice(Math.max(0, at - 420), at);
    assert.ok(/pat\.wxAll\s*&&\s*pat\.wxAll\.test\(h\)/.test(cond),
      '发通知的条件里没有微信域（wxAll）—— 视频号切页后模块不会重新启动');
    assert.ok(/addEventListener\('dyc:pagechange'/.test(SCROLL), 'wx-scroll 要监听切页通知');
    assert.ok(/addEventListener\('dyc:pagechange'/.test(LOCATE), 'wx-locate 要监听切页通知');
  });

  await check('manifest：三个脚本注入微信条目，排在功能层末尾、自启动脚本之前', () => {
    const entry = MANIFEST.content_scripts.find((c) => (c.matches || [])
      .some((m) => m.indexOf('channels.weixin.qq.com') > -1));
    assert.ok(entry, '找不到微信条目');
    const js = entry.js;
    const iLayout = js.indexOf('src/content/wx-live-layout.js');
    const iScroll = js.indexOf('src/content/wx-scroll.js');
    const iLocate = js.indexOf('src/content/wx-locate.js');
    const iFlash = js.indexOf('src/content/wx-search-flash.js');
    const iStock = js.indexOf('src/content/wx-stock.js');
    assert.ok(iScroll > -1 && iLocate > -1 && iFlash > -1, '三个脚本没挂进 manifest');
    /* wx-stock.js 是这道闸认定的「自启动尾脚本」，功能脚本一律插它前面
       （check-manifest-order.py 的口径），否则页面功能不会被启动。 */
    assert.ok(iScroll > iLayout && iLocate > iScroll && iFlash > iLocate,
      '顺序应为 wx-live-layout → wx-scroll → wx-locate → wx-search-flash');
    assert.ok(iStock > iFlash, '自启动尾脚本 wx-stock.js 必须留在最后');
    assert.equal(js[0], 'src/content/flags.js', 'flags.js 必须排第一（开关先就位）');
  });

  await check('四个脚本都兼容 liveBuild 中控台路径', () => {
    const pairs = [[SCROLL, '滚钮'], [LOCATE, '定位'], [FLASH, '高亮'], [OMNI, '全能搜索']];
    pairs.forEach(([src, name]) => {
      assert.ok(/liveBuild/.test(src), name + ' 脚本没认 liveBuild 路径');
    });
  });
}

(async function main() {
  console.log('视频号 · 滚动钮与序号定位 自测');
  await testScroll();
  await testLocate();
  await testWiring();
  console.log('\n共 ' + pass + ' 条全部通过。');
})().catch((e) => {
  console.error('\n自测失败：' + (e && e.stack || e));
  process.exit(1);
});
