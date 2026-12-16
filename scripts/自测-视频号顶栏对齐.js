/**
 * 视频号中控台 · 顶栏控件排版（2026-12-16 第二版）自测
 * ============================================================
 * 被测文件：src/content/wx-top-row.js、src/live/wx-auto-loop.js、manifest.json
 *
 * 口径：**不操作原生「结束直播」按钮**，只排我们自己的集群
 *   A. 基准几何（单行）—— 集群绝对定位 left = 时间右缘+16−操作区左；
 *      top = (操作区高−行高)/2；width = 结束直播左缘−12−起点；
 *      操作区 / 原生按钮几何零位移；原位置补等宽占位；操作区仅补 relative。
 *   B. 兜底与降级 —— 含「开播」仍认时间行；无时间文字不套用；无可认文字不套用；
 *      两行降级（窄窗）：第一行搜索条、第二行定位+贴片+加车，写 --dyc-wx-loop-top；
 *      连两行都排不下不接管；原生按钮被挤动 → 整拍撤回；
 *      平台 overflow 裁切 → 不接管。
 *   C. 生命周期 —— 离页 / 集群消失 / 平台重渲染抹标记 / 操作区换新节点 /
 *      resize 重算；还原时清掉标记、占位、样式、变量，操作区回到平台原样。
 *   D. shadowRoot —— 集群在影子根里：样式进影子根，不进主文档。
 *   E. 契约 —— wx-auto-loop 贴片 top 读 --dyc-wx-loop-top（默认 50%）。
 *
 * 用法：node scripts/自测-视频号顶栏对齐.js（退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SRC = read('src/content/wx-top-row.js');
const LOOP_SRC = read('src/live/wx-auto-loop.js');
const MANIFEST = JSON.parse(read('manifest.json'));

const URL_LIVE = 'https://channels.weixin.qq.com/platform/live/liveBuild';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ATTR_CLUSTER = 'data-dyc-wx-rowcluster';
const ATTR_BAR = 'data-dyc-wx-rowbar';
const STYLE_ID = 'dyc-wx-toprow-style';
const SPACER_ID = 'dyc-wx-row-spacer';
const ATTR_TIME = 'data-dyc-wx-rowtime';
const TIME_RSV_VAR = '--dyc-wx-rowtime-w';

let pass = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) {
    console.log('  ✗ ' + name + '\n     ' + (e && e.message));
    process.exitCode = 1;
  }
}

async function waitFor(fn, ms) {
  const limit = ms || 2500;
  const t0 = Date.now();
  while (Date.now() - t0 < limit) {
    let ok = false;
    try { ok = !!fn(); } catch (e) { ok = false; }
    if (ok) return true;
    await sleep(25);
  }
  try { return !!fn(); } catch (e) { return false; }
}

function rect(left, top, width, height) {
  return {
    left, top, width, height, right: left + width, bottom: top + height,
    x: left, y: top, toJSON() { return this; }
  };
}
function stub(el, r) {
  if (!el) return null;
  el.getBoundingClientRect = typeof r === 'function' ? r : () => r;
  return el;
}

/**
 * 现网实测几何（1707 视口，CSS px）：
 *   头部块 [296,24,1379,104]；操作区 [917,56,734,40]；
 *   原生「结束直播」[1543,56,108,40]；
 *   时间行文字 [378..634, 87..101]（中心 94、右缘 634）。
 * 期望单行：start=650，avail=881，集群 left=-267，top=2，width=881，占位宽=612。
 */
const DEF_BLOCK = [296, 24, 1379, 104];
const DEF_BAR = [917, 56, 734, 40];
const DEF_END = [1543, 56, 108, 40];
const DEF_NATURAL = [927, 58, 612, 36];

function headerHtml(o) {
  o = o || {};
  let meta = '';
  if (o.meta === 'words') {
    meta = '<div class="lc-basic-info__meta"><span id="m1">公众号身份</span><span id="m2">手机开播</span></div>';
  } else if (o.meta === 'none' || o.bareLeft) {
    meta = '';
  } else {
    meta = '<div class="lc-basic-info__meta">'
      + '<span id="m1">公众号身份</span><span id="m2">手机开播</span>'
      + '<span id="m3">2时27分23秒</span></div>';
  }
  const title = o.bareLeft ? '' :
    '<div class="lc-basic-info__titlewrap"><span class="lc-basic-info__title" id="title">欢迎来到我的直播间</span></div>';
  const cluster = o.noCluster ? '' :
    '<div id="dyc-wx-tb-cluster" class="dyc-wx-tb-cluster">'
      + '<div id="dyc-wx-omni-bar"></div>'
      + '<div id="dyc-wx-locate"><input id="dyc-wx-locate-input"><button id="dyc-wx-locate-go">定位</button></div>'
      + (o.noPaste ? '' : '<button id="dyc-wxcartpaste-btn" class="dyc-wx-tb">粘贴加车</button>')
    + '</div>';
  const end = o.noEnd ? '' :
    '<button class="lc-basic-info__btn lc-basic-info__btn--danger" id="end">结束直播</button>';
  return '<div class="lc-basic-info" id="hd">'
    + '<div class="lc-basic-info__left">'
      + '<img class="lc-basic-info__avatar" id="avatar">'
      + '<div class="lc-basic-info__text">' + title + meta + '</div>'
    + '</div>'
    + '<div class="lc-basic-info__actions" id="bar">' + cluster + end + '</div>'
  + '</div>';
}

/** 集群盒子：未接管 = 原流内矩形；接管后 = 按内联 left/top/width/height 相对操作区反算 */
function stubCluster(cluster, base, natural) {
  if (!cluster) return;
  cluster.getBoundingClientRect = () => {
    if (cluster.hasAttribute(ATTR_CLUSTER)) {
      const l = parseFloat(cluster.style.left) || 0;
      const t = parseFloat(cluster.style.top) || 0;
      const w = parseFloat(cluster.style.width) || 0;
      const h = parseFloat(cluster.style.height) || 36;
      return rect(base.left + l, base.top + t, w, h);
    }
    return rect(natural[0], natural[1], natural[2], natural[3]);
  };
}

function stubLayout(root, o) {
  o = o || {};
  const q = (id) => root.querySelector('#' + id);
  const blk = o.blockRect || DEF_BLOCK;
  const barR = o.barRect || DEF_BAR;
  const endR = o.endRect || DEF_END;
  const natural = o.natural || DEF_NATURAL;
  stub(q('hd'), rect.apply(null, blk));
  stub(q('bar'), rect.apply(null, barR));
  stub(q('end'), o.endStub || rect.apply(null, endR));
  stub(q('avatar'), rect(320, 44, 48, 48));
  stub(q('title'), rect(378, 53, 202, 19));
  stub(q('m1'), rect(378, 87, 64, 14));
  stub(q('m2'), rect(470, 87, 56, 14));
  stub(q('m3'), rect(560, 87, 74, 14));
  stub(q('dyc-wx-omni-bar'), rect(927, 58, 300, 36));
  stub(q('dyc-wx-locate'), rect(1235, 58, 189, 36));
  stub(q('dyc-wxcartpaste-btn'), rect(1432, 58, 96, 36));
  stubCluster(q('dyc-wx-tb-cluster'), { left: barR[0], top: barR[1] }, natural);
}

function makePage(o) {
  o = o || {};
  const body = o.shadow ? '<div id="wujie-host"></div>' : headerHtml(o);
  const dom = new JSDOM('<!doctype html><html><head></head><body>' + body + '</body></html>', {
    url: o.url || URL_LIVE, pretendToBeVisual: true, runScripts: 'outside-only'
  });
  const win = dom.window;
  let root = win.document;
  if (o.shadow) {
    const host = win.document.getElementById('wujie-host');
    const sh = host.attachShadow({ mode: 'open' });
    sh.innerHTML = headerHtml(o);
    root = sh;
  }
  stubLayout(root, o);
  if (o.beforeEval) o.beforeEval(win, root);
  win.eval(SRC);
  return { win, doc: win.document, root };
}

const styleOf = (el, prop) => el.style.getPropertyValue(prop);
const spacer = (root) => root.querySelector('#' + SPACER_ID);

(async function main() {
  console.log('视频号中控台 · 顶栏控件排版（第二版） 自测');

  /* ---------- 0. 清单 / 契约 ---------- */
  console.log('\n0. 清单与契约');

  await check('wx-top-row.js 已登记进微信域 content_scripts 的 js 列表', () => {
    const hit = (MANIFEST.content_scripts || []).some((cs) =>
      (cs.matches || []).includes('https://channels.weixin.qq.com/*')
      && (cs.js || []).includes('src/content/wx-top-row.js'));
    assert.ok(hit, 'manifest.json 的 channels.weixin content_scripts 里没有 src/content/wx-top-row.js');
  });

  await check('循环讲解贴片 top 读 --dyc-wx-loop-top（默认 50%）', () => {
    assert.ok(LOOP_SRC.includes("host.style.top = 'var(--dyc-wx-loop-top, 50%)'"),
      'wx-auto-loop 的贴片 top 应读 --dyc-wx-loop-top，默认 50%');
  });

  /* ---------- A. 单行基准几何 ---------- */
  console.log('\nA. 单行基准几何（原生结束直播不动）');

  await check('A1 集群接管：left=-267 / top=2 / width=881 / 占位宽=612', () => {
    const { win, root } = makePage();
    const bar = root.querySelector('#bar');
    const cluster = root.querySelector('#dyc-wx-tb-cluster');
    const d = win.dycWxTopRowDiag();
    assert.equal(d.on, true, '诊断应已接管：' + JSON.stringify(d));
    assert.equal(d.mode, 'one');
    assert.equal(d.avail, 881, '可用宽 = 1543-12-650');
    assert.equal(d.left, -267, 'left = 650-917');
    assert.equal(d.top, 2, 'top = (40-36)/2');
    assert.equal(cluster.style.left, '-267px');
    assert.equal(cluster.style.top, '2px');
    assert.equal(cluster.style.width, '881px');
    assert.equal(cluster.style.height, '36px');
    assert.equal(cluster.getAttribute(ATTR_CLUSTER), 'one');
    assert.equal(bar.getAttribute(ATTR_BAR), '1');
    assert.equal(d.spacerW, 612, '占位应取集群原流宽 612');
    assert.equal(d.metaText, '2时27分23秒');
    win.close();
  });

  await check('A2 原生「结束直播」与操作区几何零位移、按钮零样式改动', () => {
    const { win, root } = makePage();
    const bar = root.querySelector('#bar');
    const end = root.querySelector('#end');
    const cluster = root.querySelector('#dyc-wx-tb-cluster');
    // 原生按钮：矩形不变、无内联样式
    const er = end.getBoundingClientRect();
    assert.deepEqual([er.left, er.top, er.width, er.height], DEF_END, '结束直播矩形不应变化');
    assert.equal(end.getAttribute('style'), null, '结束直播不应被写任何内联样式');
    // 操作区：仅 position:relative（定位参照），不写 left/top/width/right/transform
    assert.equal(bar.style.position, 'relative', '操作区仅补 relative 作贴片定位参照');
    assert.equal(bar.style.left, '');
    assert.equal(bar.style.top, '');
    assert.equal(bar.style.width, '');
    assert.equal(bar.style.right, '');
    // 集群仍是操作区子节点（拓扑没变），占位在集群前面
    assert.equal(cluster.parentElement, bar);
    const sp = spacer(root);
    assert.ok(sp, '应插入不可见占位');
    assert.equal(sp.parentNode, bar);
    assert.equal(sp.nextElementSibling, cluster, '占位应紧挨集群前，保持原流位置');
    assert.ok(/width:\s*612px/.test(sp.style.cssText), '占位宽应等于集群原流宽：' + sp.style.cssText);
    assert.ok(/visibility:\s*hidden/.test(sp.style.cssText));
    win.close();
  });

  await check('A3 不写全行位移变量；单行贴片跟随操作区中线（无 --dyc-wx-loop-top）', () => {
    const { win, root } = makePage();
    const bar = root.querySelector('#bar');
    const cluster = root.querySelector('#dyc-wx-tb-cluster');
    assert.equal(styleOf(bar, '--dyc-wx-loop-top'), '', '单行不应写贴片纵向变量');
    assert.equal(styleOf(cluster, '--dyc-wx-omni-dy'), '', '单行不应写搜索条抬升变量');
    assert.equal(styleOf(bar, '--dyc-wx-row-left'), '', '不应再写第一版的整行位移变量');
    win.close();
  });

  await check('A4 样式表落在文档根，含集群绝对定位与原生不动规则', () => {
    const { win, doc } = makePage();
    const st = doc.getElementById(STYLE_ID);
    assert.ok(st, '应注入样式表');
    const css = st.textContent;
    assert.ok(css.includes('[' + ATTR_CLUSTER + ']'), '应有集群规则');
    assert.ok(/position:\s*absolute\s*!important/.test(css), '集群应绝对定位');
    assert.ok(css.includes('[' + ATTR_CLUSTER + '] > #dyc-wx-locate'), '应清搜索条/定位盒外边距');
    assert.ok(!css.includes('] > *'), '不应一刀切清掉全部子控件外边距');
    assert.ok(css.includes('[' + ATTR_CLUSTER + '] > #dyc-wxcartpaste-btn{ flex: 0 0 auto'),
      '粘贴加车只锁 flex，不覆盖 margin-left 让位');
    assert.ok(css.includes('[' + ATTR_CLUSTER + '="two"] > #dyc-wx-omni-bar'), '应有两行降级规则');
    assert.ok(!css.includes('data-dyc-wx-rowbar'), '不应再对操作区写定位规则');
    win.close();
  });

  /* ---------- B. 兜底与降级 ---------- */
  console.log('\nB. 兜底与降级');

  await check('B1 没时长数字但含「开播」：按含开播那行右缘算（手机开播 right=526）', () => {
    const { win, root } = makePage({ meta: 'words' });
    const d = win.dycWxTopRowDiag();
    assert.equal(d.on, true, JSON.stringify(d));
    assert.equal(d.mode, 'one');
    assert.equal(d.metaText, '手机开播');
    // start = 526+16=542；avail = 1543-12-542=989；left = 542-917=-375
    assert.equal(d.avail, 989);
    assert.equal(d.left, -375);
    assert.equal(root.querySelector('#dyc-wx-tb-cluster').style.left, '-375px');
    win.close();
  });

  await check('B2 左栏没有任何文字：不套用、不建占位、操作区原样', () => {
    const { win, root } = makePage({ bareLeft: true });
    const bar = root.querySelector('#bar');
    const cluster = root.querySelector('#dyc-wx-tb-cluster');
    const d = win.dycWxTopRowDiag();
    assert.equal(d.on, false);
    assert.equal(d.reason, 'no-meta', '实际 ' + d.reason);
    assert.equal(bar.getAttribute(ATTR_BAR), null);
    assert.equal(bar.style.position, '', '操作区不应被补 relative');
    assert.equal(cluster.getAttribute(ATTR_CLUSTER), null);
    assert.equal(cluster.getAttribute('style'), null, '集群不应被写样式');
    assert.equal(spacer(root), null, '不应插占位');
    win.close();
  });

  await check('B3 没有集群：什么都不动', () => {
    const { win, root } = makePage({ noCluster: true });
    const bar = root.querySelector('#bar');
    assert.equal(bar.getAttribute(ATTR_BAR), null);
    assert.equal(bar.style.position, '');
    assert.equal(win.dycWxTopRowDiag().on, false);
    win.close();
  });

  await check('B4 窄窗降级两行：第一行搜索条、第二行定位+贴片+加车', () => {
    // 结束直播左缘 1262 → avail = 1262-12-650 = 600 < 单行 823，≥ 两行 515
    const { win, root } = makePage({ endRect: [1262, 56, 108, 40] });
    const bar = root.querySelector('#bar');
    const cluster = root.querySelector('#dyc-wx-tb-cluster');
    const d = win.dycWxTopRowDiag();
    assert.equal(d.on, true, JSON.stringify(d));
    assert.equal(d.mode, 'two');
    assert.equal(d.avail, 600);
    assert.equal(d.left, -267, '左右起点不变');
    assert.equal(d.top, 22, '第二行 top = 78-56');
    assert.equal(cluster.style.top, '22px');
    assert.equal(cluster.style.width, '600px');
    assert.equal(cluster.getAttribute(ATTR_CLUSTER), 'two');
    // 贴片纵向：操作区上写 --dyc-wx-loop-top = 第二行中线 96 - 操作区顶 56 = 40px
    assert.equal(styleOf(bar, '--dyc-wx-loop-top'), '40px');
    // 搜索条抬升：相对集群 = -(36+4) = -40px
    assert.equal(styleOf(cluster, '--dyc-wx-omni-dy'), '-40px');
    // 原生按钮与操作区仍零位移
    const er = root.querySelector('#end').getBoundingClientRect();
    assert.deepEqual([er.left, er.top, er.width, er.height], [1262, 56, 108, 40]);
    win.close();
  });

  await check('B4b 粘贴加车搬去小黄车工具栏后：顶栏算宽不再扣它的宽 + 断口', () => {
    /* avail = 1422-12-650 = 760：含加车单行需 823 会降两行；
       不含加车（pasteW=0）单行只需 719，应保持单行。 */
    const { win, root } = makePage({ noPaste: true, endRect: [1422, 56, 108, 40] });
    const d = win.dycWxTopRowDiag();
    assert.equal(d.on, true, JSON.stringify(d));
    assert.equal(d.mode, 'one');
    assert.equal(d.pasteW, 0, '集群里没有加车就不占宽');
    assert.equal(d.avail, 760);
    assert.equal(d.timeW, 0);
    assert.equal(root.querySelector('#dyc-wx-tb-cluster').style.width, '760px');
    win.close();
  });

  await check('B5 窄到连两行都排不下：不接管、保持平台原样', () => {
    // 结束直播左缘 1100 → avail = 1100-12-650 = 438 < 两行 515
    const { win, root } = makePage({ endRect: [1100, 56, 108, 40] });
    const bar = root.querySelector('#bar');
    const cluster = root.querySelector('#dyc-wx-tb-cluster');
    const d = win.dycWxTopRowDiag();
    assert.equal(d.on, false);
    assert.equal(d.reason, 'too-narrow', '实际 ' + d.reason);
    assert.equal(d.avail, 438);
    assert.equal(bar.getAttribute(ATTR_BAR), null);
    assert.equal(bar.style.position, '', '操作区不应补 relative');
    assert.equal(cluster.getAttribute(ATTR_CLUSTER), null);
    assert.equal(cluster.getAttribute('style'), null);
    assert.equal(spacer(root), null);
    win.close();
  });

  await check('B6 高度不够两行（块高 60）：不回退单行、不接管', () => {
    const { win } = makePage({
      blockRect: [296, 24, 1379, 60],
      endRect: [1262, 56, 108, 40]
    });
    const d = win.dycWxTopRowDiag();
    assert.equal(d.on, false);
    assert.equal(d.reason, 'too-narrow');
    win.close();
  });

  await check('B7 平台操作区 overflow 裁切：不接管，不冒被裁风险', () => {
    const dom = new JSDOM('<!doctype html><html><head></head><body>' + headerHtml({}) + '</body></html>', {
      url: URL_LIVE, pretendToBeVisual: true, runScripts: 'outside-only'
    });
    const win = dom.window;
    const root = win.document;
    stubLayout(root);
    root.querySelector('#bar').style.overflow = 'hidden';
    win.eval(SRC);
    const d = win.dycWxTopRowDiag();
    assert.equal(d.on, false);
    assert.equal(d.reason, 'bar-clips', '实际 ' + d.reason);
    assert.equal(root.querySelector('#dyc-wx-tb-cluster').getAttribute('style'), null);
    win.close();
  });

  await check('B8 若原生按钮被挤动：整拍撤回并标 end-moved，绝不带病硬套', () => {
    let calls = 0;
    // 前 3 次（找按钮 / 算几何 / 套用前基准）给原矩形，套用后第 4 次起显示被挤动 5px
    const endStub = () => rect(1543 + (++calls >= 4 ? 5 : 0), 56, 108, 40);
    const { win, root } = makePage({ endStub });
    const bar = root.querySelector('#bar');
    const cluster = root.querySelector('#dyc-wx-tb-cluster');
    assert.equal(bar.getAttribute(ATTR_BAR), null);
    assert.equal(cluster.getAttribute(ATTR_CLUSTER), null);
    assert.equal(cluster.getAttribute('style'), null);
    assert.equal(bar.style.position, '', '失败后操作区 position 应还原');
    assert.equal(bar.style.getPropertyValue('--dyc-wx-loop-top'), '');
    assert.equal(spacer(root), null, '失败后占位应移除');
    const d = win.dycWxTopRowDiag();
    assert.equal(d.on, false);
    assert.ok(['end-moved', 'bar-moved'].includes(d.reason), '应记录几何校验失败原因，实际 ' + d.reason);
    win.close();
  });

  /* ---------- C. 生命周期 ---------- */
  console.log('\nC. 生命周期与自愈');

  await check('C1 离开 liveBuild（SPA 切到在售页）→ 摘标记、还原集群样式、删占位、操作区回原样', async () => {
    const { win, root } = makePage();
    const bar = root.querySelector('#bar');
    const cluster = root.querySelector('#dyc-wx-tb-cluster');
    assert.equal(bar.getAttribute(ATTR_BAR), '1');
    win.history.pushState({}, '', '/platform/live/commodity/onsale/index');
    const ok = await waitFor(() => bar.getAttribute(ATTR_BAR) === null
      && cluster.getAttribute(ATTR_CLUSTER) === null
      && !spacer(root), 1600);
    assert.ok(ok, '离页后应摘标记并删占位');
    assert.equal(cluster.getAttribute('style'), null, '集群内联样式应还原');
    assert.equal(bar.style.position, '', '操作区 position 应还原');
    assert.equal(win.dycWxTopRowDiag().on, false);
    win.close();
  });

  await check('C2 集群被平台移除 → 下一拍还原操作区、删占位', async () => {
    const { win, root } = makePage();
    const bar = root.querySelector('#bar');
    root.querySelector('#dyc-wx-tb-cluster').remove();
    const ok = await waitFor(() => bar.getAttribute(ATTR_BAR) === null
      && bar.style.position === '' && win.dycWxTopRowDiag().on === false && !spacer(root), 1600);
    assert.ok(ok, '集群消失后应还原操作区、删占位');
    assert.equal(bar.style.getPropertyValue('--dyc-wx-loop-top'), '');
    win.close();
  });

  await check('C3 平台重渲染抹掉标记与集群样式 → 自动补回', async () => {
    const { win, root } = makePage();
    const bar = root.querySelector('#bar');
    const cluster = root.querySelector('#dyc-wx-tb-cluster');
    // 模拟平台重渲染：标记、内联样式、操作区变量、占位全被抹掉
    cluster.removeAttribute(ATTR_CLUSTER);
    cluster.removeAttribute('style');
    bar.removeAttribute(ATTR_BAR);
    bar.style.removeProperty('--dyc-wx-loop-top');
    const sp = spacer(root);
    if (sp) sp.remove();
    const ok = await waitFor(() => cluster.getAttribute(ATTR_CLUSTER) === 'one'
      && cluster.style.left === '-267px' && win.dycWxTopRowDiag().on === true, 2200);
    assert.ok(ok, '抹掉后应自动补回：' + JSON.stringify(win.dycWxTopRowDiag()));
    assert.equal(cluster.style.width, '881px');
    assert.ok(spacer(root), '占位应重建');
    win.close();
  });

  await check('C4 操作区被换成新节点（新集群）→ 新节点接管、旧节点还原', async () => {
    const { win, root } = makePage();
    const oldBar = root.querySelector('#bar');
    const block = root.querySelector('#hd');
    oldBar.remove();
    const nb = win.document.createElement('div');
    nb.className = 'lc-basic-info__actions';
    nb.id = 'bar2';
    nb.innerHTML = '<div id="dyc-wx-tb-cluster" class="dyc-wx-tb-cluster">'
      + '<div id="dyc-wx-omni-bar"></div><div id="dyc-wx-locate"></div>'
      + '<button id="dyc-wxcartpaste-btn">粘贴加车</button></div>'
      + '<button class="lc-basic-info__btn lc-basic-info__btn--danger" id="end2">结束直播</button>';
    block.appendChild(nb);
    stub(nb, rect.apply(null, DEF_BAR));
    stub(nb.querySelector('#end2'), rect.apply(null, DEF_END));
    stub(nb.querySelector('#dyc-wx-omni-bar'), rect(927, 58, 300, 36));
    stub(nb.querySelector('#dyc-wx-locate'), rect(1235, 58, 189, 36));
    stub(nb.querySelector('#dyc-wxcartpaste-btn'), rect(1432, 58, 96, 36));
    stubCluster(nb.querySelector('#dyc-wx-tb-cluster'), { left: 917, top: 56 }, DEF_NATURAL);

    const ok = await waitFor(() => nb.getAttribute(ATTR_BAR) === '1'
      && win.dycWxTopRowDiag().on === true
      && win.dycWxTopRowDiag().left === -267, 2400);
    assert.ok(ok, '新操作区应被接管：' + JSON.stringify(win.dycWxTopRowDiag()));
    assert.equal(oldBar.getAttribute(ATTR_BAR), null);
    assert.equal(nb.querySelector('#dyc-wx-tb-cluster').getAttribute(ATTR_CLUSTER), 'one');
    assert.ok(spacer(root), '新操作区应有占位');
    win.close();
  });

  await check('C5 窗口 resize 变宽 → 下一拍按新可用宽重算集群宽度', async () => {
    const { win, root } = makePage();
    const block = root.querySelector('#hd');
    const end = root.querySelector('#end');
    const cluster = root.querySelector('#dyc-wx-tb-cluster');
    // 块变宽 100、结束直播右移 100：avail 881 → 981
    stub(block, rect(296, 24, 1479, 104));
    stub(end, rect(1643, 56, 108, 40));
    win.dispatchEvent(new win.Event('resize'));
    const ok = await waitFor(() => win.dycWxTopRowDiag().avail === 981
      && win.dycWxTopRowDiag().width === 981, 1200);
    assert.ok(ok, 'resize 后应重算：' + JSON.stringify(win.dycWxTopRowDiag()));
    assert.equal(cluster.style.width, '981px');
    win.close();
  });

  await check('C6 resize 收窄到排不下 → 还原平台原样并保留原因', async () => {
    const { win, root } = makePage();
    const end = root.querySelector('#end');
    const bar = root.querySelector('#bar');
    const cluster = root.querySelector('#dyc-wx-tb-cluster');
    stub(end, rect(1100, 56, 108, 40));
    win.dispatchEvent(new win.Event('resize'));
    const ok = await waitFor(() => win.dycWxTopRowDiag().on === false
      && win.dycWxTopRowDiag().reason === 'too-narrow', 1400);
    assert.ok(ok, JSON.stringify(win.dycWxTopRowDiag()));
    assert.equal(bar.getAttribute(ATTR_BAR), null);
    assert.equal(bar.style.position, '', '操作区 position 应还原');
    assert.equal(cluster.getAttribute('style'), null, '集群内联样式应还原');
    assert.equal(spacer(root), null, '占位应移除');
    win.close();
  });

  /* ---------- C7 / C8. 时间留白（防时间变化顶动控件） ---------- */
  console.log('\nC7. 时间留白（防时间变化顶动控件）');

  function timeReservePage(o) {
    o = o || {};
    const opts = Object.assign({}, o, {
      beforeEval(win, root) {
        const m3 = root.querySelector('#m3');
        /* 时间文字先设长一点，模拟真实时长 */
        m3.textContent = '3时31分18秒';
        /* 量最长时长用的探针：给个固定宽度 96 */
        const orig = win.Element.prototype.getBoundingClientRect;
        win.Element.prototype.getBoundingClientRect = function () {
          if (this.textContent === '23时59分59秒' && !this.getAttribute('data-dyc-wx-i')) {
            return rect(0, 0, 96, 14);
          }
          return orig.call(this);
        };
        /* 时间叶子的矩形随预留宽度变宽：左缘不动、右缘 = 左 + max(自然宽, 预留宽) */
        m3.getBoundingClientRect = function () {
          const isRes = this.getAttribute(ATTR_TIME) === '1';
          const target = root.nodeType === 11 ? root.host : win.document.documentElement;
          const rw = parseFloat(target.style.getPropertyValue(TIME_RSV_VAR)) || 0;
          const natural = /9秒|9分/.test(this.textContent) ? 62 : 70;
          const w = isRes ? Math.max(natural, rw) : natural;
          return rect(560, 87, w, 14);
        };
      }
    });
    return makePage(opts);
  }

  await check('C7 时间叶子钉最长时长宽度：右缘固定、集群左缘按预留后右缘算', () => {
    const { win, doc, root } = timeReservePage();
    const m3 = root.querySelector('#m3');
    const d = win.dycWxTopRowDiag();
    assert.equal(m3.getAttribute(ATTR_TIME), '1', '时间叶子要打预留标记');
    assert.equal(parseFloat(doc.documentElement.style.getPropertyValue(TIME_RSV_VAR)), 96,
      '预留宽度变量要写到根元素上（96）');
    assert.equal(d.timeW, 96, '诊断应报预留宽度');
    assert.equal(d.startX, 560 + 96 + 16, '集群左缘 = 时间左缘 + 预留宽 + 16');
    assert.equal(d.avail, 1543 - 12 - 672, '可用宽按固定右缘扣');
    assert.equal(root.querySelector('#dyc-wx-tb-cluster').style.left, (672 - 917) + 'px');
    const css = root.querySelector('style#' + STYLE_ID).textContent;
    assert.ok(css.includes('min-width: var(--dyc-wx-rowtime-w, 0px) !important'),
      '样式表要有时间叶子 min-width 预留规则');
    const timeRule = css.split('[' + ATTR_TIME + ']')[1] || '';
    assert.ok(timeRule.includes('display: inline-block !important'),
      '时间叶子要 inline-block 才能吃 min-width');
    assert.ok(timeRule.includes('white-space: nowrap !important'),
      '时间文字不许折行');
    win.close();
  });

  await check('C8 时间文字变短变长，控件位置不动（右缘被预留宽度锁住）', async () => {
    const { win, root } = timeReservePage();
    const m3 = root.querySelector('#m3');
    const d1 = win.dycWxTopRowDiag();
    const left1 = root.querySelector('#dyc-wx-tb-cluster').style.left;
    m3.textContent = '3时31分9秒';
    await sleep(360);
    const d2 = win.dycWxTopRowDiag();
    assert.equal(d2.metaText, '3时31分9秒', '时间文字确实换了');
    assert.equal(d2.startX, d1.startX, '时间变短后集群起点不许动');
    assert.equal(d2.left, d1.left, '集群 left 不许动');
    assert.equal(root.querySelector('#dyc-wx-tb-cluster').style.left, left1);
    win.close();
  });

  await check('C9 shadowRoot 里：预留变量挂在 host 上、样式进影子根', () => {
    const { win, root } = timeReservePage({ shadow: true });
    const m3 = root.querySelector('#m3');
    assert.equal(m3.getAttribute(ATTR_TIME), '1');
    const host = root.host;
    assert.equal(parseFloat(host.style.getPropertyValue(TIME_RSV_VAR)), 96,
      'shadow 内变量要挂在 host（能继承进影子树）');
    assert.ok(root.querySelector('style#' + STYLE_ID), '样式表在影子根里');
    const d = win.dycWxTopRowDiag();
    assert.equal(d.startX, 672);
    win.close();
  });

  await check('C10 量不到时长宽度（零布局环境）就不启用预留、不钉 0', () => {
    const { win, root } = makePage();
    const d = win.dycWxTopRowDiag();
    assert.equal(d.timeW, 0, '量不到时 timeW 应为 0');
    assert.equal(root.querySelector('#m3').getAttribute(ATTR_TIME), null, '不该打预留标记');
    assert.equal(d.startX, 650, '仍按自然右缘 634+16');
    win.close();
  });

  await check('C11 离页还原：时间叶子标记与预留变量一起摘掉', async () => {
    const { win, doc, root } = timeReservePage();
    const m3 = root.querySelector('#m3');
    assert.equal(m3.getAttribute(ATTR_TIME), '1');
    win.history.pushState({}, '', 'https://channels.weixin.qq.com/platform/live/commodity/onsale/index');
    await sleep(360);
    assert.equal(m3.getAttribute(ATTR_TIME), null, '离页要摘时间叶子标记');
    assert.equal(doc.documentElement.style.getPropertyValue(TIME_RSV_VAR), '',
      '离页要移除预留变量');
    win.close();
  });

  /* ---------- D. shadowRoot ---------- */
  console.log('\nD. shadowRoot');

  await check('D1 集群在影子根里：标记/变量/占位/样式表都落在同一根', () => {
    const { win, doc, root } = makePage({ shadow: true });
    const bar = root.querySelector('#bar');
    const cluster = root.querySelector('#dyc-wx-tb-cluster');
    const d = win.dycWxTopRowDiag();
    assert.equal(d.on, true, '影子根里也应接管：' + JSON.stringify(d));
    assert.equal(d.mode, 'one');
    assert.equal(bar.getAttribute(ATTR_BAR), '1');
    assert.equal(cluster.getAttribute(ATTR_CLUSTER), 'one');
    assert.equal(cluster.style.left, '-267px');
    assert.equal(spacer(root).parentNode, bar, '占位应在影子根的操作区里');
    const st = root.querySelector('#' + STYLE_ID);
    assert.ok(st, '样式表应注入影子根');
    assert.equal(doc.getElementById(STYLE_ID), null, '样式表不应漏注入主文档');
    win.close();
  });

  console.log('\n通过 ' + pass + ' 项');
  if (process.exitCode) {
    console.log('存在失败断言');
    process.exit(1);
  }
})();
