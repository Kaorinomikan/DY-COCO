/**
 * 视频号「直播商品 · 在售」· 全能搜索（2026-12-10 建）
 * ============================================================
 * 被测文件：src/content/wx-omni-search.js、src/content/flags.js、manifest.json
 *
 * 断言只盯用户定的那几条硬口径：
 *   · 按钮插在平台搜索框**右侧同一行**，点开是**自己的搜索条**；
 *   · 搜索**不借平台搜索**：不点、不派发事件、不改结果集、不隐藏任何行；
 *   · 命中行**全部**涂关键词 + 当前项滚到位闪；◀ ▶ 循环；
 *   · 匹配范围 = 商品名 / 商品ID / 价格；款号可只输片段；多关键词 AND；
 *     价格按完整数字段比对（搜 0 不许把含 0 的价格全捞出来）；
 *   · 一行都没读到要说「没读到商品列表」，不许冒充「0 个」；
 *   · 行在 wujie 的 open shadowRoot 里也必须能找到。
 *
 * 做法：jsdom + 受控几何 + 自建 CSS.highlights / Highlight 替身。
 *
 * 用法：node scripts/自测-视频号全能搜索.js   （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SRC = read('src/content/wx-omni-search.js');
const WX_SCROLL = read('src/content/wx-scroll.js');
const FLAGS = read('src/content/flags.js');
const MANIFEST = read('manifest.json');

/* 右侧那对滚动钮的真实几何（wx-scroll.js 的常量），测试桩照它摆 ——
 * 2026-12-11 起浮岛**按常量对齐**，桩里再用假盒子就测不出真同高。 */
const numFrom = (src, decl) => Number((src.match(new RegExp(decl + '\\s*=\\s*([\\d.]+)')) || [])[1]);
const SB_BOTTOM = numFrom(WX_SCROLL, 'var BOTTOM_DOWN');   // 下滑到底底边距视口底
const SB_BTN = numFrom(WX_SCROLL, 'var BTN');              // 直径
const SB_GAP = numFrom(WX_SCROLL, 'var GAP');              // 两枚之间的缝

const PAGE_URL = 'https://channels.weixin.qq.com/platform/live/commodity/onsale/index';
const BUILD_URL = 'https://channels.weixin.qq.com/platform/live/liveBuild';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const BTN = '#dyc-wx-omni-btn';
const BAR = '#dyc-wx-omni-bar';
const INP = '#dyc-wx-omni-input';
const FAB = '#dyc-wx-omni-fab';
const PILL = '#dyc-wx-omni-pill';
const PILL_INP = '#dyc-wx-omni-pill-input';
const BADGE = '#dyc-wx-omni-badge';        // 只用来断言「不存在」（2026-12-11 起禁挂）
const COUNT = '#dyc-wx-omni-count';
const GLOW = '#dyc-wx-omni-glow';
const HL_NAME = 'dyc-wx-omni-kw';

let pass = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n     ' + (e && e.message)); throw e; }
}

function geo(el, o) {
  ['clientHeight', 'scrollHeight', 'clientWidth', 'scrollWidth'].forEach((k) => {
    Object.defineProperty(el, k, { value: o[k] || 0, configurable: true });
  });
  if (o.scrollTop !== undefined) el.scrollTop = o.scrollTop;
  return el;
}

function rect(top, height, width, left) {
  const w = width || 800;
  const x = left || 0;
  return {
    top, bottom: top + height, height, left: x, right: x + w, width: w,
    x, y: top, toJSON() { return this; }
  };
}

function fakeHighlights() {
  const store = new Map();
  return {
    store,
    set(k, v) { store.set(k, v); },
    get(k) { return store.get(k); },
    delete(k) { store.delete(k); }
  };
}

function makeDom(html, opts) {
  const o = opts || {};
  const dom = new JSDOM(html, {
    url: o.url || PAGE_URL, pretendToBeVisual: true, runScripts: 'outside-only'
  });
  const win = dom.window;
  const doc = win.document;

  win.__watchers = [];
  win.__flags = { wxOmniSearch: true };
  win.__msgs = [];
  win.setStatus = (message, type, opts2) => {
    win.__msgs.push(Object.assign({ message, type }, opts2 || {}));
  };
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = (cb) => { win.__watchers.push(cb); };

  if (o.highlight !== false) {
    win.CSS = win.CSS || {};
    Object.defineProperty(win.CSS, 'highlights', {
      value: fakeHighlights(), configurable: true
    });
    win.Highlight = class Highlight {
      constructor() { this.ranges = []; }
      add(r) { this.ranges.push(r); }
      get size() { return this.ranges.length; }
    };
  }

  const list = doc.getElementById('list');
  if (list) list.style.overflowY = 'auto';

  /* 受控几何：搜索框与按钮同一行，行按 137px 排 */
  win.Element.prototype.getBoundingClientRect = function () {
    const id = this.id || '';
    if (id === 'list') return rect(94, 600, 1112);
    if (id === 'q') return rect(14, 30, 260, 16);
    if (this.classList && this.classList.contains('iwrap')) return rect(14, 30, 264, 12);
    if (id === 'dyc-wx-omni-btn') return rect(14, 30, 96, 292);
    if (id === 'dyc-wx-omni-bar') {
      if (o.url === BUILD_URL) return rect(30, 30, 288, 1300);
      return rect(14, 30, 288, 284);
    }
    if (id === 'dyc-wx-omni-fab' || id === 'dyc-wx-omni-pill') {
      /* 浮岛位置由 JS 写 left/top（中心点），桩按它算真实盒子；
       * 没写过就退回旧默认，别让别的用例踩空 */
      const l = parseFloat(this.style.left);
      const t = parseFloat(this.style.top);
      if (!isNaN(l) && !isNaN(t)) {
        const open = this.classList && this.classList.contains('dyc-wx-omni-open');
        const w = (id === 'dyc-wx-omni-pill' && open) ? 520 : 52.8;
        const h = (id === 'dyc-wx-omni-pill' && open) ? 46 : 52.8;
        return rect(t - h / 2, h, w, l - w / 2);
      }
      return id === 'dyc-wx-omni-fab' ? rect(842, 52.8, 52.8, 694) : rect(846, 46, 400, 520);
    }
    if (id === 'dyb-wx-scroll') {
      const hostTop = win.innerHeight - SB_BOTTOM - SB_BTN * 2 - SB_GAP;
      return rect(hostTop, SB_BTN * 2 + SB_GAP, SB_BTN, 900);
    }
    if (this.classList && this.classList.contains('dyc-wx-sb')) {
      /* 两枚滚动钮：data-dir="up" / "down"（down = 下滑到底），
       * 几何照 wx-scroll.js 的真实常量摆，不再用假的 45×45。 */
      const downTop = win.innerHeight - SB_BOTTOM - SB_BTN;
      return this.getAttribute('data-dir') === 'down'
        ? rect(downTop, SB_BTN, SB_BTN, 904)
        : rect(downTop - SB_BTN - SB_GAP, SB_BTN, SB_BTN, 904);
    }
    if (id === 'dyc-wx-omni-glow') return rect(0, 0);
    /* 平台二次弹窗（模态）：给个体面的盒子，好让「让位」判据认得出它 */
    if (this.classList && /(modal|drawer|dialog)/i.test(this.className || '')) {
      return rect(80, 240, 520, 420);
    }
    if (this.classList && this.classList.contains('table-row-wrap')) {
      const i = parseInt(this.getAttribute('data-i') || '0', 10);
      const st = list ? list.scrollTop : 0;
      return rect(94 + i * 137 - st, 137, 1112);
    }
    if (this.classList && this.classList.contains('lc-basic-info__btn--danger')) {
      return rect(30, 32, 96, 1500);
    }
    return rect(0, 0);
  };

  return { dom, win, doc, list };
}

function row(i, title, price, id) {
  return '<div class="table-row-wrap" data-i="' + i + '">'
    + '<div class="index-count-wrap"><span class="text-area">' + (i + 1) + '</span></div>'
    + '<div class="commodity-abstract">'
    + '<div class="textoverflow-popover-wrap">' + title + '</div>'
    + '<div class="commodity-interact-line">商品ID ' + (id || ('3712' + (1000 + i))) + '</div>'
    + '</div>'
    + '<div class="cell-item cell-prop-price"><span>' + (price || '¥399.00') + '</span></div>'
    + '</div>';
}

function pageHtml(rows) {
  return '<!doctype html><body>'
    + '<div class="toolbar"><input id="q" placeholder="搜索商品名称 / ID">'
    + '<button id="go">搜索</button></div>'
    + '<div id="list">' + rows + '</div>'
    /* 页面右侧那对滚动钮（wx-scroll 脚本挂的）：down = 「下滑到底」 */
    + '<div id="dyb-wx-scroll"><button class="dyc-wx-sb" data-dir="up"></button>'
    + '<button class="dyc-wx-sb" data-dir="down"></button></div>'
    + '</body>';
}

function pageHtmlWithHead(rows) {
  return '<!doctype html><body><div class="live-products-content">'
    + '<div class="body-action-area">'
    + '<div class="title"><div class="count">在架商品</div><div class="show">展示待播商品</div></div>'
    + '<div class="action"><span class="action-link">设置</span><span class="action-link">批量删除</span>'
    + '<div class="add-product-dropdown"><button class="weui-desktop-btn weui-desktop-btn_primary">添加商品</button></div></div>'
    + '</div>'
    + '<div class="toolbar"><input id="q" placeholder="搜索商品名称 / ID"><button id="go">搜索</button></div>'
    + '<div id="list">' + rows + '</div>'
    + '</div></body>';
}

async function boot(html, opts) {
  const ctx = makeDom(html, opts);
  const list = ctx.list;
  const n = list ? list.querySelectorAll('.table-row-wrap').length : 0;
  if (list) {
    geo(list, {
      clientHeight: 600, scrollHeight: n * 137,
      clientWidth: 1112, scrollWidth: 1112, scrollTop: 0
    });
  }
  ctx.win.eval(SRC);
  await sleep(420);
  return ctx;
}

function openPill(win, doc) {
  doc.querySelector(FAB).dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
}

function search(win, doc, word) {
  const inp = doc.querySelector(INP);
  inp.value = word;
  inp.dispatchEvent(new win.Event('input', { bubbles: true }));
  inp.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
}

function hlSize(win) {
  const hl = win.CSS && win.CSS.highlights && win.CSS.highlights.get(HL_NAME);
  return hl ? hl.size : 0;
}

/* ============================================================
 * A. 落点与搜索条
 * ============================================================ */
async function testPlacement() {
  console.log('\nA. 落点与搜索条');

  await check('常驻条内嵌进平台工具栏：紧贴搜索框右侧那一格，且不做 fixed', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 云朵绒羽绒服 短款')));
    const bar = doc.querySelector(BAR);
    const q = doc.getElementById('q');
    assert.ok(bar, '页面里应有常驻搜索条');
    assert.equal(bar.parentElement, q.parentElement, '条要跟搜索框同一个容器（内嵌，不是挂在 body 上）');
    assert.equal(bar.previousElementSibling, q, '条要紧跟在搜索框后面');
    assert.equal(bar.style.position, '', '条本身不许写死 position（样式表里是 static）');
    assert.equal(bar.style.left, '', '内嵌后不再写 left（旧版此处是搜索框右缘 +8）');
    assert.equal(bar.style.top, '', '内嵌后不再写 top');
    const barRule = doc.querySelector('style#dyc-wx-omni-bar-style').textContent
      .split('#dyc-wx-omni-bar{')[1].split('}')[0];
    assert.ok(!/position:\s*fixed/.test(barRule),
      '条自己的规则里不许有 fixed —— 那就是滚动残影的来源，实际：' + barRule);
    assert.ok(/margin:\s*0 0 0 10px/.test(barRule),
      '左边要留 10px，不能跟平台原生搜索框贴成一个盒子（右外边距改为交给垫片），实际：' + barRule);
    assert.ok(!bar.classList.contains('dyc-wx-tb'), '在售页不挂顶栏紧凑标记');
    assert.equal(doc.getElementById('dyc-wx-omni-input').placeholder, '款号/商品ID/关键词',
      '在售页占位文案');
    win.close();
  });

  await check('liveBuild 中控台：常驻条挂到顶栏结束直播按钮左边', async () => {
    const html = '<!doctype html><body>'
      + '<div class="lc-basic-info">'
      + '<span class="lc-basic-info__title">菱格大上新</span>'
      + '<button class="lc-basic-info__btn lc-basic-info__btn--danger" id="end-live">结束直播</button>'
      + '</div>'
      + '<div id="list">' + row(0, 'AW 羽绒服') + '</div></body>';
    const { win, doc } = await boot(html, { url: BUILD_URL });
    const bar = doc.querySelector(BAR);
    const barEl = doc.querySelector('.lc-basic-info');
    const btn = doc.getElementById('end-live');
    const cluster = doc.getElementById('dyc-wx-tb-cluster');
    assert.ok(bar, '中控台也应挂上常驻条');
    assert.ok(cluster, '三控件要进共享集群容器');
    assert.equal(bar.parentElement, cluster, '搜索条要落在集群里，不是 body 浮动');
    assert.equal(cluster.parentElement, barEl, '集群要进顶部信息栏');
    assert.equal(cluster.nextElementSibling, btn, '集群要插在结束直播按钮左边');
    assert.ok(bar.classList.contains('dyc-wx-tb'), '顶栏模式要挂紧凑标记');
    assert.equal(doc.getElementById('dyc-wx-omni-input').placeholder, '款号/商品ID/关键词',
      '顶栏模式占位文案');
    const diag = win.dycWxOmniDiag ? win.dycWxOmniDiag() : null;
    assert.ok(diag && diag.anchor === 'basic-bar', '诊断要认到顶栏锚点');
    assert.ok(diag.chain && diag.chain.length >= 1, '诊断要带出顶栏祖先链');
    assert.ok(diag.btnRect, '诊断要带出结束直播按钮矩形');
    win.close();
  });

  await check('滚动不重排搜索条：条没有跟随计时器（内嵌由浏览器排版接管）', async () => {
    const { win, doc, list } = await boot(pageHtml(
      row(0, 'AW 羽绒服') + row(1, 'PM 牛仔裤') + row(2, 'AW 风衣')));
    const bar = doc.querySelector(BAR);
    const before = bar.getAttribute('style') || '';
    list.scrollTop = 300;
    list.dispatchEvent(new win.Event('scroll', { bubbles: true }));
    await sleep(600);                       // 跨过旧版 250ms 跟随节拍
    assert.equal(bar.getAttribute('style') || before, before, '滚动后不许再往条上写几何样式');
    win.close();
  });

  await check('常驻条内【输入框(含清空)】【全能搜索】水平并排、没有收起键', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 云朵绒羽绒服')));
    const bar = doc.querySelector(BAR);
    const kids = Array.prototype.map.call(bar.children, (el) => el.id || el.className);
    assert.deepEqual(kids, ['dyc-wx-omni-strip-wrap', 'dyc-wx-omni-btn'],
      '顺序应为 输入框包装(内含清空) → 全能搜索');
    const wrap = bar.querySelector('.dyc-wx-omni-strip-wrap');
    assert.ok(wrap.querySelector('#dyc-wx-omni-input'), '输入框要在包装里');
    assert.ok(wrap.querySelector('#dyc-wx-omni-clear'), '清空要在包装里（入框）');
    assert.equal(bar.querySelector('#dyc-wx-omni-close'), null, '常驻条不许有 ×（不可收拢）');
    assert.ok(/inline-flex/.test(doc.querySelector('style#dyc-wx-omni-bar-style').textContent),
      '条本身应是水平 inline-flex（内嵌成工具栏的一格）');
    win.close();
  });

  await check('点【全能搜索】连点两下也只搜一次（400ms 去抖）', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服 NE1C0021W')));
    const inp = doc.querySelector(INP);
    inp.value = '羽绒服';
    inp.dispatchEvent(new win.Event('input', { bubbles: true }));
    await sleep(320);                       // 等边打边算那一拍过去

    const before = win.__msgs.length;
    const click = () => doc.querySelector(BTN)
      .dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    click();
    click();
    await sleep(60);
    assert.equal(win.__msgs.length - before, 1, '连点两次只许出 1 条结果消息');
    assert.ok(doc.querySelector(BAR).isConnected, '条本身永远不收');
    win.close();
  });

  await check('常驻条搜到结果：浮岛自动展开，但不抢光标（光标留在常驻框）', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服 NE1C0021W'), row(1, 'PM 牛仔裤')));
    doc.querySelector(INP).focus();          // 用户正在常驻框里打字
    search(win, doc, '羽绒服');
    await sleep(400);

    const pill = doc.querySelector(PILL);
    assert.ok(pill.classList.contains('dyc-wx-omni-open'), '有命中就该把浮岛撑开');
    assert.notEqual(doc.activeElement, doc.querySelector(PILL_INP),
      '自动展开不许抢光标（还要接着按回车翻下一条）');
    assert.equal(doc.querySelector(PILL_INP).value, '羽绒服', '浮岛里的词要跟常驻框一致');
    win.close();
  });

  await check('0 命中：浮岛当场收成圆钮；再点开点框外也是立即收', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服 NE1C0021W')));
    openPill(win, doc);                      // 先让它开着
    assert.ok(doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'), '先确认展开');

    search(win, doc, '不存在的词');
    await sleep(400);
    assert.ok(!doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'),
      '0 命中要当场收成圆钮（不用等点框外）');

    openPill(win, doc);                      // 词还在、结果还是 0，手动再点开
    doc.body.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    await sleep(60);
    assert.ok(!doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'),
      '有词但 0 命中时，点框外必须立即收（15 秒宽限只给真命中的情况）');
    win.close();
  });

  await check('搜索框外面套着输入框外壳也一样内嵌在外壳右侧（与结构无关）', async () => {
    const html = '<!doctype html><body><div class="toolbar">'
      + '<div class="iwrap"><input id="q" placeholder="搜索商品名称 / ID"></div>'
      + '<button id="go">搜索</button></div>'
      + '<div id="list">' + row(0, 'AW 云朵绒羽绒服') + '</div></body>';
    const { win, doc } = await boot(html);
    const bar = doc.querySelector(BAR);
    const wrap = doc.querySelector('.iwrap');
    assert.ok(bar, '常驻条仍要挂上');
    assert.equal(wrap.querySelector(BAR), null, '输入框外壳里不许塞我们的条');
    assert.equal(bar.parentElement, wrap.parentElement, '条要与外壳同容器');
    assert.equal(bar.previousElementSibling, wrap, '条要跟在外壳后面（不在框里）');
    win.close();
  });

  await check('圆钮永远不挂数字：搜出结果也不冒徽标，数字只在胶囊里', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服') + row(1, 'AW 牛仔裤')));
    openPill(win, doc);
    search(win, doc, 'AW');
    await sleep(400);
    /* 收回成圆：Esc（词与结果都留着） */
    doc.querySelector(PILL_INP)
      .dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(!doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'), '先确认已收回成圆');
    const fab = doc.querySelector(FAB);
    assert.equal(doc.querySelector(BADGE), null, '圆钮上没有徽标节点');
    const numeric = Array.prototype.filter.call(
      fab.querySelectorAll('*'), (el) => el.className !== 'dyc-wx-omni-tip'
        && /^\s*\d+\+?\s*$/.test(el.textContent || ''));
    assert.equal(numeric.length, 0, '圆钮里不许出现任何纯数字的角标');
    assert.equal(doc.querySelector(COUNT).textContent, '1/2', '数字只留在胶囊的计数位');
    win.close();
  });

  await check('圆钮悬停出黑气泡「全能搜索」（样式表控制，不写内联 opacity）', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服')));
    const fab = doc.querySelector(FAB);
    const tip = fab.querySelector('.dyc-wx-omni-tip');
    assert.ok(tip, '圆钮里要有气泡节点');
    assert.equal(tip.textContent.trim(), '全能搜索', '气泡文案就叫「全能搜索」');
    assert.equal(tip.style.opacity, '', 'opacity 不许写成内联（会压过 :hover{opacity:1}，滚动钮踩过这个坑）');
    assert.equal(fab.getAttribute('title'), null, '不挂原生 title，免得两层提示叠一起');

    const css = doc.querySelector('style#dyc-wx-omni-bar-style').textContent;
    const tipRule = css.split('.dyc-wx-omni-tip{')[1].split('}')[0];
    assert.ok(/rgba\(20,20,20,\.92\)/.test(tipRule), '气泡要黑底（照右侧滚动钮那款），实际：' + tipRule);
    assert.ok(/#dyc-wx-omni-fab:hover \.dyc-wx-omni-tip\{[^}]*opacity:\s*1/.test(css),
      '悬停圆钮时气泡要显形');
    win.close();
  });

  await check('展开后的命中计数数字放大到 14px 加粗', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服') + row(1, 'PM 牛仔裤')));
    const css = doc.querySelector('style#dyc-wx-omni-bar-style').textContent;
    const countRule = css.split('#dyc-wx-omni-count{')[1].split('}')[0];
    const m = countRule.match(/font:\s*(\d+)\s+(\d+(?:\.\d+)?)px/);
    assert.ok(m, '计数要有字号声明，实际：' + countRule);
    assert.ok(parseInt(m[1], 10) >= 600, '要加粗（600），实际：' + countRule);
    assert.ok(parseFloat(m[2]) >= 14, '字号要从 11 抬到 14 以上，实际：' + countRule);
    win.close();
  });

  await check('浮岛：圆钮常驻 → 点开成胶囊 → Esc 收回成圆（词留下）', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服 NE1C0021W')));
    const fab = doc.querySelector(FAB);
    const pill = doc.querySelector(PILL);
    assert.ok(fab, '浮岛圆钮应在页面里');
    assert.ok(pill, '胶囊应预先建好（默认透明不可点）');
    assert.ok(!pill.classList.contains('dyc-wx-omni-open'), '默认是收起的');

    openPill(win, doc);
    assert.ok(doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'), '点圆钮应展开');
    assert.equal(doc.querySelector('#dyc-wx-omni-close'), null,
      '2026-12-10 用户定：胶囊右端不要 × 关闭键');
    /* 圆钮不隐藏：胶囊与它同心同尺寸、z-index 更高，撑开时天然把它盖住。
     * 这样收起时胶囊缩回即为「圆钮」，不存在「先没了再冒出来」的跳变。 */
    assert.notEqual(fab.style.display, 'none', '圆钮不该被显示隐藏（要靠胶囊覆盖）');

    const pin = doc.querySelector(PILL_INP);
    pin.value = '牛仔裤';
    pin.dispatchEvent(new win.Event('input', { bubbles: true }));
    await sleep(320);

    pin.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(!doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'), 'Esc 应收回成圆');
    assert.equal(doc.querySelector(PILL_INP).value, '牛仔裤', 'Esc 只收起，词留着');
    win.close();
  });

  await check('两框实时同步：任一边打字另一边立刻同字', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服 NE1C0021W')));
    openPill(win, doc);

    const a = doc.querySelector(INP);
    const b = doc.querySelector(PILL_INP);

    a.value = 'NE1C0021';
    a.dispatchEvent(new win.Event('input', { bubbles: true }));
    assert.equal(b.value, 'NE1C0021', '常驻条打什么，浮岛应有同样文字');

    b.value = '羽绒 399';
    b.dispatchEvent(new win.Event('input', { bubbles: true }));
    assert.equal(a.value, '羽绒 399', '浮岛打什么，常驻条应有同样文字');
    win.close();
  });

  await check('边打字边算：220ms 后静默出涂色与计数，不滚动也不报消息', async () => {
    const { win, doc, list } = await boot(pageHtml(
      row(0, 'AW 羽绒服 短款') + row(1, 'PM 牛仔裤') + row(2, 'AW 羽绒服 长款')));
    const inp = doc.querySelector(INP);
    const before = win.__msgs.length;
    list.scrollTop = 274;                    // 制造一个「会被滚动」的起点

    inp.value = '羽绒服';
    inp.dispatchEvent(new win.Event('input', { bubbles: true }));
    await sleep(320);

    assert.equal(doc.querySelector(COUNT).textContent, '1/2', '计数应已更新');
    assert.ok(hlSize(win) >= 2, '两行都该涂上');
    assert.equal(win.__msgs.length, before, '静默重算不许刷消息');
    assert.equal(list.scrollTop, 274, '静默重算不许滚动列表');
    assert.equal(doc.querySelector(BADGE), null,
      '2026-12-11 用户定：圆钮不许挂数字徽标（像未读提醒那种，不要）');
    win.close();
  });

  await check('按钮点击不夺焦点、不带出选中文本（双击去抖）', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服')));
    const btn = doc.querySelector(BTN);
    const down = new win.MouseEvent('mousedown', { bubbles: true, cancelable: true });
    btn.dispatchEvent(down);
    assert.equal(down.defaultPrevented, true, 'mousedown 应被拦默认（不选字 / 不夺焦点）');
    win.close();
  });

  await check('常驻框与原生搜索框同款（40 高 / 8 圆角），描边是更亮的半透明蓝', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 云朵绒羽绒服')));
    const css = doc.querySelector('style#dyc-wx-omni-bar-style').textContent;
    const wrapRule = css.split('.dyc-wx-omni-strip-wrap{')[1].split('}')[0];
    assert.ok(/height:\s*40px/.test(wrapRule), '包装高度应与原生框齐平（40px）');
    assert.ok(/border-radius:\s*8px/.test(wrapRule), '圆角应与周边一致（8px）');
    assert.ok(/13\.5px/.test(css.split('#dyc-wx-omni-input{')[1].split('}')[0]),
      '字号应与周边一致');
    /* 2026-12-12：宽度锁定在包装层（输入框在盒内自适应，不被内容撑宽），窄窗口按 32vw 退让 */
    const w = wrapRule.match(/width:\s*(\d+)px/);
    assert.ok(w && parseInt(w[1], 10) >= 260,
      '包装要加宽到 260px 以上（整句占位放得下），实际：' + wrapRule);
    assert.ok(/max-width:\s*32vw/.test(wrapRule),
      '窄窗口要有 32vw 上限，别把序号定位挤走，实际：' + wrapRule);
    /* 2026-12-10 用户：「边框的蓝色太淡了，要亮一点」 —— 边框本身要带蓝，
     * 外发光比原来的 .18 更实（≥ .28） */
    assert.ok(/border:\s*1px solid rgba\(47,107,255,\.5/.test(wrapRule),
      '边框本身要是蓝色（不能只剩灰边），实际：' + wrapRule);
    const halo = wrapRule.match(/box-shadow:\s*0 0 0 2px rgba\(47,107,255,\.(\d+)\)/);
    assert.ok(halo && parseInt(halo[1], 10) >= 28,
      '浅蓝外发光要不透明度 ≥ .28（比原来亮），实际：' + wrapRule);
    win.close();
  });

  await check('清空键只在有词时出现，点它两框一起清、结果复位', async () => {
    const { win, doc } = await boot(pageHtml(
      row(0, 'AW 羽绒服 短款') + row(1, 'PM 牛仔裤')));
    openPill(win, doc);
    const barClr = doc.querySelector('#dyc-wx-omni-clear');
    const pillClr = doc.querySelector('#dyc-wx-omni-pill-clear');
    assert.ok(barClr && pillClr, '两框都该有清空键');
    assert.equal(barClr.style.display, 'none', '空框时清空键应藏着');
    assert.equal(pillClr.style.display, 'none', '空框时清空键应藏着');

    search(win, doc, '羽绒服');
    await sleep(420);
    assert.equal(doc.querySelector('#dyc-wx-omni-clear').style.display, 'inline-flex',
      '有词后清空键应露出');
    assert.ok(hlSize(win) > 0, '先确认有涂色');

    doc.querySelector('#dyc-wx-omni-pill-clear')
      .dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    await sleep(40);
    assert.equal(doc.querySelector(INP).value, '', '常驻条应被清空');
    assert.equal(doc.querySelector(PILL_INP).value, '', '浮岛也应被清空');
    assert.equal(hlSize(win), 0, '涂色应清掉');
    assert.equal(doc.querySelector(COUNT).textContent, '—', '计数应复位');
    assert.equal(doc.querySelector('#dyc-wx-omni-clear').style.display, 'none',
      '清空后清空键应重新藏起来');
    assert.ok(doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'),
      '清空不等于收拢，胶囊还开着');
    win.close();
  });

  await check('界外点击：空词立即收纳，有词不立刻收（抖店 15 秒宽限）', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服 NE1C0021W')));
    openPill(win, doc);
    assert.ok(doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'), '先确认展开');

    /* 空词：点胶囊外面 = 立即收成圆 */
    doc.body.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert.ok(!doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'),
      '空词点外面应立即收起');

    /* 有词：点外面只启动 15 秒计时，不立刻收 */
    openPill(win, doc);
    const inp = doc.querySelector(INP);
    inp.value = '羽绒服';
    inp.dispatchEvent(new win.Event('input', { bubbles: true }));
    await sleep(320);

    doc.body.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    await sleep(60);
    assert.ok(doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'),
      '有词时点外面不许立刻收（15 秒无操作才收）');

    /* 胶囊内的点击算「有操作」，同样不收 */
    doc.querySelector(PILL_INP).dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    await sleep(60);
    assert.ok(doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'), '胶囊内点击不收');
    win.close();
  });

  await check('平台弹二次窗时浮岛让位，关掉自己回来（不遮挡）', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服')));
    const fab = () => doc.querySelector(FAB);
    assert.ok(fab(), '先有浮岛');
    assert.ok(!fab().classList.contains('dyc-wx-omni-muted'), '一开始不该隐藏');

    const modal = doc.createElement('div');
    modal.className = 'arco-modal';
    doc.body.appendChild(modal);
    await sleep(320);                       // MutationObserver 防抖 150ms
    assert.ok(fab().classList.contains('dyc-wx-omni-muted'), '有二次弹窗时浮岛应让位');

    /* 弹窗开着时点圆钮也不许弹出来压在人家身上 */
    const before = doc.querySelector(PILL).classList.contains('dyc-wx-omni-open');
    fab().dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert.equal(doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'), before,
      '被让位期间圆钮点不出胶囊');

    modal.parentNode.removeChild(modal);
    await sleep(320);
    assert.ok(!fab().classList.contains('dyc-wx-omni-muted'), '弹窗关掉后浮岛应自动回来');
    win.close();
  });

  await check('空白挂在序号定位之后（条与定位紧挨着，计数继续靠右）', async () => {
    const html = '<!doctype html><body><div class="toolbar">'
      + '<input id="q" placeholder="搜索商品名称 / ID"><button id="go">搜索</button></div>'
      + '<div id="list">' + row(0, 'AW 羽绒服') + '</div></body>';
    const { win, doc } = await boot(html);
    const bar = doc.querySelector(BAR);
    const go = doc.getElementById('go');
    /* 模拟序号定位脚本已经把控件插在条后面（真实加载顺序就是这样） */
    const loc = doc.createElement('div');
    loc.id = 'dyc-wx-locate';
    bar.parentNode.insertBefore(loc, bar.nextSibling);
    await sleep(900);                        // 等一拍心跳重排

    assert.equal(bar.nextElementSibling, loc, '全能搜索右边必须紧跟序号定位，中间不许夹东西');
    assert.equal(go.style.marginLeft, 'auto',
      '空白要挂到序号定位之后那个兄弟的左边（否则定位被 space-between 顶到行尾）');
    assert.equal(loc.style.marginLeft, '', '定位自己不许被推出去');
    win.close();
  });

  await check('被 space-between 撑到中间时，把下一个兄弟顶出去、条回到紧贴位', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服')));
    const bar = doc.querySelector(BAR);
    const go = doc.getElementById('go');
    const realRect = win.Element.prototype.getBoundingClientRect;

    /* 模拟平台把这行撑开：条的左缘跑到 600（离搜索框右缘 276 一大段） */
    win.Element.prototype.getBoundingClientRect = function () {
      if (this.id === 'dyc-wx-omni-bar') return rect(14, 30, 288, 600);
      return realRect.call(this);
    };
    await sleep(900);                        // 等一拍心跳跑一次落点校验

    assert.equal(go.style.marginLeft, 'auto', '剩余空间应改挂在下一个兄弟左边');
    assert.ok(!/auto/.test(bar.style.marginRight || ''),
      '条自己不再吃 auto 右外边距（空白交给链尾之后的兄弟），实际：' + bar.style.marginRight);
    win.close();
  });

  await check('胶囊展开后的布局：[‹][›] 计数 [输入框 含清空] [全能搜索]（无 ×）', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服')));
    openPill(win, doc);
    const pill = doc.querySelector(PILL);
    const inner = pill.firstElementChild;
    const kids = Array.prototype.map.call(inner.children, (el) => el.id || el.className);
    assert.deepEqual(kids, ['dyc-wx-omni-prev', 'dyc-wx-omni-next', 'dyc-wx-omni-count',
      'dyc-wx-omni-inputwrap', 'dyc-wx-omni-pill-go'],
    '顺序应为 ‹ → › → 计数 → 输入框(含清空) → 全能搜索，实际 ' + kids.join('|'));

    const wrap = inner.querySelector('.dyc-wx-omni-inputwrap');
    assert.ok(wrap.querySelector('#dyc-wx-omni-pill-input'), '输入框要在圆框里');
    assert.ok(wrap.querySelector('#dyc-wx-omni-pill-clear'), '清空也要在圆框里（抖店同款）');
    assert.ok(/width:\s*520px/.test(doc.querySelector('style#dyc-wx-omni-bar-style').textContent),
      '展开宽度应为 520');
    win.close();
  });

  await check('清空键文字居中（不是顶在框上）、内容淡入晚于盒子撑开', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服')));
    const css = doc.querySelector('style#dyc-wx-omni-bar-style').textContent;
    const clearRule = css.split('.dyc-wx-omni-clear{')[1].split('}')[0];
    assert.ok(/align-items:\s*center/.test(clearRule) && /justify-content:\s*center/.test(clearRule),
      '清空键要用 flex 居中，否则文字会顶在框上方（实际 ' + clearRule + '）');
    assert.ok(/line-height:\s*1/.test(clearRule), '行高要压成 1，避免上下偏移');

    const pillRule = css.split('#dyc-wx-omni-pill{')[1].split('}')[0];
    assert.ok(/transition:\s*opacity/.test(pillRule), '外盒只过渡 opacity（合成层，不动布局）');
    assert.ok(!/transition:[^;]*\b(width|height)\b/.test(pillRule),
      '外盒不许再过渡 width / height（布局属性每帧重排，展开收起会卡）：' + pillRule);
    const beforeRule = css.split('#dyc-wx-omni-pill::before{')[1].split('}')[0];
    assert.ok(/transition:\s*transform[^;]*cubic-bezier/.test(beforeRule),
      '背景层要用 transform 过渡（同一条 cubic-bezier）：' + beforeRule);
    assert.ok(/transform:\s*scale\(/.test(beforeRule) && /will-change:\s*transform/.test(beforeRule),
      '背景层要有 scale 起点与合成层提示：' + beforeRule);
    assert.ok(/#dyc-wx-omni-pill\.dyc-wx-omni-open::before\{\s*transform:\s*scale\(1,\s*1\)/.test(css),
      '展开时背景层要撑到 scale(1,1)');
    assert.ok(/#dyc-wx-omni-pill\.dyc-wx-omni-open > \*\{[^}]*transition:[^}]*\.10s/.test(css),
      '展开时内容要晚 100ms 淡入，别跟盒子同时挤');
    win.close();
  });

  await check('心跳不再每拍强制全页重收根（修展开/关闭卡顿的根因之一）', async () => {
    assert.ok(!/deepQueryAll\(MODAL_SEL,\s*true\)/.test(SRC),
      '弹窗检测不许再传 force=true 触发全页重收根');
    assert.ok(/cachedQueryAll\(MODAL_SEL\)/.test(SRC),
      '弹窗检测要走缓存根查询');
    assert.ok(/if \(!isOnsaleNow\(\)\) \{ releaseHeadGuard\(\); return; \}/.test(SRC),
      '顶栏页（中控台）心跳不该做 .body-action-area 全页深查');
    assert.ok(/if \(el\.style\.left !== left\)/.test(SRC),
      '浮岛落点值没变时不许反复写 style（每 800ms 标脏会抢动画帧）');
  });

  await check('浮岛与右侧「下滑到底」圆钮同一水平线，且横向居中（不贴钮）', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服')));
    const fab = doc.querySelector(FAB);
    const down = doc.querySelector('#dyb-wx-scroll [data-dir="down"]');
    const last = down.getBoundingClientRect();
    const fr = fab.getBoundingClientRect();
    const vw = win.innerWidth;

    /* 2026-12-11 用户定：默认就得同高，不靠量真实按钮 —— 所以这里连
     * 「对齐常量是否与 wx-scroll 同源」一起盯，常量漂了会在这儿红。 */
    assert.equal(numFrom(SRC, 'var ROLL_BOTTOM'), SB_BOTTOM,
      '浮岛用的底距必须等于 wx-scroll 的 BOTTOM_DOWN');
    assert.equal(numFrom(SRC, 'var FAB_R') * 2, SB_BTN,
      '圆心偏移必须等于「下滑到底」的半径（直径 ' + SB_BTN + '）');

    assert.ok(Math.abs((fr.top + fr.height / 2) - (last.top + last.height / 2)) <= 1,
      '圆心 y 应与「下滑到底」中心齐平，实际 fab=' + (fr.top + fr.height / 2)
      + ' ring=' + (last.top + last.height / 2));
    assert.ok(Math.abs((fr.left + fr.width / 2) - vw / 2) <= 1,
      '圆心 x 应落在视口水平中心，实际 ' + (fr.left + fr.width / 2) + ' / 期望 ' + vw / 2);
    assert.ok(fr.right < last.left, '不许贴到右边那颗钮身上');

    /* 样式表里的默认落点也要是同一个值：滚钮还没挂上、JS 还没跑的那一帧
     * 就得在同一高度（这正是用户说的「不要刷新之后才对齐」）。 */
    const css = doc.querySelector('style#dyc-wx-omni-bar-style').textContent;
    const fabRule = css.split(FAB + '{')[1].split('}')[0];
    assert.ok(new RegExp('top:\\s*calc\\(100vh - ' + (SB_BOTTOM + SB_BTN / 2) + 'px\\)').test(fabRule),
      '样式表默认 top 应为 100vh −（BOTTOM_DOWN + 半径），实际：' + fabRule);
    win.close();
  });

  await check('开关默认开、只作用这一页（flags 与 manifest 都登记了）', async () => {
    assert.ok(/key:\s*'wxOmniSearch'/.test(FLAGS), 'flags 应登记 wxOmniSearch');
    assert.ok(/key:\s*'wxOmniSearch'[\s\S]{0,400}?pages:\s*\['wxChannelsPlatform'\]/.test(FLAGS),
      '作用页应为视频号中控台');
    assert.ok(/key:\s*'wxOmniSearch'[\s\S]{0,300}?default:\s*true/.test(FLAGS), '默认应开启');
    assert.ok(/src\/content\/wx-omni-search\.js/.test(MANIFEST), 'manifest 应加载本脚本');
  });

  await check('开关关掉后常驻条与浮岛一起消失', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服')));
    assert.ok(doc.querySelector(BAR), '先确认开着时有常驻条');
    assert.ok(doc.querySelector(FAB), '先确认开着时有浮岛');
    win.__flags = { wxOmniSearch: false };
    win.__watchers.forEach((cb) => cb({ wxOmniSearch: false }));
    await sleep(40);
    assert.equal(doc.querySelector(BAR), null, '关掉后常驻条应移除');
    assert.equal(doc.querySelector(FAB), null, '关掉后浮岛应移除');
    assert.equal(doc.querySelector(PILL), null, '关掉后胶囊应移除');
    win.close();
  });
}

/* ============================================================
 * B. 搜索与匹配口径
 * ============================================================ */
async function testSearch() {
  console.log('\nB. 搜索与匹配口径');

  await check('单关键词：命中行全部涂色，第 1 行闪，计数 1/2，来源词对', async () => {
    const { win, doc } = await boot(pageHtml(
      row(0, 'AW 云朵绒羽绒服 短款', '¥399.00')
      + row(1, 'PM 直筒牛仔裤', '¥199.00')
      + row(2, 'AW 长款羽绒服', '¥599.00')));
    search(win, doc, '羽绒服');
    await sleep(420);

    const rows = doc.querySelectorAll('.table-row-wrap');
    assert.equal(doc.querySelector(COUNT).textContent, '1/2', '计数应为 1/2');
    assert.ok(rows[0].querySelector(GLOW), '第 1 个命中行应闪');
    assert.ok(hlSize(win) >= 2, '两行都要涂关键词，实际段数 ' + hlSize(win));

    const msg = win.__msgs[win.__msgs.length - 1];
    assert.equal(msg.source, '全能搜索', '来源词应为「全能搜索」');
    assert.equal(msg.count, '2 个', '结果数应为 2 个，实际 ' + msg.count);
    win.close();
  });

  await check('多关键词 AND：必须同时命中同一行', async () => {
    const { win, doc } = await boot(pageHtml(
      row(0, 'AW 云朵绒羽绒服 短款') + row(1, 'AW 云朵绒羽绒服 长款')));
    search(win, doc, '羽绒 长款');
    await sleep(420);
    assert.equal(doc.querySelector(COUNT).textContent, '1/1', '只应命中长款那一行');
    win.close();
  });

  await check('款号只输片段也能中（NE1C0021 → NE1C0021W）', async () => {
    const { win, doc } = await boot(pageHtml(
      row(0, 'AW 云朵绒羽绒服 NE1C0021W') + row(1, 'PM 直筒牛仔裤 PM2D0088K')));
    search(win, doc, 'NE1C0021');
    await sleep(420);
    assert.equal(doc.querySelector(COUNT).textContent, '1/1', '片段应命中');
    win.close();
  });

  await check('价格按完整数字段：136 命中 ¥136.00，260 命中另一行', async () => {
    const { win, doc } = await boot(pageHtml(
      row(0, 'AW 针织开衫', '¥136.00') + row(1, 'PM 连衣裙', '¥260.00')));

    search(win, doc, '136');
    await sleep(420);
    assert.equal(doc.querySelector(COUNT).textContent, '1/1', '136 应命中 ¥136.00');
    assert.ok(doc.querySelectorAll('.table-row-wrap')[0].querySelector(GLOW), '应闪价格命中的那一行');

    search(win, doc, '260');
    await sleep(420);
    assert.equal(doc.querySelector(COUNT).textContent, '1/1', '260 应命中 ¥260.00');
    assert.ok(doc.querySelectorAll('.table-row-wrap')[1].querySelector(GLOW), '应闪第 2 行');
    win.close();
  });

  await check('搜 0：不许把所有含 0 的价格都捞出来', async () => {
    const { win, doc } = await boot(pageHtml(
      row(0, 'AW 针织开衫', '¥136.00') + row(1, 'PM 连衣裙', '¥260.00')));
    search(win, doc, '0');
    await sleep(420);
    assert.equal(doc.querySelector(COUNT).textContent, '—', '一个都不该中，计数应复位');
    const msg = win.__msgs[win.__msgs.length - 1];
    assert.equal(msg.count, '0 个', '应报 0 个，实际 ' + msg.count);
    assert.equal(doc.querySelector(GLOW), null, '没命中就不许闪');
    win.close();
  });

  await check('商品ID 也能搜（只输后半段）', async () => {
    const { win, doc } = await boot(pageHtml(
      row(0, 'AW 针织开衫', '¥136.00', '3712345678901')
      + row(1, 'PM 连衣裙', '¥260.00', '3712000011112')));
    search(win, doc, '11112');
    await sleep(420);
    assert.equal(doc.querySelector(COUNT).textContent, '1/1', 'ID 片段应命中第 2 行');
    win.close();
  });

  await check('空关键词：提示但不搜', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 针织开衫')));
    search(win, doc, '   ');
    await sleep(40);
    const msg = win.__msgs[win.__msgs.length - 1];
    assert.ok(msg && /关键词/.test(msg.message), '应提示先输入关键词');
    assert.notEqual(msg.type, 'success', '空关键词不许报成功');
    win.close();
  });

  await check('一行都没读到：明说没读到列表，不冒充 0 个', async () => {
    const { win, doc } = await boot(pageHtml(''));
    search(win, doc, '羽绒服');
    await sleep(420);
    const msg = win.__msgs[win.__msgs.length - 1];
    assert.ok(msg, '至少要说一句');
    assert.ok(/没读到商品列表/.test(msg.message), '实际：' + msg.message);
    assert.ok(!/0 个/.test(msg.count || ''), '不许冒充 0 个');
    win.close();
  });
}

/* ============================================================
 * C. 导航与复位
 * ============================================================ */
async function testNav() {
  console.log('\nC. 导航与复位');

  await check('▶ 切到第 2 个，再 ▶ 循环回第 1 个', async () => {
    const { win, doc } = await boot(pageHtml(
      row(0, 'AW 羽绒服 短款') + row(1, 'PM 牛仔裤')
      + row(2, 'AW 羽绒服 长款')));
    search(win, doc, '羽绒服');
    await sleep(420);
    assert.equal(doc.querySelector(COUNT).textContent, '1/2');

    doc.querySelector('#dyc-wx-omni-next').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    await sleep(420);
    assert.equal(doc.querySelector(COUNT).textContent, '2/2', '点 ▶ 应到第 2 个');
    assert.ok(doc.querySelectorAll('.table-row-wrap')[2].querySelector(GLOW), '应闪第 3 行');

    doc.querySelector('#dyc-wx-omni-next').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    await sleep(420);
    assert.equal(doc.querySelector(COUNT).textContent, '1/2', '到头应回第 1 个');

    doc.querySelector('#dyc-wx-omni-prev').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    await sleep(420);
    assert.equal(doc.querySelector(COUNT).textContent, '2/2', '◀ 反向也应循环');
    win.close();
  });

  await check('清空输入：涂色与计数一起复位', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服') + row(1, 'PM 牛仔裤')));
    search(win, doc, '羽绒服');
    await sleep(420);
    assert.ok(hlSize(win) > 0, '先确认涂上了');

    const inp = doc.querySelector(INP);
    inp.value = '';
    inp.dispatchEvent(new win.Event('input', { bubbles: true }));
    await sleep(40);
    assert.equal(hlSize(win), 0, '涂色应清掉');
    assert.equal(doc.querySelector(COUNT).textContent, '—', '计数应复位');
    win.close();
  });

  await check('浮岛 Esc 只收起胶囊，词与涂色都留着', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 羽绒服') + row(1, 'PM 牛仔裤')));
    openPill(win, doc);
    search(win, doc, '羽绒服');
    await sleep(420);
    assert.ok(hlSize(win) > 0, '先确认涂上了');

    doc.querySelector(PILL_INP)
      .dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    assert.ok(!doc.querySelector(PILL).classList.contains('dyc-wx-omni-open'), '应按 Esc 收回成圆');
    assert.ok(hlSize(win) > 0, '收起不该清掉涂色');
    assert.equal(doc.querySelector(INP).value, '羽绒服', '常驻条的词也要留着');
    assert.ok(doc.querySelector(BAR).isConnected, '常驻条不受影响');
    win.close();
  });
}

/* ============================================================
 * D. 不许做的事
 * ============================================================ */
async function testNoSideEffects() {
  console.log('\nD. 不许做的事');

  await check('不触发平台搜索、不改行数、不改行文本', async () => {
    const { win, doc, list } = await boot(pageHtml(
      row(0, 'AW 云朵绒羽绒服') + row(1, 'PM 牛仔裤')));
    let platformKeys = 0;
    doc.getElementById('q').addEventListener('keydown', () => { platformKeys++; });
    let platformClicks = 0;
    doc.getElementById('go').addEventListener('click', () => { platformClicks++; });

    const textBefore = list.textContent;
    search(win, doc, '羽绒服');
    await sleep(420);

    assert.equal(platformKeys, 0, '我们的回车不许冒泡到平台搜索框');
    assert.equal(platformClicks, 0, '不许代点平台搜索');
    assert.equal(list.querySelectorAll('.table-row-wrap').length, 2, '行数不变');
    assert.equal(list.textContent, textBefore, '行文本不变（涂色走 Highlight，不插 span）');
    win.close();
  });

  await check('平台重渲染换掉行节点：按上次关键词重新登记，计数不指向死节点', async () => {
    const { win, doc, list } = await boot(pageHtml(
      row(0, 'AW 羽绒服 短款') + row(1, 'AW 羽绒服 长款')));
    search(win, doc, '羽绒服');
    await sleep(420);
    assert.equal(doc.querySelector(COUNT).textContent, '1/2');

    /* 模拟平台整块重渲染：行节点全换新 */
    list.innerHTML = row(0, 'AW 羽绒服 短款') + row(1, 'AW 羽绒服 长款');
    await sleep(900);                     // 等一拍心跳
    assert.equal(doc.querySelector(COUNT).textContent, '1/2', '重登记后计数应保持');
    assert.ok(hlSize(win) > 0, '重登记后应重新涂色');
    win.close();
  });
}

/* ============================================================
 * E. wujie shadow 穿透
 * ============================================================ */
async function testShadow() {
  console.log('\nE. wujie shadow 穿透');

  await check('行、搜索框都在 open shadowRoot 里也能挂按钮、能搜到', async () => {
    const ctx = makeDom('<!doctype html><body><div id="list"></div>'
      + '<wujie-app id="app"></wujie-app></body>');
    const { win, doc, list } = ctx;
    const host = doc.getElementById('app');
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = '<div class="toolbar"><input id="q" placeholder="搜索商品名称 / ID"></div>'
      + '<div class="rows">' + row(0, 'AW 云朵绒羽绒服') + row(1, 'PM 牛仔裤') + '</div>';
    geo(list, { clientHeight: 600, scrollHeight: 2 * 137, clientWidth: 1112, scrollWidth: 1112, scrollTop: 0 });

    win.eval(SRC);
    await sleep(420);

    const btn = root.querySelector(BTN);
    const bar = root.querySelector(BAR);
    assert.ok(btn && bar, '搜索条应挂上（锚点在 shadow 里也要认得到）');
    assert.equal(bar.parentElement, root.querySelector('.toolbar'),
      '内嵌后条就落在锚点那个容器里（也在 shadow 内，跟页面一起滚）');
    assert.ok(root.querySelector('style#dyc-wx-omni-bar-style'),
      '内嵌进 shadow 后，条样式必须注入这棵树，否则样式全丢');
    assert.ok(root.querySelector('style#dyc-wx-omni-style'),
      '涂色 / 呼吸灯的样式必须注入 shadowRoot 本身');

    const inp = root.querySelector(INP);
    assert.ok(inp, '常驻条输入框在 shadow 的工具栏里');
    inp.value = '牛仔裤';
    inp.dispatchEvent(new win.Event('input', { bubbles: true }));
    inp.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await sleep(420);

    assert.equal(doc.querySelector(COUNT).textContent, '1/1', 'shadow 里的行也应被搜到');
    assert.ok(root.querySelectorAll('.table-row-wrap')[1].querySelector(GLOW), '命中行应闪');
    win.close();
  });

  await check('内核没有 CSS.highlights：只跳 + 闪，并注明不支持涂色', async () => {
    const { win, doc } = await boot(pageHtml(row(0, 'AW 云朵绒羽绒服')), { highlight: false });
    search(win, doc, '羽绒服');
    await sleep(420);

    assert.ok(doc.querySelector(GLOW), '没有 Highlight 也要跳到并闪');
    const msg = win.__msgs[win.__msgs.length - 1];
    assert.ok(/不支持/.test(msg.full || ''), '要在详情里注明涂色不支持，实际：' + msg.full);
    win.close();
  });
}

/* ============================================================
 * F. 在售页头部筛选栏护栏（2026-12-16 真机诊断）
 * ============================================================ */
async function testHeadGuard() {
  console.log('\nF. 在售页头部筛选栏护栏');

  await check('头部筛选栏打护栏标记：标题与文字链接禁止收缩折行、动作区允许换行', async () => {
    const { win, doc } = await boot(pageHtmlWithHead(row(0, 'AW 羽绒服 短款')));
    const head = doc.querySelector('.body-action-area');
    assert.equal(head.getAttribute('data-dyc-wx-head'), '1', '头部筛选栏应打上护栏标记');

    const st = doc.getElementById('dyc-wx-omni-bar-style');
    assert.ok(st, '条样式表应已注入锚点所在树');
    const css = st.textContent;
    assert.ok(/\[data-dyc-wx-head\]\{[^}]*flex-wrap:\s*wrap/.test(css),
      '护栏容器要允许换行（宁可变两行，不把字压成竖排）');
    const titleRule = (css.split('[data-dyc-wx-head] > .title > *{')[1] || '').split('}')[0];
    assert.ok(/flex:\s*0 0 auto/.test(titleRule) && /white-space:\s*nowrap/.test(titleRule),
      '标题（在架商品 / 展示待播商品）应禁止收缩与折行');
    const actionRule = (css.split('[data-dyc-wx-head] > .action{')[1] || '').split('}')[0];
    assert.ok(/flex:\s*1 1 auto/.test(actionRule) && /min-width:\s*0/.test(actionRule)
      && /flex-wrap:\s*wrap/.test(actionRule) && /justify-content:\s*flex-end/.test(actionRule),
      '动作区应改为可伸缩、靠右、可换行，不再把卡片撑宽');
    const linkRule = (css.split('[data-dyc-wx-head] > .action > .action-link{')[1] || '').split('}')[0];
    assert.ok(/flex:\s*0 0 auto/.test(linkRule) && /white-space:\s*nowrap/.test(linkRule),
      '「设置 / 批量删除」链接应保持自然宽、禁止折行');
    win.close();
  });

  await check('关掉全能搜索：护栏标记随卸载一起摘掉，不留残留样式作用', async () => {
    const { win, doc } = await boot(pageHtmlWithHead(row(0, 'AW 羽绒服 短款')));
    const head = doc.querySelector('.body-action-area');
    assert.equal(head.getAttribute('data-dyc-wx-head'), '1');
    win.__flags.wxOmniSearch = false;
    win.__watchers.forEach((cb) => cb({ wxOmniSearch: false }));
    await sleep(30);
    assert.equal(head.hasAttribute('data-dyc-wx-head'), false, '卸载后必须摘掉护栏标记');
    assert.equal(win.document.getElementById('dyc-wx-omni-bar'), null, '搜索条应已移除');
    win.close();
  });
}

(async function main() {
  console.log('视频号全能搜索 · 自测');
  try {
    await testPlacement();
    await testSearch();
    await testNav();
    await testNoSideEffects();
    await testShadow();
    await testHeadGuard();
  } catch (e) {
    console.log('\n未通过，共 ' + pass + ' 条通过');
    process.exit(1);
  }
  console.log('\n全绿：' + pass + ' 条断言通过');
})();
