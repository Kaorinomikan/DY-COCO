/**
 * 自测 · 消息条「替换组」原地改写(src/content/dialog.js)
 * ============================================================
 * 跑法:node scripts/自测-消息条替换组.js
 *
 * 用户口径(2026-12-22):「待命+重讲会连续弹出两个提示」——
 * 进待命(中间态)的气泡还挂着时,若随后的结果(待命 X 后接上 · 第 N 轮)就到了,
 * 直接原地改写同一条气泡,不另起一层;中间态已自然消失则照常新弹。
 * 不传 replaceTag 的消息不受影响。
 */
'use strict';
const SRC_UNDER_TEST = 'src/content/dialog.js';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const CODE = fs.readFileSync(path.resolve(__dirname, '../src/content/dialog.js'), 'utf8');
let passed = 0;
function check(v, m) { assert.ok(v, m); passed++; console.log('通过：' + m); }
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

(async () => {
  const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    url: 'https://example.com/', runScripts: 'outside-only', pretendToBeVisual: true
  });
  const win = dom.window;
  win.chrome = {
    runtime: {
      sendMessage(msg, cb) { if (cb) queueMicrotask(() => cb({ ok: true, items: [] })); },
      lastError: null
    }
  };
  win.eval(CODE);

  const col = () => win.document.querySelector('.dyb-msg-col');
  const live = () => Array.from(col().children).filter((e) => !e._removed);

  win.eval(`toast('待命中 · 等下一个', 'warn', {
    source: '自动循环讲解', count: '共 8 轮', keepHistory: true, histKey: 'autoLoop:fail', replaceTag: 'autoLoop:vigil'
  });`);
  await wait(60);                      // 等两帧入场动画挂上 is-in(实机 3 秒内替换时就是已入场态)
  check(live().length === 1, '第一条(进待命)照常弹出');
  const first = live()[0];
  check(first.classList.contains('dyb-status-warn'), '第一条是 warn 态');
  check(first._replaceTag === 'autoLoop:vigil', '气泡记下替换组');
  check(first.classList.contains('is-in'), '前置:第一条已入场');

  win.eval(`toast('商品甲', 'success', {
    source: '自动循环讲解', count: '待命 1 秒后接上 · 第 8 轮', keepHistory: true, histKey: 'autoLoop:cycle', replaceTag: 'autoLoop:vigil'
  });`);
  check(live().length === 1, '同组结果到来:仍只有一条气泡(没有连弹两条)');
  check(live()[0] === first, '是原地改写同一条节点(不是删旧建新)');
  check(!/待命中/.test(first.textContent) && /商品甲/.test(first.textContent)
    && /待命 1 秒后接上 · 第 8 轮/.test(first.textContent), '文案已原地换成结果');
  check(first.classList.contains('dyb-status-success') && first._type === 'success', '类型从 warn 改成 success');
  check(first.classList.contains('is-in'), '改写后仍在场(不重新播入场动画)');

  /* 不同组照常堆叠,互不影响 */
  win.eval(`toast('别的功能', 'info', { source: '全能搜索', replaceTag: 'other' });`);
  check(live().length === 2, '不同替换组各自成层');

  /* 中间态已退场(>3 秒自然回收)后,结果照常新弹一条 */
  win.__first = first;
  win.eval('dropStatus(window.__first);');
  check(live().length === 1, '前置:原气泡已退场');
  win.eval(`toast('商品乙', 'success', {
    source: '自动循环讲解', count: '待命 30 秒后接上 · 第 9 轮', keepHistory: true, histKey: 'autoLoop:cycle', replaceTag: 'autoLoop:vigil'
  });`);
  check(live().length === 2 && live()[0] !== first, '中间态已消失:结果照常新弹一条');

  /* 不传 replaceTag 的旧调用行为不变 */
  const before = live().length;
  win.eval(`toast('普通提示', 'alert', { source: '别的功能' });`);
  check(live().length === before + 1, '不传 replaceTag:照常新起一层(旧行为不变)');

  win.close();
  console.log('消息条替换组自测:' + passed + '/' + passed + ' 通过');
})().catch((e) => { console.error(e); process.exit(1); });
