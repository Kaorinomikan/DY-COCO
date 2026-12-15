'use strict';

/**
 * 自测 · 面料材质「智能填写」只挂在真正的面料成分控件旁(2026-12-16 建)
 *
 * 用户反馈:不需要填面料的品类页面也冒出智能填写框,而且框占了一大块。
 * 根因是「找控件」的三条路太宽:
 *   · 标签回溯用「包含面料材质」在整页文本里找 —— 一段说明文里有这几个字也算标签,
 *     再往上随便抓一个下拉就挂上了;
 *   · 芯片反找用「中文名+%」匹配一切 —— 「佣金 5%」这类文字也会被当成材料芯片;
 *   · 控件消失/被禁用后 mount 直接 return,旧框留在页面上;
 *   · 控件包在 <label> 里时把自建框塞进 label,点整行标签就会聚焦到自建输入框。
 *
 * 本脚本逐条钉死:
 *   ① 无关页面(只有说明文字/普通下拉/百分比文案)→ 不挂;
 *   ② 标签行里有多个下拉 / 单个普通下拉 → 不挂;
 *   ③ 真实面料成分控件(类名命中 / 匿名双芯片)→ 照常挂;
 *   ④ 禁用控件 → 不挂;挂了之后控件被移除或被禁用 → 旧框自动撤下;
 *   ⑤ 控件在 <label> 里 → 自建框挂到 label 外面。
 *
 * 用法:node scripts/自测-面料误挂.js
 */

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

const SRC_UNDER_TEST = 'src/content/fabric-smart-fill.js';

let JSDOM;
try { ({ JSDOM } = require('jsdom')); }
catch (_) { ({ JSDOM } = require('C:/Users/79412/.workbuddy/binaries/node/workspace/node_modules/jsdom')); }

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
let fail = 0;
const failures = [];
async function check(name, fn) {
  try { await fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; failures.push(name + ' —— ' + e.message); console.log('  ✗ ' + name); }
}

function wrap(body) {
  return `<!doctype html><html><body><div id="goodsEditScrollContainer">${body}</div></body></html>`;
}

/** 搭独立环境并加载被测脚本 */
function makeEnv(body, opts) {
  opts = opts || {};
  const dom = new JSDOM(wrap(body), {
    url: 'https://fxg.jinritemai.com/ffa/g/create?product_id=1&cid=2',
    runScripts: 'outside-only'
  });
  const win = dom.window;
  const doc = win.document;
  const logs = [];
  const messages = [];
  win.chrome = { runtime: { id: 'selftest', lastError: null, sendMessage() {} } };
  win.dycReadFlags = () => Promise.resolve({ fabricSmartFill: true });
  win.dycWatchFlags = () => {};
  win.isVisible = () => true;
  win.findAllByText = () => { throw new Error('不应再走 findAllByText 包含式找标签'); };
  win.debugLog = (m) => logs.push(String(m));
  win.setStatus = (v, k, o) => messages.push({ v, k, o });
  win.DYC_PAGE_PATTERNS = { goodsEdit: /^https:\/\/fxg\.jinritemai\.com\/ffa\/g\/create/ };
  if (opts.beforeEval) opts.beforeEval(win, doc);
  win.eval(read(SRC_UNDER_TEST));
  return { win, doc, logs, messages, box: () => doc.querySelector('[data-dyc-fabric-box]') };
}

async function waitFor(fn, timeout) {
  const end = Date.now() + (timeout || 1500);
  while (Date.now() < end) {
    if (fn()) return true;
    await sleep(40);
  }
  return !!fn();
}

/* 真实面料成分控件(与真机/既有自测同构) */
const REAL_ROW = `
  <div class="form-row">
    <div class="label"><span class="req">*</span> 面料材质</div>
    <div class="aurora-dorami-composition-select" role="combobox">
      <div class="composition-selection"></div>
      <input class="aurora-select-selection-search-input">
      <div class="composition-percent-wrap"></div>
    </div>
  </div>`;

(async function main() {
  console.log('\n【一】不用面料的页面不许挂');

  await check('只有说明文字里出现「面料材质」+ 普通下拉 → 不挂', async () => {
    const env = makeEnv(`
      <div class="tip-row">
        <p class="guide-note">温馨提醒：面料材质、洗涤方式等信息请按实物如实填写。</p>
        <div class="ecom-g-select">
          <div class="ecom-g-select-selector"><input class="ecom-g-select-selection-search-input"></div>
          <span class="ecom-g-select-selection-item">请选择</span>
        </div>
      </div>`);
    await sleep(1200);
    assert.equal(env.box(), null, '说明文案被当成了标签,误挂了一个智能填写框');
    env.win.close();
  });

  await check('独立短标签「面料材质」旁只有一个普通下拉(非成分控件) → 不挂', async () => {
    const env = makeEnv(`
      <div class="form-row">
        <div class="label">面料材质</div>
        <div class="ecom-g-select">
          <div class="ecom-g-select-selector"><input class="ecom-g-select-selection-search-input"></div>
          <span class="ecom-g-select-selection-item">请选择</span>
        </div>
      </div>`);
    await sleep(1200);
    assert.equal(env.box(), null, '普通属性下拉被误当成了面料成分控件');
    env.win.close();
  });

  await check('标签这一行里出现两个下拉(说不上是哪一个) → 不挂', async () => {
    const env = makeEnv(`
      <div class="form-row">
        <div class="label">面料材质</div>
        <div class="aurora-select" role="combobox"><input class="aurora-select-input"></div>
        <div class="aurora-select" role="combobox"><input class="aurora-select-input"></div>
      </div>`);
    await sleep(1200);
    assert.equal(env.box(), null, '一行多个下拉时硬猜了一个挂上去');
    env.win.close();
  });

  await check('「佣金 5%」这类百分比文字 + 输入框 → 不挂', async () => {
    const env = makeEnv(`
      <div class="price-row">
        <span class="fee">佣金 5%</span>
        <div class="input-wrap"><input class="fee-input" value="20"></div>
      </div>`);
    await sleep(1200);
    assert.equal(env.box(), null, '百分比文案被当成了材料芯片,误挂到佣金输入框旁');
    env.win.close();
  });

  console.log('\n【二】真实面料成分控件照常挂');

  await check('类名命中的面料成分控件 → 挂上,并贴着控件', async () => {
    const env = makeEnv(REAL_ROW);
    assert.ok(await waitFor(() => env.box()), '真实面料行没有挂上智能填写框');
    const box = env.box();
    const ctrl = env.doc.querySelector('.aurora-dorami-composition-select');
    assert.equal(box.previousElementSibling, ctrl, '自建框没贴在控件后面');
    assert.ok(env.logs.some((l) => /已定位面料控件\(命中类名\)/.test(l)), '挂载日志没写命中路线');
    env.win.close();
  });

  await check('没有类名也没有标签、但同一容器里有多枚「材料名+%」芯片 → 仍能挂', async () => {
    const env = makeEnv(`
      <div class="anonymousRow">
        <span class="anonymousLabel">其他属性</span>
        <div class="anonymousControl">
          <span class="chip-a">棉 97%</span><i class="chip-a-close"></i>
          <span class="chip-b">氨纶 3%</span><i class="chip-b-close"></i>
          <input class="plainInput">
        </div>
      </div>`);
    assert.ok(await waitFor(() => env.box()), '匿名双芯片反找没生效 —— 既有兜底被削过头了');
    assert.equal(env.box().previousElementSibling, env.doc.querySelector('.anonymousControl'));
    env.win.close();
  });

  console.log('\n【三】禁用 / 失效的控件');

  await check('面料控件被禁用(不适用当前类目) → 不挂', async () => {
    const env = makeEnv(`
      <div class="form-row">
        <div class="label">面料材质</div>
        <div class="aurora-dorami-composition-select is-disabled" role="combobox">
          <div class="composition-selection"></div>
          <input class="aurora-select-selection-search-input" readonly>
        </div>
      </div>`);
    await sleep(1200);
    assert.equal(env.box(), null, '禁用状态的面料控件旁还挂了智能填写框');
    env.win.close();
  });

  await check('挂上之后控件被移除(切到不需要面料的类目) → 旧框自动撤下', async () => {
    const env = makeEnv(REAL_ROW);
    assert.ok(await waitFor(() => env.box()), '前置:真实面料行应先挂上');
    env.doc.querySelector('.aurora-dorami-composition-select').remove();
    assert.ok(env.box(), '前置:控件单独没了,箱体应还在原处(才测得到主动撤下)');
    assert.ok(await waitFor(() => !env.box(), 2000), '控件没了,旧的自建框还留在页面上');
    assert.ok(env.logs.some((l) => /控件不在或不适用,已撤下自建框/.test(l)), '撤下时没写日志');
    env.win.close();
  });

  await check('挂上之后控件被禁用 → 旧框自动撤下', async () => {
    const env = makeEnv(REAL_ROW);
    assert.ok(await waitFor(() => env.box()), '前置:真实面料行应先挂上');
    env.doc.querySelector('.form-row').classList.add('is-disabled');
    assert.ok(await waitFor(() => !env.box(), 2000), '控件被禁用后旧的自建框还在');
    env.win.close();
  });

  console.log('\n【四】自建框不塞进 <label> 里');

  await check('控件被 <label> 包着时,自建框挂在 label 外面', async () => {
    const env = makeEnv(`
      <div class="form-row">
        <label class="field-label">
          <span>面料材质</span>
          <div class="aurora-dorami-composition-select" role="combobox">
            <div class="composition-selection"></div>
            <input class="aurora-select-selection-search-input">
          </div>
        </label>
      </div>`);
    assert.ok(await waitFor(() => env.box()), '没有挂上智能填写框');
    const box = env.box();
    assert.equal(box.closest('label'), null, '自建框被塞进了 <label>,点整行标签就会聚焦展开说明面板');
    assert.equal(box.parentNode, env.doc.querySelector('.form-row'), '自建框没挂到 label 外面那一层');
    env.win.close();
  });

  console.log('\n────────────────────────────────────────');
  console.log('  通过 ' + pass + ' / 失败 ' + fail);
  if (fail) {
    failures.forEach((f) => console.log('  ✗ ' + f));
    process.exitCode = 1;
  } else {
    console.log('  全部通过。');
  }
})();
