/**
 * 千川 · 商品名完整显示 + 复制货号 + 抽屉伪全屏
 * （2026-12-10 建；当晚三轮真机反馈后重写为「样式表口径」）
 * ============================================================
 * 被测文件：src/content/qc-goods.js、src/content/flags.js（三个开关 + qc 分组）、
 *           src/popup/popup.html（olive 配色）、manifest.json（注入位置）
 *
 * 结构取自 v26.12.10.2 真机诊断报告（投放管理页）：
 *   行：tr.ovui-tr → td.ovui-td--sticky（nowrap 在 td 上，这才是截断源）
 *       → div.product-info-cell → div.product-info-main
 *   抽屉：div.ovui-drawer.ovui-drawer--right（static，fixed 在外层 __wrap）
 *
 * 为什么这些断言长这样（每条都对应一次真机翻车）：
 *   A1 商品列定宽 —— 第二版只放开 nowrap 不钉列宽，表格按 min-content 把列从 286
 *      挤到 236，名称被挤成竖排 = 用户说的「名字错位」。
 *   A2 不写 overflow:visible / display:inline —— 上一版这么干，鼠标悬停时整行重排 =
 *      用户说的「上下变动、收窄扩张」。
 *   B  按钮必须是名称元素的子节点 —— 放外面就得改 display 才能同排（同上一条）。
 *   C  抽屉宽度写在样式表里 —— 第二版靠 JS 认节点认不出来（报告「0 个抽屉」），
 *      样式表命中类名不依赖识别。
 *
 * 用法：node scripts/自测-千川货号.js  （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const ITEM_CODE = read('src/content/item-code.js');
const QC = read('src/content/qc-goods.js');
const FLAGS = read('src/content/flags.js');
const POPUP = read('src/popup/popup.html');
const MANIFEST = JSON.parse(read('manifest.json'));

const VW = 1707;
const URL_QC = 'https://qianchuan.jinritemai.com/uni-prom?aavid=2';
const BTN_ATTR = 'data-dyc-qc-btn';
const STYLE_ID = 'dyc-qc-style';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
function ok(name) { pass++; console.log('  ✓ ' + name); }
async function check(name, fn) {
  try { await fn(); ok(name); }
  catch (e) { console.log('  ✗ ' + name + '\n     ' + (e && e.message)); throw e; }
}

const HTML = `
<table class="ovui-table"><colgroup><col><col><col></colgroup><tbody>
  <tr class="ovui-tr" id="row-a">
    <td class="ovui-td ovui-td--sticky" id="td-a">
      <div class="product-info-cell"><div class="product-info-main">
        <div class="product-name"><span class="txt">【PM】冬季加厚立领羽绒服 90白鸭绒 短款面包服外套 女 NE1C1142W</span></div>
        <div class="product-id">商品ID 3520477890123</div>
      </div></div>
    </td>
  </tr>
  <tr class="ovui-tr" id="row-b">
    <td class="ovui-td ovui-td--sticky" id="td-b">
      <div class="product-info-cell"><div class="product-info-main">
        <div class="product-name"><span class="txt">2026夏季新款法式碎花连衣裙 中长款显瘦</span></div>
        <div class="product-id">商品ID 3520581456789</div>
      </div></div>
    </td>
  </tr>
</tbody></table>
<div class="ovui-drawer__wrap ovui-drawer__wrap--no-maskable" id="wrap">
  <div class="ovui-drawer ovui-drawer--no-maskable ovui-drawer--right" id="drawer">
    <div class="ovui-drawer__body"><div class="oc-drawer-body-wrap"><div class="ad-detail-wrapper">
      <div class="detail-product-tab detail-content"><div class="product-table-box">
        <div class="product-name"><span>【PM】冬季加厚立领羽绒服 90白鸭绒 短款面包服外套 女 NE1C1142W</span></div>
        <div class="product-id">商品ID 3520477890123</div>
      </div></div>
    </div></div></div>
  </div>
</div>
<div class="ovui-drawer" id="help-drawer"><div>帮助中心 · 千川乘方手册</div></div>`;

function makeDom() {
  const dom = new JSDOM(HTML, { url: URL_QC, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  win.__flags = { qcNameWrap: true, qcCopyCode: true, qcDrawerWide: true };
  win.__watchers = [];
  win.__toasts = [];
  win.__diag = [];
  win.__copied = [];
  Object.defineProperty(win, 'innerWidth', { value: VW, configurable: true });
  Object.defineProperty(win, 'innerHeight', { value: 950, configurable: true });
  /* mock 签名必须与真实一致：dycReadFlags() 返回 Promise（flags.js） */
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = (cb) => { win.__watchers.push(cb); };
  win.toast = (m, t, o) => { win.__toasts.push({ m, t, o }); };
  win.__dycDiag = { note: (a, d, r) => win.__diag.push({ a, d, r }) };
  Object.defineProperty(win.navigator, 'clipboard', {
    value: { writeText: (s) => { win.__copied.push(s); return Promise.resolve(); } },
    configurable: true
  });
  return { dom, win, doc: win.document };
}

async function boot() {
  const ctx = makeDom();
  ctx.win.eval(ITEM_CODE);
  ctx.win.eval(QC);
  await sleep(420);
  const css = () => {
    const st = ctx.doc.getElementById(STYLE_ID);
    return st ? st.textContent : '';
  };
  return Object.assign(ctx, {
    css,
    rowA: ctx.doc.querySelector('#row-a'),
    rowB: ctx.doc.querySelector('#row-b'),
    nameA: ctx.doc.querySelector('#row-a .product-name'),
    nameB: ctx.doc.querySelector('#row-b .product-name'),
    drawer: ctx.doc.querySelector('#drawer'),
    help: ctx.doc.querySelector('#help-drawer')
  });
}

(async () => {
  console.log('\nA. 商品名折行：样式表钉列宽，不动 display / overflow');

  const a = await boot();

  await check('注入了一张样式表（不再是逐个元素改 inline）', () => {
    assert.ok(a.css().length > 100, '样式表没注入');
  });
  await check('商品列定宽 420px（不钉宽 → 表格按 min-content 挤成竖排，就是「名字错位」）', () => {
    const css = a.css();
    assert.ok(/table\.ovui-table td:nth-child\(2\),/.test(css), '缺少商品列选择器');
    assert.ok(/width: 420px !important/.test(css), '商品列没定宽');
    assert.ok(/min-width: 420px !important/.test(css), '商品列没给 min-width（仍会被压缩）');
  });
  await check('列序变了也能命中：靠 :has(.product-info-cell) 兜底', () => {
    assert.ok(/table\.ovui-table td:has\(\.product-info-cell\) \{/.test(a.css()),
      '缺少 :has 兜底选择器');
  });
  await check('td / 名称 / 内部子元素都放开 nowrap 与 -webkit-line-clamp', () => {
    const css = a.css();
    assert.ok(/white-space: normal !important/.test(css), '没放开 nowrap');
    assert.ok(/-webkit-line-clamp: unset !important/.test(css), '没撤掉 clamp');
    assert.ok(/text-overflow: clip !important/.test(css), '没撤掉省略号');
    assert.ok(css.indexOf('min-width: 0 !important') > 0, 'flex 文本列没给 min-width:0，永远不换行');
  });
  await check('表格行放开定高（名称多行不会被 78px 裁掉）', () => {
    assert.ok(/tbody tr\.ovui-tr \{ height: auto !important; \}/.test(a.css()), '行高没放开');
  });
  await check('不再写 overflow:visible（悬停重排 = 用户报的「上下变动」）', () => {
    assert.equal(a.css().indexOf('overflow: visible'), -1, '样式表里还有 overflow:visible');
    assert.equal(a.css().indexOf('overflow:visible'), -1, '样式表里还有 overflow:visible');
  });
  await check('不再改 display（把名称改成 inline 会把 flex 文本列拆散）', () => {
    /* 只禁裸的 display:inline（按钮自己的 inline-flex 不算） */
    assert.equal(/display:\s*inline\s*[;}]/.test(a.css()), false, '样式表里还有 display:inline');
    assert.equal(a.nameA.style.getPropertyValue('display'), '', '还在 inline 改名称 display');
    assert.equal(a.nameA.style.getPropertyValue('white-space'), '', '还在 inline 改名称 white-space');
  });
  await check('列宽用常量定义，改宽窄只改一处', () => {
    assert.ok(/var COL_W = 420;/.test(QC), '列宽没抽成常量');
    assert.ok(/var DRAWER_GAP = 64;/.test(QC), '抽屉留白没抽成常量');
  });

  console.log('\nB. 复制货号');

  await check('每行只挂一枚「货号」按钮（重复扫描不叠）', () => {
    assert.equal(a.rowA.querySelectorAll('[' + BTN_ATTR + '="1"]').length, 1);
    assert.equal(a.rowA.querySelector('.dyc-qc-btn').textContent, '货号');
  });
  await check('按钮是名称元素的子节点（放外面就得改 display，行会错位）', () => {
    const btn = a.rowA.querySelector('[' + BTN_ATTR + '="1"]');
    assert.equal(btn.parentElement, a.nameA, '按钮没挂进名称元素内部');
  });
  await check('点按钮复制名称末尾款号', async () => {
    const btn = a.rowA.querySelector('[' + BTN_ATTR + '="1"]');
    btn.dispatchEvent(new a.win.MouseEvent('click', { bubbles: true, cancelable: true }));
    await sleep(60);
    assert.deepEqual(a.win.__copied, ['NE1C1142W'], '复制内容不对：' + JSON.stringify(a.win.__copied));
    assert.ok(a.win.__toasts.map((t) => t.m).indexOf('NE1C1142W') >= 0, '没有三段式回执');
  });
  await check('取不到货号时只提示、不写剪贴板', async () => {
    const btn = a.rowB.querySelector('[' + BTN_ATTR + '="1"]');
    btn.dispatchEvent(new a.win.MouseEvent('click', { bubbles: true, cancelable: true }));
    await sleep(60);
    assert.deepEqual(a.win.__copied, ['NE1C1142W'], '取不到时仍然写了剪贴板');
    assert.ok(a.win.__toasts.some((t) => t.m === '这一行没找到货号'), '缺少「没找到货号」提示');
  });
  await check('点按钮不冒泡（行本身有打开商品抽屉的链路）', () => {
    let bubbled = false;
    a.rowA.addEventListener('click', () => { bubbled = true; }, { once: true });
    a.rowA.querySelector('[' + BTN_ATTR + '="1"]').dispatchEvent(
      new a.win.MouseEvent('click', { bubbles: true, cancelable: true }));
    assert.equal(bubbled, false, '点击冒泡到了行上，会连带打开抽屉');
  });

  console.log('\nC. 抽屉伪全屏（只标最外层商品抽屉）');

  await check('只有带扩展标记的商品父抽屉宽 = 视口 - 64（左侧留 X）', () => {
    assert.ok(/\.ovui-drawer--right\[data-dyc-qc-wide="1"\] \{/.test(a.css()), '没有父抽屉选择器');
    assert.ok(/width: calc\(100vw - 64px\) !important/.test(a.css()), '抽屉宽度不对');
    assert.equal(/\n\.ovui-drawer--right \{/.test(a.css()), false, '仍存在命中所有右抽屉的旧规则');
    assert.equal(a.drawer.getAttribute('data-dyc-qc-wide'), '1', '商品父抽屉没打标');
  });
  await check('只有父抽屉的外层 wrap 放开，不命中所有 wrap', () => {
    assert.ok(/\.ovui-drawer__wrap\[data-dyc-qc-wide-wrap="1"\] \{/.test(a.css()), '父 wrap 选择器缺失');
    assert.ok(/width: 100vw !important/.test(a.css()), '外层容器没给 100vw');
    assert.equal(a.doc.querySelector('#wrap').getAttribute('data-dyc-qc-wide-wrap'), '1');
  });
  await check('只认 --right 变体，非商品抽屉（帮助中心）不受影响', () => {
    assert.equal(/\n\.ovui-drawer \{/.test(a.css()), false, '有一条命中了所有抽屉的宽度规则');
    assert.equal(a.help.className.indexOf('ovui-drawer--right'), -1, '夹具本身写错了');
  });
  await check('抽屉内的商品名也有货号按钮', () => {
    assert.ok(a.drawer.querySelector('[' + BTN_ATTR + '="1"]'), '抽屉里没有货号按钮');
  });

  console.log('\nC2. 二三级抽屉：子层保持平台宽度，后开者在上，逐层关闭可恢复');

  const parentWrap = a.doc.querySelector('#wrap');
  parentWrap.style.zIndex = '2000';
  const makePortal = (id, z) => {
    const w = a.doc.createElement('div');
    w.id = id + '-wrap';
    w.className = 'ovui-drawer__wrap';
    w.style.zIndex = String(z);
    w.innerHTML = '<div class="ovui-drawer ovui-drawer--right" id="' + id + '">' +
      '<div class="ovui-drawer__body"><div class="child-detail">子级商品详情</div></div></div>';
    a.doc.body.appendChild(w);
    return w;
  };
  const childWrap = makePortal('child', 1000);
  const childDrawer = childWrap.querySelector('.ovui-drawer');
  await sleep(300);

  await check('二级 portal 不继承父层全屏标记，z-index 只升到父层之上', () => {
    assert.equal(childDrawer.hasAttribute('data-dyc-qc-wide'), false, '子抽屉被拉全屏');
    assert.equal(childWrap.hasAttribute('data-dyc-qc-wide-wrap'), false, '子 wrap 被拉全屏');
    assert.equal(childWrap.getAttribute('data-dyc-qc-child'), '1', '子 wrap 没登记');
    assert.ok(Number(childWrap.style.zIndex) > Number(parentWrap.style.zIndex), '子层仍被父层压住');
    assert.equal(parentWrap.style.getPropertyPriority('z-index'), '', '父层 z-index 被扩展改写');
  });

  const grandWrap = makePortal('grand', 900);
  await sleep(300);
  await check('三级 portal 继续高于二级，且不被任何全屏规则命中', () => {
    assert.ok(Number(grandWrap.style.zIndex) > Number(childWrap.style.zIndex), '三级没有高于二级');
    assert.equal(grandWrap.hasAttribute('data-dyc-qc-wide-wrap'), false);
    assert.equal(grandWrap.querySelector('.ovui-drawer').hasAttribute('data-dyc-qc-wide'), false);
  });

  await check('只关二级：三级重新贴着父层计算，父层仍全屏', async () => {
    childWrap.remove();
    await sleep(300);
    assert.ok(Number(grandWrap.style.zIndex) > Number(parentWrap.style.zIndex));
    assert.equal(parentWrap.getAttribute('data-dyc-qc-wide-wrap'), '1');
    assert.equal(childWrap.style.zIndex, '1000', '已关闭二级的原 z-index 没恢复');
    assert.equal(childWrap.style.getPropertyPriority('z-index'), '', '关闭后留下 important');
  });

  await check('三级也关闭：扩展层级属性与原内联值全部还原', async () => {
    grandWrap.remove();
    await sleep(300);
    assert.equal(grandWrap.style.zIndex, '900');
    assert.equal(grandWrap.style.getPropertyPriority('z-index'), '');
    assert.equal(grandWrap.hasAttribute('data-dyc-qc-child'), false);
  });

  await check('同 wrap 的嵌套子抽屉只调整自己，不动父 wrap', async () => {
    const nested = a.doc.createElement('div');
    nested.id = 'nested-child';
    nested.className = 'ovui-drawer ovui-drawer--right';
    nested.innerHTML = '<div class="product-table-box"><div>嵌套子层商品</div></div>';
    a.drawer.appendChild(nested);
    await sleep(300);
    assert.equal(nested.hasAttribute('data-dyc-qc-wide'), false, '同 wrap 子层被加宽');
    assert.equal(nested.getAttribute('data-dyc-qc-child'), '1');
    assert.ok(Number(nested.style.zIndex) > 0, '同 wrap 子层没有置顶');
    assert.equal(nested.style.position, 'relative', 'static 子抽屉缺少可生效的定位');
    assert.equal(parentWrap.style.zIndex, '2000', '父 wrap 被改写');
    nested.remove();
    await sleep(300);
    assert.equal(nested.style.zIndex, '', '嵌套子层 z-index 未还原');
    assert.equal(nested.style.position, '', '嵌套子层 position 未还原');
  });

  await check('平台原本已把子层置顶时，不抢写 z-index / important', async () => {
    const high = makePortal('native-high', 5000);
    await sleep(300);
    assert.equal(high.style.zIndex, '5000');
    assert.equal(high.style.getPropertyPriority('z-index'), '', '平台正确的值被扩展改成 important');
    assert.equal(high.getAttribute('data-dyc-qc-child'), '1');
    high.remove();
    await sleep(120);
  });

  console.log('\nD. 开关与还原');

  await check('关掉开关：样式表里没这两组规则、按钮清干净', async () => {
    a.win.__flags = { qcNameWrap: false, qcCopyCode: false, qcDrawerWide: false };
    a.win.__watchers.forEach((cb) => cb(a.win.__flags));
    await sleep(160);
    const css = a.css();
    assert.equal(css.indexOf('table.ovui-table td:nth-child(2)'), -1, '折行规则没撤');
    assert.equal(css.indexOf('.ovui-drawer--right'), -1, '抽屉规则没撤');
    assert.equal(a.doc.querySelectorAll('[' + BTN_ATTR + '="1"]').length, 0, '按钮没清干净');
  });
  await check('只关「复制货号」时，折行与伪全屏仍然生效', async () => {
    a.win.__flags = { qcNameWrap: true, qcCopyCode: false, qcDrawerWide: true };
    a.win.__watchers.forEach((cb) => cb(a.win.__flags));
    await sleep(160);
    const css = a.css();
    assert.ok(css.indexOf('table.ovui-table td:nth-child(2)') >= 0, '折行规则被误撤');
    assert.ok(css.indexOf('.ovui-drawer--right') >= 0, '抽屉规则被误撤');
    assert.equal(a.doc.querySelectorAll('[' + BTN_ATTR + '="1"]').length, 0, '关掉后还有按钮');
  });

  a.dom.window.close();

  console.log('\nE. 接线');

  await check('三个开关都在元数据里，归属 qc 分组、默认开', () => {
    ['qcNameWrap', 'qcCopyCode', 'qcDrawerWide'].forEach((key) => {
      const hit = FLAGS.indexOf("key: '" + key + "'");
      assert.ok(hit > 0, '缺少开关 ' + key);
      const slice = FLAGS.slice(hit, hit + 400);
      assert.ok(/group: 'qc'/.test(slice), key + ' 没归到 qc 分组');
      assert.ok(/default: true/.test(slice), key + ' 不是默认开');
      assert.ok(/pages: \['qc'\]/.test(slice), key + ' 作用页不是 qc');
    });
  });
  await check('qc 分组存在、配色 olive 在 popup.html 里有定义', () => {
    assert.ok(/id: 'qc', title: '巨量千川', theme: 'olive'/.test(FLAGS), 'qc 分组缺失或卡名不对');
    assert.ok(POPUP.indexOf('.group[data-theme="olive"]') > 0, 'popup 缺 olive 配色');
  });
  await check('抖音平台认领了 qc 分组', () => {
    assert.ok(/groups: \['live', 'shop', 'qc', 'other', 'shared'\]/.test(FLAGS));
  });
  await check('页面判据 qc 排在 shopAll 之前（否则永远只报抖店其他页）', () => {
    /* 注意两件事，缺一条就会假报「qc 判据缺失」：
       ① 换行不写死（Windows 工作副本是 CRLF）；
       ② 判据里的 \/ 是**字面反斜杠**（源码就是 /^https:\/\/…/），
          正则里要写成 \\\/，不能写成 \/。
       语义不变：qc 判据必须在，而且要排在 shopAll 前面。 */
    const qcAt = FLAGS.search(/qc:\s*\/\^https:\\\/\\\/qianchuan/);
    assert.ok(qcAt > 0, 'qc 判据缺失');
    assert.ok(qcAt < FLAGS.indexOf('shopAll:'), 'qc 必须排在 shopAll 之前');
  });
  await check('manifest 为千川单独注入，item-code.js 在 qc-goods.js 之前', () => {
    const entry = MANIFEST.content_scripts.find((c) =>
      (c.matches || []).indexOf('https://qianchuan.jinritemai.com/*') >= 0);
    assert.ok(entry, '没有千川的注入条目');
    assert.equal(entry.js[entry.js.length - 1], 'src/live/hide-elements.js');
    assert.ok(entry.js.indexOf('src/content/qc-goods.js') > 0, 'qc-goods.js 没进注入表');
    assert.ok(entry.js.indexOf('src/content/item-code.js') <
      entry.js.indexOf('src/content/qc-goods.js'), 'item-code.js 必须在前');
  });
  await check('全域兜底与域级轻量条目都排除千川，避免重复注入', () => {
    const fallback = MANIFEST.content_scripts.find((c) =>
      c.exclude_matches && (c.js || []).indexOf('src/content/debug-panel.js') >= 0);
    assert.ok(fallback, '找不到公共组件兜底条目');
    assert.ok(fallback.exclude_matches.indexOf('https://qianchuan.jinritemai.com/*') >= 0,
      '兜底条目没排除千川');
    MANIFEST.content_scripts
      .filter((c) => (c.matches || []).indexOf('https://*.jinritemai.com/*') >= 0 &&
        (c.js || []).indexOf('src/live/hide-elements.js') >= 0 &&
        (c.js || []).indexOf('src/content/debug-panel.js') < 0)
      .forEach((c) => {
        assert.ok((c.exclude_matches || []).indexOf('https://qianchuan.jinritemai.com/*') >= 0,
          '域级轻量条目没排除千川');
      });
  });
  await check('货号判据不另写：模块只调用 item-code.js 的唯一真源', () => {
    assert.ok(QC.indexOf('dycPickCodeFromName(') > 0);
    assert.ok(QC.indexOf('function dycPickCodeFromName') < 0, '模块里抄了一份判据');
  });

  console.log('\n全部通过：' + pass + ' 项\n');
  process.exit(0);
})().catch((e) => {
  console.error(e && e.stack || e);
  process.exit(1);
});
