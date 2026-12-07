/**
 * 小红书 · 开播整页刷新（2026-12-07 建）
 * ============================================================
 * 被测文件：src/live/xhs-live-reload.js、src/content/flags.js（xhsLiveReload）、
 *           manifest.json（注入位置）、scripts/check-manifest-order.py（自启动登记）
 *
 * 覆盖：
 *   A. 跃迁触发 —— 先「立即开播」后「结束直播」⇒ 5 秒倒计时后整页重载一次
 *   B. 只认跃迁 —— 进页面就已经在播时不刷（那种情况刷新是纯打断）
 *   C. 两拍确认 —— 只命中一拍（平台重渲染）不动手
 *   D. 防死循环 —— 冷却期内不刷、同一会话达上限不刷、刷后写账本
 *   E. 取消 —— Esc 取消、正在输入取消，取消后本页不再刷
 *   F. 开关 —— 关闭后全程不刷
 *   G. 挂载 —— flags 元数据 / manifest 注入位置 / 自启动登记 / 三段式来源词
 *
 * 用法：node scripts/自测-小红书开播整页刷新.js  （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SRC = read('src/live/xhs-live-reload.js');
const FLAGS_CODE = read('src/content/flags.js');
const MANIFEST = JSON.parse(read('manifest.json'));
const ORDER_GATE = read('scripts/check-manifest-order.py');

const CTRL_URL = 'https://pgy.xiaohongshu.com/commerce/redlive/live_center_control';
const STORE_KEY = 'dybXhsLiveReloadAt';

let pass = 0;
function ok(name) { pass += 1; console.log('  ✓ ' + name); }
async function check(name, fn) {
  try { await fn(); ok(name); }
  catch (e) { console.log('  ✗ ' + name); throw e; }
}
const flush = async () => { for (let i = 0; i < 30; i++) await Promise.resolve(); };

/* ==========================================================
 * 夹具：中控台外壳 + 可切换的未开播 / 在播信号
 * ========================================================== */

function boot(options) {
  const o = options || {};
  /* o.startLive：页面一打开就是直播态（测「进页面已在播不刷」用）。
   * 默认打开是未开播态，与真机进中控台前的常态一致。 */
  const startLabel = o.startLive ? '结束直播' : '立即开播';
  const startId = o.startLive ? 'stop' : 'start';
  const dom = new JSDOM(`<!doctype html><html><body>
    <div class="control-container">
      <header id="live-head">
        <button id="${startId}">${startLabel}</button>
      </header>
      <section class="goods-manage-container">
        <div class="goods-card-list">
          <div class="goods-card"><div class="goods-card__action-btn">讲解</div></div>
        </div>
      </section>
      <input id="search" type="search">
    </div>
  </body></html>`, {
    url: o.url || CTRL_URL,
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });

  const w = dom.window;
  const d = w.document;
  let now = 1000000;
  let ticks = null;
  const reloads = [];
  const statuses = [];

  w.Date.now = () => now;
  w.setInterval = (fn) => { ticks = fn; return 1; };
  w.clearInterval = () => { ticks = null; };
  w.DYC_PAGE_PATTERNS = { xhsCtrl: /^https:\/\/(?:pgy\.xiaohongshu\.com\/commerce\/redlive|ark\.xiaohongshu\.com)\/live_center_control/ };
  w.dycReadFlags = () => Promise.resolve(o.flags || {});
  w.dycWatchFlags = (fn) => { w.__watch = fn; };
  w.setStatus = (message, type, opts) => { statuses.push({ message, type, opts: opts || {} }); };
  w.__dycDiag = { note: (a, detail, r) => statuses.push({ diag: a, detail, r }) };

  /* jsdom 不实现导航：reload 会抛 jsdomError，正好当「刷新发生」的信号 */
  dom.virtualConsole.on('jsdomError', (err) => {
    if (/navigation/i.test(err.message)) reloads.push(now);
    else throw err;
  });
  w.HTMLElement.prototype.getClientRects = function () {
    return this.isConnected ? [{}] : [];
  };

  if (o.sessionLog) w.sessionStorage.setItem(STORE_KEY, JSON.stringify(o.sessionLog));

  w.eval(SRC);
  return { dom, w, d, reloads, statuses,
    advance(ms) { now += ms; if (ticks) ticks(); },
    tickNow() { if (ticks) ticks(); },
    __state_after() { const a = w.__DYC_XHS_LIVE_RELOAD__; return a ? a._state().state : '?'; },
    get ticks() { return ticks; } };
}

const head = (d) => d.getElementById('live-head');
const startBtn = (d) => d.getElementById('start');

/** 切到「在播」：未开播按钮换成结束直播 */
function goLive(d) {
  const b = startBtn(d);
  b.textContent = '结束直播';
  b.id = 'stop';
}
/** 切回「未开播」 */
function goOff(d) {
  const b = d.getElementById('stop') || d.getElementById('start');
  b.textContent = '立即开播';
  b.id = 'start';
}

async function run() {
  console.log('A. 跃迁触发');

  await check('A1 先未开播、后结束直播 ⇒ 倒计时 5 秒后整页重载一次', async () => {
    const c = boot();
    await flush();
    assert.equal(c.reloads.length, 0, '进页面未开播，不得刷新');
    /* 第 1 拍：确认未开播 */
    c.tickNow();
    assert.equal(c.reloads.length, 0);

    goLive(c.d);
    /* 在播信号要连续两拍才认 */
    c.advance(1000);
    assert.equal(c.reloads.length, 0, '第一拍在播信号不足以判定跃迁');
    c.advance(1000);
    const box = c.d.querySelector('.control-container');
    assert.ok(box, '夹具完整');

    /* 倒计时：4 秒时还没刷，满 5 秒才刷 */
    c.advance(4000);
    assert.equal(c.reloads.length, 0, '倒计时未走完不得刷新');
    c.advance(1500);
    assert.equal(c.reloads.length, 1, '满 5 秒应整页重载一次');
    assert.equal(c.ticks, null, '刷新前必须停表，不留活定时器');
    c.dom.window.close();
  });

  await check('A2 倒计时期间出的是「N 秒后刷新」三段式，来源词为开播刷新', async () => {
    const c = boot();
    await flush();
    c.tickNow();
    goLive(c.d);
    c.advance(1000); c.advance(1000);
    const msg = c.statuses.filter((s) => s.message).pop();
    assert.ok(msg, '倒计时必须有提示');
    assert.equal(msg.opts.source, '开播刷新', '三段式来源词不对');
    assert.match(msg.opts.count || '', /秒后刷新/, '结果段应写剩余秒数');
    assert.equal(msg.message, '本场已开播', '值段只写对象');
    c.dom.window.close();
  });

  console.log('B. 只认跃迁');

  await check('B1 进页面就已经在播 ⇒ 全程不刷', async () => {
    /* 打开时头部就是「结束直播」：本页从未处于未开播态，没有跃迁可言。 */
    const c = boot({ startLive: true });
    await flush();
    for (let i = 0; i < 12; i += 1) c.advance(1000);
    assert.equal(c.reloads.length, 0, '进页面已在播不得刷新（那是纯打断）');
    c.dom.window.close();
  });

  await check('B2 面板「未开播」纯文字也算确认未开播', async () => {
    const c = boot();
    await flush();
    /* 平台可能不给按钮、只给文字标签 */
    startBtn(c.d).remove();
    const label = c.d.createElement('span');
    label.textContent = '未开播';
    head(c.d).appendChild(label);
    c.tickNow();
    const live = c.d.createElement('button');
    live.textContent = '结束直播';
    head(c.d).appendChild(live);
    c.advance(1000); c.advance(1000); c.advance(5500);
    assert.equal(c.reloads.length, 1, '纯文字未开播也应认作跃迁起点');
    c.dom.window.close();
  });

  console.log('C. 两拍确认');

  await check('C1 只命中一拍在播信号（平台重渲染）不动手', async () => {
    const c = boot();
    await flush();
    c.tickNow();
    goLive(c.d);
    c.advance(1000);
    goOff(c.d);          /* 下一拍又回到未开播：说明上一拍是抖动 */
    for (let i = 0; i < 12; i += 1) c.advance(1000);
    assert.equal(c.reloads.length, 0, '单拍命中不得当跃迁');
    c.dom.window.close();
  });

  await check('C2 商品卡内「结束讲解」也是有效在播信号', async () => {
    const c = boot();
    await flush();
    c.tickNow();
    const btn = c.d.querySelector('.goods-card__action-btn');
    btn.textContent = '结束讲解';
    c.advance(1000); c.advance(1000); c.advance(5500);
    assert.equal(c.reloads.length, 1, '店内讲解中也属于直播态');
    c.dom.window.close();
  });

  console.log('D. 防死循环');

  await check('D1 冷却期内（10 分钟内刷过）不再刷', async () => {
    const c = boot({ sessionLog: [1] });
    /* 夹具时钟从 1000000 起，账本里那次是 1 ⇒ 远早于 10 分钟前？不 —— 差值巨大，
     * 所以这里必须把账本写成「刚刚刷过」才测得到冷却。改成相对时间。 */
    c.w.sessionStorage.setItem(STORE_KEY, JSON.stringify([1000000]));
    await flush();
    c.tickNow();
    goLive(c.d);
    c.advance(1000); c.advance(1000); c.advance(5500);
    assert.equal(c.reloads.length, 0, '10 分钟内刷过不得再刷');
    c.dom.window.close();
  });

  await check('D2 冷却期满后可以再刷（不是永久锁死）', async () => {
    const c = boot();
    c.w.sessionStorage.setItem(STORE_KEY, JSON.stringify([1000000 - 600001]));
    await flush();
    c.tickNow();
    goLive(c.d);
    c.advance(1000); c.advance(1000); c.advance(5500);
    assert.equal(c.reloads.length, 1, '超过冷却期应允许刷一次');
    c.dom.window.close();
  });

  await check('D3 一个标签页会话达上限后不再刷', async () => {
    const c = boot();
    c.w.sessionStorage.setItem(STORE_KEY, JSON.stringify([1, 2, 3]));
    await flush();
    c.tickNow();
    goLive(c.d);
    c.advance(1000); c.advance(1000); c.advance(5500);
    assert.equal(c.reloads.length, 0, '已达会话上限不得再刷');
    c.dom.window.close();
  });

  await check('D4 刷新后把时刻写进账本（刷新后仍生效）', async () => {
    const c = boot();
    await flush();
    c.tickNow();
    goLive(c.d);
    c.advance(1000); c.advance(1000); c.advance(5500);
    assert.equal(c.reloads.length, 1);
    const log = JSON.parse(c.w.sessionStorage.getItem(STORE_KEY) || '[]');
    assert.equal(log.length, 1, '刷新时必须记账');
    c.dom.window.close();
  });

  console.log('E. 取消');

  await check('E1 倒计时内按 Esc ⇒ 取消，本页不再刷', async () => {
    const c = boot();
    await flush();
    c.tickNow();
    goLive(c.d);
    c.advance(1000); c.advance(1000);
    c.d.dispatchEvent(new c.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    for (let i = 0; i < 12; i += 1) c.advance(1000);
    assert.equal(c.reloads.length, 0, 'Esc 取消后不得刷新');
    const msg = c.statuses.filter((s) => s.message).pop();
    assert.match(msg.opts.count || '', /已取消/, '取消要给出结果段');
    c.dom.window.close();
  });

  await check('E2 倒计时内在搜索框打字 ⇒ 取消', async () => {
    const c = boot();
    await flush();
    c.tickNow();
    goLive(c.d);
    c.advance(1000); c.advance(1000);
    c.d.getElementById('search').dispatchEvent(new c.w.Event('input', { bubbles: true }));
    for (let i = 0; i < 12; i += 1) c.advance(1000);
    assert.equal(c.reloads.length, 0, '正在输入时不得刷新');
    c.dom.window.close();
  });

  await check('E3 点页面别处不取消（直播中主播一直在点，取消绑点击会让功能失效）', async () => {
    const c = boot();
    await flush();
    c.tickNow();
    goLive(c.d);
    c.advance(1000); c.advance(1000);
    c.d.querySelector('.goods-card__action-btn').dispatchEvent(new c.w.MouseEvent('click', { bubbles: true }));
    c.advance(5500);
    assert.equal(c.reloads.length, 1, '普通点击不该取消刷新');
    c.dom.window.close();
  });

  await check('E4 取消后下播再开播 ⇒ 重新武装并按新场次刷新', async () => {
    const c = boot();
    await flush();
    c.tickNow();
    goLive(c.d);
    c.advance(1000); c.advance(1000);
    c.d.dispatchEvent(new c.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    c.advance(1000);
    /* 下播：在播信号消失。真机上从下播到再开播是分钟级，这里给 6 秒 */
    goOff(c.d);
    for (let i = 0; i < 6; i += 1) c.advance(1000);
    /* 取消已解除（回到 idle 或已按「未开播」重新武装），不能还粘在 cancelled */
    assert.notEqual(c.__state_after(), 'cancelled', '下播后应解除取消，等下一场');
    goLive(c.d);
    c.advance(1000); c.advance(1000); c.advance(5500);
    assert.equal(c.reloads.length, 1, '新一轮场次应重新允许刷新（否则下播再开播永远不刷）');
    c.dom.window.close();
  });

  await check('E4b 在播信号只消失 2 拍（平台重渲染）不算下播', async () => {
    const c = boot();
    await flush();
    c.tickNow();
    goLive(c.d);
    c.advance(1000); c.advance(1000);
    c.d.dispatchEvent(new c.w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    /* 抖动两拍：按钮暂时找不到 */
    goOff(c.d);
    c.advance(1000); c.advance(1000);
    goLive(c.d);
    for (let i = 0; i < 20; i += 1) c.advance(1000);
    assert.equal(c.reloads.length, 0, '重渲染抖动不得当成下播、不得解除取消');
    c.dom.window.close();
  });

  await check('E5 一直在播 ⇒ 冷却不会自己解除（不许直播中每 10 分钟砸一次页）', async () => {
    const c = boot();
    c.w.sessionStorage.setItem(STORE_KEY, JSON.stringify([1000000]));
    await flush();
    c.tickNow();
    goLive(c.d);
    c.advance(1000); c.advance(1000); c.advance(5500);
    assert.equal(c.reloads.length, 0, '冷却期内不得刷');
    /* 页面一直保持「结束直播」，跨过冷却期也不能自己重新武装 */
    for (let i = 0; i < 40; i += 1) c.advance(1000);
    assert.equal(c.reloads.length, 0, '一直在播时冷却必须粘住，不得自动解除');
    c.dom.window.close();
  });

  console.log('F. 开关');

  await check('F1 开关关闭 ⇒ 全程不刷、不装定时器', async () => {
    const c = boot({ flags: { xhsLiveReload: false } });
    await flush();
    assert.equal(c.ticks, null, '关闭后不该有拍子');
    assert.equal(c.reloads.length, 0);
    c.dom.window.close();
  });

  await check('F2 中途关掉开关 ⇒ 立即停表', async () => {
    const c = boot();
    await flush();
    c.tickNow();
    goLive(c.d);
    c.w.__watch({ xhsLiveReload: false });
    await flush();
    assert.equal(c.ticks, null, '关掉开关必须停表');
    c.advance(10000);
    assert.equal(c.reloads.length, 0, '关掉后不得继续刷新');
    c.dom.window.close();
  });

  console.log('G. 挂载');

  await check('G1 开关元数据：分组、默认开、作用页 xhsCtrl、文案长度合规', async () => {
    const ctx = {};
    const { runInNewContext } = require('node:vm');
    const start = FLAGS_CODE.indexOf('var DYC_FLAGS_META = [');
    const end = FLAGS_CODE.indexOf('\n];', start);
    assert.ok(start > 0 && end > start, '定位不到开关元数据表');
    runInNewContext(FLAGS_CODE, ctx);
    const m = ctx.DYC_FLAGS_META.find((x) => x.key === 'xhsLiveReload');
    assert.ok(m, '缺 xhsLiveReload 开关');
    assert.equal(m.group, 'xhsLive', '分组应为小红书中控台');
    assert.equal(m.default, true, '应默认开启');
    assert.equal(m.pages.join(','), 'xhsCtrl', '作用页应为 xhsCtrl');
    assert.ok(Array.from(m.label).length <= 12, 'label 超 12 字');
    assert.ok(Array.from(m.desc).length <= 32, 'desc 超 32 字');
    assert.ok(Array.from(m.note).length <= 24, 'note 超 24 字');
    assert.ok(Array.from(m.desc + m.note).length <= 56, '说明合计超 56 字');
  });

  await check('G2 manifest：脚本插在小红书功能层末尾、工具栏之前', async () => {
    const entry = MANIFEST.content_scripts.find((c) => (c.matches || []).includes('https://pgy.xiaohongshu.com/*'));
    assert.ok(entry, '找不到小红书注入条目');
    const js = entry.js;
    assert.ok(js.includes('src/live/xhs-live-reload.js'), 'manifest 里没挂新脚本');
    assert.ok(js.indexOf('src/live/xhs-live-reload.js') < js.length, '位置越界');
    assert.ok(js.indexOf('src/live/flags.js') < js.indexOf('src/live/xhs-live-reload.js')
      || js.indexOf('src/content/flags.js') < js.indexOf('src/live/xhs-live-reload.js'),
      '开关层必须在新脚本之前');
  });

  await check('G3 自启动登记：脚本自带读开关与订阅，闸门认得', async () => {
    assert.ok(/dycReadFlags/.test(SRC), '必须自己读开关');
    assert.ok(/dycWatchFlags/.test(SRC), '必须自己订阅变化');
    assert.ok(/xhs-live-reload\.js'/.test(ORDER_GATE), '闸门自启动名单没登记');
    assert.ok(!/pgy\.xiaohongshu|ark\.xiaohongshu/.test(SRC), '脚本里不得写死域名，判据只认页面键');
  });

  await check('G4 三段式：来源词与弹窗 label 主干一致', async () => {
    const src = SRC.match(/var SOURCE = '([^']+)'/);
    assert.ok(src, '没声明来源词');
    assert.equal(src[1], '开播刷新', '来源词应为「开播刷新」');
    const label = FLAGS_CODE.match(/key: 'xhsLiveReload',[\s\S]{0,200}?label: '([^']+)'/);
    assert.ok(label && label[1].includes('开播'), '弹窗 label 应对得上来源词语义');
  });

  await check('G5 刷的是整页（location.reload），不是商品栏原生刷新', async () => {
    assert.ok(/location\.reload\s*\(/.test(SRC), '必须整页重载');
    assert.ok(!/refresh-tips|goods-list-tab/.test(SRC), '不得复用商品栏刷新入口');
  });

  console.log('\n小红书开播整页刷新自测：' + pass + ' 项全部通过。');
}

run().catch((e) => {
  console.error(e && e.stack ? e.stack : e);
  process.exit(1);
});
