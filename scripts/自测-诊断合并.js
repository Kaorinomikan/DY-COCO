/**
 * 自测 · 诊断一键（2026-11-30 建）
 *
 * 这一轮把三处「两个动作」各自合成一个：
 *   ① 页面调试面板：复制诊断报告 + 导出页面结构 → 一键「复制诊断信息」
 *   ② 弹窗调试子面板：同上（只剩 buildDiagBox）
 *   ③ 反馈表单：两行勾选 → 一行勾选 + 问号说明
 *
 * ★ 最容易「看着合了、其实丢了一半」的地方是 collectBundle 的拼接：
 *   结构采集是异步且可能失败的，一旦有人把失败分支写成 return，
 *   诊断报告会跟着一起丢 —— 那等于把最贵的主证据（操作轨迹）丢了。
 *   所以这里用假 env 直接跑 collectBundle，把三条分支都钉住。
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const read = (rel) => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');
const source = read('src/content/debug-panel.js');

/** 从生产源码里抠出 collectBundle（避免复制一份实现来自测自己） */
function pickFn(src, name) {
  const m = src.match(new RegExp('  function ' + name + '\\([^]*?\\n  \\}\\n'));
  assert.ok(m, '找不到生产函数 ' + name);
  return m[0];
}

function makeBundleEnv(opts) {
  const ctx = vm.createContext({
    Promise,
    window: opts.diag === null ? {} : { __dycDiag: opts.diag },
    buildReport: opts.buildReport,
    collectStructure: opts.collectStructure
  });
  vm.runInContext(pickFn(source, 'collectBundle'), ctx);
  return ctx;
}

const cases = [];
function check(name, fn) { cases.push({ name, fn }); }

check('两段都成功：诊断报告在前、页面结构在后，用分隔线相连', async () => {
  const ctx = makeBundleEnv({
    diag: { report: () => 'x' },
    buildReport: () => Promise.resolve('# 诊断报告\n轨迹 3 条'),
    collectStructure: (cb) => cb({ ok: true, text: '# DY-COCO 页面结构报告\n骨架 12 节点' })
  });
  const out = await vm.runInContext('collectBundle()', ctx);
  assert.ok(out.startsWith('# 诊断报告'), '诊断报告必须是第一段');
  assert.ok(out.includes('\n\n---\n\n'), '两段之间要有分隔线');
  assert.ok(out.indexOf('页面结构报告') > out.indexOf('# 诊断报告'), '结构段在后');
  assert.ok(out.includes('轨迹 3 条') && out.includes('骨架 12 节点'), '两段内容都在');
});

check('结构采集失败：仍交付完整诊断报告，并如实写明结构未取到的原因', async () => {
  const ctx = makeBundleEnv({
    diag: { report: () => 'x' },
    buildReport: () => Promise.resolve('# 诊断报告\n错误 2 条'),
    collectStructure: (cb) => cb({ ok: false, error: '注入页面结构探针失败' })
  });
  const out = await vm.runInContext('collectBundle()', ctx);
  assert.ok(out.includes('错误 2 条'), '结构失败不能连带丢掉诊断报告');
  assert.ok(out.includes('页面结构未取到'), '要明确说结构没取到');
  assert.ok(out.includes('注入页面结构探针失败'), '要带原因，不能只说失败');
});

check('诊断报告失败：仍交付页面结构，并标明上半段失败', async () => {
  const ctx = makeBundleEnv({
    diag: { report: () => 'x' },
    buildReport: () => Promise.reject(new Error('内核忙')),
    collectStructure: (cb) => cb({ ok: true, text: '# DY-COCO 页面结构报告' })
  });
  const out = await vm.runInContext('collectBundle()', ctx);
  assert.ok(out.includes('诊断报告生成失败'), '要如实标明失败');
  assert.ok(out.includes('内核忙'), '要带原因');
  assert.ok(out.includes('页面结构报告'), '结构段照常交付');
});

check('诊断内核不在场：reject（这是真采不了，不能假装成功）', async () => {
  const ctx = makeBundleEnv({
    diag: null,
    buildReport: () => Promise.resolve(''),
    collectStructure: () => {}
  });
  await assert.rejects(() => vm.runInContext('collectBundle()', ctx), /诊断内核/);
});

check('页面调试面板：只剩一枚诊断按钮，且不再保留旧的两个入口', () => {
  assert.ok(!/id="dyb-debug-probe"/.test(source), '导出页面结构按钮应已移除');
  assert.ok(/id="dyb-debug-report"[^>]*>复制诊断信息</.test(source), '合并按钮文案应为「复制诊断信息」');
  assert.ok(/dyc:requestReport/.test(source), '弹窗遥控入口的消息类型不变（兼容旧调用方）');
});

check('弹窗：只有一个诊断盒，文案与超时按合并后口径', () => {
  const popup = read('src/popup/popup.js');
  assert.ok(/function buildDiagBox\(\)/.test(popup), '应有 buildDiagBox');
  assert.ok(!/function buildProbeBox|function buildReportBox/.test(popup), '旧的两个盒应已删除');
  assert.equal((popup.match(/buildDiagBox\(\)/g) || []).length >= 2, true, 'buildDebugPanel 要挂它');
  assert.ok(/btn\.textContent = '复制诊断信息'/.test(popup), '按钮文案');
  assert.ok(/\}, 15000\);/.test(popup), '超时 15 秒（结构探针最坏 8 秒 + 报告）');
});

check('反馈浮层：一行一个勾 + 问号说明，提交时两路共用同一个勾', () => {
  const panel = read('src/feedback/panel.js');
  assert.ok(!/data-domck/.test(panel), '页面结构那行的勾选应已移除');
  assert.equal((panel.match(/<div class="diag">/g) || []).length, 1, '只留一行');
  assert.ok(/data-diag-help/.test(panel) && /data-diag-tip/.test(panel), '问号与说明都要在');
  assert.ok(/var wantAttach = !!\(elDiagCk && elDiagCk\.checked\)/.test(panel), '一个勾说了算');
  assert.ok(/collectDiag\(wantAttach\)[\s\S]{0,80}collectDomStruct\(wantAttach\)/.test(panel),
    '诊断与结构必须用同一个 want');
});

check('反馈浮层：每个 $([data-*]) 选择器都能在模板里找到对应节点', () => {
  // 合并时最容易犯的错是「变量名改了、模板没跟上」—— $ 返回 null 后
  // addEventListener 直接抛错，整个面板白屏。这里逐个核对，成本低、收益高。
  const panel = read('src/feedback/panel.js');
  const keys = [...panel.matchAll(/\$\('\[data-([a-z0-9-]+)\]'\)/g)].map((m) => m[1]);
  assert.ok(keys.length > 10, '选择器数量异常');
  for (const k of keys) {
    const hits = (panel.match(new RegExp('data-' + k + '[=\\s>]', 'g')) || []).length;
    assert.ok(hits >= 1, '模板里缺少 data-' + k);
  }
});

check('反馈独立窗：脚本读的每个 id 都在 HTML 里', () => {
  const html = read('src/feedback/feedback.html');
  const js = read('src/feedback/feedback.js');
  const ids = [...new Set([...js.matchAll(/\$\('([a-z0-9-]+)'\)/g)].map((m) => m[1]))];
  for (const id of ids) {
    assert.ok(new RegExp('id="' + id + '"').test(html), 'HTML 里缺少 id="' + id + '"');
  }
});

check('反馈独立窗：同样合并（HTML 与脚本一致）', () => {
  const html = read('src/feedback/feedback.html');
  assert.ok(!/id="domck"/.test(html), '独立窗也不该再有页面结构勾选');
  assert.ok(/id="diag-help"/.test(html) && /id="diag-tip"/.test(html), '问号与说明都在');
  const js = read('src/feedback/feedback.js');
  assert.ok(!/\$\('domck'\)/.test(js), '脚本不能再读 domck');
  assert.ok(/var wantAttach = !!\(\$\('diag'\)/.test(js), '独立窗也共用一个勾');
});

(async function () {
  let pass = 0;
  for (const c of cases) {
    try {
      await c.fn();
      pass++;
    } catch (e) {
      console.error('✗ ' + c.name);
      console.error('  ' + (e && e.message));
      process.exitCode = 1;
    }
  }
  if (process.exitCode) {
    console.error('\n诊断合并自测失败：' + pass + '/' + cases.length);
    return;
  }
  console.log('诊断合并自测通过：' + pass + ' 项（collectBundle 三分支 + 三处入口合并）');
})();
