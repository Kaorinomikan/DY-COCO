/**
 * 视频号中控台 · 加载期不误报「定位 / 循环讲解未注入」（2026-12-16 建）
 * ============================================================
 * 真机事故（2026-12-16 报告，liveBuild）：
 *   开机 6 秒时微前端还没渲染出商品行 / 顶栏，序号定位记了「控件挂不上 → 未注入」，
 *   自动循环讲解弹出 warning「没找到顶栏的『定位』那一排，循环讲解没挂上」；
 *   9 秒后页面加载完，两者都挂上了。根因 = 固定 6 拍失败计数从脚本开机就起算，
 *   把「页面还在加载」当成「锚点永远缺失」。
 *
 * 判据：
 *   ① 页面主体（商品行）还没渲染出来 → 静默等待，不记失败、不报未注入；
 *   ② 商品行已出来但锚点确实没有 → 仍按原口径（6 拍）报一次；
 *   ③ 页面十几秒后才加载完 → 期间不报，锚点一到正常挂上，全程无未注入记录。
 *
 * 用法：node scripts/自测-视频号加载期不误报.js（退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LOOP = read('src/live/wx-auto-loop.js');
const LOCATE = read('src/content/wx-locate.js');

const URL_LIVE = 'https://channels.weixin.qq.com/platform/live/liveBuild';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
function ok(name) { pass += 1; console.log('  ✓ ' + name); }
function check(name, fn) {
  try { fn(); ok(name); }
  catch (e) { console.log('  ✗ ' + name + '\n     ' + (e && e.message)); process.exitCode = 1; }
}

function rect(el, x, y, w, h) {
  el.getBoundingClientRect = () => ({
    left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y
  });
  return el;
}

function makeEnv(html) {
  const dom = new JSDOM(html, { url: URL_LIVE, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  const doc = win.document;

  /* jsdom 无排版：顶栏/贴片等按内联样式给几何（与自测-视频号自动循环讲解同口径） */
  win.Element.prototype.getBoundingClientRect = function () {
    if (this.id === 'dyc-wx-locate') {
      return { left: 30, top: 28, right: 250, bottom: 56, width: 220, height: 28, x: 30, y: 28 };
    }
    const s = this.style || {};
    const w = parseFloat(s.width) || 0;
    const h = parseFloat(s.height) || 0;
    const l = parseFloat(s.left) || 0;
    const t = parseFloat(s.top);
    const top = isFinite(t) ? t : 12;
    return { left: l, top, right: l + w, bottom: top + h, width: w, height: h, x: l, y: top };
  };

  win.__status = [];
  win.setStatus = (m, t, o) => { win.__status.push({ m, t, o: o || {} }); };
  win.__diagNotes = [];
  win.__dycDiag = { note: (a, d, r) => { win.__diagNotes.push({ a, d, r: r || '' }); } };
  win.__flags = {};
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = () => {};
  win.dycWatchPageScope = (match, cb) => { win.__scopeCb = cb; cb(true); return () => {}; };

  const store = {};
  win.chrome = {
    runtime: { onMessage: { addListener() {} }, lastError: null },
    storage: {
      local: {
        get(keys, cb) {
          const out = {};
          (Array.isArray(keys) ? keys : [keys]).forEach((k) => { if (k in store) out[k] = store[k]; });
          setTimeout(() => cb(out), 0);
        },
        set(obj) { Object.assign(store, obj); }
      }
    }
  };
  return { dom, win, doc };
}

function addLoopRows(doc) {
  const wrap = doc.createElement('div');
  wrap.className = 'rows';
  const row = doc.createElement('div');
  row.className = 'table-row-wrap';
  row.innerHTML = '<div class="textoverflow-popover-wrap">【月落】针织毛衣Y8913</div>'
    + '<span>ID:10002053165270</span> <span>¥279.00</span> '
    + '<div class="promoting-wrap"><span class="action-link"><span class="promoting">讲解</span></span></div>';
  wrap.appendChild(row);
  (doc.getElementById('app') || doc.body).appendChild(wrap);
  rect(row, 0, 120, 670, 104);
  return row;
}

function addLoopTopbar(doc) {
  const bar = doc.createElement('div');
  bar.className = 'topbar';
  bar.innerHTML = '<div class="cluster" id="dyc-wx-tb-cluster"></div>'
    + '<button class="endlive" id="endlive">结束直播</button>';
  (doc.getElementById('app') || doc.body).appendChild(bar);
  rect(bar, 0, 0, 1707, 58);
  rect(doc.getElementById('endlive'), 1285, 12, 96, 34);
  return bar;
}

function addLocateRows(doc) {
  const list = doc.createElement('div');
  list.id = 'list';
  for (let i = 0; i < 3; i++) {
    const row = doc.createElement('div');
    row.className = 'table-row-wrap';
    row.innerHTML = '<div class="index-count-wrap"><span class="text-area">' + (i + 1) + '</span></div>'
      + '<div class="commodity-abstract"><div class="textoverflow-popover-wrap">款 ' + (i + 1) + '</div></div>';
    list.appendChild(row);
    rect(row, 272, 94 + i * 137, 1112, 137);
  }
  (doc.getElementById('app') || doc.body).appendChild(list);
  return list;
}

function addLocateTopbar(doc) {
  const bar = doc.createElement('div');
  bar.className = 'lc-basic-info';
  bar.innerHTML = '<span class="lc-basic-info__title">菱格大上新</span>'
    + '<div class="lc-basic-info__actions">'
    + '<button class="lc-basic-info__btn lc-basic-info__btn--danger" id="endlive">结束直播</button>'
    + '</div>';
  (doc.getElementById('app') || doc.body).appendChild(bar);
  rect(bar, 296, 10, 1379, 60);
  rect(doc.getElementById('endlive'), 1500, 20, 96, 32);
  return bar;
}

function hasNote(env, needle) {
  return env.win.__diagNotes.some((n) => String(n.d).indexOf(needle) >= 0 || String(n.r).indexOf(needle) >= 0);
}

async function main() {
  console.log('视频号中控台 · 加载期不误报');

  /* 四个现场并发，总等待只按最慢一组算 */
  const loopDelayed = makeEnv('<!doctype html><body><div id="app"></div></body>');
  loopDelayed.win.__flags = { wxAutoLoop: true };
  loopDelayed.win.eval(LOOP);

  const loopMissing = makeEnv('<!doctype html><body><div id="app"></div></body>');
  addLoopRows(loopMissing.doc);
  loopMissing.win.__flags = { wxAutoLoop: true };
  loopMissing.win.eval(LOOP);

  const locDelayed = makeEnv('<!doctype html><body><div id="app"></div></body>');
  locDelayed.win.__flags = { wxLocate: true };
  locDelayed.win.eval(LOCATE);

  const locMissing = makeEnv('<!doctype html><body><div id="app"></div></body>');
  addLocateRows(locMissing.doc);
  locMissing.win.__flags = { wxLocate: true };
  locMissing.win.eval(LOCATE);

  await sleep(7200);   // > 原 6 拍门槛

  check('页面还没加载完：自动循环讲解不报「没挂上」、不记未注入', () => {
    const warns = loopDelayed.win.__status.filter((s) => s.t !== 'info' && s.t !== 'success');
    assert.equal(warns.length, 0, '加载期间不该有 warning/error，实际：' + JSON.stringify(warns));
    assert.equal(hasNote(loopDelayed, '插不上'), false, '加载期间不该记「插不上」');
    assert.equal(loopDelayed.doc.getElementById('dyc-wx-loop'), null, '没锚点不许提前挂');
  });

  check('页面还没加载完：序号定位不记「控件挂不上」', () => {
    assert.equal(hasNote(locDelayed, '控件挂不上'), false, '加载期间不该记「控件挂不上」');
    assert.equal(locDelayed.doc.getElementById('dyc-wx-locate'), null, '没锚点不许提前挂');
  });

  check('商品行已出来但锚点真没有：自动循环讲解仍按 6 拍报 warning', () => {
    const warns = loopMissing.win.__status.filter((s) => s.t === 'warning' && s.o && s.o.source === '自动循环讲解');
    assert.equal(warns.length, 1, '应报一次 warning，实际：' + JSON.stringify(loopMissing.win.__status));
    assert.ok(/没找到顶栏的「定位」那一排/.test(warns[0].m), 'warning 文案不对：' + warns[0].m);
    assert.equal(hasNote(loopMissing, '插不上：没找到顶栏锚点'), true, '诊断应记插不上');
  });

  check('商品行已出来但锚点真没有：序号定位仍按 6 拍记「控件挂不上」', () => {
    assert.equal(hasNote(locMissing, '控件挂不上'), true, '真缺失应记一次控件挂不上');
  });

  /* 模拟真机：页面加载完，顶栏/锚点随后出现 → 应挂上且全程没报错 */
  addLoopTopbar(loopDelayed.doc);
  addLoopRows(loopDelayed.doc);
  addLocateRows(locDelayed.doc);
  addLocateTopbar(locDelayed.doc);
  await sleep(1400);

  check('加载完才出锚点：循环讲解正常挂上，全程无未注入记录', () => {
    assert.ok(loopDelayed.doc.getElementById('dyc-wx-loop'), '顶栏出来后应挂上贴片');
    const warns = loopDelayed.win.__status.filter((s) => s.t === 'warning' || s.t === 'error');
    assert.equal(warns.length, 0, '全程不该报错：' + JSON.stringify(warns));
    assert.equal(hasNote(loopDelayed, '插不上'), false, '全程不该记「插不上」');
  });

  check('加载完才出锚点：序号定位正常挂上，全程无「控件挂不上」', () => {
    assert.ok(locDelayed.doc.getElementById('dyc-wx-locate'), '顶栏出来后应挂上定位盒');
    assert.equal(hasNote(locDelayed, '控件挂不上'), false, '全程不该记「控件挂不上」');
  });

  [loopDelayed, loopMissing, locDelayed, locMissing].forEach((e) => e.win.close());
  console.log('\n加载期不误报：' + pass + ' 条通过' + (process.exitCode ? '（有失败）' : ''));
  process.exit(process.exitCode || 0);
}

main().catch((e) => { console.error(e); process.exit(1); });
