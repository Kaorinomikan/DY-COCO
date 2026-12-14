/**
 * 反馈来源 · 入库字段与报告标注（2026-12-14 用户定）
 * ============================================================
 * 被测文件：src/background/service-worker.js（scrubPageUrl / resolveSourceUrl / submitFeedback）
 *           src/content/diag.js（诊断报告「来源」行）
 *
 * 为什么要有它：反馈表原先没有来源列，出处只藏在 diag.env.url；
 * 用户取消勾选诊断 ⇒ 这条反馈查不到是在哪个页面提的。
 * 2026-12-14 就因把抖店百应中控台当成微信，整轮评审归因跑偏。
 *
 * 覆盖：
 *   A. 脱敏 —— 查询串/锚点一律不落库；只留 origin+pathname；非 http(s) 不记
 *   B. 解析 —— 面板（宿主页）/ 独立窗（按 sourceTabId 回查）/ 关掉的标签页
 *   C. 报告 —— 摘要区必须单列「来源」行，且内容已脱敏
 *
 * 用法：node scripts/自测-反馈来源.js  （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const vm = require('vm');
const assert = require('assert');

const SW = 'src/background/service-worker.js';
const DIAG = 'src/content/diag.js';

const swCode = fs.readFileSync(SW, 'utf8');
const a = swCode.indexOf('function scrubPageUrl');
const b = swCode.indexOf('async function submitFeedback');
assert.ok(a > 0 && b > a, 'service-worker 里找不到 scrubPageUrl / submitFeedback');

const sandbox = {
  URL,
  console,
  chrome: { tabs: { get: () => {} } },
  // chromeCb 只在回查标签页时用到：把回调立即当成功调用
  chromeCb: (fn) => new Promise((resolve, reject) => {
    try { fn(resolve); } catch (e) { reject(e); }
  })
};
vm.createContext(sandbox);
vm.runInContext(swCode.slice(a, b) + '\nthis.scrubPageUrl = scrubPageUrl; this.resolveSourceUrl = resolveSourceUrl;', sandbox);

let failures = 0;
const cases = [];
function check(name, fn) { cases.push([name, fn]); }

/* ---------------- A. 脱敏 ---------------- */
check('查询串与锚点全部丢弃', () => {
  const got = sandbox.scrubPageUrl('https://buyin.jinritemai.com/dashboard/live/control?btm_ppre=abc&btm_show_id=123#/x');
  assert.equal(got, 'https://buyin.jinritemai.com/dashboard/live/control');
});

check('只剩锚点也丢弃', () => {
  assert.equal(sandbox.scrubPageUrl('https://fxg.jinritemai.com/ffa/g/list#top'), 'https://fxg.jinritemai.com/ffa/g/list');
});

check('扩展页不冒充来源', () => {
  assert.equal(sandbox.scrubPageUrl('chrome-extension://abcdef/src/feedback/feedback.html?v=1&sourceTabId=7'), '');
});

check('空值 / 非法值不报错', () => {
  assert.equal(sandbox.scrubPageUrl(''), '');
  assert.equal(sandbox.scrubPageUrl(null), '');
  assert.equal(sandbox.scrubPageUrl(undefined), '');
  assert.equal(sandbox.scrubPageUrl('not a url'), '');
});

check('超长路径截到 300 字以内', () => {
  const got = sandbox.scrubPageUrl('https://a.example.com/' + 'x'.repeat(600));
  assert.ok(got.length <= 300, '长度 ' + got.length);
  assert.ok(got.startsWith('https://a.example.com/'), got.slice(0, 40));
});

/* ---------------- B. 解析来源 ---------------- */
check('调用方已带 source_url → 只脱敏', async () => {
  const got = await sandbox.resolveSourceUrl({ tab: { url: 'https://other.example.com/x' } },
    { source_url: 'https://buyin.jinritemai.com/dashboard/live/control?id=9' });
  assert.equal(got, 'https://buyin.jinritemai.com/dashboard/live/control');
});

check('面板在宿主页里提交 → 直接用 sender.tab', async () => {
  const got = await sandbox.resolveSourceUrl(
    { tab: { url: 'https://buyin.jinritemai.com/dashboard/live/control?x=1' } }, {});
  assert.equal(got, 'https://buyin.jinritemai.com/dashboard/live/control');
});

check('独立窗提交 → 按 sourceTabId 回查宿主页', async () => {
  let asked = null;
  sandbox.chrome.tabs.get = (id, done) => { asked = id; done({ url: 'https://fxg.jinritemai.com/ffa/content-tool/live/control?a=1' }); };
  const got = await sandbox.resolveSourceUrl(
    { tab: { url: 'chrome-extension://abcdef/src/feedback/feedback.html?sourceTabId=42' } }, {});
  assert.equal(asked, 42, '应回查 sourceTabId=42');
  assert.equal(got, 'https://fxg.jinritemai.com/ffa/content-tool/live/control');
});

check('回查时标签页已关 → 留空且不抛', async () => {
  sandbox.chrome.tabs.get = () => { throw new Error('No tab with id: 42'); };
  const got = await sandbox.resolveSourceUrl(
    { tab: { url: 'chrome-extension://abcdef/src/feedback/feedback.html?sourceTabId=42' } }, {});
  assert.equal(got, '');
});

check('sourceTabId 非法 / 缺失 → 留空', async () => {
  assert.equal(await sandbox.resolveSourceUrl(
    { tab: { url: 'chrome-extension://abcdef/src/feedback/feedback.html?sourceTabId=abc' } }, {}), '');
  assert.equal(await sandbox.resolveSourceUrl(
    { tab: { url: 'chrome-extension://abcdef/src/feedback/feedback.html' } }, {}), '');
  assert.equal(await sandbox.resolveSourceUrl(null, {}), '');
});

/* ---------------- 接线守卫 ---------------- */
check('submitFeedback 带 sender 且会补 source_url', () => {
  assert.ok(/async function submitFeedback\(record, sender\)/.test(swCode), '签名应为 (record, sender)');
  const body = swCode.slice(swCode.indexOf('async function submitFeedback'), swCode.indexOf('async function submitFeedback') + 700);
  assert.ok(/if \(!record\.source_url\)/.test(body), '缺来源时应尝试补齐');
  assert.ok(/resolveSourceUrl\(sender, record\)/.test(body), '应走 resolveSourceUrl');
});

check('消息入口把 sender 传进去', () => {
  assert.ok(/submitFeedback\(msg\.record, sender\)/.test(swCode), '调用点应传 sender');
});

/* ---------------- C. 诊断报告 ---------------- */
const diagCode = fs.readFileSync(DIAG, 'utf8');
check('诊断报告摘要区单列「来源」行', () => {
  assert.ok(/\*\*来源\*\*:/.test(diagCode), '报告应有一行 **来源**:');
  const i = diagCode.indexOf("L.push('**来源**:");
  assert.ok(i > 0, '找不到来源行');
  const seg = diagCode.slice(i, i + 200);
  assert.ok(/env\.url/.test(seg), '来源行应取 env.url（已脱敏）');
  const envSeg = diagCode.slice(diagCode.indexOf('function collectEnv'), diagCode.indexOf('function collectEnv') + 900);
  assert.ok(/scrubUrl\(/.test(envSeg), 'env.url 必须经 scrubUrl 脱敏');
});

(async function run() {
  for (const [name, fn] of cases) {
    try { await fn(); console.log('  ✓ ' + name); }
    catch (e) { failures++; console.error('  ✗ ' + name + ' → ' + e.message); }
  }
  if (failures) {
    console.error('反馈来源：' + failures + ' 项失败');
    process.exit(1);
  }
  console.log('反馈来源：脱敏 5 · 解析 5 · 接线 2 · 报告 1 —— 全绿');
})();
