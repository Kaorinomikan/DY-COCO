/**
 * 小红书 · 循环讲解（2026-11-18 建）
 * ============================================================
 * 被测文件：src/live/xhs-auto-loop.js、src/content/flags.js（xhsLoop）、
 *           manifest.json（注入顺序）
 *
 * 覆盖：
 *   A. 落点 —— 左侧对齐搜索框，高度对齐分类行；工具栏内挂载；被抹掉后补回
 *   B. 在讲判定 —— 只认「结束讲解」；卡内与下方讲解区两种形态都能定位到那张卡
 *   C. 15 秒硬闸 —— 14.9 秒仍不可弹、满 15 秒才放行；冷却中一个点击都不发
 *   D. 弹卡动作 —— 只点目标商品的「弹卡」，不点「结束讲解」；播报三段式
 *   E. 平台限频兜底 —— 命中「操作太频繁」后冷却重置
 *   F. 开关与清单 —— xhsLoop 归 xhsLive、作用页 xhsCtrl、manifest 顺序
 *   G. 设置 —— 秒/分钟滑条、随机间隔、无限模式、后台拍点与设置恢复
 *
 * 用法：node scripts/自测-小红书循环讲解.js  （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LOOP = read('src/live/xhs-auto-loop.js');
const LOCATE = read('src/live/xhs-locate.js');
const MANIFEST = JSON.parse(read('manifest.json'));
const FLAGS_CODE = read('src/content/flags.js');
const MAIN_NET = read('src/live/xhs-card-popup-main.js');
const DIRECT_SRC = read('src/live/xhs-card-direct.js');

const CTRL_URL = 'https://pgy.xiaohongshu.com/commerce/redlive/live_center_control';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { console.log('  ✗ ' + name + '\n     ' + (e && e.message)); process.exitCode = 1; throw e; }
}

/* ---------- 版面 ---------- */

function rect(el, x, y, w, h) {
  el.getBoundingClientRect = () => ({
    left: x, top: y, right: x + w, bottom: y + h, width: w, height: h, x, y
  });
  return el;
}

/**
 * 页面模型（2026-11-18 真机结构报告 + 诊断轨迹实测形态）：
 *   - 工具栏一行：搜索框 + 序号定位控件（可能缺席）
 *   - 讲解中的卡片动作行：下架 / 置顶 / **弹卡** / 结束讲解
 *   - 未讲解的卡片动作行：下架 / 置顶 / 讲解
 *   - 下方讲解区：讲解中的商品名 + 「结束讲解」
 */
function pageHtml(o) {
  const cards = (o.cards || ['商品甲', '商品乙']).map((name, i) => {
    const isLec = i === 0 && !!o.lecturing && !o.listIdle;
    const btns = '<button class="goods-card__action-btn" data-role="off">下架</button>'
      + '<button class="goods-card__action-btn" data-role="top">置顶</button>'
      + (isLec
        /* 「弹卡」是平台自己的按钮名（真机 52×28）。stop 只在 'card' 形态下留在卡内，
         * 'detail' / 'detailCard' 形态的停讲证据在下方讲解区。 */
        ? '<button class="goods-card__action-btn" data-role="pop">' + (o.popText || '弹卡') + '</button>'
          + (o.lecturing === 'card'
            ? '<button class="goods-card__action-btn goods-card__action-btn--secondary" data-role="stop">结束讲解</button>'
            : '')
        : '<button class="goods-card__action-btn goods-card__action-btn--secondary" data-role="start">讲解</button>');
    return '<div class="goods-card" data-i="' + i + '">'
      + '<div class="goods-card__title-block">'
      + '<span class="d-text --color-static --color-text-title">' + name + '</span></div>'
      + '<div class="goods-card__action-row">' + btns + '</div></div>';
  }).join('');

  const isDetail = o.lecturing === 'detail' || o.lecturing === 'detailCard';
  const detailName = o.detailName || (o.cards || ['商品甲'])[0];
  const detail = isDetail
    ? '<div class="living-detail-container"><span>正在讲解</span>'
      + '<span>' + detailName + '</span>'
      /* detailCard：讲解区里的"讲解卡"复用 .goods-card 类（真机 2026-11-18 的坑）。
       * 这时 stop.closest('.goods-card') 会先命中它，而它只有「结束讲解」。 */
      + (o.lecturing === 'detailCard'
        ? '<div class="goods-card" id="detailcard"><div class="goods-card__action-row">'
          + '<button class="goods-card__action-btn" data-role="stop">结束讲解</button>'
          + '</div></div>'
        : '<button data-role="stop">结束讲解</button>')
      + '</div>'
    : '';

  return '<!doctype html><body><div class="control-container">'
    + (o.offAir ? '<header id="live-state"><span>未开播</span>' + (o.offAir === 'label' ? '' : '<button>立即开播</button>') + '</header>' : '')
    + '<div id="row">'
    + '<button id="add-category">添加分类</button>'
    + (o.noAnchor ? '' : '<div id="dyc-xhs-locate"></div>')
    + '<div class="d-input-wrapper" id="search-box"><input id="q" placeholder="请输入商品名称、序号或ID"></div>'
    + '</div>'
    + '<div class="goods-card-list">' + cards + '</div>'
    + detail
    + '</div></body>';
}

function makeDom(o) {
  o = o || {};
  const dom = new JSDOM(pageHtml(o), { url: CTRL_URL, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  const doc = win.document;
  if (o.clock) win.Date.now = () => o.clock.now;
  Object.entries(o.session || {}).forEach(([k, v]) => win.sessionStorage.setItem(k, v));

  win.DYC_PAGE_PATTERNS = { xhsCtrl: /^https:\/\/pgy\.xiaohongshu\.com\/commerce\/redlive\// };
  win.__status = [];
  win.setStatus = (m, t, opt) => { win.__status.push({ m, t, o: opt || {} }); };
  win.__flags = Object.assign({ xhsLoop: true, xhsLocate: false }, o.flags || {});
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = (cb) => { win.__watch = cb; };

  /* storage mock：多数用例默认把「自动」关掉，免得每秒的拍子自己弹卡干扰单测；
   * 传 store:{} 表示"从来没存过设置"，用来验默认值。 */
  const store = o.store === undefined ? { dybXhsLoopAuto: false } : o.store;
  win.__store = store;
  win.__runtimeMessages = [];
  win.chrome = {
    runtime: {
      onMessage: { addListener(fn) { win.__beatListener = fn; } },
      sendMessage(msg, cb) { win.__runtimeMessages.push(msg); if (cb) cb({ok: true, mode: 'offscreen'}); }
    },
    storage: {
      local: {
        get(keys, cb) {
          const out = {};
          (Array.isArray(keys) ? keys : [keys]).forEach((k) => { if (k in store) out[k] = store[k]; });
          setTimeout(() => cb(out), 0);
        },
        set(obj) { Object.assign(store, obj); }
      }
    }
  };

  /* 点击计数：分开统计「讲解」与「结束讲解」—— 点错哪一个都会现形 */
  win.__clicks = { start: 0, stop: 0, pop: 0 };
  win.__swapped = 0;
  /* 点击后的平台反应可配：默认改文案（真机实测形态）；
   * popDelay 模拟「冷却标注晚一拍才渲染」，popDisabled 模拟「只置灰、不改文案」，
   * toastAfter 模拟只回提示条。 */
  const wireBtn = (b) => {
    b.addEventListener('click', () => {
      win.__clicks[b.getAttribute('data-role')] = (win.__clicks[b.getAttribute('data-role')] || 0) + 1;
      if (b.getAttribute('data-role') !== 'pop') return;
      if (o.toastAfter) {
        setTimeout(() => {
          const t = doc.createElement('div');
          t.className = 'd-new-toast';
          t.textContent = o.toastText || '商品卡已推送';
          rect(t, 700, 300, 240, 38);
          doc.body.appendChild(t);
        }, o.toastAfter);
      }
      if (o.noFeedback) return;
      if (o.popDisabled) { b.setAttribute('disabled', ''); return; }
      const paintCool = () => { if (b.isConnected) b.textContent = '弹卡（15秒）'; };
      if (o.popDelay) setTimeout(paintCool, o.popDelay);
      else paintCool();
    });
  };
  doc.querySelectorAll('[data-role]').forEach(wireBtn);

  /* swapOnHover：模拟真机「hover 才滑出」——悬停时平台把占位按钮换成真按钮（新节点）。
   * 这正是 2026-12-03 点击无效的成因：对着旧节点 dispatch，平台没 handler。 */
  if (o.swapOnHover) {
    const card0 = doc.querySelector('.goods-card');
    if (card0) {
      card0.addEventListener('mouseover', () => {
        const old = card0.querySelector('[data-role="pop"]');
        if (!old) return;
        const r0 = old.getBoundingClientRect();
        const nb = doc.createElement('button');
        nb.className = old.className;
        nb.setAttribute('data-role', 'pop');
        nb.textContent = old.textContent;
        rect(nb, r0.left, r0.top, r0.width, r0.height);
        old.parentNode.replaceChild(nb, old);
        wireBtn(nb);
        win.__swapped += 1;
      }, { once: true });
    }
  }

  /* 几何：工具栏 y=18/30 高；卡片 195 高；讲解区在页面下方 */
  doc.querySelectorAll('#live-state,#live-state *').forEach(el => rect(el, 10, 10, 150, 30));
  const row = doc.getElementById('row');
  if (row) rect(row, 0, 18, 1400, 30);
  rect(doc.getElementById('add-category'), 130, 45, 55, 32);
  const q = doc.getElementById('q');
  if (q) rect(q, 224, 100, 276, 30);
  if (o.textAnchor) {
    q.removeAttribute('placeholder');
    const label = doc.createElement('span');
    label.textContent = '请输入商品名称、序号或ID';
    q.parentElement.prepend(rect(label, 224, 109, 150, 15));
  }
  rect(doc.getElementById('search-box'), 200, 100, 300, 30);
  const anchor = doc.getElementById('dyc-xhs-locate');
  if (anchor) rect(anchor, 942, 18, 218, 30);

  doc.querySelectorAll('.goods-card-list .goods-card').forEach((c, i) => {
    rect(c, 0, 120 + i * 195, 1080, 195);
    c.querySelectorAll('[class*="goods-card__action-btn"]').forEach((b, j) => {
      rect(b, 1280 + j * 60, 150 + i * 195, 52, 28);
    });
  });
  /* 讲解区整体给几何；它内部的元素先统一铺一遍，再让 detailcard 覆盖（顺序要紧） */
  const detail = doc.querySelector('.living-detail-container');
  if (detail) {
    rect(detail, 0, 600, 600, 200);
    detail.querySelectorAll('*').forEach((n, i) => rect(n, 20 + i * 80, 620, 70, 24));
  }
  const detailCard = doc.getElementById('detailcard');
  if (detailCard) {
    rect(detailCard, 20, 660, 320, 140);
    detailCard.querySelectorAll('[class*="goods-card__action-btn"]').forEach((b, j) => {
      rect(b, 40 + j * 60, 700, 52, 28);
    });
  }

  /* 我们自己的控件没有显式几何 —— 给它一个，paint/visible 才判得动 */
  const baseRect = win.Element.prototype.getBoundingClientRect;
  win.Element.prototype.getBoundingClientRect = function () {
    if (this.id === 'dyc-xhs-loop') return { left: 1170, top: 18, right: 1300, bottom: 48, width: 130, height: 30, x: 1170, y: 18 };
    return baseRect.call(this);
  };

  return { dom, win, doc };
}

async function boot(o) {
  const env = makeDom(o);
  env.win.eval(LOCATE);
  env.win.eval(LOOP);
  await sleep(30);
  return env;
}

const api = (win) => win.__DYC_XHS_LOOP__;

/* 模拟页面世界探针发来的弹卡接口回执（src/live/xhs-card-popup-main.js 的 postMessage） */
/* 替身主世界探针：收到 reactClick 命令后就回一条结果（真实实现见 xhs-card-popup-main.js） */
const answerReact = (win, ok, why, delay) => {
  const onMsg = (ev) => {
    const m = ev.data;
    if (!m || m.source !== 'DYC_XHS_POPUP_CMD' || m.type !== 'reactClick') return;
    setTimeout(() => fireReceipt(win, { kind: 'reactResult', id: m.id, ok: ok, why: why }), delay || 50);
  };
  win.addEventListener('message', onMsg);
  return () => win.removeEventListener('message', onMsg);
};

const fireReceipt = (win, o) => win.dispatchEvent(new win.MessageEvent('message', {
  data: Object.assign({ source: 'DYC_XHS_POPUP', t: Date.now(), status: 200, ok: null, code: '', msg: '' }, o || {}),
  source: win
}));

/* ============================================================
 * A. 落点
 * ============================================================ */
async function testPlacement() {
  console.log('\nA. 落点');

  await check('A1 搜索框用文案模拟占位时，仍沿搜索框左缘并对齐分类行', async () => {
    const { win, doc } = await boot({ textAnchor: true, noAnchor: true });
    try {
      const box = doc.getElementById('dyc-xhs-loop');
      assert.ok(box,'文本占位搜索框未挂出循环控件');
      const search = doc.getElementById('search-box');
      assert.equal(box.parentElement.nextElementSibling, search, '定位容器应在搜索框所在行');
      assert.equal(win.getComputedStyle(box).position, 'absolute');
      assert.equal(parseFloat(box.style.top), 61, '循环讲解中心线应对齐添加分类，和搜索框的间距可变');
    } finally { win.close(); }
  });

  await check('A2 滚动不重新定位或隐藏循环讲解，也不关闭设置', async () => {
    const { win, doc } = await boot({ noAnchor: true });
    try {
      const box = doc.getElementById('dyc-xhs-loop');
      const search = doc.getElementById('search-box');
      box.querySelector('#dyc-xhs-loop-main').click();
      const oldStyle = box.style.cssText;
      rect(search, 180, 12, 300, 30);
      search.dispatchEvent(new win.Event('scroll'));
      await sleep(60);
      assert.equal(box.style.cssText, oldStyle);
      assert.equal(box.querySelector('#dyc-xhs-loop-main').getAttribute('aria-expanded'), 'true');
    } finally { win.close(); }
  });

  await check('A4 组合控件提供展开设置与启停，保留没有手动弹卡的要求', async () => {
    const { win, doc } = await boot({ lecturing: 'card' });
    const box = doc.getElementById('dyc-xhs-loop');
    assert.ok(box, '控件没挂上');
    assert.equal(doc.getElementById('dyc-xhs-loop-pop'), null, '手动【弹卡】按钮还在 —— 用户 2026-11-18 要求去掉');
    /* 面板里的档位/开关不算：只看控件的直接子按钮 */
    const direct = Array.from(box.children).filter((n) => n.tagName === 'BUTTON');
    assert.equal(direct.length, 2, '组合控件提供设置和启停');
    assert.ok(direct[1].classList.contains('power'));
    assert.equal(direct[0].id, 'dyc-xhs-loop-main');
    assert.match(direct[0].textContent, /循环讲解/);
    win.close();
  });

  await check('A3 被平台重渲染抹掉后，1 秒内补回原位', async () => {
    const { win, doc } = await boot({});
    const box = doc.getElementById('dyc-xhs-loop');
    box.parentNode.removeChild(box);
    await sleep(1200);
    const again = doc.getElementById('dyc-xhs-loop');
    assert.ok(again, '抹掉后没有补回');
    assert.equal(again, box, '应补回原控件及其状态');
    win.close();
  });

  await check('A6 分类行贴住商品列表时，控件底边被抬到列表之上（不压商品图）', async () => {
    const { win, doc } = await boot({ noAnchor: true });
    try {
      const box = doc.getElementById('dyc-xhs-loop');
      const list = doc.querySelector('.goods-card-list');
      assert.ok(box && list, '控件或商品列表没挂上');
      /* 真机形态：分类行中心 44，商品列表顶边 60 ⇒ 不设下界时控件底边会到 59+ */
      rect(doc.getElementById('add-category'), 130, 28, 55, 32);
      rect(list, 0, 60, 1080, 500);
      win.dispatchEvent(new win.Event('resize'));
      await sleep(40);
      const top = parseFloat(box.style.top);
      assert.ok(Number.isFinite(top), '落点没算出来：' + box.style.top);
      assert.ok(top + 15 <= 60 - 6 + 0.5,
        '控件压进了商品列表：底边=' + (top + 15) + '，列表顶=60');
      assert.ok(top > 0, '控件被抬出了可视区：' + top);
    } finally { win.close(); }
  });

  await check('A7 平台抽屉盖住控件时整枚让位，抽屉关掉后自己回来', async () => {
    const env = makeDom({ noAnchor: true });
    env.win.eval(read('src/content/overlay-guard.js'));
    env.win.eval(LOCATE);
    env.win.eval(LOOP);
    await sleep(30);
    const { win, doc } = env;
    try {
      const box = doc.getElementById('dyc-xhs-loop');
      assert.ok(box, '控件没挂上');
      /* 控件挪进 jsdom 视口内，才量得到交集 */
      box.getBoundingClientRect = () => ({ left: 10, top: 10, right: 140, bottom: 40, width: 130, height: 30, x: 10, y: 10 });
      const drawer = doc.createElement('div');
      drawer.className = 'd-drawer';
      drawer.style.position = 'fixed';
      drawer.style.zIndex = '120';
      doc.body.appendChild(drawer);
      rect(drawer, 0, 0, 300, 220);
      /* 浮层刚开：矩形缓存必须作废，否则会拿浮层出现前的旧矩形判让位
       * （真实链路里由各控件的 MutationObserver 调 invalidate，见 wx-window.js） */
      win.dycOverlayGuard.invalidate();
      await sleep(340);
      assert.equal(box.style.visibility, 'hidden', '抽屉打开时控件仍在浮着（不许压过抽屉）');
      drawer.remove();
      win.dycOverlayGuard.invalidate();
      await sleep(340);
      assert.notEqual(box.style.visibility, 'hidden', '抽屉关掉后控件没有自己回来');
    } finally { win.close(); }
  });
}

/* ============================================================
 * B. 在讲判定
 * ============================================================ */
async function testLectureDetect() {
  console.log('\nB. 在讲判定');

  await check('B1 没有「结束讲解」⇒ 不在讲', async () => {
    const { win } = await boot({ lecturing: null });
    assert.equal(api(win).inLecture(), false);
    win.close();
  });

  await check('B2 下方讲解区的「结束讲解」⇒ 在讲，且按商品名找回那张卡', async () => {
    const { win } = await boot({ lecturing: 'detail', cards: ['商品甲', '商品乙'] });
    assert.equal(api(win).inLecture(), true);
    const card = api(win).currentCard();
    assert.ok(card, '没定位到在讲的那张卡');
    assert.equal(card.getAttribute('data-i'), '0', '应命中标题与讲解区一致的第一张卡');
    win.close();
  });

  await check('B3 卡内直接出现「结束讲解」⇒ 在讲，且就是那张卡', async () => {
    const { win } = await boot({ lecturing: 'card', cards: ['商品甲', '商品乙'] });
    assert.equal(api(win).inLecture(), true);
    const card = api(win).currentCard();
    assert.ok(card);
    assert.equal(card.getAttribute('data-i'), '0');
    win.close();
  });


  await check('B5 按钮文案分态：「弹卡」归 pop、「讲解」归 start、「结束讲解」归 stop', async () => {
    const { win } = await boot({ lecturing: null });
    const k = api(win).kindOfText;
    assert.equal(k('弹卡'), 'pop');
    assert.equal(k('弹出讲解卡'), 'pop', '变体必须归 pop，不能掉进 start');
    assert.equal(k('讲解'), 'start');
    assert.equal(k('结束讲解'), 'stop');
    assert.equal(k('YIHOUSE 进口羊驼毛羊毛衫'), '', '长文本是商品名，不是按钮态');
    win.close();
  });

  await check('B4 讲解区里的"讲解卡"也带 .goods-card ⇒ 仍认列表里那张（真机 2026-11-18）', async () => {
    const { win, doc } = await boot({ lecturing: 'detailCard', cards: ['春季新款连衣裙', '夏季短袖'] });
    assert.equal(api(win).inLecture(), true);
    const card = api(win).currentCard();
    assert.ok(card, '没定位到在讲的卡');
    assert.equal(card.id, '', '认到了讲解区那张卡 —— 它只有「结束讲解」，永远找不到「讲解」');
    assert.equal(card.getAttribute('data-i'), '0');
    win.close();
  });
}

/* ============================================================
 * C. 15 秒硬闸
 * ============================================================ */
async function testCooldown() {
  console.log('\nC. 15 秒硬闸');

  await check('C1 从未弹过 ⇒ 不冷却', async () => {
    const { win } = await boot({ lecturing: 'detail' });
    assert.equal(api(win).coolLeft(), 0);
    win.close();
  });

  await check('C2 弹一次后立刻再弹 ⇒ 判冷却，且一个点击都不发', async () => {
    const { win } = await boot({ lecturing: 'detail' });
    const a = api(win);
    assert.equal(a.popOnce('手动'), 'pending');
    await sleep(300);              // 悬停前置 200ms 后才真正点击
    assert.equal(win.__clicks.pop, 1, '第一次应点一次「弹卡」');
    assert.equal(a.popOnce('手动'), 'cooling');
    assert.equal(win.__clicks.pop, 1, '冷却中又发了点击 —— 这正是会报错的写法');
    win.close();
  });

  await check('C3 14.9 秒仍不可弹（硬下限是 15 秒，不是"差不多"）', async () => {
    const { win } = await boot({ lecturing: 'detail' });
    const a = api(win);
    a._setPopAt(Date.now() - 14900);
    assert.ok(a.coolLeft() > 0, '14.9 秒就放行了');
    assert.equal(a.popOnce('手动'), 'cooling');
    assert.equal(win.__clicks.pop, 0);
    win.close();
  });

  await check('C4 满 15 秒后放行，点击落在「弹卡」上而不是「结束讲解」', async () => {
    const { win } = await boot({ lecturing: 'card' });
    const a = api(win);
    a._setPopAt(Date.now() - (a.POP_MIN_MS + 100));
    assert.equal(a.coolLeft(), 0);
    assert.equal(a.popOnce('手动'), 'pending');
    await sleep(300);
    assert.equal(win.__clicks.pop, 1, '必须点「弹卡」（真机 52×28 那枚）');
    assert.equal(win.__clicks.stop, 0, '点到了「结束讲解」—— 这会把用户的讲解结束掉');
    win.close();
  });

  await check('C5 播报是三段式：来源词 循环讲解', async () => {
    const { win } = await boot({ lecturing: 'detail' });
    api(win).popOnce('手动');
    await sleep(3300);            // 观察窗 3 秒，等它收尾
    const s = win.__status[win.__status.length - 1];
    assert.ok(s, '没播报');
    assert.equal(s.o.source, '循环讲解');
    assert.equal(s.t, 'success');
    assert.match(s.o.count, /第 1 次/);
    win.close();
  });

  await check('C6 讲解区也带 .goods-card 时，弹的是列表那张卡、绝不碰「结束讲解」', async () => {
    const { win } = await boot({ lecturing: 'detailCard', cards: ['春季新款连衣裙'] });
    assert.equal(api(win).popOnce('手动'), 'pending', '返回 no-btn = 又把讲解区那张卡当成目标了');
    await sleep(300);
    assert.equal(win.__clicks.pop, 1);
    assert.equal(win.__clicks.stop, 0, '点到了讲解区的「结束讲解」');
    win.close();
  });


  await check('C7 平台冷却文案一律不点击，即使本地没有冷却记录', async () => {
    for (const text of ['弹卡中', '弹卡（12秒）', '弹卡(8s)']) {
      const { win } = await boot({ lecturing: 'card', popText: text });
      try { api(win).popOnce('自动'); await sleep(300); assert.equal(win.__clicks.pop, 0, text); }
      finally { win.close(); }
    }
  });

  await check('C8 换品重新计时，保留平台冷却，不立即弹新品', async () => {
    const { win, doc } = await boot({ lecturing: 'card', store: { dybXhsLoopAuto: true } });
    try {
      const a = api(win);
      a._tick(); a._due(); a._tick();
      await sleep(3300);
      assert.equal(a._state().rounds, 1);
      const old = a._state().lastPopAt;
      doc.querySelector('.--color-text-title').textContent = '夏季新款真丝衬衫';
      a._tick();
      assert.equal(a._state().lastPopAt, old);
      assert.equal(a._state().rounds, 1);
      assert.ok(a._state().nextAt > Date.now() + 26000);
    } finally { win.close(); }
  });

  /* ★ 2026-12-03 真机：14:18:05 那条「平台未确认弹卡」——点完之后卡里既没有
   *   冷却文案也没判置灰，1.4 秒一到就收尾。下面三条把「晚到」「只置灰」
   *   「真没反馈」三种形态分别钉住，防止下次又把成功的弹卡判成失败。 */

  await check('C9 冷却文案晚 2 秒才渲染 ⇒ 仍在观察窗内算成功', async () => {
    const { win } = await boot({ lecturing: 'card', popDelay: 2000 });
    try {
      const a = api(win);
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(3300);
      assert.equal(a._state().rounds, 1, '冷却标注晚到就判失败 —— 正是每轮都报「未确认」的写法');
      assert.equal(a._state().busy, false, '收尾没清 busy');
    } finally { win.close(); }
  });

  await check('C10 平台只把「弹卡」置灰、文案不变 ⇒ 仍算成功', async () => {
    const { win, doc } = await boot({ lecturing: 'card', popDisabled: true });
    try {
      const a = api(win);
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(3300);
      assert.equal(a._state().rounds, 1, '置灰也是平台冷却，认文案不认置灰就漏这一种');
      assert.equal(doc.querySelector('[data-role="pop"]').textContent, '弹卡', '真实文案不该被测试改动');
    } finally { win.close(); }
  });

  await check('C11 一点反馈都没有 ⇒ 不计成功，且现场必须落进诊断', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true });
    try {
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(3300);
      assert.equal(a._state().rounds, 0);
      const hit = win.__notes.filter(n => /未确认弹卡/.test(n.detail + n.result)).pop();
      assert.ok(hit, '失败了却连一条带原因的诊断都没有: ' + JSON.stringify(win.__notes));
      /* 结果段只有 80 字：结论（api/讲解存续）必须在 r，明细（按钮尺寸）在消息盒子 */
      assert.match(hit.result, /api:探针未应答/, '探针没握手时必须直说，不能和"探针在场但没收到回执"混为一谈');
      /* 2026-12-03 起失败轮省略 toast 段（预算让给归因），明细走消息盒子 full */
      assert.match(hit.result, /react:直提:通道未就绪/, '直提退路的归因必须进现场');
      assert.match(hit.result, /仍讲/, '结果段要说明讲解断没断');
      const s = win.__status[win.__status.length - 1];
      assert.match(s.o.full, /弹卡\(52×28\)/, '卡内按钮明细应进消息盒子，不能挤占结果段的 80 字');
    } finally { win.close(); }
  });

  await check('C12 平台只回一条提示条、按钮不变 ⇒ 原文必须进现场（判据这轮不改）', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true, toastAfter: 600, toastText: '商品卡已推送' });
    try {
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(3300);
      assert.equal(a._state().rounds, 0, '这一轮不改判据：只回提示条仍不计成功，等现场说话');
      const hit = win.__notes.filter(n => /未确认弹卡/.test(n.detail + n.result)).pop();
      assert.ok(hit, '没有失败诊断');
      /* toast 原文 2026-12-03 起走消息盒子 full（r 段预算让给直提归因） */
      const s = win.__status[win.__status.length - 1];
      assert.match(s.o.full, /商品卡已推送/, '平台给的提示条原文没被记下来，等于又少一维线索');
    } finally { win.close(); }
  });

  /* ★ 2026-12-03 定因：平台对弹卡不给界面回显，靠 DOM 永远判不出成功。
   *   真机取证到 POST /live_goods/card/popup，回执才是权威凭据。下面两条钉住新判据。 */

  await check('C13 接口回执 success ⇒ 界面毫无变化也必须计成功', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true });
    try {
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      assert.equal(a.popOnce('自动'), 'pending');
      fireReceipt(win, { status: 200, ok: true, code: '0' });
      await sleep(3300);
      assert.equal(a._state().rounds, 1, '接口说成功，界面不变就不算成功 —— 这正是三轮误判的根');
      const s = win.__status[win.__status.length - 1];
      assert.equal(s.t, 'success');
      assert.match(s.o.full, /接口回执成功/, '成功文案要说清凭据来自接口，别让人以为界面变灰了');
    } finally { win.close(); }
  });

  await check('C14 接口回执 success=false ⇒ 不计数，且平台原话进现场', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true });
    try {
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      assert.equal(a.popOnce('自动'), 'pending');
      fireReceipt(win, { status: 200, ok: false, code: '40001', msg: '弹卡过于频繁' });
      await sleep(3300);
      assert.equal(a._state().rounds, 0, '平台明说失败却计成功 —— 比不计数更糟');
      const hit = win.__notes.filter(n => /平台拒绝弹卡/.test(n.result)).pop();
      assert.ok(hit, '拒绝原因没进诊断');
      assert.match(hit.result, /api:200\/fail\(40001\)/,
        '结果段只有 80 字，回执必须排在最前，否则被截掉（2026-12-03 就吃过这个亏）');
      const s = win.__status[win.__status.length - 1];
      assert.match(s.o.full, /弹卡过于频繁/, '平台原话没留下，用户只能看到"失败"两个字');
    } finally { win.close(); }
  });

  await check('C16 悬停唤出浮层后，必须点新渲染的按钮而不是悬停前那颗', async () => {
    const { win } = await boot({ lecturing: 'card', swapOnHover: true });
    try {
      const a = api(win);
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(400);
      assert.equal(win.__swapped, 1, '悬停没触发平台换节点 —— 这个用例就白设了');
      assert.equal(win.__clicks.pop, 1,
        '点在了悬停前的旧节点：平台没挂 handler，请求根本不会发出（2026-12-03 真机就是这个）');
    } finally { win.close(); }
  });

  await check('C19 主世界自己按「结束讲解 + 弹卡」定位，key 对不上也要找得到', async () => {
    for (const mode of ['card', 'detailCard']) {
      const { win } = await boot({ lecturing: mode });
      try {
        win.eval(MAIN_NET);
        /* 故意传一个永远匹配不上 href 的 key —— r6 真机就是败在这 */
        const pick = win.__dycXhsPopupPick('data-goods-id-不存在的key');
        assert.ok(pick && pick.btn, mode + '：key 对不上就找不到卡，等于整轮空转');
        assert.equal(pick.btn.getAttribute('data-role'), 'pop', mode + '：找错按钮了');
      } finally { win.close(); }
    }
  });

  await check('C22 事件委托在行上 ⇒ 以按钮为 target 调用，且不补合成点击', async () => {
    const { win, doc } = await boot({ lecturing: 'card' });
    try {
      win.eval(MAIN_NET);
      const btn = doc.querySelector('[data-role="pop"]');
      const row = btn.parentElement;
      let seen = null;
      row._vei = { click: function (e) { seen = e; } };
      const a = api(win);
      fireReceipt(win, { kind: 'ready' });
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(800);
      if (!seen) {
        console.log('DEBUG C22:', JSON.stringify({
          ready: win.__DYC_XHS_LOOP__._state(),
          reactField: (win.__notes || []).length,
          directAvail: typeof win.__DYC_XHS_CARD_DIRECT__,
          pick: !!win.__dycXhsPopupPick
        }));
        console.log('DEBUG C22 state react:', (win.__DYC_XHS_LOOP__._state(), 'n/a'));
      }
      assert.ok(seen, '委托层 handler 没被调用 —— 按钮 0 键时事件就在上层');
      assert.equal(seen.target, btn, 'target 不是按钮 ⇒ 平台会认错商品');
      assert.equal(win.__clicks.pop, 0, '接管成功后不该再补合成点击');
    } finally { win.close(); }
  });

  await check('C23 全链都没有处理器 ⇒ 指纹必须覆盖祖先层', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true });
    try {
      win.eval(MAIN_NET);
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      fireReceipt(win, { kind: 'ready' });
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(3600);
      const hit = win.__notes.filter(n => /未确认弹卡/.test(n.result)).pop();
      assert.ok(hit, '没有失败诊断');
      assert.match(hit.result, /fp:btn:/, '指纹只看按钮自己，等于没看委托层');
      assert.match(hit.result, /up1:/, '指纹没往上走一层');
    } finally { win.close(); }
  });

  await check('C20 Vue3 形态（_vei invoker）也能接管成功', async () => {
    const { win, doc } = await boot({ lecturing: 'card' });
    try {
      win.eval(MAIN_NET);
      let called = 0;
      const btn = doc.querySelector('[data-role="pop"]');
      const invoker = function () { called += 1; };
      invoker.value = () => { called += 1; };
      btn._vei = { click: invoker };
      const a = api(win);
      fireReceipt(win, { kind: 'ready' });
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(800);
      assert.equal(called, 1, 'Vue3 的 _vei invoker 没被调用 —— 这页是 Vue 而不是 React');
      assert.equal(win.__clicks.pop, 0, '接管成功后不该再补合成点击');
    } finally { win.close(); }
  });

  await check('C21 三层都没有处理器 ⇒ 现场必须给出机制指纹', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true });
    try {
      win.eval(MAIN_NET);
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      fireReceipt(win, { kind: 'ready' });
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(3600);
      const hit = win.__notes.filter(n => /未确认弹卡/.test(n.result)).pop();
      assert.ok(hit, '没有失败诊断');
      assert.match(hit.result, /react:失败:无处理器/, '接管失败原因没留下');
      assert.match(hit.result, /fp:/, '没有机制指纹 —— 下次还得猜是 React 还是 Vue');
    } finally { win.close(); }
  });

  await check('C24 探针学到的请求参数要存进 sessionStorage，且轨迹记一条', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true });
    try {
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      fireReceipt(win, {
        kind: 'learn',
        req: { os: '2', room_id: 'R123', contract_id: 'C456' }
      });
      await sleep(50);
      const saved = win.sessionStorage.getItem('dycXhsPopupParams');
      assert.ok(saved, '学到的参数没存下来 —— 直提接口没有料');
      const j = JSON.parse(saved);
      assert.equal(j.os, '2'); assert.equal(j.room_id, 'R123'); assert.equal(j.contract_id, 'C456');
      const hit = win.__notes.filter(n => /弹卡参数已学到/.test(n.detail)).pop();
      assert.ok(hit, '学到参数这件事得让用户知道');
      assert.match(hit.result, /os=2/, '学到了什么要写清楚');
    } finally { win.close(); }
  });

  /* 直提替身：search 返回当前商品的合约ID，popup 按配置回成功/拒绝 */
  const stubProbe = (win, o) => {
    win.__DYC_STOCK_PROBE__ = {
      apiParams: async () => ({ room_id: 'R9', scene_id: '6' }),
      sendRequest: async (url, opt) => {
        if (/cps_goods\/search/.test(url)) return { status: 200, text: JSON.stringify({
          data: { items: [{ goods_id: { new_item_id: 'K1', contract_id: 'CT9' },
                            goods_view_info: { title: '商品甲' } }] }
        }) };
        if (/card\/popup/.test(url)) return { status: 200, text: JSON.stringify({
          success: o.popOk === false ? false : true,
          msg: o.popOk === false ? '' : 'ok',
          data: { result: o.popOk === false
            ? { success: false, code: 40001, message: '弹卡过于频繁' }
            : { success: true, code: 0 } }
        }) };
        return { status: 404, text: '' };
      }
    };
  };

  await check('C25 直提：参数齐全时复刻请求，成功计一轮且零合成点击', async () => {
    const { win } = await boot({ lecturing: 'card' });
    try {
      win.eval(MAIN_NET); win.eval(DIRECT_SRC);
      stubProbe(win, {});
      fireReceipt(win, { kind: 'ready' });
      win.sessionStorage.setItem('dycXhsPopupParams',
        JSON.stringify({ os: '3', room_id: 'R9', contract_id: 'CT9', t: Date.now() }));
      const a = api(win);
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(400);
      assert.equal(win.__clicks.pop, 0, '直提成功还去点按钮，可能弹两张卡');
      await sleep(3600);
      assert.equal(a._state().rounds, 1);
      const s = win.__status[win.__status.length - 1];
      assert.match(s.o.full, /接口回执成功/);
    } finally { win.close(); }
  });

  await check('C26 直提被平台拒绝 ⇒ 不计成功，原话进消息盒子', async () => {
    const { win } = await boot({ lecturing: 'card' });
    try {
      win.eval(MAIN_NET); win.eval(DIRECT_SRC);
      stubProbe(win, { popOk: false });
      fireReceipt(win, { kind: 'ready' });
      win.sessionStorage.setItem('dycXhsPopupParams',
        JSON.stringify({ os: '3', room_id: 'R9', contract_id: 'CT9', t: Date.now() }));
      const a = api(win);
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(4200);
      assert.equal(a._state().rounds, 0, '平台拒绝却计成功，比不计数更糟');
      const s = win.__status[win.__status.length - 1];
      assert.match(s.o.full, /弹卡过于频繁/, '平台原话没进消息盒子');
    } finally { win.close(); }
  });

  await check('C27 没学过参数 ⇒ 静默退回点击路径，不发直提', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true });
    try {
      win.eval(MAIN_NET); win.eval(DIRECT_SRC);
      fireReceipt(win, { kind: 'ready' });
      const a = api(win);
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(700);
      assert.equal(win.__clicks.pop, 1, '没学过参数就该走老点击路径');
    } finally { win.close(); }
  });

  await check('C28 search 搜不到商品 ⇒ 退回点击且现场写明 items 数', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true });
    try {
      win.eval(MAIN_NET); win.eval(DIRECT_SRC);
      win.__DYC_STOCK_PROBE__ = {
        apiParams: async () => ({}),
        sendRequest: async () => ({ status: 200, text: JSON.stringify({ data: { items: [] } }) })
      };
      fireReceipt(win, { kind: 'ready' });
      win.sessionStorage.setItem('dycXhsPopupParams',
        JSON.stringify({ os: '3', room_id: 'R9', contract_id: 'CT9', t: Date.now() }));
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(900);
      assert.equal(win.__clicks.pop, 1, '搜不到就该退回点击，不能整轮空转');
      await sleep(3600);
      const hit = win.__notes.filter(n => /未确认弹卡/.test(n.result)).pop();
      assert.ok(hit && /search无此商品\(items=0,id:无\)/.test(hit.result),
        '直提内部缺了什么必须写明，不能再来一次「条件不足」');
    } finally { win.close(); }
  });

  await check('C29 search 返回非 JSON ⇒ 现场带响应长度与前缀，并标注 key 形态', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true });
    try {
      win.eval(MAIN_NET); win.eval(DIRECT_SRC);
      win.__DYC_STOCK_PROBE__ = {
        apiParams: async () => ({ room_id: 'R9' }),
        sendRequest: async () => ({ status: 200, text: '<!DOCTYPE html><html>风控页</html>' })
      };
      fireReceipt(win, { kind: 'ready' });
      win.sessionStorage.setItem('dycXhsPopupParams',
        JSON.stringify({ os: '3', room_id: 'R9', contract_id: 'CT9', t: Date.now() }));
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(900);
      assert.equal(win.__clicks.pop, 1, '非 JSON 就退回点击');
      await sleep(3600);
      const hit = win.__notes.filter(n => /未确认弹卡/.test(n.result)).pop();
      assert.ok(hit, '没有失败诊断');
      assert.match(hit.result, /search非JSON:len=31,前:<!DOCTYPE/,
        '响应长度没带回来: ' + JSON.stringify(hit));
      assert.match(hit.result, /前:<!DOCTYPE html>/, '响应前缀没带回来');
      assert.match(hit.result, /key:文本3字/, 'key 是 ID 还是标题必须写明 —— 它决定 search 的 query 对不对');
    } finally { win.close(); }
  });

  await check('C30 readId 拿到精确 ID ⇒ search 必须按 ID 查（标题搜会撞截断）', async () => {
    const { win } = await boot({ lecturing: 'card' });
    try {
      win.eval(MAIN_NET); win.eval(DIRECT_SRC);
      let searchedUrl = '', popupBody = null;
      win.__DYC_XHS_READ_ID__ = () => ({ id: 'a1b2c3d4e5f6a7b8c9d0e1f2', from: 'hex' });
      win.__DYC_STOCK_PROBE__ = {
        apiParams: async () => ({ room_id: 'OLD-ROOM' }),
        sendRequest: async (url, opt) => {
          if (/cps_goods\/search/.test(url)) {
            searchedUrl = url;
            return { status: 200, text: JSON.stringify({ data: { items: [
              { goods_id: { new_item_id: 'a1b2c3d4e5f6a7b8c9d0e1f2', contract_id: 'CT9' } }
            ] } }) };
          }
          if (/card\/popup/.test(url)) {
            popupBody = JSON.parse(opt.body);
            return { status: 200, text: JSON.stringify({
              success: true, data: { result: { success: true, code: 0 } } }) };
          }
          return { status: 404, text: '' };
        }
      };
      fireReceipt(win, { kind: 'ready' });
      win.sessionStorage.setItem('dycXhsPopupParams',
        JSON.stringify({ os: '3', room_id: 'R9', contract_id: 'CT9', t: Date.now() }));
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(4100);
      if (!popupBody) {
        console.log('DEBUG state:', JSON.stringify(a._state()));
        console.log('DEBUG notes:', JSON.stringify(win.__notes));
        console.log('DEBUG searchedUrl:', searchedUrl);
      }
      assert.match(searchedUrl, /query=a1b2c3d4e5f6a7b8c9d0e1f2/, 'search 没按精确 ID 查');
      assert.match(searchedUrl, /room_id=R9/, 'search 的场次必须是学习值（apiParams 可能是备播池）');
      if (!popupBody) {
        console.log('DEBUG notes:', JSON.stringify(win.__notes));
        console.log('DEBUG searchedUrl:', searchedUrl);
      }
      assert.equal(popupBody && popupBody.room_id, 'R9', 'popup 的 room_id 用错场次：回执 success 但观众端不会弹卡');
      assert.equal(popupBody.contract_id, 'CT9');
      assert.equal(popupBody.operate_source, 3);
      assert.equal(a._state().rounds, 1);
    } finally { win.close(); }
  });

  await check('C31 没学过参数 ⇒ 直提照发（os 缺省 3，room 用页面本场请求的）', async () => {
    /* 2026-12-05 真机：弹卡按钮已变成无处理器的 div，点击这条路是死的；
     * 而直提原来被「必须先学过参数」闸死 —— 用户没手动点过弹卡，
     * 直提永远不跑，循环每 17 秒空转一次。学习值从前提降级为锦上添花。 */
    const { win } = await boot({ lecturing: 'card' });
    try {
      win.eval(MAIN_NET); win.eval(DIRECT_SRC);
      let popupBody = null;
      win.__DYC_STOCK_PROBE__ = {
        apiParams: async () => ({ room_id: 'R9', scene_id: '6' }),
        sendRequest: async (url, opt) => {
          if (/cps_goods\/search/.test(url)) return { status: 200, text: JSON.stringify({
            data: { items: [{ goods_id: { new_item_id: 'K1', contract_id: 'CT9' },
                              goods_view_info: { title: '商品甲' } }] }
          }) };
          if (/card\/popup/.test(url)) {
            popupBody = JSON.parse(opt.body);
            return { status: 200, text: JSON.stringify({
              success: true, data: { result: { success: true, code: 0 } } }) };
          }
          return { status: 404, text: '' };
        }
      };
      fireReceipt(win, { kind: 'ready' });
      /* 刻意不写 dycXhsPopupParams —— 学习值不再是直提的前提 */
      const a = api(win);
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(4200);
      assert.ok(popupBody, '没学过参数就不发直提 —— 弹卡按钮已经死了，这条路必须自己走通');
      assert.equal(popupBody.operate_source, 3, 'os 学不到就用缺省 3（2026-12-03 真机学习值）');
      assert.equal(popupBody.room_id, 'R9', 'room_id 用页面本场请求里的场次');
      assert.equal(win.__clicks.pop, 0, '直提成功不该再点按钮');
      assert.equal(a._state().rounds, 1);
    } finally { win.close(); }
  });

  check('C32 旧口径红线：不再引导「手动点一次弹卡」学参数', () => {
    assert.ok(!/手动点一次「弹卡」/.test(read('src/live/xhs-auto-loop.js')),
      '直提已不强求学习值，提示语必须跟上 —— 别把用户支去点一个死按钮');
  });

  await check('C33 跨会话的学习值 ⇒ 场次号作废，room 改用页面本场请求的', async () => {
    /* 用户 2026-12-05 问对的坑：room_id 每场直播都变，学习值存 sessionStorage
     *（标签页不关就能活到第二天），昨天的场次号会压过今天直播 —— 新场次
     * 第一发直提就打错房间。⇒ room_id 只认本页装载之后学的；os 不随场次变。 */
    const { win } = await boot({ lecturing: 'card' });
    try {
      win.eval(MAIN_NET); win.eval(DIRECT_SRC);
      let popupBody = null;
      win.__DYC_STOCK_PROBE__ = {
        apiParams: async () => ({ room_id: 'R-TODAY', scene_id: '6' }),
        sendRequest: async (url, opt) => {
          if (/cps_goods\/search/.test(url)) return { status: 200, text: JSON.stringify({
            data: { items: [{ goods_id: { new_item_id: 'K1', contract_id: 'CT9' },
                              goods_view_info: { title: '商品甲' } }] }
          }) };
          if (/card\/popup/.test(url)) {
            popupBody = JSON.parse(opt.body);
            return { status: 200, text: JSON.stringify({
              success: true, data: { result: { success: true, code: 0 } } }) };
          }
          return { status: 404, text: '' };
        }
      };
      fireReceipt(win, { kind: 'ready' });
      /* 昨天学的（t 早于本页装载）—— 场次号作废，os 保留 */
      win.sessionStorage.setItem('dycXhsPopupParams',
        JSON.stringify({ os: '2', room_id: 'R-YESTERDAY', contract_id: 'CT9',
          t: Date.now() - 86400000 }));
      const a = api(win);
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(4200);
      assert.ok(popupBody, '跨会话学习值不该把直提整个堵死');
      assert.equal(popupBody.room_id, 'R-TODAY', '昨天的场次号压过今天直播 —— 新场次必失败');
      assert.equal(popupBody.operate_source, 2, 'os 不随场次变，跨会话仍可用');
      assert.equal(a._state().rounds, 1);
    } finally { win.close(); }
  });

  await check('C34 直提被频控拒绝 ⇒ 下一发推迟，不在同一窗口里再撞', async () => {
    /* 真机 2026-12-05：15 秒一弹，第三发 14 秒时被拒「操作频繁，请稍后再试」。
     * 直提绕过了按钮，看不到平台冷却文案，频控窗只能从回执原话学；
     * syncPlatformCooldown 每拍会把 platformWaitUntil 清零，所以必须独立变量。 */
    const clock = { now: Date.now() };
    const { win } = await boot({ lecturing: 'card', clock,
      store: { dybXhsLoopAuto: true, dybXhsLoopTier: 15 } });
    try {
      win.eval(MAIN_NET); win.eval(DIRECT_SRC);
      let popCalls = 0;
      win.Math.random = () => 0;                     // 间隔钉在 15 秒整，别让随机数搅局
      win.__DYC_STOCK_PROBE__ = {
        apiParams: async () => ({ room_id: 'R9', scene_id: '6' }),
        sendRequest: async (url) => {
          if (/cps_goods\/search/.test(url)) return { status: 200, text: JSON.stringify({
            data: { items: [{ goods_id: { new_item_id: 'K1', contract_id: 'CT9' },
                              goods_view_info: { title: '商品甲' } }] }
          }) };
          if (/card\/popup/.test(url)) {
            popCalls += 1;
            return { status: 200, text: JSON.stringify({ success: false,
              data: { result: { success: false, code: 40029,
                message: '操作频繁，请稍后再试' } } }) };
          }
          return { status: 404, text: '' };
        }
      };
      fireReceipt(win, { kind: 'ready' });
      win.sessionStorage.setItem('dycXhsPopupParams',
        JSON.stringify({ os: '3', room_id: 'R9', contract_id: 'CT9', t: Date.now() }));
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      a.popOnce('自动');
      await sleep(300);
      console.log('DEBUG pop 后 nextAt-pop:', a._state().nextAt - clock.now);
      clock.now += 3600; a._checkPending();          // 观察窗走完：平台明说频繁
      assert.equal(a._state().failures, 1, '拒绝要如实计失败');
      assert.ok(a._state().rateLeft > 15000, '频控退避没生效: ' + a._state().rateLeft);
      /* 先让循环跑一拍：syncLectureKey 的首拍会把 nextAt 重新落位，别让它搅局 */
      a._tick();
      clock.now += 16000;                            // 15 秒硬冷却已过，频控窗还剩 ~4 秒
      a._tick();
      assert.equal(popCalls, 1, '频控窗内又发了一发 —— 「操作频繁」就是这么循环出来的');
      clock.now += 6000;                             // 频控窗过了
      a._tick();
      await sleep(300);
      assert.equal(popCalls, 2, '频控窗过了就该恢复直提，不能一拒永逸');
    } finally { win.close(); }
  });

  await check('C17 接管成功 ⇒ 绝不再补合成点击（否则会弹两次）', async () => {
    const { win } = await boot({ lecturing: 'card' });
    try {
      const a = api(win);
      fireReceipt(win, { kind: 'ready' });
      answerReact(win, true, 'onClick');
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(600);
      assert.equal(win.__clicks.pop, 0, '接管成功后仍派发合成点击 —— 平台可能弹两张卡');
      fireReceipt(win, { status: 200, ok: true, code: '0' });
      await sleep(2600);
      assert.equal(a._state().rounds, 1);
    } finally { win.close(); }
  });

  await check('C18 接管失败 ⇒ 退回合成点击，且失败原因进现场', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true });
    try {
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      fireReceipt(win, { kind: 'ready' });
      answerReact(win, false, '没有 React props');
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(700);
      assert.equal(win.__clicks.pop, 1, '接管不了就什么都不做 —— 等于整轮空转');
      await sleep(2700);
      const hit = win.__notes.filter(n => /未确认弹卡/.test(n.result)).pop();
      assert.ok(hit, '没有失败诊断');
      assert.match(hit.result, /react:失败:没有 React props/, '接管失败的原因必须留下，否则又要猜一轮');
    } finally { win.close(); }
  });

  await check('C15 探针在场但没收到回执 ⇒ 现场必须能和"探针未应答"分开', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true });
    try {
      const a = api(win);
      win.__notes = [];
      win.__dycDiag = { note: (src, detail, result) => win.__notes.push({ src, detail, result }) };
      fireReceipt(win, { kind: 'ready' });          // 只是握手，没有回执
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(3300);
      const hit = win.__notes.filter(n => /未确认弹卡/.test(n.result)).pop();
      assert.ok(hit, '没有失败诊断');
      assert.match(hit.result, /api:未收到回执\(探针在场\)/,
        '探针在场却没回执，说明 hook 没命中这条请求 —— 和"探针没装上"是两种修法');
    } finally { win.close(); }
  });

}

/* ============================================================
 * C2. 倒计时口径（2026-12-05 用户：低于 15 秒 / 初次 20 秒 / 时间不准）
 *
 * 三条硬口径：
 *   ① 胶囊数字 = 用户设定，锚点在**确认返回那一刻**：确认中显示「确认中」不倒数，
 *      确认一落地就从完整设定值数到 0（点击后的 3~3.6 秒验证窗不许吃掉间隔）；
 *   ② 平台按钮自带的（N秒）读数不许冒充间隔倒计时，只作闸门（显示「等平台」）；
 *   ③ 平台文案是相对秒数，只减不增 —— 不刷新不许把这一发无限推后，
 *      回刷（15→8→14）也不许把倒计时往上抬。
 * ============================================================ */
async function testCountdown() {
  console.log('\nC2. 倒计时口径');

  const secs = (t) => {
    const m = String(t).match(/^(\d+):(\d+)$/);
    return m ? Number(m[1]) * 60 + Number(m[2]) : null;
  };

  await check('N1 确认返回后才开始下一轮：确认中不倒数，确认落地从设定值重新起算', async () => {
    const clock = { now: Date.now() };
    const { win, doc } = await boot({ lecturing: 'card', clock,
      store: { dybXhsLoopAuto: true, dybXhsLoopTier: 15 } });
    try {
      const a = api(win); win.Math.random = () => 0;          // 15 + 1 = 16 秒整
      a._tick();                                              // 首拍先把讲解目标落位，免得随后被「重新计时」搅局
      assert.equal(a.popOnce('自动'), 'pending');
      await sleep(300);                                       // 悬停 200ms 后点击
      assert.equal(win.__clicks.pop, 1);
      const el = doc.querySelector('.clock');
      assert.equal(el.textContent, '确认中', '确认没返回就开始倒数 ⇒ 间隔被验证窗吃掉');
      clock.now += 3000; a._checkPending();                   // 确认返回
      assert.equal(a._state().busy, false);
      assert.equal(el.textContent, '0:16', '确认落地后没从完整设定值重新起算');
      for (let i = 1; i <= 4; i++) {
        clock.now += 1000; a._tick();
        assert.equal(el.textContent, '0:' + (16 - i), '第 ' + i + ' 秒读数不对');
      }
    } finally { win.close(); }
  });

  await check('N2 平台自带（20秒）冷却不冒充倒计时：0:16 数到 0 后显示「等平台」，冷却结束才弹', async () => {
    const clock = { now: Date.now() };
    const { win, doc } = await boot({ lecturing: 'card', clock, popText: '弹卡（20秒）',
      store: { dybXhsLoopAuto: true, dybXhsLoopTier: 15 } });
    try {
      const a = api(win); win.Math.random = () => 0;          // 设定 15 + 1 = 16 秒
      const el = doc.querySelector('.clock');
      a._tick();
      assert.equal(el.textContent, '0:16', '第一眼就是平台的 20 秒 —— 它不该冒充用户的间隔');
      for (let i = 1; i <= 15; i++) {
        clock.now += 1000; a._checkPending(); a._tick();
        assert.equal(el.textContent, '0:' + String(16 - i).padStart(2, '0'),
          '第 ' + i + ' 秒胶囊成了「' + el.textContent + '」');
        assert.equal(win.__clicks.pop, 0, '平台冷却中点了');
      }
      for (let i = 16; i <= 19; i++) {
        clock.now += 1000; a._checkPending(); a._tick();
        assert.equal(el.textContent, '等平台', '平台冷却还剩 ' + (20 - i) + ' 秒，胶囊该说「等平台」');
        assert.equal(win.__clicks.pop, 0);
      }
      assert.match(doc.querySelector('#dyc-xhs-loop-main').title, /平台冷却还剩/,
        '胶囊悬停文案没说清为什么在等');
      doc.querySelector('[data-role="pop"]').textContent = '弹卡';   // 平台冷却结束
      clock.now += 1000; a._tick(); await sleep(300);
      assert.equal(win.__clicks.pop, 1, '平台冷却结束后没有接着弹');
    } finally { win.close(); }
  });

  await check('N3 平台文案停住不刷新 ⇒ 冷却只减不增，不会被每拍重锚成"一直还有 15 秒"', async () => {
    const clock = { now: Date.now() };
    const { win, doc } = await boot({ lecturing: 'card', clock,
      store: { dybXhsLoopAuto: true, dybXhsLoopTier: 15 } });
    try {
      const a = api(win); win.Math.random = () => 0;
      assert.equal(a.popOnce('自动'), 'pending');     // 先真弹一次
      await sleep(300);
      assert.equal(win.__clicks.pop, 1);
      const btn = doc.querySelector('[data-role="pop"]');
      btn.textContent = '弹卡（15秒）';              // 平台改写后不再刷新（陈旧文案）
      let anchor = 0, at = 0;
      for (let i = 1; i <= 8; i++) {
        clock.now += 1000; a._checkPending(); a._tick();
        const left = a._state().platformLeft;
        if (!anchor) {
          if (left > 0) { anchor = left; at = i; assert.ok(left > 14000 && left <= 15000, '首个读数没锚上：' + left); }
          continue;                                   // 确认中（busy）不采平台读数
        }
        assert.ok(left <= anchor - (i - at) * 1000 + 1,
          '第 ' + i + ' 秒冷却被重新锚回了 ' + left + 'ms（文案停住 ⇒ 每拍 now+15 秒，循环冻死）');
      }
      assert.ok(anchor, '整个观察窗都没读到平台冷却读数');
    } finally { win.close(); }
  });

  await check('N4 平台文案回刷（15→8→14）不许把倒计时或冷却抬高', async () => {
    const clock = { now: Date.now() };
    const { win, doc } = await boot({ lecturing: 'card', clock,
      store: { dybXhsLoopAuto: true, dybXhsLoopTier: 15 } });
    try {
      const a = api(win); win.Math.random = () => 0;
      a._tick(); await sleep(300);
      const el = doc.querySelector('.clock');
      const btn = doc.querySelector('[data-role="pop"]');
      btn.textContent = '弹卡（15秒）';
      let prev = secs(el.textContent);
      for (let i = 1; i <= 12; i++) {
        clock.now += 1000;
        if (i === 5) btn.textContent = '弹卡（8秒）';
        if (i === 9) btn.textContent = '弹卡（14秒）';   // 平台重渲染把读数刷回去
        a._checkPending(); a._tick();
        const cur = secs(el.textContent);
        if (cur !== null && prev !== null) {
          assert.ok(cur <= prev, '第 ' + i + ' 秒胶囊往上跳了：' + prev + ' → ' + cur);
        }
        if (cur !== null) prev = cur;
      }
      assert.equal(prev, secs('0:04'), '12 拍后倒计时没按设定值走到 0:04');
      assert.ok(a._state().platformLeft <= 4001,
        '14 秒那条回刷把冷却抬到 ' + a._state().platformLeft + 'ms（应保留更早的 8 秒锚点）');
    } finally { win.close(); }
  });
}

/* ============================================================
 * D. 不在讲时不动作
 * ============================================================ */
async function testNoLecture() {
  console.log('\nD. 不在讲时不动作');

  await check('D1 没有商品在讲 ⇒ 返回 no-live，零点击', async () => {
    const { win } = await boot({ lecturing: null });
    assert.equal(api(win).popOnce('手动'), 'no-live');
    assert.equal(win.__clicks.pop, 0);
    assert.equal(win.__clicks.stop, 0);
    win.close();
  });

  await check('D2 在讲但列表里一枚「弹卡」都没有 ⇒ 不瞎点', async () => {
    /* 讲解区有「结束讲解」，可列表里所有卡都还是「讲解」形态
     * （平台还没把在讲那张卡渲染出来）。这时**不能**随手点一枚「讲解」——
     * 那等于替用户开讲别的商品。 */
    const { win } = await boot({
      lecturing: 'detail', listIdle: true,
      cards: ['完全不同的商品名'], detailName: '另一个品'
    });
    const r = api(win).popOnce('手动');
    assert.equal(r, 'no-btn', '没有弹卡按钮时不该下手，实际返回 ' + r);
    assert.equal(win.__clicks.pop, 0);
    assert.equal(win.__clicks.start, 0, '点到了别的卡的「讲解」—— 会替用户开讲另一个品');
    win.close();
  });

  await check('D3 认不出讲解商品时，绝不按全页弹卡按钮猜', async () => {
    const { win } = await boot({ lecturing: 'detail', cards: ['春季新款连衣裙'], detailName: '完全不同的另一个品' });
    try { assert.equal(api(win).popOnce('自动'), 'no-btn'); assert.equal(win.__clicks.pop, 0); }
    finally { win.close(); }
  });

}

/* ============================================================
 * E. 平台限频兜底
 * ============================================================ */
async function testRateLimit() {
  console.log('\nE. 平台限频兜底');

  await check('E1 出现「操作太频繁」⇒ 冷却从此刻重算', async () => {
    const { win, doc } = await boot({ lecturing: 'detail' });
    const a = api(win);
    a._setPopAt(Date.now() - 1000);        // 刚点过 1 秒 ⇒ 在扫 toast 的时间窗内
    assert.ok(a.coolLeft() > 0);

    const toast = doc.createElement('div');
    toast.className = 'd-new-toast';
    toast.textContent = '操作太频繁，请稍后再试';
    rect(toast, 700, 300, 240, 38);
    doc.body.appendChild(toast);

    await sleep(1200);            // 等一拍
    assert.ok(a.coolLeft() > 0, '平台已经报错了，冷却却没重置');
    win.close();
  });

  await check('E2 常驻「稍后发货」这类文案不再被当成限频（2026-11-18 只弹一次的元凶）', async () => {
    /* 旧正则里「稍后」单独就算命中，页面上一旦有常驻元素带这两个字，
     * 冷却每拍都被重置成"现在"，于是只弹了第一次就再也不动。 */
    const { win, doc } = await boot({ lecturing: 'detail', cards: ['春季新款连衣裙'] });
    const a = api(win);
    a._setPopAt(Date.now() - 9000);        // 已过 9 秒 ⇒ 未重置时只剩约 6.5 秒
    const box = doc.createElement('div');
    box.className = 'd-message';
    box.textContent = '稍后发货的商品请留意';
    rect(box, 700, 300, 240, 38);
    doc.body.appendChild(box);

    await sleep(1200);                     // 过一拍
    assert.ok(a.coolLeft() < 10000,
      '冷却被重置了（' + Math.round(a.coolLeft() / 1000) + ' 秒）—— 普通文案又被当成限频');
    win.close();
  });

  await check('E3 真正限频的 toast 仍要重置冷却（不能因为收紧就漏判）', async () => {
    const { win, doc } = await boot({ lecturing: 'detail', cards: ['春季新款连衣裙'] });
    const a = api(win);
    a._setPopAt(Date.now() - 1000);        // 刚点过 1 秒 ⇒ 在 12 秒窗口内
    const toast = doc.createElement('div');
    toast.className = 'd-new-toast';
    toast.textContent = '操作太频繁，请稍后再试';
    rect(toast, 700, 300, 240, 38);
    doc.body.appendChild(toast);

    await sleep(1200);
    assert.ok(a.coolLeft() > 14000, '真的限频却没过冷却，会继续撞平台');
    win.close();
  });

  await check('E4 过了 12 秒时间窗就不再扫 toast（常驻元素无从误伤）', async () => {
    const { win, doc } = await boot({ lecturing: 'detail', cards: ['春季新款连衣裙'] });
    const a = api(win);
    a._setPopAt(Date.now() - 30000);       // 30 秒前弹过，早已出窗
    const toast = doc.createElement('div');
    toast.className = 'd-new-toast';
    toast.textContent = '操作太频繁，请稍后再试';
    rect(toast, 700, 300, 240, 38);
    doc.body.appendChild(toast);

    await sleep(1200);
    assert.equal(a.coolLeft(), 0, '出窗后仍在扫 toast，冷却会被陈年提示反复重置');
    win.close();
  });
  await check('H1 两个中控台标签页：这边弹卡，那边不跟着进冷却', async () => {
    /* 2026-11-18 用户：「同一浏览器开两个或多个平台的中控台，不要串起来，各干各的」。
     * chrome.storage.local 是整扩展共享的，冷却存那里就会串；
     * 现在存 sessionStorage，按标签页隔离。
     * 这里用同一个 store 对象模拟"同一份全局 storage"，两个 jsdom 各自独立 sessionStorage。 */
    const shared = { dybXhsLoopAuto: false };
    const A = await boot({ lecturing: 'card', cards: ['春季新款连衣裙'], store: shared });
    const B = await boot({ lecturing: 'card', cards: ['夏季新款真丝衬衫'], store: shared });

    assert.equal(api(A.win).popOnce('自动'), 'pending');
    assert.ok(api(A.win).coolLeft() > 0, 'A 自己没有冷却？');
    assert.equal(api(B.win).coolLeft(), 0, '冷却串到另一个标签页了');
    A.win.close();
    B.win.close();
  });

  await check('H2 冷却绝不写进全局 storage（红线，防回潮）', async () => {
    const seg = LOOP.slice(LOOP.indexOf('function markPop'), LOOP.indexOf('function markPop') + 400);
    assert.equal(/storage\.local/.test(seg), false, 'markPop 又去写全局 storage 了 —— 多标签页会互相压冷却');
  });
}


/* ============================================================
 * F. 开关与清单
 * ============================================================ */
async function testListing() {
  console.log('\nF. 开关与清单');

  await check('F1 xhsLoop 归 xhsLive、默认开、作用页 xhsCtrl', () => {
    assert.match(FLAGS_CODE, /key:\s*'xhsLoop'/, 'flags.js 没有 xhsLoop');
    const seg = FLAGS_CODE.slice(FLAGS_CODE.indexOf("key: 'xhsLoop'") - 200, FLAGS_CODE.indexOf("key: 'xhsLoop'") + 500);
    assert.match(seg, /group:\s*'xhsLive'/);
    assert.match(seg, /pages:\s*\['xhsCtrl'\]/);
    assert.match(seg, /default:\s*true/);
  });

  await check('F2 manifest：脚本注在小红书那段、且排在 xhs-locate 之后', () => {
    const block = MANIFEST.content_scripts.find((c) => (c.matches || []).includes('https://pgy.xiaohongshu.com/*'));
    assert.ok(block, '找不到小红书那段 content_scripts');
    const js = block.js;
    const i = js.indexOf('src/live/xhs-auto-loop.js');
    const j = js.indexOf('src/live/xhs-locate.js');
    assert.ok(i >= 0, 'manifest 没注入 xhs-auto-loop.js');
    assert.ok(j >= 0 && i > j, '必须排在 xhs-locate 之后（后者提供落点基准）');
  });

  await check('F3 manifest 同一段注入 overlay-guard.js 且排在控件之前（抽屉让位才有判据）', () => {
    const block = MANIFEST.content_scripts.find((c) => (c.matches || []).includes('https://pgy.xiaohongshu.com/*'));
    assert.ok(block, '找不到小红书那段 content_scripts');
    const g = block.js.indexOf('src/content/overlay-guard.js');
    const i = block.js.indexOf('src/live/xhs-auto-loop.js');
    assert.ok(g >= 0, '小红书段没注入 overlay-guard.js —— 控件的抽屉/弹窗让位会静默失效');
    assert.ok(g < i, 'overlay-guard.js 必须排在 xhs-auto-loop.js 之前，挂载时才拿得到 window.dycOverlayGuard');
  });
}

/* ============================================================
 * G. 设置
 * ============================================================ */
async function testSettings() {
  console.log('\nG. 设置');

  await check('G1 四档生效并持久化', async () => {
    const { win } = await boot({ lecturing: null });
    api(win)._setTier(45);
    assert.equal(api(win)._state().tier, 45);
    assert.equal(win.__store.dybXhsLoopTier, 45);
    win.close();
  });

  await check('G2 非法档位（10 秒）被忽略，不会把下限降下去', async () => {
    const { win } = await boot({ lecturing: null });
    api(win)._setTier(10);
    assert.equal(api(win)._state().tier, 30, '10 秒被接受了 —— 下限就被绕开了');
    win.close();
  });

  await check('G3 没存过设置时默认自动开启（装完即可用）', async () => {
    const { win } = await boot({ lecturing: null, store: {} });
    assert.equal(api(win)._state().autoOn, true);
    win.close();
  });

  await check('G4 存过关闭就严格按关闭恢复', async () => {
    const { win } = await boot({ lecturing: null, store: { dybXhsLoopAuto: false } });
    assert.equal(api(win)._state().autoOn, false);
    win.close();
  });
}

/* ============================================================ */

async function testAdaptedLoop() {
  console.log('\nI. 小红书完整循环适配');
  const clockFor = () => ({now: Date.now()});
  /* 观察窗 3 秒（2026-12-03 从 1.4 秒延长）—— 假时钟必须走过整个窗口才算收尾 */
  const confirm = (a, clock) => { clock.now += 3100; a._checkPending(); };
  await check('I1 非讲解商品也有弹卡按钮，只能点击带结束讲解的目标', async () => {
    const { win, doc } = await boot({lecturing: 'card'});
    try {
      const other = doc.querySelectorAll('.goods-card')[1].querySelector('[data-role="start"]');
      other.textContent = '弹卡';
      api(win).popOnce('自动');
      await sleep(300);
      assert.equal(win.__clicks.pop, 1); assert.equal(win.__clicks.start, 0); assert.equal(win.__clicks.stop, 0);
    } finally { win.close(); }
  });
  await check('I2 点击后只有同一商品进入平台冷却才计数，而且只计一次', async () => {
    const clock = clockFor(); const {win} = await boot({lecturing:'card',clock});
    try { const a=api(win); a.popOnce('自动'); await sleep(300); assert.equal(a._state().rounds,0);
      confirm(a,clock); a._checkPending(); assert.equal(a._state().rounds,1); assert.equal(a._state().busy,false);
    } finally {win.close();}
  });
  await check('I3 观察期间平台拒绝，即使按钮变冷却也不计数', async () => {
    const clock=clockFor(); const {win,doc}=await boot({lecturing:'card',clock});
    try { const a=api(win); a.popOnce('自动'); await sleep(300); const toast=doc.createElement('div');
      toast.className='d-new-toast'; toast.textContent='操作太频繁，请稍后再试'; rect(toast,0,0,200,30); doc.body.appendChild(toast);
      confirm(a,clock); assert.equal(a._state().rounds,0); assert.equal(a._state().busy,false);
      const at=a._state().lastPopAt; clock.now+=1000; a._tick(); assert.equal(a._state().lastPopAt,at,'同一条旧提示不能反复续冷却');
    } finally {win.close();}
  });
  await check('I4 秒档严格等待设定值加随机 1～3 秒，45 秒不会按15秒循环', async () => {
    const clock=clockFor(); const {win}=await boot({lecturing:'card',clock,store:{dybXhsLoopAuto:true,dybXhsLoopTier:45}});
    try { const a=api(win); win.Math.random=()=>0; a._tick();
      assert.equal(a._state().nextAt-clock.now,46000); clock.now+=45999; a._tick(); assert.equal(win.__clicks.pop,0);
      clock.now+=1; a._tick(); await sleep(300); assert.equal(win.__clicks.pop,1);
      for (let j=0;j<3;j++) { win.Math.random=()=> (j+0.1)/3; assert.equal(a._intervalMs(),(46+j)*1000); }
    } finally {win.close();}
  });
  await check('I5 分钟档 1～15 分钟、半分钟步进，独立保存且无秒档随机偏移', async () => {
    const {win,doc}=await boot({lecturing:'card'});
    try { const a=api(win); a._setMode('min'); const input=doc.querySelector('.interval');
      input.value='2.5'; input.dispatchEvent(new win.Event('input',{bubbles:true}));
      assert.equal(a._intervalMs(),150000); assert.equal(a._state().minutes,2.5); assert.equal(win.__store.dybXhsLoopMinutes,2.5);
      assert.equal(input.min,'1'); assert.equal(input.max,'15'); assert.equal(input.step,'0.5');
    } finally {win.close();}
  });
  await check('I6 后台拍点驱动到期执行，重复拍点不重复点击，关闭注销', async () => {
    const clock=clockFor(); const {win}=await boot({lecturing:'card',clock,store:{dybXhsLoopAuto:true}});
    try { const a=api(win); assert.ok(win.__runtimeMessages.some(m=>m.type==='dyc:beatEnsure'));
      a._tick(); a._due(); clock.now+=300; win.__beatListener({type:'dyc:beat'}); win.__beatListener({type:'dyc:beat'});
      await sleep(300);
      assert.equal(win.__clicks.pop,1); a._setAuto(false); assert.equal(a._state().busy,false);
      assert.equal(win.__runtimeMessages.at(-1).type,'dyc:beatOff'); confirm(a,clock); assert.equal(a._state().rounds,0);
    } finally {win.close();}
  });
  await check('I7 普通模式六次无反馈后停止，无限模式持续等候且都不虚增次数', async () => {
    for(const infinite of [false,true]) {
      const clock=clockFor(); const {win}=await boot({lecturing:'card',clock,noFeedback:true,store:{dybXhsLoopAuto:true,dybXhsLoopInfinite:infinite}});
      try {const a=api(win); for(let n=0;n<6;n++){ a._setPopAt(0); a.popOnce('自动'); confirm(a,clock); }
        assert.equal(a._state().rounds,0); assert.equal(a._state().autoOn,infinite); assert.equal(a._state().busy,false);
      } finally {win.close();}
    }
  });
  await check('I8 同名前缀不得猜卡，讲解区与两张同名卡匹配也不点击', async () => {
    const {win}=await boot({lecturing:'detail',cards:['同名春季新品上衣','同名春季新品上衣']});
    try { assert.equal(api(win).currentCard(),null); api(win).popOnce('自动'); assert.equal(win.__clicks.pop,0); }
    finally {win.close();}
  });
  await check('I9 刷新恢复本页关闭状态与半分钟设置，不被别的页默认值覆盖', async () => {
    const {win}=await boot({session:{dybXhsLoopAuto:'false',dybXhsLoopMode:'min',dybXhsLoopMinutes:'2.5',dybXhsLoopInfinite:'false'},store:{dybXhsLoopAuto:true}});
    try {const s=api(win)._state();assert.equal(s.autoOn,false);assert.equal(s.minutes,2.5);assert.equal(s.infinite,false);} finally {win.close();}
  });
  await check('I10 忽略旧拖动位置，切换档位同步更新选中状态', async () => {
    const {win,doc}=await boot({session:{dybXhsLoopPosition:'{"x":42,"y":42}'}});
    try {
      const box = doc.querySelector('#dyc-xhs-loop');
      const main = doc.querySelector('#dyc-xhs-loop-main');
      const sec = box.querySelector('[data-mode="sec"]');
      const min = box.querySelector('[data-mode="min"]');
      api(win)._setAuto(true);
      assert.equal(main.getAttribute('aria-expanded'),'false');
      assert.equal(box.parentElement.nextElementSibling,doc.getElementById('search-box'));
      assert.equal(win.getComputedStyle(box).position,'absolute');
      main.click();
      assert.equal(sec.getAttribute('aria-pressed'),'true');
      min.click();
      assert.equal(min.getAttribute('aria-pressed'),'true');
      assert.equal(sec.getAttribute('aria-pressed'),'false');
      assert.notEqual(min.querySelector('.mode-state').textContent,sec.querySelector('.mode-state').textContent);
      sec.click();
      assert.equal(sec.getAttribute('aria-pressed'),'true');
      assert.equal(min.getAttribute('aria-pressed'),'false');
    } finally {win.close();}
  });
}

async function testOfflineAndPanel() {
  await check('J1 未开播按钮也能暂停；开播移除后重新计时并接回后台拍点', async () => {
    const clock={now:Date.now()}; const {win,doc}=await boot({offAir:true,lecturing:'card',clock,store:{dybXhsLoopAuto:true}});
    try {
      const a=api(win); assert.equal(a._state().offAir,true);
      assert.match(doc.querySelector('.clock').textContent,/未开播/);
      doc.querySelector('#live-state span').remove(); a._tick(); assert.equal(a._state().offAir,true,'立即开播按钮仍表示未开播');
      doc.querySelector('#live-state').remove(); a._tick();
      assert.equal(a._state().offAir,false); assert.ok(a._state().nextAt>=clock.now+30000); assert.equal(win.__clicks.pop,0);
      assert.ok(win.__runtimeMessages.some(m=>m.type==='dyc:beatEnsure'));
    } finally {win.close();}
  });
  await check('J2 观察窗内下播，取消待确认动作、不增加次数并注销拍点', async () => {
    const clock={now:Date.now()}; const {win,doc}=await boot({lecturing:'card',clock,store:{dybXhsLoopAuto:true}});
    try {
      const a=api(win); a.popOnce('自动'); await sleep(300);
      const state=doc.createElement('span'); state.textContent='未开播'; rect(state,0,0,100,30);doc.querySelector('.control-container').prepend(state);
      clock.now+=1500; a._checkPending();
      assert.equal(a._state().rounds,0);assert.equal(a._state().busy,false);assert.equal(a._state().nextAt,0);
      assert.equal(win.__runtimeMessages.at(-1).type,'dyc:beatOff');
    } finally {win.close();}
  });
  await check('J3 商品名、隐藏提示和扩展内的未开播文案不影响开播判断', async () => {
    const {win,doc}=await boot({lecturing:'card',cards:['未开播'],store:{dybXhsLoopAuto:true}});
    try { const hidden=doc.createElement('span');hidden.textContent='未开播';doc.querySelector('.control-container').prepend(hidden);
      api(win)._tick(); assert.equal(api(win)._state().offAir,false); assert.equal(api(win).popOnce('自动'),'pending');
    } finally {win.close();}
  });
  await check('J4 框内操作不收起，框外点击自动收起，Esc可收起', async () => {
    const {win,doc}=await boot({});
    try {
      const main=doc.querySelector('#dyc-xhs-loop-main'),panel=doc.querySelector('#dyc-xhs-loop-panel');
      main.click(); assert.equal(main.getAttribute('aria-expanded'),'true');
      panel.querySelector('[data-tier="45"]').click(); assert.equal(api(win)._state().tier,45); assert.ok(panel.classList.contains('open'));
      panel.querySelector('.infinite').click();assert.ok(panel.classList.contains('open'));
      doc.querySelector('#q').click(); assert.equal(main.getAttribute('aria-expanded'),'false'); assert.equal(panel.inert,true);
      main.click(); doc.dispatchEvent(new win.KeyboardEvent('keydown',{key:'Escape',bubbles:true})); assert.equal(main.getAttribute('aria-expanded'),'false');
    } finally {win.close();}
  });
  await check('J5 胶囊启停不自动展开，秒档保持15秒下限与随机间隔', async () => {
    const {win,doc}=await boot({});
    try {const main=doc.querySelector('#dyc-xhs-loop-main');doc.querySelector('.power').click();
      assert.equal(api(win)._state().autoOn,true); assert.equal(main.getAttribute('aria-expanded'),'false');
      const input=doc.querySelector('.sec-interval');assert.equal(input.min,'15');input.value='17';input.dispatchEvent(new win.Event('input',{bubbles:true}));
      assert.equal(api(win)._state().tier,17);assert.ok(api(win)._intervalMs()>=18000 && api(win)._intervalMs()<=20000);
    } finally {win.close();}
  });
}

(async function main() {
  console.log('小红书 · 循环讲解 自测');
  await check('回归：未开播时不点击、不倒计时、不注册后台拍点', async () => {
    const {win} = await boot({offAir:'label',lecturing:'card',store:{dybXhsLoopAuto:true}});
    try {
      const a=api(win); a._tick();
      assert.equal(a.popOnce('自动'),'off-air');
      assert.equal(win.__clicks.pop,0);
      assert.equal(a._state().nextAt,0);
      assert.equal(win.__runtimeMessages.some(m=>m.type==='dyc:beatEnsure'),false);
    } finally {win.close();}
  });
  await check('回归：平台没有反馈时成功次数不能增加', async () => {
    const { win } = await boot({ lecturing: 'card', noFeedback: true });
    try {
      api(win).popOnce('自动');
      await sleep(300);
      assert.equal(win.__clicks.pop, 1);
      assert.equal(api(win)._state().rounds, 0, '只发了点击就计成功，没有等平台冷却反馈');
      await sleep(3300);          // 整个观察窗过完，仍然不许计成功
      assert.equal(api(win)._state().rounds, 0);
      assert.equal(win.__status.filter(s => s.t === 'success').length, 0);
    } finally { win.close(); }
  });
  await testPlacement();
  await testLectureDetect();
  await testCooldown();
  await testCountdown();
  await testNoLecture();
  await testRateLimit();
  await testListing();
  await testSettings();
  await testAdaptedLoop();
  await testOfflineAndPanel();
  console.log('\n' + (pass) + ' 条通过' + (process.exitCode ? '（有失败）' : '，全绿'));
})();
