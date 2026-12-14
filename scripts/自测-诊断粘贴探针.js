'use strict';

/**
 * 自测:诊断包的「粘贴探针」(diag.js / live/search.js 的 markPaste 联动)
 *
 * 背景 #145:中控台官方搜索框 Ctrl+V 带格式内容整段丢失、Ctrl+Shift+V 能进。
 * 当时诊断包里没有任何粘贴侧证据,只能回头问用户「框里到底有没有字」。
 * 本用例守四件事:
 *   ① 事件确实被记下来,且 types / 字数 / 前后框内字数都对得上;
 *   ② 「进场前已被拦」「最终 preventDefault」「我方接管」三个字段分得清;
 *   ③ 双拍回读能分辨「始终没进去」与「进去又被清掉」;
 *   ④ 不泄露正文 —— 剪贴板正文、框内 value 一个字都不许进快照。
 */

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');
let JSDOM;
try { ({ JSDOM } = require('jsdom')); }
catch (_) { ({ JSDOM } = require('C:/Users/79412/.workbuddy/binaries/node/workspace/node_modules/jsdom')); }

const SRC_UNDER_TEST = 'src/content/diag.js';
const SRC_SEARCH = 'src/live/search.js';

const code = fs.readFileSync(path.join(__dirname, '..', SRC_UNDER_TEST), 'utf8');
const searchCode = fs.readFileSync(path.join(__dirname, '..', SRC_SEARCH), 'utf8');

let checks = 0;
for (const name of ['ok', 'equal', 'deepEqual']) {
  const original = assert[name];
  assert[name] = function () { original.apply(assert, arguments); checks++; };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** 等条件成立(禁固定 sleep 卡时间:并发/慢机下固定时长必然偶发红) */
async function waitFor(fn, what, ms = 1500) {
  const end = Date.now() + ms;
  for (;;) {
    let v;
    try { v = fn(); } catch (_) { v = false; }
    if (v) { checks++; return v; }
    if (Date.now() > end) throw new Error('等待超时:' + what);
    await sleep(15);
  }
}

(async function () {
  const dom = new JSDOM('<!doctype html><html><body>' +
    '<div class="auxo-input-search"><input id="box" data-dyc-search="1" class="auxo-input"></div>' +
    '<div class="other"><input id="plain"></div>' +
    '<div class="auxo-input-search"><input id="ro" readonly></div>' +
    '</body></html>', {
    url: 'https://buyin.jinritemai.com/dashboard/live/control', runScripts: 'outside-only'
  });
  const win = dom.window;
  win.chrome = { runtime: { getManifest: () => ({ version: '26.12.14.1' }) }, storage: { onChanged: { addListener() {} } } };
  win.eval(code);

  const api = win.__dycDiag;
  assert.ok(api, '诊断包已注入');
  assert.equal(typeof api.markPaste, 'function', '对外暴露 markPaste');
  assert.equal(typeof api._dump().paste, 'object', '_dump 带 paste(供自测与调试)');

  const box = win.document.getElementById('box');
  const plain = win.document.getElementById('plain');
  const ro = win.document.getElementById('ro');

  /** 造一个带 clipboardData 的 paste 事件 */
  function pasteEvent(el, data, opts) {
    const ev = new win.Event('paste', { bubbles: true, cancelable: true });
    Object.defineProperty(ev, 'clipboardData', { value: data });
    if (opts && opts.prePrevent) ev.preventDefault();
    el.dispatchEvent(ev);
    return ev;
  }
  function clip(map) {
    return {
      types: Object.keys(map),
      getData(k) { return Object.prototype.hasOwnProperty.call(map, k) ? map[k] : ''; },
      files: []
    };
  }
  function lastEv() { return api._dump().paste.ev.slice(-1)[0]; }

  /* ---- 1. 带 HTML 的粘贴:types / 字数 / 目标形状 ---- */
  const SECRET = 'NC1D0531秘密款号';
  const ev1 = pasteEvent(box, clip({ 'text/plain': SECRET, 'text/html': '<table><tr><td>' + SECRET + '</td></tr></table>' }));
  let r = lastEv();
  assert.equal(r.tg, 'i|own|row', '目标形状:input + 我方接管标记 + 在搜索行内,实际 ' + r.tg);
  assert.equal(r.tl, SECRET.length, 'text/plain 字数');
  assert.equal(r.hl > 0, true, 'text/html 字数已计');
  assert.equal(r.fl, 0, '无文件');
  assert.equal(r.ty, 'text/plain,text/html', 'types 原样记下');
  assert.equal(r.pre, 0, '进场前没人拦');
  assert.equal(r.bv, 0, '粘贴前框内 0 字');
  assert.equal(r.own, 0, '未标记 ⇒ 不认为是我方接管');

  /* ---- 2. 平台先拦(prePrevent)与最终 preventDefault ---- */
  const ev2 = pasteEvent(box, clip({ 'text/plain': 'x', 'text/html': '<b>x</b>' }), { prePrevent: true });
  await waitFor(() => lastEv().dp === 1 && lastEv().a0 !== -1, '第二拍字段回填');
  r = lastEv();
  assert.equal(r.pre, 1, 'prePrevent ⇒ 进场前已被拦');
  assert.equal(r.dp, 1, '最终 preventDefault=1');
  assert.equal(ev2.defaultPrevented, true, '事件确实是被 preventDefault 过的');

  /* ---- 3. 我方标记接管 ⇒ own=1,并在轨迹里留一行 ---- */
  api.markPaste('接管:只取纯文本 ' + SECRET.length + ' 字');
  pasteEvent(box, clip({ 'text/plain': SECRET, 'text/html': '<b>' + SECRET + '</b>' }));
  r = lastEv();
  await waitFor(() => lastEv().own === 1, 'own 字段在派发结束后回填');
  assert.equal(r.own, 1, 'markPaste 之后的粘贴记为我方接管');
  assert.ok(String(r.mk || '').indexOf('接管') === 0, '带接管说明:' + r.mk);
  const tl = api._dump().timeline;
  assert.ok(tl.some((x) => x.a === '粘贴接管'), '轨迹里有「粘贴接管」一行');

  /* ---- 3b. 一条标记只认一次:紧接着的第二下不许被误标 own ---- */
  pasteEvent(box, clip({ 'text/plain': 'q', 'text/html': '<b>q</b>' }));
  const r3b = lastEv();
  await waitFor(() => r3b.a0 !== -1, '第二下回填');
  assert.equal(r3b.own, 0, '同一条标记不许再标给第二下粘贴');

  /* ---- 4. 双拍回读:写进去 vs 写完被清 ---- */
  // ①「真进去了」:在捕获期的下一个监听里写值(模拟我方 pastePlainInto 的同步写入)
  const writer = (e) => {
    if (e.target === box) { box.value = String(box.value || '') + 'X'; }
  };
  win.document.addEventListener('paste', writer, true);
  pasteEvent(box, clip({ 'text/plain': 'X', 'text/html': '<i>X</i>' }));
  const r4 = lastEv();
  await waitFor(() => r4.av !== -1, '220ms 回读完成');
  assert.equal(r4.ch, 1, '最终字数变了 ⇒ 判定「进去了」');
  assert.equal(r4.c0, 1, '立即读数也已变');
  win.document.removeEventListener('paste', writer, true);

  // ②「写完又被清」:同步写、120ms 后清空
  const writer2 = (e) => {
    if (e.target === box) {
      box.value = 'temp';
      setTimeout(() => { box.value = ''; }, 120);
    }
  };
  win.document.addEventListener('paste', writer2, true);
  box.value = '';
  pasteEvent(box, clip({ 'text/plain': 'temp', 'text/html': '<i>temp</i>' }));
  const r5 = lastEv();
  await waitFor(() => r5.av !== -1, '第二拍回读完成');
  assert.equal(r5.c0, 1, '立即读数是「有字」');
  assert.equal(r5.ch, 0, '220ms 后字数回到原样 ⇒ 判定「被清掉」');
  assert.equal(r5.a0 > r5.bv, true, '立即字数大于粘贴前');
  win.document.removeEventListener('paste', writer2, true);

  /* ---- 5. 纯文本粘贴也要记(用来对照 Ctrl+Shift+V) ---- */
  pasteEvent(box, clip({ 'text/plain': 'abc', }));
  r = lastEv();
  assert.equal(r.ty, 'text/plain', '纯文本 types');
  assert.equal(r.hl, 0, '没有 HTML 分支');
  assert.equal(r.tl, 3, '纯文本 3 字');

  /* ---- 6. 别的输入框不冒充我方 ---- */
  pasteEvent(plain, clip({ 'text/plain': 'y', 'text/html': '<b>y</b>' }));
  r = lastEv();
  assert.equal(r.tg.indexOf('own'), -1, '未打标记的输入框不带 own:' + r.tg);

  /* ---- 7. 环形上限 12:超了丢最旧 ---- */
  box.value = '';
  for (let i = 0; i < 15; i++) pasteEvent(box, clip({ 'text/plain': 'p' + i, 'text/html': '<b>' + i + '</b>' }));
  const all = api._dump().paste.ev;
  assert.equal(all.length, 12, '快照只留最近 12 条');
  assert.equal(all.slice(-1)[0].tl, 3, '最后一条是 p14(3 字)');

  /* ---- 8. 正文零泄露:剪贴板内容、框内 value 都不许进快照 ---- */
  box.value = SECRET;
  const dump = JSON.stringify(api._dump().paste);
  assert.ok(!dump.includes(SECRET), '框内 value 未泄露');
  assert.ok(!dump.includes('秘密'), '剪贴板正文未泄露');
  assert.ok(dump.includes('"tl"'), '只保留长度字段');
  box.value = '';

  /* ---- 9. 搜索框状态(readonly 是「永远粘不进」的硬原因) ---- */
  const probe = await api.snapshot({});
  assert.ok(probe.pasteProbe, '快照含 pasteProbe');
  assert.equal(probe.pasteProbe.box.found, 1, '认到已接管的搜索框');
  assert.equal(probe.pasteProbe.box.ro, 0, '当前框不是 readonly');
  assert.equal(probe.pasteProbe.box.len, 0, '框内 0 字(只报字数)');
  box.readOnly = true;
  assert.equal(api._dump().paste.box.ro, 1, 'readonly 框被标出来');
  box.readOnly = false;
  box.removeAttribute('data-dyc-search');
  assert.equal(api._dump().paste.box.found, 0, '没有接管标记时如实报「没认到」');
  box.setAttribute('data-dyc-search', '1');
  assert.equal(api._dump().paste.box.found, 1, '标记加回来就认到');

  /* ---- 10. Ctrl+V 按键:被拦死时不跟随 paste,要能看出来 ---- */
  const kd = (el, mod) => {
    const ev = new win.KeyboardEvent('keydown', {
      key: 'v', ctrlKey: !!mod.ctrl, metaKey: !!mod.meta, shiftKey: !!mod.shift,
      bubbles: true, cancelable: true
    });
    el.dispatchEvent(ev);
    return ev;
  };
  kd(box, { ctrl: true });
  const k1 = api._dump().paste.key.slice(-1)[0];
  assert.equal(k1.mod, 'c', 'Ctrl+V 记为 c');
  await waitFor(() => k1.dk !== undefined && k1.pa !== undefined, '按键回读完成');
  await sleep(0);

  // 有跟随 paste ⇒ pa=1
  const evK = kd(box, { ctrl: true });
  pasteEvent(box, clip({ 'text/plain': 'z' }));
  const k2 = lastEvKey();
  function lastEvKey() { return api._dump().paste.key.slice(-1)[0]; }
  await waitFor(() => lastEvKey().pa === 1, '跟随 paste 已识别');
  assert.equal(evK.defaultPrevented, false, '本次按键未被拦');

  // 被平台拦死 ⇒ 按键 preventDefault=1,且没有跟随 paste
  const killer = (e) => { e.preventDefault(); };
  win.document.addEventListener('keydown', killer, true);
  kd(box, { ctrl: true });
  const k3 = lastEvKey();
  win.document.removeEventListener('keydown', killer, true);
  await waitFor(() => k3.dk === 1 && k3.pa === 0, '拦死样本回读');
  assert.equal(k3.pa, 0, '按键被拦死时没有跟随 paste');

  // Ctrl+Shift+V 与 Cmd+V 的 mod 要能分清
  kd(box, { ctrl: true, shift: true });
  assert.equal(lastEvKey().mod, 'c+s', 'Ctrl+Shift+V 记为 c+s');
  kd(box, { meta: true });
  assert.equal(lastEvKey().mod, 'm', 'Cmd+V 记为 m');
  // 不带 ctrl/meta 的 v 不记
  const n0 = api._dump().paste.key.length;
  win.document.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'v', bubbles: true, cancelable: true }));
  assert.equal(api._dump().paste.key.length, n0, '裸按 v 不记录');

  /* ---- 11. 报告要能读:六·九 小节存在且把结论说人话 ---- */
  const report = await api.report({});
  assert.ok(report.includes('六·九、粘贴入框自查'), '诊断报告含粘贴小节');
  assert.ok(/types\[/.test(report), '报告里能看到 types');
  assert.ok(/框内字数/.test(report), '报告里能看到前后字数');
  assert.ok(!report.includes(SECRET), '报告同样不泄露正文');

  /* ---- 12. 源码守卫:探针不许把正文写进记录 ---- */
  const body = code.slice(code.indexOf('var pasteEvents = []'), code.indexOf('function collectPasteProbe'));
  assert.ok(body.includes("getData('text/plain')"), '确实读了 text/plain 的分支');
  assert.ok(/\.length/.test(body), '只取长度');
  assert.ok(!/\.value\s*=[^=]/.test(body) && !/innerHTML\s*=/.test(body), '探针不写页面,也不把 value 全文抄进记录');

  /* ---- 13. search.js 的接管点确实会通知诊断包 ---- */
  assert.ok(searchCode.includes('markPasteDiag('), 'search.js 调用了 markPasteDiag');
  assert.ok(searchCode.includes("d.markPaste"), 'markPasteDiag 走诊断包的 markPaste');
  const takeOver = searchCode.slice(searchCode.indexOf('function dycPastePlain'), searchCode.indexOf('function pastePlainInto'));
  assert.ok(takeOver.indexOf('markPasteDiag(') < takeOver.indexOf('pastePlainInto('), '先标记再写入');
  assert.ok(!/trim\(|replace\(/.test(takeOver.replace(/\/\*[\s\S]*?\*\//g, '')), '接管路径不做任何内容加工(不 trim/不 replace)');

  console.log('✓ 自测-诊断粘贴探针 全部通过(' + checks + ' 项断言)');
  process.exit(0);
})().catch((e) => {
  console.error('✗ 自测-诊断粘贴探针 失败:' + (e && e.stack || e));
  process.exit(1);
});
