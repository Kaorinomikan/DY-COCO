/**
 * 视频号 · 自动循环讲解（2026-12-13 建）
 * ============================================================
 * 被测文件：src/live/wx-auto-loop.js、src/content/flags.js（wxAutoLoop）、
 *           manifest.json（微信条目的注入顺序）
 *
 * 覆盖：
 *   A. 清单与开关 —— 脚本进微信条目、wxAutoLoop 默认开且只属于微信、
 *      作用页认中控台 / 直播控制台；直播商品在售页（commodity/*）不挂（2026-12-16 取消）
 *   B. 落点 —— 贴片左缘 = 定位盒右缘 + 12、200×36（2026-12-17 对齐邻居按钮 36 高）；粘贴加车让位到贴片右 8px；
 *      余量把加车宽度一起算，挤的时候贴片压窄到 176、加车离结束直播仍留 12；
 *      平台控件（结束直播）零位移；没有定位时整体排在结束直播左边（含加车）；
 *      顶栏集群右侧留 12px 断口（三份样式表同口径）；两个锚点都没有就不挂
 *   C. 计时口径 —— 实际间隔 = 档位 + 1~3 秒（15 档跑 16~18），分钟档整分钟 +1~3
 *   D. 一轮续讲 —— 结束讲解 → 翻转 → 讲解 → 翻转；三段式消息；轮次累加；重新排期
 *   E. 失败路径 —— 连续 3 次熔断自动停止；退避 30/60 秒
 *   F. 找货 —— 本地筛（名 / ID / 价格三组并集、空格 AND、子串）；
 *      全程不碰平台搜索框（不聚焦、不写词、不发事件）
 *   G. 换品 —— 换了一个在讲的商品要重新计时
 *
 * 用法：node scripts/自测-视频号自动循环讲解.js（退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LOOP = read('src/live/wx-auto-loop.js');
const MANIFEST = JSON.parse(read('manifest.json'));
const FLAGS_CODE = read('src/content/flags.js');

const URL_LIVE = 'https://channels.weixin.qq.com/platform/live/liveBuild';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
/* 串行队列：18 个用例若并发启动，会在同一进程里同时建十几个 jsdom 抢 CPU，
 * 固定 sleep 先于挂载完成到期 ⇒ 全量并发下偶发假红（2026-12-29 两轮发布实测）。 */
const queue = [];
function check(name, fn) { queue.push({ name: name, fn: fn }); }
function section(title) { queue.push({ section: title }); }
async function waitFor(cond, timeout, step) {
  const t0 = Date.now();
  const limit = timeout || 3000;
  const gap = step || 20;
  while (Date.now() - t0 < limit) {
    try { if (cond()) return true; } catch (e) { /* 下拍再试 */ }
    await sleep(gap);
  }
  try { return !!cond(); } catch (e) { return false; }
}

function rect(el, x, y, w, h) {
  el.getBoundingClientRect = () => ({
    left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y
  });
  return el;
}

/* ---------- 页面模型（按现网实测尺寸：顶栏 1707×58、定位盒 116×34） ---------- */

function pageHtml(o) {
  const rows = (o.rows || []).map((r, i) => {
    /* 真机结构（2026-12-16 平台源码核对）：
       .promoting-wrap > span.action-link > 内层文案 span；
       三层文本都是「结束讲解」，外层 action-link 与内层 span 同面积 96×32；
       Vue 的 click 监听只挂最内层 span —— 点到外层 action-link 不会触发（事件不往下冒泡）。 */
    const btn = r.live
      ? '<div class="promoting-wrap"><span class="action-link">'
        + '<span class="not-promoting" data-role="stop" data-i="' + i + '"> 结束讲解 </span>'
        + '</span></div>'
      : '<div class="promoting-wrap is-split"><span class="action-link">'
        + '<span class="promoting" data-role="start" data-i="' + i + '"> 讲解 </span>'
        + '</span></div>';
    return '<div class="table-row-wrap" data-i="' + i + '">'
      + '<div class="textoverflow-popover-wrap">' + r.name + '</div>'
      + '<span>ID:' + r.id + '</span>'
      + '<span>¥' + r.price + '</span>'
      + '<span>' + (r.live ? '00:31' : '00:00') + '</span>'
      + btn + '</div>';
  }).join('');

  return '<!doctype html><body><div class="topbar">'
    + '<div class="tb-title">直播中控台</div>'
    + (o.noBar ? '' :
      '<div class="cluster" id="dyc-wx-tb-cluster">'
      + (o.noLocate ? '' : '<div class="locate" id="dyc-wx-locate">'
        + '<input id="dyc-wx-locate-input"><button id="dyc-wx-locate-go">定位</button></div>')
      + (o.pasteOutside ? '' : '<button id="dyc-wxcartpaste-btn">粘贴加车 <span>0</span></button>')
      + '</div>'
      + '<button class="endlive" id="endlive">结束直播</button>')
    + '</div>'
    + '<div class="cart">' + (o.pasteOutside ? '<button id="dyc-wxcartpaste-btn">粘贴加车</button>' : '')
      + '<div class="rows">' + rows + '</div></div>'
    + '<input id="platform-search" placeholder="请输入商品名称">'
    + '</body>';
}

function makeDom(o) {
  o = o || {};
  const dom = new JSDOM(pageHtml(o), {
    url: o.url || URL_LIVE, pretendToBeVisual: true, runScripts: 'outside-only'
  });
  const win = dom.window;
  const doc = win.document;

  /* jsdom 没有排版：注入的贴片按内联样式给出几何，
   * 否则模块自己的「贴片必须真在顶栏里」几何校验会把它当场拦掉。 */
  win.Element.prototype.getBoundingClientRect = function () {
    const s = this.style || {};
    const w = parseFloat(s.width) || 0;
    const h = parseFloat(s.height) || 0;
    const l = parseFloat(s.left) || 0;
    const t = parseFloat(s.top);
    const top = isFinite(t) ? t : 12;
    return { left: l, top, right: l + w, bottom: top + h, width: w, height: h, x: l, y: top };
  };

  /* 几何 */
  const bar = doc.querySelector('.topbar');
  rect(bar, 0, 0, 1707, 58);
  if (!o.noBar) {
    rect(doc.querySelector('.cluster'), 470, 12, 620, 34);
    const loc = doc.getElementById('dyc-wx-locate');
    if (loc) rect(loc, 700, 12, 116, 34);          // 右缘 816 → 贴片应左 828
    if (!o.pasteOutside) rect(doc.getElementById('dyc-wxcartpaste-btn'), 824, 12, o.pasteW || 120, 34);
    const end = doc.getElementById('endlive');
    if (end) rect(end, o.endliveLeft || 1285, 12, 96, 34);
  }
  doc.querySelectorAll('.table-row-wrap').forEach((row, i) => {
    rect(row, 0, 120 + i * 110, 670, 104);
    row.querySelectorAll('*').forEach((el, j) => rect(el, 300 + j * 10, 130 + i * 110, 60, 24));
    /* 真机几何：promoting-wrap 104×32；action-link 与内层文案 span 都是 96×32（同面积） */
    const wrap = row.querySelector('.promoting-wrap');
    if (wrap) {
      rect(wrap, 560, 130 + i * 110, 104, 32);
      const link = wrap.querySelector('.action-link');
      if (link) rect(link, 564, 130 + i * 110, 96, 32);
      const inner = wrap.querySelector('[data-role]');
      if (inner) rect(inner, 564, 130 + i * 110, 96, 32);
    }
  });

  /* 平台搜索框：记所有交互，最后断言一次都没有 */
  win.__searchTouched = 0;
  const ps = doc.getElementById('platform-search');
  ['focus', 'input', 'keydown'].forEach((t) => ps.addEventListener(t, () => { win.__searchTouched += 1; }));
  rect(ps, 1000, 300, 300, 32);

  /* 点击行为：真机形态 —— 监听只挂最内层文案 span，点外层 action-link 不触发 */
  win.__clicks = { start: 0, stop: 0 };
  win.__ev = [];
  win.__lastClickTarget = null;
  const wire = (btn) => {
    btn.addEventListener('click', (e) => {
      win.__lastClickTarget = e.target;
      const role = btn.getAttribute('data-role');
      win.__clicks[role] += 1;
      if (o.dead) return;                                  // 模拟平台没反应
      const i = btn.getAttribute('data-i');
      if (role === 'stop') {
        btn.textContent = ' 讲解 ';
        btn.setAttribute('data-role', 'start');
        rect(btn, 564, 130 + i * 110, 96, 32);
      } else if (role === 'start') {
        btn.textContent = ' 结束讲解 ';
        btn.setAttribute('data-role', 'stop');
        rect(btn, 564, 130 + i * 110, 96, 32);
      }
    });
  };
  doc.querySelectorAll('[data-role]').forEach(wire);

  /* 点击序列取证：捕获阶段记录每个指针事件（判顺序 / composed / 落点是不是外层） */
  ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'].forEach((t) => {
    doc.addEventListener(t, (e) => {
      const tgt = e.target;
      const cls = tgt && tgt.className ? String(tgt.className) : '';
      win.__ev.push({
        type: t, composed: e.composed === true, bubbles: e.bubbles === true,
        target: cls, isLink: cls.indexOf('action-link') >= 0
      });
    }, true);
  });

  /* flags / storage / 消息 */
  win.__status = [];
  win.setStatus = (m, t, opt) => { win.__status.push({ m, t, o: opt || {} }); };
  win.__flags = Object.assign({ wxAutoLoop: true }, o.flags || {});
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = (cb) => { win.__watchFlags = cb; };
  win.dycWatchPageScope = (m, cb) => { win.__scopeCb = cb; cb(true); return () => {}; };

  const store = o.store === undefined ? { dybWxAutoLoopOn: false } : o.store;
  win.__store = store;
  win.chrome = {
    runtime: { onMessage: { addListener() {} }, lastError: null },
    storage: { local: {
      get(keys, cb) {
        const out = {};
        (Array.isArray(keys) ? keys : [keys]).forEach((k) => { if (k in store) out[k] = store[k]; });
        setTimeout(() => cb(out), 0);
      },
      set(obj) { Object.assign(store, obj); }
    } }
  };

  return { dom, win, doc };
}

async function boot(o) {
  const env = makeDom(o);
  env.win.eval(LOOP);
  /* 按目标状态等待（挂载发生在 loadSettings 的异步回调里），不拿固定 sleep 卡时间。
   * 不挂属预期的场景（商品在售页 / 开关关 / 找不到锚点）由各自断言判定，这里到超时后交还断言。 */
  await waitFor(() => {
    if (typeof env.win.dycWxAutoLoopDiag !== 'function') return false;
    const d = env.win.dycWxAutoLoopDiag();
    if (!d || !d.flag) return true;      // 本页不挂（如商品在售页）或开关明确关着
    return d.mounted === true;
  }, 2000, 20);
  env.api = env.win.__DYC_WX_LOOP__;
  return env;
}

/* ---------- A. 清单与开关 ---------- */

section('\n【A】清单与开关');

const wxEntry = MANIFEST.content_scripts.find((c) =>
  c.js && c.js.indexOf('src/live/wx-auto-loop.js') >= 0);

check('脚本已进微信条目，且排在公共底座之后', () => {
  assert.ok(wxEntry, 'manifest 里没有 src/live/wx-auto-loop.js');
  const at = wxEntry.js.indexOf('src/live/wx-auto-loop.js');
  assert.ok(wxEntry.js.indexOf('src/content/flags.js') < at, '开关定义必须在最前');
  assert.ok(wxEntry.js.indexOf('src/content/debug-panel.js') < at, '调试面板要先于功能');
});

check('wxAutoLoop 只属于视频号、默认开、进视频号组', () => {
  const dom = new JSDOM('<!doctype html><body></body>', { url: URL_LIVE, runScripts: 'outside-only' });
  dom.window.eval(FLAGS_CODE);
  const meta = dom.window.DYC_FLAGS_META.filter((m) => m.key === 'wxAutoLoop')[0];
  assert.ok(meta, 'DYC_FLAGS_META 里没有 wxAutoLoop');
  assert.equal(meta.group, 'wxChannels');
  assert.equal(meta['default'], true);
  assert.ok(!meta.platforms || !meta.platforms.length, '一个开关只属于一个平台，不该声明 platforms');
});

check('直播中控台与直播控制台两个界面都认', async () => {
  const a = await boot();
  assert.ok(a.doc.getElementById('dyc-wx-loop'), 'liveBuild 没挂上');
  const b = await boot({ url: 'https://channels.weixin.qq.com/platform/live/liveControl' });
  assert.ok(b.doc.getElementById('dyc-wx-loop'), '直播控制台没挂上');
});

check('直播商品在售页（commodity/onsale）取消自动循环讲解：不挂贴片、不建面板', async () => {
  const env = await boot({ url: 'https://channels.weixin.qq.com/platform/live/commodity/onsale/index' });
  assert.equal(env.doc.getElementById('dyc-wx-loop'), null, '在售页不该挂循环讲解贴片');
  assert.equal(env.doc.getElementById('dyc-wx-loop-panel'), null, '在售页不该建循环讲解面板');
  const diag = env.win.dycWxAutoLoopDiag ? env.win.dycWxAutoLoopDiag() : null;
  assert.equal(diag, null, '在售页诊断钩子也要报「本页不挂」（返回 null）');
});

/* ---------- B. 落点 ---------- */

section('\n【B】落点');

check('贴片紧贴定位右缘 +12，200×36', async () => {
  const env = await boot();
  const slot = env.doc.getElementById('dyc-wx-loop');
  assert.ok(slot, '贴片没挂上');
  const r = slot.getBoundingClientRect();
  assert.equal(Math.round(r.width), 200);
  assert.equal(Math.round(r.height), 36);
  assert.equal(Math.round(parseFloat(slot.style.left)), 828, '左缘应 = 定位右缘 816 + 12');
  assert.equal(slot.parentNode, env.doc.querySelector('.topbar'), '必须注进顶栏那一行');
});

check('粘贴加车让到贴片右边 8px，平台控件零位移', async () => {
  const env = await boot();
  const paste = env.doc.getElementById('dyc-wxcartpaste-btn');
  const slot = env.doc.getElementById('dyc-wx-loop');
  /* 自然位置 824（定位右 816 + 集群 gap 8）→ 目标 828+200+8 = 1036 */
  assert.equal(paste.style.marginLeft, '212px');
  const want = 824 + parseInt(paste.style.marginLeft, 10);
  assert.equal(want, Math.round(parseFloat(slot.style.left)) + 200 + 8);
  const end = env.doc.getElementById('endlive');
  assert.equal(Math.round(end.getBoundingClientRect().left), 1285, '结束直播不许被推');
});

check('贴片 + 粘贴加车一起排在结束直播左边，加车不零间距顶到原生按钮', async () => {
  /* 2026-12-16 用户截图现场：余量只算贴片时会算成「贴片放得下」，贴片 + 加车
     一起把余量吃满，加车就零间距顶在「结束直播」上。这里缩到只剩 1120：
     贴片先压窄到 176，加车跟在其右 8px，加车右缘离结束直播还有 12px。 */
  const env = await boot({ pasteW: 96, endliveLeft: 1120 });
  const slot = env.doc.getElementById('dyc-wx-loop');
  const paste = env.doc.getElementById('dyc-wxcartpaste-btn');
  const end = env.doc.getElementById('endlive');
  assert.equal(Math.round(parseFloat(slot.style.width)), 176, '余量不够时贴片先压窄到 176');
  assert.equal(Math.round(parseFloat(slot.style.left)), 828, '贴片仍紧贴定位右缘 +12');
  const pasteRight = 824 + parseInt(paste.style.marginLeft || '0', 10) + 96;
  assert.equal(pasteRight, 1120 - 12, '加车右缘应离结束直播 12px，实际 ' + pasteRight);
  assert.equal(Math.round(end.getBoundingClientRect().left), 1120, '结束直播不许被推');
});

check('粘贴加车搬到小黄车工具栏（不在顶栏）→ 不扣贴片余量、也不被加让位边距', async () => {
  /* 2026-12-16 用户定：中控台粘贴加车改插到「添加商品」右边。它已不在顶栏集群里，
     贴片余量不能再把它的 96px 算进去（否则白窄 24px），也不该给它写 marginLeft。 */
  const env = await boot({ pasteOutside: true, pasteW: 96, endliveLeft: 1120 });
  const slot = env.doc.getElementById('dyc-wx-loop');
  const paste = env.doc.getElementById('dyc-wxcartpaste-btn');
  assert.ok(slot && paste);
  assert.equal(Math.round(parseFloat(slot.style.width)), 200, '余量只按贴片自己算，不压窄');
  assert.equal(Math.round(parseFloat(slot.style.left)), 828);
  assert.equal(paste.style.marginLeft || '', '', '不在顶栏的加车不许被加让位边距');
});

check('没有定位盒 ⇒ 贴到结束直播左边（连加车一起留 12）；连锚点都没有就不挂', async () => {
  const a = await boot({ noLocate: true });
  const slot = a.doc.getElementById('dyc-wx-loop');
  assert.ok(slot, '有集群、有结束直播时应挂上');
  /* 贴片 176 + 加车让位 8 + 加车 120，整体落在结束直播左边 12 */
  assert.equal(Math.round(parseFloat(slot.style.left)), 1285 - 12 - 120 - 8 - 176);
  const paste = a.doc.getElementById('dyc-wxcartpaste-btn');
  assert.equal(824 + parseInt(paste.style.marginLeft || '0', 10) + 120, 1285 - 12,
    '加车右缘应离结束直播 12px');

  const b = await boot({ noBar: true });
  assert.equal(b.doc.getElementById('dyc-wx-loop'), null, '没有锚点绝不摆到屏幕角上');
});

check('顶栏集群右侧留 12px 断口（三份样式表同口径，行挤时不贴到结束直播）', () => {
  /* 集群样式在三个脚本里各写了一份（搜索条 / 定位盒 / 粘贴加车各注入一张），
   * 漏改哪一张，后注入的那张就会盖回来。 */
  ['src/content/wx-cart-paste.js', 'src/content/wx-locate.js', 'src/content/wx-omni-search.js'].forEach((p) => {
    const src = read(p);
    const at = src.indexOf("'#' + CLUSTER_ID + '{'");
    assert.ok(at > -1, p + ' 里没找到集群样式规则');
    const rule = src.slice(at, at + 360);
    const m = rule.match(/padding-right:\s*(\d+)px/);
    assert.ok(m, p + ' 的集群规则右侧没留内边距断口');
    assert.ok(Number(m[1]) >= 8, p + ' 的集群右侧断口应 ≥8px，实际 ' + m[1] + 'px');
  });
});

/* ---------- C. 计时口径 ---------- */

section('\n【C】计时口径');

check('秒档：实际间隔 = 档位 + 1~3 秒', async () => {
  const env = await boot();
  const api = env.api;
  api._setGroup('sec');
  api._setSec(15);
  const seen = new Set();
  for (let i = 0; i < 200; i++) seen.add(api.intervalSec());
  seen.forEach((v) => assert.ok(v >= 16 && v <= 18, '15 档只能跑 16~18 秒，实测 ' + v));
  assert.equal(seen.size, 3, '1~3 秒三档都应出现过');
});

check('分钟档：整分钟 + 1~3 秒', async () => {
  const env = await boot();
  const api = env.api;
  api._setGroup('min');
  api._setMin(5);
  for (let i = 0; i < 60; i++) {
    const v = api.intervalSec();
    assert.ok(v >= 301 && v <= 303, '5 分钟档应为 301~303 秒，实测 ' + v);
  }
});

/* ---------- D. 一轮续讲 ---------- */

section('\n【D】一轮续讲');

check('结束讲解 → 翻转 → 讲解 → 翻转，一轮成功并重新排期', async () => {
  const env = await boot({
    rows: [
      { name: '【月落】针织毛衣Y8913', id: '10002053165270', price: '279.00', live: true },
      { name: '【暖冬】阔腿卫裤K610', id: '10002048898914', price: '269.00' }
    ],
    store: { dybWxAutoLoopOn: true }
  });
  const api = env.api;
  api._setGroup('sec');
  api._setSec(15);
  api._setOn(true);
  assert.equal(api._state().phase, 'run');

  api._state().remain = 1;
  api._tick();                                  // remain → 0 → 开跑
  await sleep(900);

  assert.equal(env.win.__clicks.stop, 1, '应只点一次结束讲解');
  assert.equal(env.win.__clicks.start, 1, '应接着点一次讲解');
  const s = api._state();
  assert.equal(s.rounds, 1);
  assert.equal(s.phase, 'run');
  /* 成功后会按新档位重排 16~18 秒；这中间模块自己的 1 秒拍子可能已经走了一拍，
   * 所以下界放到 15 —— 判的是「重排了、且落在 15 档口径里」，不是逐字相等。 */
  assert.ok(s.remain >= 15 && s.remain <= 18, '成功后按新档位重排，实测 ' + s.remain);
  const last = env.win.__status[env.win.__status.length - 1];
  assert.equal(last.o.source, '自动循环讲解');
  assert.ok(/已续讲/.test(last.m), '消息值段应写结论：' + last.m);
  assert.ok(/第 1 轮/.test(last.o.count), '结果数段应是轮次：' + last.o.count);

  /* ★ 2026-12-16 真机根因复现：外层 action-link 与内层文案 span 同文案同面积，
     只有点到内层（Vue 监听所在）才翻转；且事件必须带 composed:true（shadowRoot）。 */
  const seq = env.win.__ev.map((e) => e.type);
  assert.deepEqual(seq.slice(0, 5), ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click'],
    '一轮只发一套完整指针序列，实测：' + seq.join(','));
  assert.ok(env.win.__ev.every((e) => !e.isLink), '点击绝不能落在同文案的外层 action-link 上');
  assert.ok(env.win.__ev.every((e) => e.composed), '合成事件必须带 composed:true 才能跨出 shadowRoot');
  assert.ok(/not-promoting/.test(String(env.win.__lastClickTarget && env.win.__lastClickTarget.className)),
    '结束讲解应点到内层 .not-promoting，实测 ' + (env.win.__lastClickTarget && env.win.__lastClickTarget.className));
});

check('内层文案按钮里外同文案时，取最深那层（真机 12-16 根因留存）', async () => {
  const env = await boot({
    rows: [{ name: '商品甲', id: '100000000001', price: '99', live: true }]
  });
  const row = env.doc.querySelector('.table-row-wrap');
  const inner = row.querySelector('.not-promoting');
  const api = env.api;
  /* 直接验点击落点：导出的 _findStopBtn 必须返回内层 span，而不是外层 action-link */
  assert.equal(typeof api._findStopBtn, 'function', '需暴露 _findStopBtn 给自测');
  assert.equal(api._findStopBtn(row), inner, '_findStopBtn 返回的应是内层 .not-promoting');
});

/* ---------- E. 失败路径 ---------- */

section('\n【E】失败路径');

check('连续 3 次没接上 ⇒ 自动停止；中间退避 30/60 秒', async () => {
  const env = await boot();
  const api = env.api;
  const finish = api._finishCycle;
  assert.equal(typeof finish, 'function', '需要暴露 finishCycle 给自测');

  finish(false, '模拟：按钮没翻转');
  let s = api._state();
  assert.equal(s.phase, 'err');
  assert.equal(s.fails, 1);
  assert.equal(s.remain, 30, '第一次失败退避 30 秒');

  finish(false, '模拟：按钮没翻转');
  s = api._state();
  assert.equal(s.remain, 60, '第二次失败退避 60 秒');

  finish(false, '模拟：按钮没翻转');
  s = api._state();
  assert.equal(s.on, false, '第三次必须自动停止');
  const last = env.win.__status[env.win.__status.length - 1];
  assert.equal(last.t, 'error');
  assert.ok(/自动停止/.test(last.m));
});

/* ---------- F. 找货 ---------- */

section('\n【F】找货：本地筛，不碰平台搜索框');

check('名 / ID / 价格三组并集；空格 AND；子串命中', async () => {
  const env = await boot({
    rows: [
      { name: '【月落清叙】羊驼毛菱格纹针织毛衣Y8913-8', id: '10002053165270', price: '279.00', live: true },
      { name: '【暖冬絮语】绵羊毛垂感阔腿休闲裤K610Y0948', id: '10002048898914', price: '269.00' }
    ]
  });
  const api = env.api;
  assert.equal(api.searchRows('Y8913').length, 1, '款号子串应命中');
  assert.equal(api.searchRows('10002048898914').length, 1, '商品ID 应命中');
  assert.equal(api.searchRows('269').length, 1, '价格应命中');
  assert.equal(api.searchRows('月落 269').length, 0, '空格 = AND，跨商品不该命中');
  assert.equal(api.searchRows('月落 279').length, 1);
  assert.equal(api.searchRows('不存在的款').length, 0);
});

check('全程不聚焦、不写词、不派发事件到平台搜索框', async () => {
  const env = await boot({
    rows: [{ name: '针织毛衣Y8913', id: '10002053165270', price: '279.00', live: true }]
  });
  env.api.searchRows('Y8913');
  env.api.searchRows('279');
  assert.equal(env.win.__searchTouched, 0, '平台搜索框被碰过 ' + env.win.__searchTouched + ' 次');
  assert.equal(env.doc.getElementById('platform-search').value, '');
});

/* ---------- G. 换品 ---------- */

section('\n【G】换品');

check('换了一个在讲的商品 ⇒ 重新计时', async () => {
  const env = await boot({
    rows: [
      { name: '商品甲A', id: '100000000001', price: '99', live: true },
      { name: '商品乙B', id: '100000000002', price: '88' }
    ],
    store: { dybWxAutoLoopOn: true }
  });
  const api = env.api;
  api._setGroup('sec');
  api._setSec(60);
  api._setOn(true);
  const s = api._state();
  s.remain = 5;
  api._tick();
  assert.ok(s.remain >= 4, '同品应正常倒计时');

  /* 平台切到第二件（只改文案；状态判定读文案） */
  const rows = env.doc.querySelectorAll('.table-row-wrap');
  rows[0].querySelector('.not-promoting').textContent = ' 讲解 ';
  rows[1].querySelector('.promoting').textContent = ' 结束讲解 ';
  api._tick();
  assert.equal(s.target, '100000000002');
  assert.ok(s.remain >= 61 && s.remain <= 63, '换品后应按新档重新排期，实测 ' + s.remain);
});

(async () => {
  for (const item of queue) {
    if (item.section) { console.log(item.section); continue; }
    try { await item.fn(); pass++; console.log('  ✓ ' + item.name); }
    catch (e) {
      console.log('  ✗ ' + item.name + '\n     ' + (e && e.message));
      process.exitCode = 1;
    }
  }
  console.log('\n自动循环讲解：' + pass + ' 条通过' + (process.exitCode ? '（有失败）' : ''));
  process.exit(process.exitCode || 0);
})();


