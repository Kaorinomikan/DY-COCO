/**
 * 自测 · 抖音中控台循环讲解「直提」(src/live/auto-loop-lecture.js)
 * ============================================================
 * 跑法:node scripts/自测-抖音循环直提.js
 *
 * 用户口径(2026-12-22):抖音中控台循环讲解要走跳转(原生搜索/滚屏),有点妨碍;
 * 做成直提(重放平台自己那条弹卡请求,不点按钮、不找行、不跳转);
 * 现有的讲解模式(弹卡优先 → 取消→讲解)原样留作兜底。
 *
 * 纯函数:挑请求 / 业务码 / 回执判定 —— 不绑具体平台域名与文案。
 * 行为:用 jsdom + 假探针(window.__DYC_STOCK_PROBE__)实跑真实源码:
 *   ① 现有点击成功 ⇒ 从探针记录里学会模板(只认带本商品 ID 的写请求 + 成功回执);
 *   ② 下一轮**行不在页面上** ⇒ 直提成功,不点按钮、不搜索、不滚屏,照常记一轮;
 *   ③ 直提被平台拒绝 / 没回执 ⇒ 交回现有流程(记跳过,不误记成功、不停表);
 *   ④ 没学会 / 用户已取消(lectOn=0) / 太久的确认 ⇒ 不发直提请求;
 *   ⑤ 连续被拒 ⇒ 丢模板并冷却,下一轮不再发(防每轮白等 1.5 秒)。
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const source = fs.readFileSync(path.resolve(__dirname, '../src/live/auto-loop-lecture.js'), 'utf8');

let passed = 0;
function check(value, label) { assert.ok(value, label); passed++; }
async function flush() { for (let n = 0; n < 35; n++) await Promise.resolve(); }

function setup(extraHook = '') {
  const store = { dybAutoLoopInfinite: false, dybAutoLoopSeconds: 15, dybAutoLoopGroup: 'sec', dybAutoLoopEnabled: false };
  const dom = new JSDOM('<body></body>', { url: 'https://buyin.jinritemai.com/dashboard/live/control', runScripts: 'outside-only' });
  const w = dom.window, timers = new Map();
  let now = 1000000, timerId = 0, mounted = true, clicks = 0;
  const row = w.document.createElement('div');
  row.dataset.key = 'id:1234567890123456789';
  row.dataset.name = '当前讲解商品';
  row.dataset.live = '1';
  const button = w.document.createElement('button');
  button.textContent = '弹出讲解卡';
  row.appendChild(button);
  w.document.body.appendChild(row);
  w.Date.now = () => now;
  w.setInterval = fn => { timers.set(++timerId, fn); return timerId; };
  w.clearInterval = id => timers.delete(id);
  w.setTimeout = () => ++timerId;
  w.clearTimeout = () => {};
  w.requestAnimationFrame = () => 0;
  w.cancelAnimationFrame = () => {};
  w.setStatus = () => {};
  w.__dycTestTrusted = e => !!(e && e.__real);
  w.chrome = { storage: { local: {
    get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(k => [k, store[k]])),
    set: async data => Object.assign(store, data)
  } } };
  w.__fixture = {
    row: () => mounted ? row : null,
    click: el => { clicks++; if (w.__clickHook) w.__clickHook(el); },
    sleep: ms => { now += ms; return Promise.resolve(); }
  };
  const hook = `
  window.__orig = { findLectureBtn: findLectureBtn, findBtnByKind: findBtnByKind };
  findLiveRow = function(){ var r = window.__fixture.row(); return r && r.dataset.live === '1' ? r : null; };
  findRowByKey = function(){ var r = window.__fixture.row(); return r && r.dataset.key === state.key ? r : null; };
  rowKey = function(r){ return r.dataset.key; };
  rowName = function(r){ return r.dataset.name; };
  isLecturing = function(r){ return r.dataset.live === '1'; };
  findLectureBtn = function(r){ return r.querySelector('button'); };
  findPopBtn = function(){ return window.__popBtn; };
  findPopBtnPage = function(){ return window.__popBtn; };
  findStopBtn = function(){ return null; };
  clickable = function(b){ return !!b; };
  fireClick = function(){ window.__fixture.click(); };
  sleep = window.__fixture.sleep;
  findCartPanel = function(){ return document.body; };
  recordRowAnchor = function(){ return null; };
  place = function(){};
  probeAnchor = locateBySearch = revealRow = function(){ throw Error('直提成功时不允许搜索或滚动'); };
  window.__test = { state: state, apply: apply, start: start, setOn: setOn, setGroup: setGroup,
    checkNow: checkNow, doFastCycle: doFastCycle, doCycle: doCycle, setCheckMin: setCheckMin };
  var popBtn = document.createElement('button'); popBtn.textContent = '弹出讲解卡';
  window.__popBtn = popBtn;
  window.__probe = { arms: 0, sends: [], records: [], sendResp: { status: 200, text: '{"code":0}' } };
  window.__DYC_STOCK_PROBE__ = {
    arm: function(ttl){ window.__probe.arms++; window.__probe.lastTtl = ttl; return Promise.resolve(true); },
    records: function(){ return window.__probe.records; },
    sendRequest: function(url, opts){ window.__probe.sends.push({ url: url, opts: opts }); if (typeof window.__probe.responder === 'function') return Promise.resolve(window.__probe.responder(url, opts)); return Promise.resolve(window.__probe.sendResp); }
  };
${extraHook}
`;
  assert.ok(source.includes('  boot();'));
  w.eval(fs.readFileSync(path.resolve(__dirname, '../src/content/flags.js'), 'utf8'));
  w.eval(source.replace('  boot();', hook));
  w.__test.setCheckMin(0);
  return {
    dom, w, store, row, button, api: w.__test,
    mount: v => { mounted = v; },
    clicks: () => clicks,
    now: () => now,
    advance: ms => { now += ms; },
    probe: w.__probe
  };
}

const REC = {
  kind: 'xhr',
  url: '/pc/live/explain/pop?ewid=abc',
  method: 'POST',
  reqBody: '{"product_id":"1234567890123456789","room_id":"123"}',
  status: 200,
  respText: '{"code":0,"msg":"success","data":{"pop":true}}'
};

/* ★ 2026-12-22 无【弹出讲解卡】按钮的那批账号:只有「取消讲解 / 讲解」两态按钮,
 *   现有模式走「点取消讲解 → 等按钮翻回『讲解』→ 点讲解」;直提要学的是「讲解」请求。 */
function setupNoPop() {
  const store = { dybAutoLoopInfinite: false, dybAutoLoopSeconds: 15, dybAutoLoopGroup: 'sec', dybAutoLoopEnabled: false };
  const dom = new JSDOM('<body></body>', { url: 'https://buyin.jinritemai.com/dashboard/live/control', runScripts: 'outside-only' });
  const w = dom.window, timers = new Map();
  let now = 1000000, timerId = 0, mounted = true, clicks = 0;
  const row = w.document.createElement('div');
  row.dataset.key = 'id:1234567890123456789';
  row.dataset.name = '当前讲解商品';
  row.dataset.live = '1';
  const button = w.document.createElement('button');
  button.textContent = '取消讲解';
  row.appendChild(button);
  w.document.body.appendChild(row);
  w.Date.now = () => now;
  w.setInterval = fn => { timers.set(++timerId, fn); return timerId; };
  w.clearInterval = id => timers.delete(id);
  w.setTimeout = () => ++timerId;
  w.clearTimeout = () => {};
  w.requestAnimationFrame = () => 0;
  w.cancelAnimationFrame = () => {};
  w.setStatus = () => {};
  w.__dycTestTrusted = e => !!(e && e.__real);
  w.chrome = { storage: { local: {
    get: async keys => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).map(k => [k, store[k]])),
    set: async data => Object.assign(store, data)
  } } };
  w.__fixture = {
    row: () => mounted ? row : null,
    /* 点「取消讲解」→ 商品不在讲 / 按钮变「讲解」;点「讲解」→ 回到在讲 / 按钮变「取消讲解」 */
    click: el => {
      clicks++;
      if (el && el.textContent === '取消讲解') { row.dataset.live = '0'; el.textContent = '讲解'; }
      else { row.dataset.live = '1'; el.textContent = '取消讲解'; }
    },
    sleep: ms => { now += ms; return Promise.resolve(); }
  };
  const hook = `
  findLiveRow = function(){ var r = window.__fixture.row(); return r && r.dataset.live === '1' ? r : null; };
  findRowByKey = function(){ var r = window.__fixture.row(); return r && r.dataset.key === state.key ? r : null; };
  findRowByName = function(){ return window.__fixture.row(); };
  rowKey = function(r){ return r.dataset.key; };
  rowName = function(r){ return r.dataset.name; };
  isLecturing = function(r){ return r.dataset.live === '1'; };
  findLectureBtn = function(r){ return r ? r.querySelector('button') : null; };
  findPopBtn = function(){ return null; };
  findPopBtnPage = function(){ return null; };
  findStopBtn = function(r){ var b = r ? r.querySelector('button') : null; return b && b.textContent === '取消讲解' ? b : null; };
  findStartBtn = function(r){ var b = r ? r.querySelector('button') : null; return b && b.textContent === '讲解' ? b : null; };
  clickable = function(b){ return !!b; };
  fireClick = function(el){ window.__fixture.click(el); };
  sleep = window.__fixture.sleep;
  findCartPanel = function(){ return document.body; };
  recordRowAnchor = function(){ return null; };
  place = function(){};
  probeAnchor = locateBySearch = revealRow = function(){ throw Error('直提成功时不允许搜索或滚动'); };
  window.__test = { state: state, apply: apply, start: start, setOn: setOn,
    checkNow: checkNow, doFastCycle: doFastCycle, doCycle: doCycle, setCheckMin: setCheckMin };
  window.__probe = { arms: 0, sends: [], records: [], sendResp: { status: 200, text: '{"code":0}' } };
  window.__DYC_STOCK_PROBE__ = {
    arm: function(ttl){ window.__probe.arms++; window.__probe.lastTtl = ttl; return Promise.resolve(true); },
    records: function(){ return window.__probe.records; },
    sendRequest: function(url, opts){ window.__probe.sends.push({ url: url, opts: opts }); if (typeof window.__probe.responder === 'function') return Promise.resolve(window.__probe.responder(url, opts)); return Promise.resolve(window.__probe.sendResp); }
  };
`;
  assert.ok(source.includes('  boot();'));
  w.eval(fs.readFileSync(path.resolve(__dirname, '../src/content/flags.js'), 'utf8'));
  w.eval(source.replace('  boot();', hook));
  w.__test.setCheckMin(0);
  return {
    dom, w, store, row, button, api: w.__test,
    mount: v => { mounted = v; },
    clicks: () => clicks,
    now: () => now,
    probe: w.__probe
  };
}

const REC_START = {
  kind: 'xhr',
  url: '/pc/live/lecture/start?ewid=abc',
  method: 'POST',
  reqBody: '{"product_id":"1234567890123456789","room_id":"123"}',
  status: 200,
  respText: '{"code":0,"msg":"success"}'
};

(async () => {
  /* ---------- 纯函数 ---------- */
  const f0 = setup();
  const P = f0.w.__DYC_AUTO_LOOP__.pure;

  const pick = P.pickDirectRecord([
    { url: '/mcs/log', method: 'POST', reqBody: '{"product_id":"1234567890123456789"}', status: 200, respText: '{"code":0}' },
    { url: '/pc/live/list', method: 'GET', reqBody: '', status: 200, respText: '{"code":0}' },
    { url: '/pc/live/other', method: 'POST', reqBody: '{"product_id":"9999999999999999999"}', status: 200, respText: '{"code":0}' },
    REC
  ], '1234567890123456789', 'pop');
  check(pick === REC, '挑请求:只认「非埋点 / 非 GET / 带本商品 ID」的那条写请求');
  check(P.pickDirectRecord([REC], '9999999999999999999', 'pop') === null,
    '请求里不带当前商品 ID ⇒ 不当候选(防学错别的请求)');
  check(P.pickDirectRecord([{ url: '/pc/live/explain/pop', method: 'POST', reqBody: '{"product_id":"1234567890123456789"}', status: 200, respText: '{"code":500,"msg":"失败"}' }], '1234567890123456789', 'pop') === null,
    '回执业务码是失败 ⇒ 不当候选(不把失败请求学成模板)');

  const m0 = P.bizMarkOf('{"code":0,"msg":"success"}');
  check(m0 && m0.field === 'code' && m0.value === 0 && m0.success === true, '业务码:code=0 判成功');
  const m1 = P.bizMarkOf('{"code":1001,"msg":"未在讲解"}');
  check(m1 && m1.success === false, '业务码:code=1001 判失败');
  const m2 = P.bizMarkOf('{"st":0,"data":{}}');
  check(m2 && m2.field === 'st' && m2.success === true, '业务码:st=0 也认(另一种回执壳)');
  check(P.bizMarkOf('ok') === null && P.bizMarkOf('') === null, '非 JSON 不算业务码');
  check(P.judgeBizResp('{"code":0}', m0).ok === true, '回执判定:同业务码 = 成功');
  const j1 = P.judgeBizResp('{"code":2001}', m0);
  check(j1.ok === false && String(j1.why).indexOf('2001') >= 0, '回执判定:业务码变了 = 失败并带出码值');
  check(P.judgeBizResp('not-json', m0).ok === false, '回执判定:不是 JSON 不误判成功');
  check(P.isTelemetryUrl('/mcs/log') && P.isTelemetryUrl('https://mcs.zijieapi.com/log/sdk') &&
    !P.isTelemetryUrl('/pc/live/explain/pop'), '埋点地址识别不误伤平台业务路径');
  f0.dom.window.close();

  /* ---------- 行为 ①:点击成功 → 学会模板 ---------- */
  const f = setup();
  f.probe.records = [REC];
  f.api.apply({ autoLoopLecture: true }); await flush();
  f.api.setOn(true, true); await flush();
  check(f.api.state.key === 'id:1234567890123456789' && f.api.state.lectOn === 1,
    '接手即认出在讲的商品(id 键 + lectOn=1,不等下一拍采样)');
  await f.api.doFastCycle(); await flush();
  check(f.clicks() === 1, '首轮没模板 ⇒ 照旧走弹卡点击(现有模式不变)');
  check(f.api.state.round === 1 && f.w.__DYC_AUTO_LOOP__._directStats().templates.includes('pop'),
    '点击确认成功后,从探针记录里学会「弹卡」模板');
  check(f.probe.arms === 1, '只在学模板时开一次探针窗(点一次不重复 arm)');
  check(f.w.__DYC_AUTO_LOOP__._directStats().tries === 0, '首轮还没走直提(先学后用)');

  /* ---------- 行为 ②:行不在页面上 → 直提成功,不点不找不跳 ---------- */
  f.mount(false);
  const clicksBefore = f.clicks();
  await f.api.doFastCycle(); await flush();
  check(f.probe.sends.length === 1, '行不在页面上 ⇒ 发出直提请求(不找行)');
  check(f.probe.sends[0].url === REC.url && f.probe.sends[0].opts.method === 'POST' && f.probe.sends[0].opts.body === REC.reqBody,
    '直提原样重放学会的 url / method / body');
  check(f.clicks() === clicksBefore, '直提成功这一轮一次按钮都不点');
  check(f.api.state.round === 2 && f.api.state.on && f.api.state.skips === 0,
    '直提成功照常记一轮、循环不停、不算跳过');
  check(f.w.__DYC_AUTO_LOOP__._directStats().ok === 1 && f.api.state.lectOn === 1,
    '直提账本记成功一次');

  /* ---------- 行为 ⑤:直提被平台拒绝 → 交回现有流程,连续失败丢模板 ---------- */
  f.probe.sendResp = { status: 200, text: '{"code":1001,"msg":"商品未在讲解中"}' };
  await f.api.doFastCycle(); await flush();
  check(f.probe.sends.length === 2 && f.api.state.round === 2, '平台拒绝 ⇒ 不算成功、轮次不动');
  check(f.w.__DYC_AUTO_LOOP__._directStats().fail === 1 && f.api.state.skips === 1,
    '被拒后交回现有流程(这一轮没行 ⇒ 记跳过,与旧行为一致)');
  check(/1001/.test(f.w.__DYC_AUTO_LOOP__._directStats().last), '失败原因带平台业务码(诊断能看清)');
  await f.api.doFastCycle(); await flush();
  const ds2 = f.w.__DYC_AUTO_LOOP__._directStats();
  check(ds2.fail === 2 && !ds2.templates.includes('pop') && ds2.streak === 0,
    '连续 2 次被拒 ⇒ 丢掉该商品模板(交给点击重学)');
  const sendsAtBan = f.probe.sends.length;
  await f.api.doFastCycle(); await flush();
  check(f.probe.sends.length === sendsAtBan, '冷却期内不再发直提(不每轮白等回执)');

  /* ---------- 行为 ④:安全闸 —— 用户已取消 / 确认过期 ⇒ 不发直提 ---------- */
  const g = setup();
  g.probe.records = [REC];
  g.api.apply({ autoLoopLecture: true }); await flush();
  g.api.setOn(true, true); await flush();
  await g.api.doFastCycle(); await flush();          // 学会模板
  g.mount(false);
  g.api.state.lectOn = 0;                           // 页面已明确说「不在讲」
  await g.api.doFastCycle(); await flush();
  check(g.probe.sends.length === 0, 'lectOn=0(已取消/不在讲)⇒ 不发直提,绝不替用户重开');
  g.api.state.lectOn = 1;
  g.api.state.lectSeenAt = g.now() - 11 * 60 * 1000;   // 超过 10 分钟没在页面上确认识别到在讲
  await g.api.doFastCycle(); await flush();
  check(g.probe.sends.length === 0, '太久没在页面上确认还在讲 ⇒ 不发直提,交回现有流程核实');
  g.dom.window.close();

  /* ---------- 行为 ③:没学会 / 探针缺席 ⇒ 完全不碰直提,现有流程照跑 ---------- */
  const h = setup();
  h.probe.records = [];                              // 点击没抓到可学的请求
  h.api.apply({ autoLoopLecture: true }); await flush();
  h.api.setOn(true, true); await flush();
  await h.api.doFastCycle(); await flush();
  check(h.clicks() === 1 && h.api.state.round === 1 && h.w.__DYC_AUTO_LOOP__._directStats().templates.length === 0,
    '没抓到可用请求 ⇒ 不生成模板,点击路径照常成功');
  h.mount(false);
  await h.api.doFastCycle(); await flush();
  check(h.probe.sends.length === 0 && h.api.state.skips === 1,
    '没模板 ⇒ 不发直提,走旧流程(记跳过)');
  h.dom.window.close();

  const n = setup();
  delete n.w.__DYC_STOCK_PROBE__;                    // 探针不在场(旧内核/CSP)
  n.api.apply({ autoLoopLecture: true }); await flush();
  n.api.setOn(true, true); await flush();
  n.api.checkNow(); await flush();
  await n.api.doFastCycle(); await flush();
  check(n.clicks() === 1 && n.api.state.round === 1, '探针缺席 ⇒ 直提安静退场,现有模式照常');
  n.dom.window.close();

  /* ---------- ★ 诊断 17:47 回访:接手时行还在眼前,15 秒后到点已被回收 ⇒ 预学 ---------- */
  const pre = setup();
  pre.probe.records = [REC];
  pre.api.apply({ autoLoopLecture: true }); await flush();
  pre.api.setOn(true, true); await flush();
  check(pre.clicks() === 0 && pre.api.state.round === 0 && pre.api.state.lectOn === 1,
    '刚接手:已在讲但还没到点,不提前点按钮');
  pre.api.checkNow(); await flush(); await flush();  // 等待期行还在眼前 ⇒ 顺手预学
  const pds = pre.w.__DYC_AUTO_LOOP__._directStats();
  check(pre.clicks() === 1 && pds.templates.includes('pop'),
    '接手后行还在眼前 ⇒ 不等 15 秒到点,顺手点一次弹卡就学会(直提预学)');
  check(pre.api.state.round === 0 && pre.probe.arms === 1,
    '预学只点一次、开一次探针窗,不记轮次、不改计时');
  pre.mount(false);                                  // 15 秒后行已被虚拟列表回收
  await pre.api.doFastCycle(); await flush();
  check(pre.probe.sends.length === 1 && pre.clicks() === 1 && pre.api.state.round === 1 && pre.api.state.skips === 0,
    '到点行不在页面 ⇒ 直接直提成功:不点按钮、不跳过、不搜索不滚屏');
  pre.dom.window.close();

  /* 第一次跳过就要在状态行里有提示(原先 skips>=2 才提示 ⇒ 用户看到「没有任何提示」) */
  const hint = setup();
  hint.probe.records = [];
  hint.api.apply({ autoLoopLecture: true }); await flush();
  hint.api.setOn(true, true); await flush();
  hint.api.checkNow(); await flush();
  hint.api.checkNow(); await flush();
  hint.mount(false);
  await hint.api.doFastCycle(); await flush();
  check(hint.api.state.skips === 1 && hint.api.state.status &&
    String(hint.api.state.status.text).indexOf('已跳过 1 轮') === 0,
    '第 1 次跳过就写状态行(不再静默)');
  hint.dom.window.close();

  /* 没有弹卡按钮的账号:等待期不预学(不擅自取消讲解),等到常规轮「讲解」点击再学 */
  const preNoPop = setupNoPop();
  preNoPop.probe.records = [REC_START];
  preNoPop.api.apply({ autoLoopLecture: true }); await flush();
  preNoPop.api.setOn(true, true); await flush();
  preNoPop.api.checkNow(); await flush();
  preNoPop.api.checkNow(); await flush();
  preNoPop.api.checkNow(); await flush(); await flush();
  check(preNoPop.clicks() === 0 && preNoPop.probe.sends.length === 0 &&
    String(preNoPop.api.state.directLast).indexOf('还没学会') === 0,
    '无弹卡按钮 ⇒ 等待期不预学、不擅自点取消讲解,只记下「还没学会」说明');
  preNoPop.dom.window.close();

  /* ---------- 分钟档同样先直提(行不在也成功) ---------- */
  const m = setup();
  m.store.dybAutoLoopGroup = 'min';
  m.store.dybAutoLoopMinutes = 5;
  m.probe.records = [REC];
  m.api.apply({ autoLoopLecture: true }); await flush();
  m.api.setOn(true, true); await flush();
  await m.api.doCycle(); await flush();              // 学会模板 + 现有弹卡成功
  check(m.clicks() === 1 && m.api.state.round === 1, '分钟档首轮照旧走点击并学会模板');
  m.mount(false);
  await m.api.doCycle(); await flush();
  check(m.probe.sends.length === 1 && m.clicks() === 1 && m.api.state.round === 2 && m.api.state.on,
    '分钟档第二轮行不在页面 ⇒ 直提成功记一轮,不点击、不搜索、不滚屏');
  m.dom.window.close();

  /* ---------- ★ 没有【弹出讲解卡】按钮的账号(部分用户):学「讲解」请求 → 重放 ---------- */
  const np = setupNoPop();
  np.probe.records = [REC_START];
  np.api.apply({ autoLoopLecture: true }); await flush();
  np.api.setOn(true, true); await flush();
  np.api.checkNow(); await flush();
  const npBaseClicks = np.clicks();
  await np.api.doFastCycle(); await flush();
  check(np.clicks() - npBaseClicks === 2,
    '无弹卡按钮 ⇒ 首轮仍走现有「取消讲解→讲解」两次点击(现有模式不变)');
  check(np.api.state.round === 1 && np.api.state.on &&
    np.w.__DYC_AUTO_LOOP__._directStats().templates.includes('start'),
    '无弹卡按钮:点「讲解」成功时学会「讲解」请求模板');
  check(!np.w.__DYC_AUTO_LOOP__._directStats().templates.includes('pop'),
    '没点过弹卡 ⇒ 不会凭空生成弹卡模板');
  np.mount(false);
  await np.api.doFastCycle(); await flush();
  check(np.probe.sends.length === 1 && np.probe.sends[0].url === REC_START.url &&
    np.probe.sends[0].opts.method === 'POST' && np.probe.sends[0].opts.body === REC_START.reqBody,
    '无弹卡按钮的账号:第二轮行不在页面 ⇒ 直接重放「讲解」请求(不点按钮)');
  check(np.clicks() - npBaseClicks === 2 && np.api.state.round === 2 && np.api.state.on,
    '无弹卡按钮直提成功 ⇒ 不点按钮、照常记一轮(消息标「重讲」)');
  /* 平台不认「重复讲解」(如提示已在讲解) ⇒ 不记成功,交回现有流程;连续被拒丢模板冷却 */
  np.probe.sendResp = { status: 200, text: '{"code":3001,"msg":"商品已经在讲解中"}' };
  await np.api.doFastCycle(); await flush();
  check(np.api.state.round === 2 && np.w.__DYC_AUTO_LOOP__._directStats().fail === 1 && np.api.state.skips === 1,
    '无弹卡按钮直提被拒 ⇒ 不算成功,交回现有流程(记跳过)');
  await np.api.doFastCycle(); await flush();
  const npds = np.w.__DYC_AUTO_LOOP__._directStats();
  check(npds.fail === 2 && !npds.templates.includes('start') && npds.streak === 0,
    '无弹卡按钮直提连续被拒 ⇒ 丢弃「讲解」模板并冷却');
  const npSends = np.probe.sends.length;
  await np.api.doFastCycle(); await flush();
  check(np.probe.sends.length === npSends, '无弹卡按钮直提冷却期内不再发请求');
  np.dom.window.close();


  /* ---------- ★ 17:53 诊断回访①:学到的模板跨商品复用(换品后 learned 不再白学) ---------- */
  const POP_FORM = {
    kind: 'xhr',
    url: '/api/anchor/livepc/popup_current?ewid=e3000c6b401629767ad07a02c821f420',
    method: 'POST',
    reqBody: 'promotion_id=1234567890123456789',
    status: 200,
    respText: '{"data":{},"st":0,"code":0,"msg":""}'
  };
  const swap = setup();
  swap.probe.records = [POP_FORM];
  swap.api.apply({ autoLoopLecture: true }); await flush();
  swap.api.setOn(true, true); await flush();
  swap.api.checkNow(); await flush();
  check(swap.api.state.lectOn === 1 && swap.api.state.lectSeenAt > 0,
    '接手/跟随时立刻记「在讲」(lectOn=1),不等下一拍采样(否则行被回收后安全闸会拦直提)');
  swap.api.checkNow(); await flush(); await flush();   // 预学:点一次弹卡学请求
  check(swap.w.__DYC_AUTO_LOOP__._directStats().templates.includes('pop'),
    '预学学会弹卡模板,表单请求被识别为表单类型');
  const swapClicks = swap.clicks();
  /* 现场同款:平台把「当前讲解」换成另一件商品(行还在)→ 接手 B */
  swap.row.dataset.key = 'id:2222222222222222222';
  swap.row.dataset.name = '换品后的商品B';
  swap.api.checkNow(); await flush();
  check(swap.api.state.key === 'id:2222222222222222222' && swap.api.state.lectOn === 1,
    '跟随换品到 B:key 变了,且立刻仍记为在讲');
  swap.mount(false);                                  // B 的行随即被虚拟列表回收
  const sendBase = swap.probe.sends.length;
  await swap.api.doFastCycle(); await flush();
  const swSend = swap.probe.sends[swap.probe.sends.length - 1];
  check(swap.probe.sends.length === sendBase + 1 && swSend.opts.body === 'promotion_id=2222222222222222222' &&
    swSend.url === POP_FORM.url && swSend.opts.method === 'POST' &&
    swSend.opts.contentType === 'application/x-www-form-urlencoded;charset=UTF-8',
    '换品后复用同一模板:把 promotion_id 换成 B 的 ID,表单类型原样带,不重新找行/点击');
  check(swap.api.state.round === 1 && swap.api.state.skips === 0 && swap.clicks() === swapClicks,
    '换品后第一轮直提即成功:不跳过、不点击、不跳转');
  swap.dom.window.close();

  /* ---------- ★ 17:53 诊断回访②:刷新后没学过也直提(17:53 诊断实测接口内建兜底) ---------- */
  const ewidRec = { name: 'https://buyin.jinritemai.com/api/anchor/livepc/basic_list?ewid=e3000c6b401629767ad07a02c821f420' };
  const built = setup();
  built.probe.records = [];
  try {
    built.w.performance.getEntriesByType = function () { return [ewidRec]; };
  } catch (e) { /* jsdom 性能对象不可改则下面用例跳过式失败 */ }
  built.api.apply({ autoLoopLecture: true }); await flush();
  built.api.setOn(true, true); await flush();
  built.mount(false);
  await built.api.doFastCycle(); await flush();
  const bSend = built.probe.sends[0];
  check(built.probe.sends.length === 1 && !!bSend &&
    bSend.url === '/api/anchor/livepc/popup_current?ewid=e3000c6b401629767ad07a02c821f420' &&
    bSend.opts.body === 'promotion_id=1234567890123456789' &&
    bSend.opts.contentType === 'application/x-www-form-urlencoded;charset=UTF-8',
    '一次没点过(刷新后无学习模板)⇒ 用实测接口内建直提 popup_current + promotion_id');
  check(built.api.state.round === 1 && built.clicks() === 0 &&
    built.w.__DYC_AUTO_LOOP__._directStats().ok === 1 &&
    built.w.__DYC_AUTO_LOOP__.snapshot().direct.builtin === true,
    '内建直提成功记一轮:零点击、零跳转;诊断 builtin 标为可用');
  built.dom.window.close();

  /* 无弹卡按钮的账号:pop 被拒 ⇒ 自动改走内建 setcurrent(cancel=false) 直提 */
  const noBtn = setupNoPop();
  noBtn.probe.records = [];
  try {
    noBtn.w.performance.getEntriesByType = function () { return [ewidRec]; };
  } catch (e) { /* 同上 */ }
  noBtn.probe.responder = function (url) {
    if (url.indexOf('popup_current') >= 0) return { status: 200, text: '{"code":1001,"msg":"不支持"}' };
    if (url.indexOf('setcurrent') >= 0) return { status: 200, text: '{"code":0,"st":0,"data":{}}' };
    return { status: 200, text: '{"code":404}' };
  };
  noBtn.api.apply({ autoLoopLecture: true }); await flush();
  noBtn.api.setOn(true, true); await flush();
  noBtn.mount(false);
  await noBtn.api.doFastCycle(); await flush();
  check(noBtn.probe.sends.length === 2 &&
    noBtn.probe.sends[0].url.indexOf('/api/anchor/livepc/popup_current') >= 0 &&
    noBtn.probe.sends[1].url === '/api/anchor/livepc/setcurrent?ewid=e3000c6b401629767ad07a02c821f420' &&
    noBtn.probe.sends[1].opts.body === 'promotion_id=1234567890123456789&cancel=false',
    '无弹卡按钮账号:pop 被拒 ⇒ 改用 setcurrent(cancel=false) 重放讲解请求');
  check(noBtn.api.state.round === 1 && noBtn.clicks() === 0 && noBtn.api.state.skips === 0,
    '内建 setcurrent 成功记一轮:不点击、不取消、不跳过');
  noBtn.dom.window.close();

  console.log('抖音循环讲解直提自测：' + passed + '/' + passed + ' 通过');
})().catch(e => { console.error(e); process.exit(1); });
