/**
 * 浮层让位（反馈 #126 / #127）· 回归自测
 * ============================================================
 * 被测文件：src/content/overlay-guard.js
 *
 * 覆盖这些事（每条都对应一个真机上会出错的地方）：
 *   A. 交集判定 —— 「真盖住」才让位：全盖 / 不沾边 / 只压一条边 / 恰好 35%
 *   B. ★ 回归点：面积不到视口 12%、但**确实压在控件上**的下拉面板（「直播工具」那种）
 *      必须让位 —— 旧口径「面积 ≥ 视口 12%」把这一档全漏掉了，正是用户
 *      「这些框框都不自动隐藏」的根因。
 *   C. 自己的节点不算浮层（dyc- / dyb-）—— 消息盒子 / 状态条 / 自己的圆钮
 *   D. 看不见的浮层不算：display:none / visibility:hidden / opacity 0
 *   E. 弱选择器（只凭类名词根）从严：必须 fixed/absolute **且** z-index ≥ 1
 *      —— 防「整页容器类名带 modal」把控件永久藏掉
 *   F. 强选择器（auxo / role=dialog）不要求 position，但要求有层级
 *   G. 矩形裁进视口：浮层超出屏幕一部分仍能正确判定
 *   H. bind / applyOne：被盖住 ⇒ visibility:hidden；浮层关掉 ⇒ 原值还原（不留残影）
 *   I. 无开关（2026-11-02 撤掉「浮层让位」菜单项）：让位恒定生效，
 *      对外不再暴露 setFlag / enabled，源码里也没有可关的开关状态
 *   J. 源码红线：tooltip 不进判据、COVER_RATIO 与选择器表保持本期口径
 *   K. 大图预览（2026-12-05）：控件压在一张「浮起来的大图」上就让位；
 *      正文里的大图、缩略图、带小图的列表容器一律不算（控件不能永久消失）
 *   M. 多层浮层、影子根、降层与无类名窗口
 *   N. 竖排两枚钮中间那条缝（2026-12-12 视频号滚钮隐身）：只测中心一点会落进
 *      缝里撞上底层正文 ⇒ 判成盖住、钮永久隐身。5 点采样 + 正文滚动区不收 +
 *      祖先只认 z≥100 的浮层
 *
 * 做法与 scripts/自测-小黄车自动刷新.js 同源：按函数名抠出源码 → 最小 DOM 垫片上求值
 * → 断言。源码一改自测自动跟着变，不会出现「测试绿了线上还错」。
 *
 * 用法：node scripts/自测-浮层让位.js
 * 退出码 0 = 全绿；1 = 有用例失败。
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const SRC_PATH = path.join(ROOT, 'src/content/overlay-guard.js');

/* ============================================================
 * 1. 最小 DOM 垫片
 * ============================================================ */

function makeStyle() {
  const priorities = {};
  const camel = (name) => name.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
  return {
    setProperty(name, value, priority) {
      this[camel(name)] = String(value);
      if (priority) priorities[name] = priority;
      else delete priorities[name];
    },
    removeProperty(name) {
      const old = this[camel(name)] || '';
      this[camel(name)] = '';
      delete priorities[name];
      return old;
    },
    getPropertyPriority(name) { return priorities[name] || ''; }
  };
}

class FakeEl {
  constructor(opts) {
    const o = opts || {};
    this.nodeType = 1;
    this.tagName = o.tag || 'DIV';
    this.className = o.cls || '';
    this.id = o.id || '';
    this._rect = o.rect || { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 };
    this._cs = Object.assign({
      display: 'block',
      visibility: 'visible',
      opacity: '1',
      position: 'static',
      zIndex: 'auto'
    }, o.cs || {});
    this.style = makeStyle();
    this.parentElement = o.parent || null;
    this.isConnected = o.isConnected !== false;
    this.attrs = {};
    this._img = o.img || null;          // 只装一张图时，querySelector('img') 返回它
  }
  getBoundingClientRect() { return this._rect; }
  querySelector(sel) { return sel === 'img' ? (this._img || null) : null; }
  querySelectorAll() { return []; }
  setAttribute(name, value) { this.attrs[name] = String(value); }
  getAttribute(name) { return this.attrs[name] == null ? null : this.attrs[name]; }
  hasAttribute(name) { return this.attrs[name] != null; }
  removeAttribute(name) { delete this.attrs[name]; }
  getRootNode() { return doc; }
  contains(other) {
    for (let n = other; n; n = n.parentElement) if (n === this) return true;
    return false;
  }
}

/** 把子节点挂到父节点上（造 fixed/absolute 祖先链用） */
function attach(parent, child) {
  child.parentElement = parent;
  return child;
}

function rect(left, top, width, height) {
  return { left: left, top: top, width: width, height: height, right: left + width, bottom: top + height };
}

/** 每个用例自己摆一份「页面」：选择器 → 节点数组 */
let registry = {};
const moInstances = [];
/** 命中测试垫片：用例设成 (x, y) => [最上层, …, 最下层]，不设则视为「什么都没压」 */
let efpStub = null;
/** mock 的 querySelectorAll：支持逗号联合选择器（并集去重），贴近真实 DOM 语义 */
function mockQsa(sel, reg) {
  const r = reg || registry;
  if (Object.prototype.hasOwnProperty.call(r, sel)) return r[sel];
  if (String(sel).indexOf(',') !== -1) {
    const out = [];
    for (const part of String(sel).split(',')) {
      const list = r[part.trim()] || [];
      for (const el of list) if (out.indexOf(el) === -1) out.push(el);
    }
    return out;
  }
  return [];
}

const doc = {
  querySelectorAll(sel) { return mockQsa(sel); },
  documentElement: { clientWidth: 1600, clientHeight: 900 },
  body: { nodeType: 1, tagName: 'BODY' },
  hidden: false,
  addEventListener() {},
  elementsFromPoint(x, y) { return efpStub ? efpStub(x, y) : []; }
};
const win = {
  innerWidth: 1600,
  innerHeight: 900,
  addEventListener() {},
  getComputedStyle(el) { return (el && el._cs) || { display: 'block', position: 'static', zIndex: 'auto' }; }
};
class FakeMutationObserver {
  constructor(fn) { this.fn = fn; moInstances.push(this); }
  observe() {}
  disconnect() {}
}

const timers = [];
function fakeSetInterval(fn, ms) {
  const t = { fn: fn, ms: ms };
  timers.push(t);
  return t;
}
function fakeClearInterval(t) {
  const i = timers.indexOf(t);
  if (i >= 0) timers.splice(i, 1);
}
function fakeSetTimeout(fn, ms) {
  const t = setTimeout(fn, ms);
  if (t && t.unref) t.unref();
  return t;
}
function fakeClearTimeout(t) { clearTimeout(t); }

/* ============================================================
 * 2. 从源文件抠函数 / 变量源码
 * ============================================================ */

function sliceFunction(src, name) {
  const key = 'function ' + name + '(';
  const at = src.indexOf(key);
  if (at < 0) throw new Error('源文件里找不到 function ' + name);
  const i = src.indexOf('{', at);
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    const ch = src[j];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return src.slice(at, j + 1);
    }
  }
  throw new Error('花括号未配平：' + name);
}

function sliceVar(src, name) {
  const re = new RegExp('var\\s+' + name + '\\s*=\\s*[\\s\\S]*?;\\s*(?=\\n|var |function |/\\*)');
  const m = src.match(re);
  if (!m) throw new Error('源文件里找不到 var ' + name);
  return m[0];
}

const FN_NAMES = [
  'classStr', 'isOurNode', 'isPanel', 'clipRect', 'collectRoots', 'scan', 'collectPanels',
  'panelRects', 'invalidate', 'areaOf', 'bigImageOf', 'isFloatingImg',
  'isOursDeep', 'isFlowScroller', 'hitLayerAt', 'geometricHit', 'bigImageHit', 'covering', 'covers',
  'setStyle', 'restoreStyle', 'restoreOne', 'applyOne', 'tick',
  'scheduleEvaluation', 'observeRoots', 'ensureObserver', 'stopPump', 'startPump',
  'bind', 'unbind', 'sync', 'invalidateRects'
];
const VAR_NAMES = [
  'CACHE_MS', 'PUMP_MS', 'COVER_RATIO', 'MIN_SIDE', 'MIN_AREA',
  'BIG_IMG_RATIO', 'BIG_IMG_HITS', 'SAMPLE_N', 'ROOT_SCAN_MS',
  'PANEL_SEL_STRONG', 'PANEL_SEL_WEAK', 'boundEls', 'rectCache', 'rectAt',
  'pumpTimer', 'seenToken', 'HIDDEN_ATTR', 'LOWER_ATTR', 'observedRoots',
  'lastRootScan', 'evaluateTimer', 'observer', 'eventsBound', 'lastCover',
  'rootsCache', 'rootsCacheAt'
];

function buildModule() {
  const src = fs.readFileSync(SRC_PATH, 'utf8');
  const parts = [];
  for (const v of VAR_NAMES) parts.push(sliceVar(src, v));
  for (const f of FN_NAMES) parts.push(sliceFunction(src, f));
  const body = parts.join('\n') + '\nreturn {' +
    FN_NAMES.concat(VAR_NAMES).join(',') + '};';
  // eslint-disable-next-line no-new-func
  const fn = new Function('window', 'document', 'setInterval', 'clearInterval',
    'setTimeout', 'clearTimeout', 'MutationObserver', 'Date', body);
  return fn(win, doc, fakeSetInterval, fakeClearInterval, fakeSetTimeout,
    fakeClearTimeout, FakeMutationObserver, Date);
}

/** 每个用例拿一份干净的模块实例（模块内状态 = 变量，不能跨用例串味） */
function fresh() {
  registry = {};
  efpStub = null;
  doc.hidden = false;
  win.innerWidth = 1600;
  win.innerHeight = 900;
  timers.length = 0;
  return { m: buildModule(), src: fs.readFileSync(SRC_PATH, 'utf8') };
}

/* ============================================================
 * 3. 断言工具
 * ============================================================ */

let pass = 0;
const failures = [];

function ok(name, cond, extra) {
  if (cond) { pass++; return; }
  failures.push(name + (extra ? '  → ' + extra : ''));
}

function group(title) {
  process.stdout.write('\n[' + title + ']\n');
}

function summaryLine(title, done) {
  process.stdout.write('  ' + (done ? '✓' : '✗') + ' ' + title + '\n');
}

/* ============================================================
 * 4. 用例
 * ============================================================ */

/* ---------- A. 交集判定 ---------- */
group('A. 交集判定：真盖住才让位');
{
  const { m } = fresh();
  const ctrl = rect(780, 820, 40, 40);   // 右下角一枚 40×40 的圆钮

  // A1 全屏遮罩 + 弹窗 → 让位
  registry['.auxo-modal-root'] = [new FakeEl({ rect: rect(0, 0, 1600, 900), cs: { position: 'fixed', zIndex: '1000' } })];
  m.invalidate();
  const a1 = m.covers(ctrl);
  ok('A1 全屏弹窗盖住控件 ⇒ true', a1 === true, '得到 ' + a1);
  summaryLine('A1 全屏弹窗', a1 === true);

  // A2 完全不相交 → 不让位
  registry = { '.auxo-modal-root': [new FakeEl({ rect: rect(0, 0, 600, 300), cs: { position: 'fixed', zIndex: '1000' } })] };
  m.invalidate();
  const a2 = m.covers(ctrl);
  ok('A2 浮层在左上角，与控件无关 ⇒ false', a2 === false, '得到 ' + a2);
  summaryLine('A2 不相交', a2 === false);

  // A3 只压到一条边（相交 8×40 = 320，占 800 的 40%）——
  //    40% ≥ 35% ⇒ 算盖住；换 4px（10%）⇒ 不算
  registry = { '.auxo-modal-root': [new FakeEl({ rect: rect(780, 860, 600, 300), cs: { position: 'fixed', zIndex: '1000' } })] };
  m.invalidate();
  const a3 = m.covers(ctrl);
  ok('A3 只压到 10% ⇒ false', a3 === false, '得到 ' + a3);

  registry = { '.auxo-modal-root': [new FakeEl({ rect: rect(780, 840, 600, 300), cs: { position: 'fixed', zIndex: '1000' } }) ] };
  m.invalidate();
  const a3b = m.covers(ctrl);
  ok('A3b 压住一半(20/40) ⇒ true', a3b === true, '得到 ' + a3b);
  summaryLine('A3 压边比例', a3 === false && a3b === true);

  // A4 门槛两侧各验一次：37.5%（40×15）算盖住，25%（40×10）不算。
  //     刻意不测「恰好 35%」—— 浮点乘出来是 560.0000000000001，卡在刀口上的
  //     用例会因为一个 ulp 红绿翻转，测它没有意义。
  registry = { '.auxo-modal-root': [new FakeEl({ rect: rect(780, 845, 600, 300), cs: { position: 'fixed', zIndex: '1000' } })] };
  m.invalidate();
  const a4 = m.covers(ctrl);
  ok('A4 压住 37.5% ⇒ true', a4 === true, '得到 ' + a4);

  registry = { '.auxo-modal-root': [new FakeEl({ rect: rect(780, 850, 600, 300), cs: { position: 'fixed', zIndex: '1000' } })] };
  m.invalidate();
  const a4b = m.covers(ctrl);
  ok('A4b 压住 25% ⇒ false', a4b === false, '得到 ' + a4b);

  // A5 自定比例门槛
  m.invalidate();
  const a5 = m.covers(ctrl, 0.9);
  ok('A5 门槛抬到 90% ⇒ false', a5 === false, '得到 ' + a5);
  summaryLine('A4/A5 比例门槛', a4 === true && a4b === false && a5 === false);
}

/* ---------- B. ★ 回归点：小面板也要让位 ---------- */
group('B. 回归点：面积不足视口 12% 的下拉面板（「直播工具」）');
{
  const { m } = fresh();
  // 用户截图那块屏：2400×1306；「直播工具」面板约 640×400 ⇒ 8.2% 视口
  win.innerWidth = 2400;
  win.innerHeight = 1306;
  const ctrl = rect(1180, 1220, 40, 40);   // 面板正压在它上面
  registry['[class*="dropdown"]'] = [new FakeEl({
    cls: 'live_tools_dropdown__a1b2c',
    rect: rect(900, 1000, 640, 400),
    cs: { position: 'absolute', zIndex: '200' }
  })];
  m.invalidate();
  const b1 = m.covers(ctrl);
  const ratio = (640 * 400) / (2400 * 1306);
  ok('B1 面板 8.2% 视口但压在控件上 ⇒ true', b1 === true, '得到 ' + b1 + '，面积占比 ' + (ratio * 100).toFixed(1) + '%');

  // B2 同一块面板，控件在别处（右下角）⇒ 不让位（不该「一开面板全藏」）
  const far = rect(2320, 1200, 40, 40);
  m.invalidate();
  const b2 = m.covers(far);
  ok('B2 面板没压住它 ⇒ false', b2 === false, '得到 ' + b2);
  summaryLine('B1/B2 小面板按交集判定', b1 === true && b2 === false);
}

/* ---------- C. 自己的节点不算浮层 ---------- */
group('C. 插件自己的节点不算浮层');
{
  const { m } = fresh();
  const ctrl = rect(780, 820, 40, 40);
  registry['[role="dialog"]'] = [new FakeEl({
    rect: rect(0, 0, 1600, 900),
    cs: { position: 'fixed', zIndex: '2147483000' }
  })];
  // 换成我们自己的类名 / id，同一个矩形就**不该**再让位
  registry['[role="dialog"][0]'] = [];
  const own1 = new FakeEl({ cls: 'dyb-panel dyb-history', rect: rect(0, 0, 1600, 900), cs: { position: 'fixed', zIndex: '2147483000' } });
  const own2 = new FakeEl({ id: 'dyc-search-pill', rect: rect(0, 0, 1600, 900), cs: { position: 'fixed', zIndex: '2147483000' } });
  const own3 = new FakeEl({ cls: 'dyc-back-top', rect: rect(0, 0, 1600, 900), cs: { position: 'fixed', zIndex: '2147483000' } });
  ok('C1 .dyb- 前缀 ⇒ 不算', m.isPanel(own1, false) === false);
  ok('C2 #dyc- 前缀 ⇒ 不算', m.isPanel(own2, false) === false);
  ok('C3 .dyc- 前缀 ⇒ 不算', m.isPanel(own3, false) === false);
  summaryLine('C1~C3 自家节点排除', m.isPanel(own1, false) === false && m.isPanel(own2, false) === false && m.isPanel(own3, false) === false);
}

/* ---------- D. 看不见的层不算 ---------- */
group('D. 看不见的浮层不算挡道');
{
  const { m } = fresh();
  const ctrl = rect(780, 820, 40, 40);
  const cases = [
    ['display:none', { display: 'none', position: 'fixed', zIndex: '1000' }],
    ['visibility:hidden', { display: 'block', visibility: 'hidden', position: 'fixed', zIndex: '1000' }],
    ['opacity:0', { display: 'block', opacity: '0', position: 'fixed', zIndex: '1000' }]
  ];
  let allOff = true;
  for (const [name, cs] of cases) {
    registry = { '.auxo-modal-root': [new FakeEl({ rect: rect(0, 0, 1600, 900), cs: cs })] };
    m.invalidate();
    const got = m.covers(ctrl);
    if (got !== false) { allOff = false; ok('D ' + name + ' ⇒ false', false, '得到 ' + got); }
  }
  ok('D1 display:none / hidden / opacity:0 一律不算', allOff);
  summaryLine('D1 不可见层排除', allOff);

  // D2 面积太小的角标（10×10）不算
  registry = { '.auxo-popover': [new FakeEl({ rect: rect(785, 830, 10, 10), cs: { position: 'fixed', zIndex: '1000' } })] };
  m.invalidate();
  const d2 = m.covers(ctrl);
  ok('D2 10×10 角标 ⇒ false', d2 === false, '得到 ' + d2);
  summaryLine('D2 角标排除', d2 === false);
}

/* ---------- E. 弱选择器从严 ---------- */
group('E. 弱选择器（类名词根）必须真的浮起来');
{
  const { m } = fresh();
  const weak = { position: 'static', zIndex: 'auto' };
  const weakZ = { position: 'static', zIndex: '999' };
  const weakFloat = { position: 'absolute', zIndex: 'auto' };
  const strong = { position: 'absolute', zIndex: '10' };
  ok('E1 static + z-index:auto ⇒ 不算（整页容器误判防线）', m.isPanel(new FakeEl({ cls: 'page_modal_wrap__x', cs: weak }), true) === false);
  ok('E2 static + z-index:999 ⇒ 也不算（弱档要求同时浮起来）', m.isPanel(new FakeEl({ cls: 'page_modal_wrap__x', cs: weakZ }), true) === false);
  ok('E3 absolute + z-index:auto ⇒ 也不算（弱档要有层级）', m.isPanel(new FakeEl({ cls: 'page_modal_wrap__x', cs: weakFloat }), true) === false);
  ok('E4 absolute + z-index:10 ⇒ 算', m.isPanel(new FakeEl({ cls: 'live_tools_dropdown__a', cs: strong }), true) === true);
  summaryLine('E1~E4 弱选择器四态', true);
}

/* ---------- F. 强选择器 ---------- */
group('F. 强选择器（auxo / role=dialog）');
{
  const { m } = fresh();
  const staticZ = { position: 'static', zIndex: '500' };
  const noneZ = { position: 'static', zIndex: 'auto' };
  ok('F1 role=dialog + static + z-index:500 ⇒ 算（ARIA 语义不依赖 position）',
    m.isPanel(new FakeEl({ cs: staticZ }), false) === true);
  ok('F2 完全静态（无层级）⇒ 不算',
    m.isPanel(new FakeEl({ cs: noneZ }), false) === false);
  summaryLine('F1/F2 强选择器', true);
}

/* ---------- G. 裁进视口 ---------- */
group('G. 矩形裁进视口');
{
  const { m } = fresh();
  const ctrl = rect(780, 820, 40, 40);
  // 面板左上角跑到屏幕外（-200,-200），尺寸 1200×1200 ⇒ 仍覆盖控件
  registry = { '.auxo-drawer': [new FakeEl({ rect: rect(-200, -200, 1200, 1200), cs: { position: 'fixed', zIndex: '900' } })] };
  m.invalidate();
  const g1 = m.covers(ctrl);
  ok('G1 面板部分在屏幕外，仍能判定盖住 ⇒ true', g1 === true, '得到 ' + g1);
  // 完全在屏幕外 ⇒ 不算
  registry = { '.auxo-drawer': [new FakeEl({ rect: rect(2000, 2000, 400, 400), cs: { position: 'fixed', zIndex: '900' } })] };
  m.invalidate();
  const g2 = m.covers(ctrl);
  ok('G2 完全在视口外 ⇒ false', g2 === false, '得到 ' + g2);
  summaryLine('G1/G2 视口裁剪', g1 === true && g2 === false);
}

/* ---------- H. bind / 显隐 ---------- */
group('H. bind 后的显隐与还原');
{
  const { m } = fresh();
  const btn = new FakeEl({ cls: 'dyc-back-top', rect: rect(1500, 700, 40, 40), cs: { position: 'fixed', display: 'flex' } });
  btn.style.visibility = '';
  m.bind(btn);
  ok('H0 bind 后登记进托管表', m.boundEls.length === 1, '得到 ' + m.boundEls.length);
  ok('H0b 心跳已启动', timers.length === 1, '得到 ' + timers.length);
  ok('H0c 没有浮层时不动它', btn.style.visibility === '', '得到 ' + btn.style.visibility);

  // 开一个正压住它的弹窗
  registry['.auxo-modal-root'] = [new FakeEl({ rect: rect(1400, 600, 500, 400), cs: { position: 'fixed', zIndex: '1000' } })];
  m.invalidate();
  m.tick();
  ok('H1 被盖住 ⇒ visibility:hidden', btn.style.visibility === 'hidden', '得到 ' + btn.style.visibility);
  ok('H1b 标记已让位', btn.__dycGuardHidden === true);

  // 关掉弹窗
  registry = {};
  m.invalidate();
  m.tick();
  ok('H2 浮层关掉 ⇒ 还原为空字符串（交给模块自己的状态机）', btn.style.visibility === '', '得到 ' + JSON.stringify(btn.style.visibility));
  ok('H2b 标记已清', btn.__dycGuardHidden === false);

  // H3 模块自己 display:none（本来就没显示）⇒ 不去动 visibility
  const btn2 = new FakeEl({ cls: 'dyc-back-bottom', rect: rect(1500, 760, 40, 40), cs: { position: 'fixed', display: 'none' } });
  m.bind(btn2);
  registry['.auxo-modal-root'] = [new FakeEl({ rect: rect(1400, 600, 500, 400), cs: { position: 'fixed', zIndex: '1000' } })];
  m.invalidate();
  m.tick();
  ok('H3 自己 display:none 时不介入', btn2.style.visibility === undefined || btn2.style.visibility === '', '得到 ' + btn2.style.visibility);
  summaryLine('H1~H3 让位与还原', true);
}

/* ---------- I. 无开关：让位恒定 ---------- */
group('I. 无开关，让位恒定生效');
{
  const { m, src } = fresh();
  const btn = new FakeEl({ cls: 'dyc-search-fab', rect: rect(780, 820, 48, 48), cs: { position: 'fixed', display: 'flex' } });
  btn.style.visibility = '';
  registry['.auxo-modal-root'] = [new FakeEl({ rect: rect(0, 0, 1600, 900), cs: { position: 'fixed', zIndex: '1000' } })];
  m.invalidate();
  m.bind(btn);
  m.tick();
  ok('I1 有浮层覆盖 ⇒ 让位', btn.style.visibility === 'hidden', '得到 ' + btn.style.visibility);

  /* 2026-11-02 用户：「删掉这个菜单可选项，这个功能不做选择」。下面三条是机械
   * 保障：接口没了、源码里也没有开关状态，就不会被谁说一句「关掉」又退回旧行为。 */
  ok('I2 对外不再暴露 setFlag / enabled', m.setFlag === undefined && m.enabled === undefined);
  ok('I3 源码里不再有开关状态', !/\bflagOn\b|\bflagWired\b/.test(src) && !/dycWatchFlags/.test(src));
  ok('I4 不再读取 overlayYield 存档键', !/overlayYield\s*===\s*false/.test(src));

  /* 没有开关也要能自愈：浮层撤掉后控件自己回来 */
  registry['.auxo-modal-root'] = [];
  m.invalidate();
  m.tick();
  ok('I5 浮层撤销 ⇒ 控件自动回来', btn.style.visibility === '', '得到 ' + JSON.stringify(btn.style.visibility));

  m.unbind(btn);
  ok('I6 unbind ⇒ 还原并停心跳', btn.style.visibility === '' && timers.length === 0);
  summaryLine('I1~I6 无开关与解绑', true);
}

/* ---------- J. 源码红线 ---------- */
group('J. 源码红线');
{
  const { m, src } = fresh();
  const allSel = m.PANEL_SEL_STRONG.concat(m.PANEL_SEL_WEAK).join(' ');
  ok('J1 判据里不含 tooltip（悬停常态，算进来会一直闪）', !/tooltip/i.test(allSel), allSel);
  ok('J2 重叠门槛保持 0.35', m.COVER_RATIO === 0.35, '得到 ' + m.COVER_RATIO);
  ok('J3 选择器分强弱两档', Array.isArray(m.PANEL_SEL_STRONG) && Array.isArray(m.PANEL_SEL_WEAK));
  ok('J4 弱档含 dropdown / popover / popup 词根',
    /\[class\*="dropdown"\]/.test(src) && /\[class\*="popover"\]/.test(src) && /\[class\*="popup"\]/.test(src));
  ok('J5 强档保留 auxo 六类 + role=dialog/menu/listbox',
    /\.auxo-modal-root/.test(src) && /\.auxo-drawer/.test(src) && /\[role="dialog"\]/.test(src) && /\[role="menu"\]/.test(src));
  ok('J6 用 visibility 叠加，不抢模块的 display 状态机',
    /setStyle\(el, 'visibility', 'hidden'\)/.test(src) && !/applyOne[\s\S]{0,500}el\.style\.display\s*=/.test(src));
  ok('J7 后台标签页不做无用功', /document\.hidden/.test(src));
  summaryLine('J1~J7 源码红线', true);
}

/* ---------- K. 大图预览（2026-12-05） ---------- */
group('K. 大图预览让位：控件压在大图上就藏');
{
  const { m } = fresh();
  const ctrl = rect(300, 280, 224, 30);            // 小红书中控台「循环讲解」胶囊
  const list = new FakeEl({ rect: rect(200, 300, 1112, 659) });   // 下面那层商品列表

  // 悬停弹出的预览大图：387×347（≈ 视口 8.5%），包在一个 absolute 浮层里
  const wrap = new FakeEl({ rect: rect(213, 120, 387, 347), cs: { position: 'absolute', zIndex: '300' } });
  const img = attach(wrap, new FakeEl({ tag: 'IMG', rect: rect(213, 120, 387, 347) }));

  // K1 整条胶囊都压在图上看 ⇒ 让位
  efpStub = () => [img];
  const k1 = m.covers(ctrl);
  ok('K1 胶囊整条压在预览大图上 ⇒ true', k1 === true, '得到 ' + k1);

  // K2 图只压住胶囊最左边一小段（≤ 344px）⇒ 不该让位（别「一开预览全藏」）
  efpStub = (x) => (x <= 344 ? [img] : [list]);
  const k2 = m.covers(ctrl);
  ok('K2 图只压住左端一小段 ⇒ false', k2 === false, '得到 ' + k2);

  // K3 页面正文里的大图（祖先全 static）⇒ 不算浮层，控件不能永久消失
  const flowImg = new FakeEl({ tag: 'IMG', rect: rect(0, 0, 800, 800) });
  attach(new FakeEl({ rect: rect(0, 0, 800, 800) }), flowImg);
  efpStub = () => [flowImg];
  const k3 = m.covers(ctrl);
  ok('K3 正文里的大图（没浮起来）⇒ false', k3 === false, '得到 ' + k3);

  // K4 缩略图尺寸（64×64）即便浮起来也不算大图
  const thumb = new FakeEl({ tag: 'IMG', rect: rect(300, 280, 64, 64) });
  attach(new FakeEl({ rect: rect(300, 280, 64, 64), cs: { position: 'absolute', zIndex: '5' } }), thumb);
  efpStub = () => [thumb];
  const k4 = m.covers(ctrl);
  ok('K4 64×64 缩略图 ⇒ false', k4 === false, '得到 ' + k4);

  // K5 栈顶是我们自己的状态条（dyb-）⇒ 跳过它，照样认出下面的大图
  const bar = new FakeEl({ id: 'dyb-status-bar', rect: rect(0, 880, 133, 29), cs: { position: 'fixed' } });
  efpStub = () => [bar, img];
  const k5 = m.covers(ctrl);
  ok('K5 自家节点压在栈顶也认得出大图 ⇒ true', k5 === true, '得到 ' + k5);

  // K6 栈顶是「只装一张图的浮层容器」⇒ 也算（图不一定直接命中 img）
  const wrap2 = new FakeEl({ rect: rect(200, 100, 400, 360), cs: { position: 'fixed', zIndex: '900' } });
  const inner = new FakeEl({ tag: 'IMG', rect: rect(205, 105, 390, 350) });
  attach(wrap2, inner);
  wrap2._img = inner;
  efpStub = () => [wrap2];
  const k6 = m.covers(ctrl);
  ok('K6 浮层容器只装一张大图 ⇒ true', k6 === true, '得到 ' + k6);

  // K7 商品列表容器（1112×659，里面 125 张缩略图）⇒ 不能误判成「一张大图」
  const bigList = new FakeEl({ rect: rect(200, 300, 1112, 659), img: thumb });
  efpStub = () => [bigList];
  const k7 = m.covers(ctrl);
  ok('K7 列表容器里有小缩略图 ⇒ false', k7 === false, '得到 ' + k7);

  // K8 老内核没有 elementsFromPoint ⇒ 退回原判据，不报错
  const saved = doc.elementsFromPoint;
  doc.elementsFromPoint = undefined;
  efpStub = () => [img];
  const k8 = m.covers(ctrl);
  doc.elementsFromPoint = saved;
  ok('K8 无 elementsFromPoint ⇒ false（不抛错）', k8 === false, '得到 ' + k8);

  // K9 口径红线：图面积门槛 6% 视口、5 点命中 3 点
  ok('K9 门槛口径 6% / 3 点', m.BIG_IMG_RATIO === 0.06 && m.BIG_IMG_HITS === 3,
    '得到 ' + m.BIG_IMG_RATIO + ' / ' + m.BIG_IMG_HITS);

  summaryLine('K1~K9 大图预览让位', k1 === true && k2 === false && k3 === false && k4 === false &&
    k5 === true && k6 === true && k7 === false && k8 === false);
}

/* ---------- L. covering()：回答「是哪一层」（2026-12-05） ---------- */
group('L. covering 返回盖住我的那一层');
{
  const { m } = fresh();
  const ctrl = rect(780, 820, 40, 40);
  const drawer = new FakeEl({
    cls: 'ecom-g-drawer',
    rect: rect(600, 700, 600, 400),
    cs: { position: 'fixed', zIndex: '1000' }
  });
  registry['[class*="drawer"]'] = [drawer];
  m.invalidate();
  const l1 = m.covering(ctrl);
  ok('L1 被抽屉压住 ⇒ 返回抽屉节点本身', l1 === drawer, '得到 ' + (l1 && l1.className));
  ok('L1b covers 仍是布尔版（行为不变）', m.covers(ctrl) === true);

  // L2 没压住 ⇒ null（调用方据此「不动它」）
  const l2 = m.covering(rect(100, 100, 40, 40));
  ok('L2 没压住 ⇒ null', l2 === null);

  // L3 大图预览那档也要返回图元素 —— 调用方靠它判「自己不在图里」
  const wrap = new FakeEl({ rect: rect(213, 120, 387, 347), cs: { position: 'absolute', zIndex: '300' } });
  const img = attach(wrap, new FakeEl({ tag: 'IMG', rect: rect(213, 120, 387, 347) }));
  efpStub = () => [img];
  const l3 = m.covering(rect(300, 280, 224, 30));
  ok('L3 大图预览 ⇒ 返回 img 元素', l3 === img, '得到 ' + (l3 && l3.tagName));

  summaryLine('L1~L3 covering 返回元素', l1 === drawer && l2 === null && l3 === img);
}

/* ---------- M. 多层、影子根、降层与无类名窗口 ---------- */
group('M. 多层浮层与恢复边界');
{
  const { m } = fresh();
  const btn = new FakeEl({ cls: 'dyc-window-btn', rect: rect(760, 400, 120, 36), cs: { position: 'fixed', zIndex: '2147483000' } });
  btn.style.setProperty('visibility', 'visible', 'important');
  const parent = new FakeEl({ cls: 'platform-drawer', rect: rect(600, 300, 600, 400), cs: { position: 'fixed', zIndex: '1000' } });
  const child = new FakeEl({ cls: 'platform-drawer-child', rect: rect(700, 350, 400, 300), cs: { position: 'fixed', zIndex: '1001' } });

  registry['[class*="drawer"]'] = [parent, child];
  m.bind(btn);
  ok('M1 多层窗口覆盖 ⇒ 隐藏', btn.style.visibility === 'hidden');
  registry['[class*="drawer"]'] = [parent];
  m.invalidate(); m.tick();
  ok('M2 只关二级，一级仍覆盖 ⇒ 不提前恢复', btn.style.visibility === 'hidden');
  registry = {};
  m.invalidate(); m.tick();
  ok('M3 全部关闭 ⇒ 恢复原值及 important 优先级',
    btn.style.visibility === 'visible' && btn.style.getPropertyPriority('visibility') === 'important');

  attach(parent, btn);
  registry['[class*="drawer"]'] = [parent];
  m.invalidate(); m.tick();
  ok('M4 控件就在当前抽屉内部 ⇒ 不被自己的祖先抽屉误杀', btn.style.visibility === 'visible');
  btn.parentElement = null;
  registry = {};

  const lower = new FakeEl({ cls: 'dyc-paste', rect: rect(760, 400, 120, 36), cs: { position: 'fixed' } });
  lower.style.setProperty('z-index', '2147483000', 'important');
  lower.style.setProperty('pointer-events', 'auto', 'important');
  registry['[class*="drawer"]'] = [parent, child];
  m.bind(lower, { mode: 'lower' });
  ok('M5 lower 模式 ⇒ 降层且不接管显隐', lower.style.zIndex === '0' &&
    lower.style.pointerEvents === 'none' && lower.hasAttribute('data-dyc-overlay-lowered'));
  registry = {};
  m.invalidate(); m.tick();
  ok('M6 浮层关闭 ⇒ 降层与点击能力原样恢复', lower.style.zIndex === '2147483000' &&
    lower.style.pointerEvents === 'auto' && lower.style.getPropertyPriority('z-index') === 'important');
  m.unbind(lower);
}
{
  const { m } = fresh();
  const ctrl = rect(760, 400, 120, 36);
  const anonymous = new FakeEl({ rect: rect(650, 320, 500, 350), cs: { position: 'fixed', zIndex: '1200' } });
  const btn = new FakeEl({ cls: 'dyc-anonymous-test', rect: ctrl, cs: { position: 'fixed' } });
  efpStub = () => [anonymous, btn];
  m.bind(btn);
  ok('M7 无类名浮层 ⇒ 命中测试几何兜底隐藏', btn.style.visibility === 'hidden');
  efpStub = () => [btn];
  m.invalidate(); m.tick();
  ok('M8 无类名浮层关闭 ⇒ 不被底层正文卡住，能恢复', btn.style.visibility === '');

  const own = new FakeEl({ id: 'dyb-own-dialog', rect: ctrl, cs: { position: 'fixed', zIndex: '9999' } });
  efpStub = () => [own, btn];
  m.invalidate(); m.tick();
  ok('M9 扩展自己的确认层 ⇒ 不让位', btn.style.visibility === '');
}
{
  const { m } = fresh();
  const ctrl = rect(760, 400, 120, 36);
  const panel = new FakeEl({ cls: 'shadow-drawer', rect: rect(600, 300, 600, 400), cs: { position: 'fixed', zIndex: '1000' } });
  const shadowRegistry = { '[class*="drawer"]': [panel] };
  const shadow = { querySelectorAll(sel) { return mockQsa(sel, shadowRegistry); } };
  const host = new FakeEl({}); host.shadowRoot = shadow;
  registry['*'] = [host];
  m.invalidate();
  ok('M10 open shadowRoot 内的平台抽屉 ⇒ 能识别', m.covers(ctrl) === true);
  ok('M11 class/style/open 等属性开关纳入观察', /'aria-modal'/.test(fs.readFileSync(SRC_PATH, 'utf8')) &&
    /attributeFilter:\s*\['class', 'style', 'hidden', 'open'/.test(fs.readFileSync(SRC_PATH, 'utf8')));
  summaryLine('M1~M11 多层与恢复边界', true);
}

/* ---------- N. 控件自己中间有缝（2026-12-12 视频号滚钮隐身） ----------
 * 真机：视频号「上滑到顶 / 下滑到底」是竖排两枚 52.8 圆钮 + 8px 缝，宿主自己
 * pointer-events:none。只测中心点 ⇒ 正好落进缝里 ⇒ 栈顶是下面的表格正文，
 * 沿祖先必撞上一个 absolute / z-index 的页面容器 ⇒ 判成盖住，两枚钮永久隐身
 * （诊断报告：#dyb-wx-scroll 53×114、display:flex、visibility:hidden、0 报错）。 */
group('N. 竖排两枚钮中间那条缝');
{
  const { m } = fresh();
  const host = new FakeEl({
    id: 'dyb-wx-scroll',
    rect: rect(1400, 700, 53, 114),
    cs: { position: 'fixed', zIndex: '2147483000' }
  });
  const up = attach(host, new FakeEl({ cls: 'dyc-wx-sb', rect: rect(1400, 700, 53, 53) }));
  const down = attach(host, new FakeEl({ cls: 'dyc-wx-sb', rect: rect(1400, 761, 53, 53) }));
  /* 缝底下：页内滚动区 > 表格行 > absolute + z-index:10 的操作列 */
  const body = new FakeEl({ cls: 'app-body', rect: rect(272, 0, 1328, 900), cs: { position: 'absolute', overflowY: 'auto' } });
  body.scrollHeight = 17549;
  body.clientHeight = 900;
  const cell = attach(body, new FakeEl({ cls: 'cell-item', rect: rect(1380, 640, 99, 137) }));
  const act = attach(cell, new FakeEl({
    cls: 'action-col-wrap',
    rect: rect(1380, 640, 99, 137),
    cs: { position: 'absolute', zIndex: '10' }
  }));
  /* 5 个采样点（y=719/738/757/776/795）里只有 757 落进缝里 */
  efpStub = (x, y) => (y > 753 && y < 761 ? [act, cell, body] : [up, host]);

  m.bind(host);
  ok('N1 缝隙那一点撞到底层正文 ⇒ 不算遮挡，控件不隐身', host.style.visibility !== 'hidden',
    '得到 ' + (host.style.visibility || '(空)'));

  const dlg = new FakeEl({ cls: 'no-name-layer', rect: rect(1300, 650, 200, 200), cs: { position: 'fixed', zIndex: '1200' } });
  efpStub = () => [dlg, host];
  m.invalidate(); m.tick();
  ok('N2 无类名浮层整块压过来 ⇒ 照样让位隐藏', host.style.visibility === 'hidden');

  efpStub = () => [up, host];
  m.invalidate(); m.tick();
  ok('N3 浮层关掉 ⇒ 立即揭开，不被底层正文卡住', host.style.visibility === '');

  const scroller = new FakeEl({
    cls: 'high-z-scroller',
    rect: rect(1300, 650, 200, 200),
    cs: { position: 'absolute', zIndex: '500', overflowY: 'auto' }
  });
  scroller.scrollHeight = 5000;
  scroller.clientHeight = 200;
  efpStub = () => [scroller, host];
  m.invalidate(); m.tick();
  ok('N4 正文滚动区（哪怕 z-index 很高）不算遮挡层', host.style.visibility === '');

  ok('N5 口径红线：5 点采样、门槛沿用 COVER_RATIO', m.SAMPLE_N === 5 && m.COVER_RATIO === 0.35,
    '得到 ' + m.SAMPLE_N + ' / ' + m.COVER_RATIO);
  summaryLine('N1~N5 宿主中间有缝', true);
}

/* ---------- O. 性能优化回归（2027-01-02）：联合查询恢复选择器优先级 ---------- */
group('O. 联合查询保序');
{
  const { m } = fresh();
  const ctrl = rect(1500, 800, 50, 50);
  const a = new FakeEl({ cls: 'modal-a', rect: rect(1400, 700, 200, 200), cs: { position: 'fixed' } });
  const b = new FakeEl({ cls: 'modal-b', rect: rect(1400, 700, 200, 200), cs: { position: 'fixed' } });
  a.matches = function (sel) { return sel === '.auxo-modal-root'; };
  b.matches = function (sel) { return sel === '[role="dialog"]'; };

  const baseDocQsa = doc.querySelectorAll;
  doc.querySelectorAll = function (q) {
    // 模拟真实浏览器：逗号联合查询按 DOM 文档序返回（b 在文档树中排在 a 前面）
    if (String(q).indexOf(',') !== -1) return [b, a];
    return baseDocQsa(q);
  };
  m.invalidate();
  const w = m.covering(ctrl);
  ok('O1 联合查询后仍按选择器优先级返回（STRONG[0] 的 a 优先于后部 [role=dialog] 的 b）',
    w === a, (w && w.className) || 'null');
  doc.querySelectorAll = baseDocQsa;
}

group('P. 观察器只在平台侧变更时作废缓存');
{
  const { m } = fresh();
  const ctrl = new FakeEl({ cls: 'dyc-back-top', rect: rect(1500, 800, 50, 50) });
  ctrl.id = 'dyb-back-top';
  m.bind(ctrl);
  const mo = moInstances[moInstances.length - 1];
  ok('P0 绑定后已建立 MutationObserver', !!mo && typeof mo.fn === 'function');

  const origQsa = doc.querySelectorAll;
  let qsaCalls = 0;
  doc.querySelectorAll = function (q) { qsaCalls++; return origQsa(q); };
  m.invalidate();
  m.covers(rect(1500, 800, 50, 50));
  const baseCalls = qsaCalls;

  // 扩展自身控件改 class/style → 回调判为 irrelevant，不作废缓存
  mo.fn([{ type: 'attributes', target: ctrl }]);
  m.covers(rect(1500, 800, 50, 50));
  ok('P1 扩展自身节点属性变更不清浮层缓存、不重扫选择器', qsaCalls === baseCalls, qsaCalls + ' vs ' + baseCalls);

  // 平台节点改 class → 作废缓存，下一次查询重扫
  const platNode = new FakeEl({ cls: 'plat-box' });
  mo.fn([{ type: 'attributes', target: platNode }]);
  m.covers(rect(1500, 800, 50, 50));
  ok('P2 平台节点属性变更正常作废缓存并重新扫描', qsaCalls > baseCalls, qsaCalls + ' vs ' + baseCalls);
  doc.querySelectorAll = origQsa;
}

/* ---------- Q. 抖音福袋隐形抽屉子树不参与窗口避让（用户拍板 A，2027-01-02） ---------- */
group('Q. 隐形福袋抽屉（含 wrap 与透明组内子层）不让浮动按钮隐身，真实可见弹窗照常让位');
{
  const { m } = fresh();
  const ctrl = rect(780, 620, 50, 50);
  const btn = new FakeEl({ cls: 'sim-float-btn', rect: ctrl, cs: { position: 'fixed', display: 'block' } });
  btn.style.visibility = '';
  m.bind(btn);

  // Q1：wrap 穿透外壳自身没有 opacity:0（opacity 仍是 1）且类名命中强选择器 → 不算挡道，按钮不隐身
  const ghostWrap = new FakeEl({
    cls: 'aurora-drawer', rect: rect(0, 0, 1600, 900),
    cs: { position: 'fixed', zIndex: '1000', opacity: '1' }
  });
  ghostWrap.setAttribute('data-dyc-bag-ghost', 'wrap');
  registry = { '.aurora-drawer': [ghostWrap] };
  m.invalidate();
  m.tick();
  ok('Q1 带 data-dyc-bag-ghost 的 wrap 外壳（自身 opacity=1）不算遮挡浮层、绑定按钮不隐身',
    m.covers(ctrl) === false && btn.style.visibility === '', JSON.stringify(btn.style.visibility));

  // Q2：panel 组透明度为 0，但内部子下拉/子弹窗自身 getComputedStyle().opacity 仍为 1（CSS opacity 不继承）→ 同样不触发避让
  const ghostPanel = new FakeEl({
    cls: 'aurora-drawer', rect: rect(500, 0, 960, 900),
    cs: { position: 'fixed', zIndex: '1000', opacity: '0' }
  });
  ghostPanel.setAttribute('data-dyc-bag-ghost', 'panel');
  const innerDrop = new FakeEl({
    cls: 'auxo-dropdown', parent: ghostPanel, rect: rect(700, 580, 300, 200),
    cs: { position: 'fixed', zIndex: '2000', opacity: '1' }
  });
  registry = { '.auxo-drawer': [ghostPanel], '.auxo-dropdown': [innerDrop] };
  m.invalidate();
  m.tick();
  ok('Q2 幽灵 panel 内自身 opacity=1 的子下拉层（祖先继承透明组）也不触发按钮让位隐身',
    m.covers(ctrl) === false && btn.style.visibility === '', JSON.stringify(btn.style.visibility));

  // Q3：去掉幽灵标签（模拟用户自己点开的可见抽屉或平台可见弹窗）→ 照常让位隐藏，证明只豁免隐形抽屉
  delete ghostWrap.attrs['data-dyc-bag-ghost'];
  delete ghostPanel.attrs['data-dyc-bag-ghost'];
  registry = { '.auxo-drawer': [ghostWrap], '.auxo-dropdown': [innerDrop] };
  m.invalidate();
  m.tick();
  ok('Q3 同样几何但没有隐形标签的真实抽屉/弹窗 → 按钮照常让位 visibility:hidden（边界清晰）',
    m.covers(ctrl) === true && btn.style.visibility === 'hidden', JSON.stringify(btn.style.visibility));
}

/* ============================================================
 * 5. 汇总
 * ============================================================ */

process.stdout.write('\n────────────────────────────────────────\n');
if (failures.length) {
  process.stdout.write('失败 ' + failures.length + ' 条，通过 ' + pass + ' 条：\n');
  for (const f of failures) process.stdout.write('  ✗ ' + f + '\n');
  process.exit(1);
}
process.stdout.write('全部通过：' + pass + ' 条断言\n');
