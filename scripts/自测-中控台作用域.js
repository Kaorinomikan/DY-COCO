/**
 * 中控台作用域（2026-11-05 用户报：浮动按钮跑到中控台外面还在）
 * ============================================================
 * 被测文件：src/content/flags.js（判定 + 订阅）、
 *           src/live/{auto-loop-lecture,lucky-bag,auto-refresh,cart-paste,search}.js（接入）
 *
 * 现象：中控台是 Garfish 微前端，pushState 换路由**不重载 document**。
 *   从 /live/control 切到橱窗商品管理（buyin…/shopwindow/goods-list）后，
 *   福袋圆钮、自动刷新灯、循环讲解圆钮、粘贴加车按钮都还在，
 *   循环讲解甚至把橱窗商品表格当成小黄车行在扫。
 *
 * 覆盖：
 *   A. 判定口径 —— 只认两个中控台入口；别的抖店/罗盘/微店页面一律 false
 *   B. 订阅行为 —— 首次立即回调；同一作用域不重复回调；翻转才回调；单订阅抛错不影响别人
 *   C. 模块接入 —— 五个中控台专属模块都必须注册作用域守卫（防以后新增模块漏接或被人改回去）
 *   D. 福袋的开关回声 —— 不在中控台时改开关，不许把圆钮又建回来
 *
 * 做法沿用 scripts/自测-小黄车自动刷新.js：按函数名抠源码 → 最小垫片上求值 → 断言。
 * 用法：node scripts/自测-中控台作用域.js  （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert/strict');

const ROOT = path.join(__dirname, '..');
const FLAGS = path.join(ROOT, 'src/content/flags.js');
const flagsCode = fs.readFileSync(FLAGS, 'utf8');

let pass = 0;
function ok(name) { pass++; console.log('  ✓ ' + name); }

/** 按函数名从源码里抠出整段（含嵌套大括号） */
function sliceFn(code, name) {
  const start = code.indexOf('function ' + name + '(');
  assert.ok(start > 0, '源码里没找到 ' + name);
  let depth = 0, opened = false;
  for (let i = start; i < code.length; i++) {
    if (code[i] === '{') { depth++; opened = true; }
    else if (code[i] === '}') { depth--; if (opened && depth === 0) return code.slice(start, i + 1); }
  }
  throw new Error(name + ' 没有闭合');
}

/* ---------------- 垫片 ---------------- */
const intervals = [];
const win = { addEventListener() {}, removeEventListener() {}, __DYC_PAGE_WATCH__: null };
const ctx = vm.createContext({
  window: win,
  location: { href: 'https://buyin.jinritemai.com/dashboard/live/control' },
  setInterval(fn) { intervals.push(fn); return intervals.length; },
  clearInterval() {},
  console: { log() {}, warn() {} }
});
vm.runInContext(sliceFn(flagsCode, 'dycIsLiveControl'), ctx);
vm.runInContext(sliceFn(flagsCode, 'dycPageScopeMatch'), ctx);
vm.runInContext(sliceFn(flagsCode, 'dycWatchPageScope'), ctx);
vm.runInContext(sliceFn(flagsCode, 'dycWatchLiveScope'), ctx);

console.log('A. 判定口径');
{
  const yes = [
    'https://buyin.jinritemai.com/dashboard/live/control',
    'https://buyin.jinritemai.com/dashboard/live/control?foo=1',
    'https://buyin.jinritemai.com/dashboard/live/control/sub',
    'https://fxg.jinritemai.com/ffa/content-tool/live/control',
    'https://fxg.jinritemai.com/ffa/content-tool/live/control?room_id=9'
  ];
  yes.forEach((u) => assert.equal(ctx.dycIsLiveControl(u), true, '应当算中控台：' + u));
  ok('两个中控台入口（含 query / 子路径）都认');

  const no = [
    'https://buyin.jinritemai.com/dashboard/shopwindow/goods-list?pre_universal_page_params_id=x',
    'https://buyin.jinritemai.com/dashboard/live/data',
    'https://fxg.jinritemai.com/ffa/g/list',
    'https://compass.jinritemai.com/screen/live/123',
    'https://store.weixin.qq.com/shop/goods/list',
    'https://channels.weixin.qq.com/platform',
    'https://example.com/dashboard/live/control',
    ''
  ];
  no.forEach((u) => assert.equal(ctx.dycIsLiveControl(u), false, '不该算中控台：' + u));
  ok('橱窗商品页 / 罗盘大屏 / 微店 / 外站 / 空串 一律 false（本次现场那条 URL 在内）');

  /* 前缀口径刻意与 manifest 的 `…/live/control*` 一致：
   * 判定比 manifest 窄 ⇒ 明明注入了脚本却判定「不在中控台」，功能会静默消失。
   * 反过来放宽没有实际代价（平台上不存在 control 开头的其它路由）。 */
  assert.equal(ctx.dycIsLiveControl('https://buyin.jinritemai.com/dashboard/live/controlx'), true);
  ok('前缀口径与 manifest 的 control* 对齐（不把已注入的页面判成外部）');

  assert.equal(ctx.dycIsLiveControl(), true, '省略参数时应读 location.href');
  ctx.location.href = 'https://buyin.jinritemai.com/dashboard/shopwindow/goods-list';
  assert.equal(ctx.dycIsLiveControl(), false, '省略参数时应跟着 location 变');
  ok('省略参数读 location.href，且随路由实时变化');
  ctx.location.href = 'https://buyin.jinritemai.com/dashboard/live/control';
}

console.log('B. 订阅行为');
{
  const calls = [];
  ctx.dycWatchLiveScope((v) => calls.push(v));
  assert.deepEqual(calls, [true], '首次必须立即回调一次');
  ok('首次立即回调当前作用域');

  assert.equal(intervals.length, 1, '只应挂一个轮询（多模块共用同一份状态）');
  intervals[0]();
  assert.deepEqual(calls, [true], '同一作用域重复评估不许重复回调');
  ok('同一作用域重复评估不重复回调（否则每 500ms 就重建一次 UI）');

  ctx.location.href = 'https://buyin.jinritemai.com/dashboard/shopwindow/goods-list';
  intervals[0]();
  intervals[0]();
  assert.deepEqual(calls, [true, false], '离开中控台只回调一次');
  ok('离开中控台只回调一次');

  ctx.location.href = 'https://buyin.jinritemai.com/dashboard/live/control';
  intervals[0]();
  assert.deepEqual(calls, [true, false, true], '回到中控台要回调');
  ok('回到中控台回调一次');

  const other = [];
  ctx.dycWatchLiveScope(() => { throw new Error('故意炸'); });   // 自己首拍就炸
  ctx.dycWatchLiveScope((v) => other.push(v));
  assert.deepEqual(other, [true], '新订阅只收到自己的首拍（不许把旧订阅再通知一遍）');
  ok('后注册的订阅只收到自己的首拍，不惊动前面的人');

  ctx.location.href = 'https://buyin.jinritemai.com/dashboard/shopwindow/goods-list';
  intervals[0]();
  assert.deepEqual(other, [true, false], '前面那个订阅抛错后，后面的订阅仍要收到通知');
  ok('一个订阅抛错不影响其它订阅收到通知');
}

console.log('B2. 完整 URL 与同页页签');
{
  const calls = [];
  ctx.dycWatchPageScope(/\/dashboard\/live\/control/, (v) => calls.push(v));
  assert.deepEqual(calls, [false]);
  ctx.location.href = 'https://buyin.jinritemai.com/dashboard/live/control?tab=goods';
  intervals[0]();
  ctx.location.href = 'https://buyin.jinritemai.com/dashboard/live/control?tab=data#chart';
  intervals[0]();
  assert.deepEqual(calls, [false, true], 'query/hash 同页切换不重复启停');
  ctx.location.href = 'https://buyin.jinritemai.com/dashboard/shopwindow/goods-list?tab=goods';
  intervals[0]();
  assert.deepEqual(calls, [false, true, false], '完整 path 离开后才退出');
  assert.equal(ctx.dycPageScopeMatch([/shopwindow/, /live\/control/], ctx.location.href), true);
  ok('完整 href 感应 path/query/hash；同 URL 内部页签不当作离开');
}

console.log('C. 模块接入（防漏接 / 防改回去）');
{
  const mods = [
    'src/live/auto-loop-lecture.js',
    'src/live/lucky-bag.js',
    'src/live/auto-refresh.js',
    'src/live/search.js',
    'src/live/copy-code.js',
    'src/live/name-wrap.js'
  ];
  mods.forEach((rel) => {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(/dycWatchLiveScope\s*\(/.test(src), rel + ' 没有注册中控台作用域守卫');
  });
  ok('六个跟中控台走的模块都注册了守卫（循环讲解 / 福袋 / 自动刷新 / 全能搜索 / 货号复制 / 名称换行）');

  /* 货号复制【2026-11-21 用户报：商品管理页右上角冒出「货号」按钮】
   * 只注册订阅不够 —— 平台重渲染触发的补扫、迟到的首读开关都不经过订阅回调，
   * 所以 start / applyAll 各自还要有一道作用域短路（本用例钉住这三处）。 */
  const copyCode = fs.readFileSync(path.join(ROOT, 'src/live/copy-code.js'), 'utf8');
  assert.ok(/function\s+inLiveScope\s*\(/.test(copyCode),
    '货号复制缺少统一作用域判据 inLiveScope（不许自己另写 URL 正则）');
  assert.ok(/dycIsLiveControl\s*\(/.test(copyCode),
    '货号复制的作用域判据必须取 flags.js 的 dycIsLiveControl()');
  ['applyAll', 'start'].forEach((fn) => {
    const at = copyCode.indexOf('function ' + fn + '(');
    const guard = copyCode.indexOf('inLiveScope(', at);
    assert.ok(at > 0 && guard > at && guard - at < 400,
      fn + ' 缺作用域判定：不在中控台时仍会注入 / 补扫');
  });
  ok('货号复制：作用域订阅 + start/applyAll 双闸（离开中控台不再注入）');

  /* 名称换行【2026-11-21 同因】：它改的是行内元素的内联样式，SPA 切页后若不还原，
   * 商品管理页的名字会保持折行态，直到平台下一次重渲染 —— 与 copy-code 一起修。 */
  const nameWrap = fs.readFileSync(path.join(ROOT, 'src/live/name-wrap.js'), 'utf8');
  ['applyAll', 'start'].forEach((fn) => {
    const at = nameWrap.indexOf('function ' + fn + '(');
    const guard = nameWrap.indexOf('inLiveScope(', at);
    assert.ok(at > 0 && guard > at && guard - at < 400,
      fn + ' 缺作用域判定：不在中控台时仍会改写名称样式');
  });
  assert.ok(/dycIsLiveControl\s*\(/.test(nameWrap),
    '名称换行必须取 flags.js 的 dycIsLiveControl()，不许另写 URL 正则');
  ok('名称换行：作用域订阅 + start/applyAll 双闸（离开中控台还原样式）');

  /* 粘贴加车【2026-11-06 用户改口径】：橱窗商品管理页上**也要收掉**。
   * 原 11-05 的「该页允许粘贴加车」作废 —— 当时它被刻意排除在守卫之外，
   * 于是从侧栏切到该页后按钮一直留着。现在要求两道保险同时在场：
   *   ① 作用域订阅 —— 路由翻转即 stop()（真移除，不等心跳）；
   *   ② ensureButton 的 URL 兜底 —— 任何路径都不在别页挂按钮。
   * 只留①：心跳/平台重渲染仍可能把它带回来；只留②：按钮要等下一拍才消失。 */
  const cart = fs.readFileSync(path.join(ROOT, 'src/live/cart-paste.js'), 'utf8');
  assert.ok(/dycWatchLiveScope\s*\(/.test(cart),
    '粘贴加车必须注册中控台作用域守卫：离开 /live/control 要移除按钮');
  assert.ok(/dycIsLiveControl\s*\(\s*\)/.test(cart),
    '粘贴加车缺 URL 兜底：守卫之外还要拦住「在别页挂按钮」的所有路径');
  assert.ok(/flags\.cartPaste\s*!==\s*false/.test(cart), '粘贴加车的开关逻辑不见了');
  ok('粘贴加车：作用域守卫 + URL 兜底双保险，开关照常生效');

  /* 全能搜索【2026-11-06】：按钮必须能真被清干净。
   * 只按 `input[data-dyc-search]` 遍历会漏 —— 平台重建搜索区换掉输入框后，
   * 挂在它旁边的壳再也遍历不到，按钮就永久留在页面上（用户报的就是这个）。
   * 另外「创建/扫描」两个入口都要判作用域，否则自愈表会把按钮插回去。 */
  const search = fs.readFileSync(path.join(ROOT, 'src/live/search.js'), 'utf8');
  assert.ok(/function\s+removeAllOmniShells\s*\(/.test(search),
    '全能搜索缺少按 id 全量清壳：输入框被平台换掉后旧壳会永远留在页面上');
  assert.ok(/removeAllOmniButtons[\s\S]{0,800}removeAllOmniShells\s*\(\s*\)/.test(search),
    'removeAllOmniButtons 必须调用 removeAllOmniShells');
  assert.ok(/#dyc-omni-shell/.test(search), '全量清壳必须按固定 id 命中（不依赖输入框还在）');
  [['scanSearchInputs', 900], ['addOmnisearchButton', 500]].forEach(([fn, span]) => {
    const at = search.indexOf('function ' + fn + '(');
    const guard = search.indexOf('dycIsLiveControl', at);
    assert.ok(at > 0 && guard > at && guard - at < span,
      fn + ' 缺作用域判定：非中控台仍会接管搜索框 / 插按钮');
  });
  ok('全能搜索：销毁按 id 全量清壳 + 创建与扫描前判作用域');

  const bag = fs.readFileSync(path.join(ROOT, 'src/live/lucky-bag.js'), 'utf8');
  assert.ok(/scopeSuspended/.test(bag), '福袋缺少离开作用域的挂起标记');
  const applyAt = bag.indexOf('function applyFlags(');
  const guardAt = bag.indexOf('if (scopeSuspended)', applyAt);
  const badgeAt = bag.indexOf('startBadge();', applyAt);
  assert.ok(applyAt > 0 && guardAt > applyAt, 'applyFlags 里没有作用域短路');
  assert.ok(badgeAt > guardAt, '作用域短路必须排在 startBadge 之前，否则开关回声会把圆钮建回来');
  ok('福袋：不在中控台时开关回声不会重建圆钮');

  const pageMods = [
    'src/content/wx-pool-add-all.js',
    'src/content/wx-goods-title.js',
    'src/content/wx-goods-tools.js',
    'src/content/wx-window.js',
    'src/content/wx-onsale-copy.js',
    'src/content/fabric-smart-fill.js',
    'src/live/xhs-copy-code.js',
    'src/live/live-detail.js',
    'src/live/live-screen.js',
    'src/live/compass-table.js'
  ];
  pageMods.forEach((rel) => {
    const src = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.ok(/dycWatchPageScope\s*\(/.test(src), rel + ' 漏接统一页面作用域');
  });
  ok('视频号 / 商品编辑 / 小红书 / 罗盘十组模块都接统一页面感应');

  const ret = fs.readFileSync(path.join(ROOT, 'src/content/return-goods-name.js'), 'utf8');
  const agent = fs.readFileSync(path.join(ROOT, 'src/live/live-agent.js'), 'utf8');
  const groups = fs.readFileSync(path.join(ROOT, 'src/shared/live-control-assets.js'), 'utf8');
  assert.ok(/dycWatchPageScope\s*\(/.test(ret) && /!inScope\(\)\) return false/.test(ret),
    '退货地址离页不会完整 stop');
  assert.ok(/group:\s*'returnGoods'/.test(agent) && /returnGoods:\s*\{/.test(groups),
    '退货地址缺 SPA 补注入分组');
  ok('退货地址：运行期进出 + 从其它分页切入补注入');

  const agentsDoc = fs.readFileSync(path.join(ROOT, 'AGENTS.md'), 'utf8');
  const rulesDoc = fs.readFileSync(path.join(ROOT, 'docs/agents/用户要求.md'), 'utf8');
  assert.ok(/18\. \*\*功能随页面进出/.test(agentsDoc) && /29\. \*\*浮层统一双向协调/.test(agentsDoc));
  assert.ok(/## 18\. 新功能必须随页面进入启动/.test(rulesDoc) &&
    /## 29\. 扩展与平台浮层必须双向协调/.test(rulesDoc));
  ok('长期守则：页面进出与双向浮层都已落成项目硬约束');
}

console.log('\n全绿：' + pass + ' 组');
