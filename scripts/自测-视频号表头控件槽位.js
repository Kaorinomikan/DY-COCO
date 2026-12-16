/**
 * 视频号在售商品页 · 表头控件槽位（2026-12-16 用户定）
 * ============================================================
 * 用户原话：「这一行这些控件（搜索框+全能搜索 / 序号+定位+共N个商品）
 *   放到 表头「序号 / 商品信息 / [红框空白] / 价格」这里一行来」。
 *   （循环讲解贴片原也在这排，2026-12-16 用户随后定：在售页取消该功能 → 不挂。）
 * 被测文件：src/content/wx-locate.js（表头槽位 dycWxHeadRail）、
 *           src/content/wx-omni-search.js（搜索条进槽位）、
 *           src/live/wx-auto-loop.js（在售页不挂：不出贴片、不建面板、诊断钩子返回 null）。
 *
 * 覆盖：
 *   A. 表头识别与槽位几何：按「商品信息 / 价格」文字锚点找表头行；槽位在两者之间，
 *      不动平台列宽（表头行补 relative，槽位绝对定位）；
 *   B. 控件进槽位：搜索条在定位盒左边；槽位外的「粘贴加车」不被改动；
 *      循环讲解在售页已取消 → 贴片/面板都不出现；
 *   C. 宽度不够（<770）→ 不建槽位，控件照旧回搜索框那一行（不硬塞）。
 *
 * 用法：node scripts/自测-视频号表头控件槽位.js （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LOCATE = read('src/content/wx-locate.js');
const OMNI = read('src/content/wx-omni-search.js');
const LOOP = read('src/live/wx-auto-loop.js');

const URL_ONSALE = 'https://channels.weixin.qq.com/platform/live/commodity/onsale/index';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) {
    console.log('  ✗ ' + name + '\n     ' + (e && e.message));
    process.exitCode = 1;
  }
}

const R = (left, top, width, height) => ({
  left, top, width, height, right: left + width, bottom: top + height, x: left, y: top
});

function pageHtml() {
  let rows = '';
  for (let i = 0; i < 3; i++) {
    rows += '<div class="table-row-wrap"><span class="idx">' + (i + 1) + '</span>'
      + '<div class="textoverflow-popover-wrap">测试商品' + i + '</div>'
      + '<span>¥' + (99 + i) + '</span><button>讲解</button></div>';
  }
  return '<!doctype html><html><head></head><body>'
    + '<div class="app-body">'
    + '<div class="body-action-area">'
    +   '<div class="title"><div>在架商品</div><div>展示待播商品</div></div>'
    +   '<div class="action"><span class="action-link">设置</span><span class="action-link">批量删除</span>'
    +     '<div class="add-product-dropdown"><button class="weui-desktop-btn weui-desktop-btn_primary">添加商品</button></div>'
    +     '<button id="dyc-wxcartpaste-btn">粘贴加车</button>'
    +   '</div>'
    + '</div>'
    + '<div class="filter-row"><input id="q" placeholder="搜索商品名称 / 商品ID"><button>搜索</button></div>'
    + '<div class="table-head-wrap">'
    +   '<div class="cell-item cell-prop-index">序号</div>'
    +   '<div class="cell-item cell-prop-goods">商品信息</div>'
    +   '<div class="cell-item cell-prop-price">价格</div>'
    + '</div>'
    + '<div class="table-body">' + rows + '</div>'
    + '</div></body></html>';
}

/**
 * 受控几何（jsdom 无排版）：
 *   表头行 [292,330] 1400×48；「商品信息」文字右缘 460；「价格」文字左缘 1290
 *   → 槽位 left = 460-292+16 = 184，width = 1290-460-32 = 798（≥770）。
 *   槽位内：搜索条 300 宽、gap 8、定位盒 219 宽（循环讲解已在售页取消，不参与布局）。
 */
function setupEnv(o) {
  o = o || {};
  const dom = new JSDOM(pageHtml(), { url: URL_ONSALE, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  const doc = win.document;
  Object.defineProperty(win, 'innerWidth', { value: 1707, configurable: true });
  Object.defineProperty(win, 'innerHeight', { value: 929, configurable: true });

  const priceLeft = o.narrow ? 1090 : 1290;      // 窄：槽位宽 598 < 770
  const head = doc.querySelector('.table-head-wrap');
  head.__r = R(292, 330, 1400, 48);
  doc.querySelector('.cell-prop-goods').__r = R(400, 342, 60, 20);
  doc.querySelector('.cell-prop-price').__r = R(priceLeft, 342, 40, 20);
  doc.querySelector('.body-action-area').__r = R(292, 250, 1400, 60);
  doc.querySelector('.filter-row').__r = R(292, 380, 520, 40);
  doc.getElementById('q').__r = R(320, 386, 240, 32);
  doc.getElementById('dyc-wxcartpaste-btn').__r = R(1500, 520, 96, 32);
  doc.querySelectorAll('.table-row-wrap').forEach((row, i) => {
    row.__r = R(292, 450 + i * 100, 1320, 80);
    row.querySelectorAll('*').forEach((el) => { el.__r = R(300, 460 + i * 100, 60, 20); });
  });

  const railRect = () => {
    const rail = doc.getElementById('dyc-wx-onsale-rail');
    if (!rail || !rail.parentNode) return null;
    return R(head.__r.left + (parseFloat(rail.style.left) || 0),
      head.__r.top + (head.__r.height - 40) / 2,
      parseFloat(rail.style.width) || 0, 40);
  };

  const proto = win.Element.prototype;
  proto.getBoundingClientRect = function () {
    if (this.__r) return this.__r;
    const id = this.id || '';
    if (id === 'dyc-wx-onsale-rail') return railRect() || R(0, 0, 0, 0);
    if (id === 'dyc-wx-omni-bar') {
      const rr = railRect();
      if (rr && this.parentNode && this.parentNode.id === 'dyc-wx-onsale-rail') return R(rr.left, rr.top, 300, 40);
      return R(760, 384, 300, 40);                // 旧路：搜索框右侧那行
    }
    if (id === 'dyc-wx-locate') {
      const rr = railRect();
      if (rr && this.parentNode && this.parentNode.id === 'dyc-wx-onsale-rail') {
        const bar = doc.getElementById('dyc-wx-omni-bar');
        const off = bar && bar.parentNode === this.parentNode ? 300 + 8 : 0;
        return R(rr.left + off, rr.top + 5, 219, 30);
      }
      return R(1044, 390, 219, 30);               // 旧路：搜索框右侧那行
    }
    if (id === 'dyc-wx-loop') {
      const rr = railRect();
      if (rr && this.parentNode && this.parentNode.id === 'dyc-wx-onsale-rail') {
        return R(rr.left + (parseFloat(this.style.left) || 0), rr.top + 3,
          parseFloat(this.style.width) || 200, 34);
      }
      return R(1280, 390, parseFloat(this.style.width) || 200, 34);   // 旧路
    }
    if (id === 'dyc-wx-loop-panel') return R(0, 0, 344, 0);
    return R(0, 0, 0, 0);
  };

  win.dycReadFlags = () => Promise.resolve(Object.assign({ wxLocate: true, wxOmniSearch: true, wxAutoLoop: true }, o.flags || {}));
  win.dycWatchFlags = () => {};
  win.dycWatchPageScope = (m, cb) => { try { cb(true); } catch (e) { /* 忽略 */ } return () => {}; };
  win.setStatus = () => {};
  win.updateProgress = () => {};
  const store = { dybWxAutoLoopOn: false };
  win.chrome = {
    runtime: { onMessage: { addListener() {} }, lastError: null },
    storage: { local: {
      get(keys, cb) {
        const out = {};
        (Array.isArray(keys) ? keys : [keys]).forEach((k) => { if (k in store) out[k] = store[k]; });
        setTimeout(() => cb(out), 0);
      },
      set(obj) { Object.assign(store, obj); }
    } }
  };

  if (o.noHead) {
    doc.querySelector('.cell-prop-goods').textContent = '名称';
    doc.querySelector('.cell-prop-price').textContent = '售价';
  }

  win.eval(LOCATE);
  win.eval(OMNI);
  win.eval(LOOP);
  return { dom, win, doc };
}

(async function main() {
  console.log('\n视频号在售页 · 表头控件槽位');

  await check('搜索条 + 定位盒进表头中间空白区（搜索条 → 定位盒）；循环讲解已在在售页取消', async () => {
    const env = setupEnv();
    const doc = env.doc;
    await sleep(2000);
    const rail = doc.getElementById('dyc-wx-onsale-rail');
    const head = doc.querySelector('.table-head-wrap');
    const bar = doc.getElementById('dyc-wx-omni-bar');
    const loc = doc.getElementById('dyc-wx-locate');
    const paste = doc.getElementById('dyc-wxcartpaste-btn');

    assert.ok(rail, '表头槽位没建出来');
    assert.equal(rail.parentElement, head, '槽位要挂在表头那一行里');
    assert.equal(head.style.position, 'relative', '表头行要补 relative 让槽位绝对定位');
    assert.equal(rail.style.left, '184px', '槽位左缘 =「商品信息」文字右缘 + 16');
    assert.equal(rail.style.width, '798px', '槽位右缘 =「价格」文字左缘 - 16');
    assert.ok(/pointer-events:\s*none/.test(rail.style.cssText), '槽位本身不吃点击（只有子控件可点）');

    assert.ok(bar, '搜索条没挂上');
    assert.equal(bar.parentElement, rail, '全能搜索条要进表头槽位');
    assert.ok(loc, '定位盒没挂上');
    assert.equal(loc.parentElement, rail, '定位盒要进表头槽位');
    assert.equal(bar.nextElementSibling, loc, '槽位顺序：搜索条 → 定位盒');

    /* 2026-12-16 用户定：在售页取消自动循环讲解 → 贴片、面板都不出现，槽位里不再有第三样 */
    assert.equal(doc.getElementById('dyc-wx-loop'), null, '在售页不该出循环讲解贴片');
    assert.equal(doc.getElementById('dyc-wx-loop-panel'), null, '在售页不该建循环讲解面板');
    assert.equal(rail.children.length, 2, '槽位里只应有搜索条 + 定位盒，实际 ' + rail.children.length);
    assert.equal(paste.style.marginLeft, '', '槽位外的粘贴加车不许被横推');
    env.dom.window.close();
  });

  await check('表头宽度排不下（槽位 598 < 770）→ 不建槽位，控件照旧留在搜索框那一行', async () => {
    const env = setupEnv({ narrow: true });
    const doc = env.doc;
    await sleep(2000);
    assert.equal(doc.getElementById('dyc-wx-onsale-rail'), null, '窄表头不该建槽位');
    const loc = doc.getElementById('dyc-wx-locate');
    const bar = doc.getElementById('dyc-wx-omni-bar');
    assert.ok(loc && loc.parentElement && loc.parentElement.id !== 'dyc-wx-onsale-rail', '定位盒要回落旧位置');
    assert.ok(bar && bar.parentElement && bar.parentElement.id !== 'dyc-wx-onsale-rail', '搜索条要回落旧位置');
    assert.equal(env.win.dycWxHeadRail.ensure(), null, '槽位 ensure 在窄表头返回 null');
    env.dom.window.close();
  });

  await check('表头文字锚点缺失（认不到 商品信息/价格）→ 不建槽位，不硬塞', async () => {
    const env = setupEnv({ noHead: true });
    const doc = env.doc;
    await sleep(500);
    assert.equal(doc.getElementById('dyc-wx-onsale-rail'), null, '认不到表头文字就不该建槽位');
    assert.equal(env.win.dycWxHeadRail.ensure(), null, 'ensure 返回 null');
    const loc = doc.getElementById('dyc-wx-locate');
    assert.ok(loc && loc.parentElement && loc.parentElement.id !== 'dyc-wx-onsale-rail', '定位盒回落旧位置，不硬塞进表头');
    env.dom.window.close();
  });

  console.log('\n表头控件槽位：' + pass + ' 条通过' + (process.exitCode ? '（有失败）' : ''));
  setTimeout(() => process.exit(process.exitCode || 0), 200);
})();
