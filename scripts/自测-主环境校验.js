'use strict';

/**
 * 主环境脚本 · 消息来源与转发目标校验自测（2026-12-07）。
 *
 * 主环境（MAIN world）脚本和平台页面共享同一个执行环境：页面里任何一个脚本、
 * 包括嵌入的跨域框架，都能往 window 发消息。所以这两类校验必须存在：
 *   ① 消息只认本窗口自己发的（ev.source === window）；
 *   ② 代为转发的请求只许打平台自己的接口域名（不能用页面的登录态当通用代理）。
 *
 * 覆盖：stock-net-probe-main.js（行为）+ wx-link-main.js / fabric-smart-fill-main.js（接线）。
 * 约束：jsdom 环境，XHR 为桩，不访问网络。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function loadJsdom() {
  try { return require('jsdom'); } catch (_) {
    const root = 'C:/Users/79412/.workbuddy/binaries/node/workspace/node_modules';
    return require(path.join(root, 'jsdom'));
  }
}

const { JSDOM } = loadJsdom();
const root = path.resolve(__dirname, '..');
const PAGE = 'https://fxg.jinritemai.com/ffa/g/list';

/** 在指定页面上跑一份主环境脚本，返回 window 与桩计数。 */
function loadMainScript(file) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: PAGE, runScripts: 'outside-only', pretendToBeVisual: true
  });
  const win = dom.window;
  const hits = { xhr: 0, lastUrl: '', replies: [] };

  class StubXHR {
    constructor() { this.readyState = 0; }
    open(method, url) { hits.xhr++; hits.lastUrl = url; this.__m = method; }
    setRequestHeader() {}
    send() {
      this.readyState = 4;
      this.status = 200;
      this.responseText = '{}';
      if (typeof this.onreadystatechange === 'function') this.onreadystatechange();
    }
  }
  win.XMLHttpRequest = StubXHR;
  win.addEventListener('message', (ev) => {
    const d = ev && ev.data;
    if (d && d.source === 'DYC_STOCK_PROBE') hits.replies.push(d);
  });

  const code = fs.readFileSync(path.join(root, 'src', file), 'utf8');
  vm.runInContext(code, dom.getInternalVMContext(), { filename: file });
  return { win, hits, dom };
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try { await fn(); passed++; console.log('通过：' + name); }
  catch (error) { failed++; console.error('失败：' + name + '：' + (error && error.message || error)); }
}

const probe = loadMainScript('content/stock-net-probe-main.js');
const tick = () => new Promise((r) => setTimeout(r, 0));
/* 回执走 window.postMessage，派发时机由 JS 事件循环决定：只 await 一拍偶尔
 * 会抢在消息落地之前断言（2026-12-10 实测同一份代码时红时绿，主干上也会红）。
 * 这里改成「最多等 1 秒，拿到就返回」，断言本身一个字没放宽。 */
const waitFor = async (fn, ms = 1000) => {
  const until = Date.now() + ms;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > until) return null;
    await tick();
  }
};

(async () => {

/* ---------------- ① 转发目标白名单 ---------------- */

await test('白名单放行：同源与平台各域、必须 https', () => {
  const allow = probe.win.__dycStockSendAllowed;
  assert.equal(typeof allow, 'function', '脚本应暴露白名单判据给自测');
  ['/api/x', PAGE + '/x', '/shop-faas/mmecnodematerial/product?token=&productId=1',
    'https://compass.jinritemai.com/shop/x', 'https://buyin.jinritemai.com/dashboard/x',
    'https://ark.xiaohongshu.com/api/x', 'https://pgy.xiaohongshu.com/x',
    'https://store.weixin.qq.com/shop/x', 'https://channels.weixin.qq.com/x'
  ].forEach((u) => assert.equal(allow(u), true, '应放行：' + u));
});

await test('白名单拦住：非平台域名、非 https、伪装地址', () => {
  const allow = probe.win.__dycStockSendAllowed;
  ['https://evil.example.com/x', 'http://fxg.jinritemai.com/x', 'https://jinritemai.com.evil.cn/x',
    'https://evil-jinritemai.com/x', 'javascript:alert(1)', '//evil.example.com/x', '', null
  ].forEach((u) => assert.equal(allow(u), false, '应拦下：' + String(u)));
});

/* ---------------- ② 只认本窗口自己发的消息 ---------------- */

function sendTo(win, data, source) {
  const ev = new win.MessageEvent('message', { data: data, source: source });
  win.dispatchEvent(ev);
}

const CMD = { source: 'DYC_STOCK_PROBE_CMD', type: 'send', id: 1, url: PAGE + '/api/x', method: 'GET', body: null, credentials: true };

await test('本窗口发的转发命令 → 真的发出去', () => {
  const before = probe.hits.xhr;
  sendTo(probe.win, CMD, probe.win);
  assert.equal(probe.hits.xhr, before + 1, '应发出一次 XHR');
  assert.match(probe.hits.lastUrl, /\/api\/x$/);
});

await test('别的窗口（页面里的跨域框架）发同样的命令 → 一律不理', () => {
  const before = probe.hits.xhr;
  const other = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://ads.example.com/' }).window;
  sendTo(probe.win, CMD, other);
  sendTo(probe.win, { source: 'DYC_STOCK_PROBE_CMD', type: 'arm', ttl: 60000 }, other);
  assert.equal(probe.hits.xhr, before, '来源不是本窗口就不该发任何请求');
});

await test('本窗口发、但目标是站外域名 → 拒绝并回一条明确失败', async () => {
  const before = probe.hits.xhr;
  const beforeReplies = probe.hits.replies.length;
  sendTo(probe.win, Object.assign({}, CMD, { id: 9, url: 'https://evil.example.com/steal' }), probe.win);
  assert.equal(probe.hits.xhr, before, '不该向站外发请求');
  await tick();   // 回执走 window.postMessage，异步派发
  const reply = await waitFor(() =>
    probe.hits.replies.slice(beforeReplies).find((r) => r.type === 'sendResult' && r.id === 9));
  assert.ok(reply, '应回一条 sendResult，别让调用方干等超时');
  assert.equal(reply.status, 0);
  assert.match(reply.text, /允许范围/);
});

/* ---------------- ③ 另两个脚本的接线 ---------------- */

await test('微信小店商品链接脚本：消息监听取来源', () => {
  const src = fs.readFileSync(path.join(root, 'src/content/wx-link-main.js'), 'utf8');
  const at = src.indexOf("window.addEventListener('message'");
  assert.ok(at > 0, '应有消息监听');
  const block = src.slice(at, at + 500);
  assert.match(block, /(?:e|ev|event)\.source\s*(?:&&\s*(?:e|ev|event)\.source\s*!==\s*window|!==\s*window)/,
    '消息监听的第一个判断必须是来源校验');
});

await test('面料智能填写脚本：消息监听取来源', () => {
  const src = fs.readFileSync(path.join(root, 'src/content/fabric-smart-fill-main.js'), 'utf8');
  const at = src.indexOf("window.addEventListener('message'");
  assert.ok(at > 0, '应有消息监听');
  const block = src.slice(at, at + 400);
  assert.match(block, /ev\.source\s*(?:&&\s*ev\.source\s*!==\s*window|!==\s*window)/,
    '消息监听的第一个判断必须是来源校验');
});

})().then(() => {
  console.log('');
  console.log('主环境校验自测：' + passed + ' 通过，' + failed + ' 失败。');
  process.exit(failed ? 1 : 0);
});
