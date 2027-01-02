/**
 * 自测 · 超级福袋（第 8 组：抽屉恒隐形运行）
 * ============================================================
 * 2027-01-02 用户定稿（评审稿 docs/design/福袋隐形抽屉-评审稿.html）：
 *   拍板 1：手动刷新也隐形（自动确认/复核/追读/手动发福袋同样隐形）；
 *   拍板 2：不做隐形开关、默认隐形恒生效、不可修改（无存储键、不占 popup/悬浮面板）；
 *   拍板 3：点「开始活动」后限时窗内新弹出的二次确认框一并隐形。
 *
 * 红线口径：
 *   · 不用 display:none（保矩形几何与 drawerRootByText 判据）；
 *   · 抽屉/面板/遮罩 opacity:0，wrap 与遮罩 pointer-events:none，抽屉内链接可点；
 *   · 福袋圆钮在隐形期间不闪隐，overlay-guard 不把隐形抽屉算作遮挡层；
 *   · 用户自己开着的抽屉不隐、不关；隐形途中亲手点入口立即撤销隐形归还；
 *   · 关总闸 / 离开作用域 / 超时硬上限 → 立即还原样式与属性，零残留。
 *
 * 用法：
 *   NODE_PATH=<node_modules> node scripts/自测-超级福袋-8-隐形抽屉.js
 * 退出码 0 = 全绿；1 = 有用例失败。
 */
'use strict';

/* 被测源文件（供 run-selftests.py --changed 反查） */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const SRC_BAG = 'src/live/lucky-bag.js';
const SRC_GUARD = 'src/content/overlay-guard.js';
const SRC_LIVE = 'src/content/live-state.js';
const CODE = fs.readFileSync(path.join(ROOT, SRC_BAG), 'utf8');
const GUARD_CODE = fs.readFileSync(path.join(ROOT, SRC_GUARD), 'utf8');
const LIVE_CODE = fs.readFileSync(path.join(ROOT, SRC_LIVE), 'utf8');
const DIAG_SRC = 'src/content/diag.js';
const DIAG_CODE = fs.readFileSync(path.join(ROOT, DIAG_SRC), 'utf8');

let pass = 0;
const failures = [];

function ok(cond, name) {
  if (cond) { pass++; console.log('  ✓ ' + name); }
  else { failures.push(name); console.log('  ✗ ' + name); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < (ms || 3000)) {
    if (fn()) return true;
    await sleep(30);
  }
  return false;
}

function rect(l, t, w, h) {
  return { width: w, height: h, left: l, top: t, right: l + w, bottom: t + h, x: l, y: t, toJSON: function () {} };
}

function drawerInnerHtml(opts) {
  const rowHtml = opts.drawerRowHtml !== undefined
    ? opts.drawerRowHtml
    : '<tr id="r1"><td><span>10元店铺红包 ID 8899</span></td><td><span>' + (opts.rowStatus || '进行中 距结束 03:12') + '</span></td></tr>';
  return '<div id="dTitle" style="font-weight:700">管理超级福袋活动</div>' +
    '<button id="dCloseBtn" type="button">关闭</button>' +
    '<input id="q" placeholder="请输入奖品名称">' +
    '<table><tbody>' + (opts.emptyShell ? '' : rowHtml) + '</tbody></table>';
}

/**
 * 搭建带完整几何打桩的中控台福袋沙箱：
 *   抽屉 portal = body 下独立 fixed 外壳 #gWrap（内含全屏遮罩 #gMask + 右侧面板 #drawer）
 */
async function makeEnv(opts) {
  opts = opts || {};
  const preUserModal = opts.preUserModal
    ? '<div id="userModal" role="dialog" style="position:fixed;z-index:900;opacity:1"><button id="umOk">确定</button></div>'
    : '';
  const html = '<!doctype html><html><body>' +
    '<div id="liveTag"><button>结束直播</button></div>' +
    '<div id="top"><button id="entry">超级福袋-活动管理</button></div>' +
    preUserModal +
    '</body></html>';

  const dom = new JSDOM(html, {
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    url: 'https://buyin.jinritemai.com/dashboard/live/control?probe=1'
  });
  const win = dom.window;
  const doc = win.document;

  const drawerWidth = opts.drawerWidth || 480;
  let refuseUntil = 0;    // 平台拒关窗口（截止前 Esc 与关闭按钮都不理会，模拟平台卡顿/慢关）
  let drawerShiftX = 0;   // 模拟平台关闭后把面板推到视口右侧外（DOM 保留、宽高原样）
  function drawerLeft() { return win.innerWidth - drawerWidth + drawerShiftX; }

  win.Element.prototype.getBoundingClientRect = function () {
    if (!this || !this.id) return rect(100, 100, 90, 22);
    if (this.id === 'gWrap' || this.id === 'gMask') return rect(0, 0, win.innerWidth, win.innerHeight);
    if (this.id === 'drawer') return rect(drawerLeft(), 0, drawerWidth, 768);
    if (this.id === 'q') return rect(drawerLeft() + 52, 90, 320, 32);
    if (this.id === 'dTitle') return rect(drawerLeft() + 24, 16, 480, 22);
    if (this.id === 'dCloseBtn') return rect(drawerLeft() + 400, 20, 60, 24);
    if (this.id === 'dstart') return rect(drawerLeft() + drawerWidth - 56, 417, 56, 18);
    if (this.id === 'userModal' || this.id === 'newDlg') return rect(300, 150, 360, 220);
    if (this.id === 'otherDlg') return rect(200, 50, 400, 300);
    if (this.id === 'entry') return rect(60, 20, 140, 32);
    if (this.id === 'dyb-bag-badge') return rect(920, 650, 60, 60);
    return rect(drawerLeft() + 20, 100, 90, 22);
  };

  const messages = [];
  const clicks = { entry: 0, esc: 0, dstart: 0, confirmOk: 0 };
  let confirmOpacityAtClick = null;

  win.setStatus = function (t, ty, o) {
    o = o || {};
    messages.push({ text: t, type: ty || 'info', source: o.source || '', count: o.count || '' });
  };
  win.toast = win.setStatus;
  win.dycReadFlags = function () { return Promise.resolve({ luckyBag: true }); };
  let watchCb = null;
  let scopeCb = null;
  win.dycWatchFlags = function (cb) { watchCb = cb; };
  win.dycWatchLiveScope = function (cb) { scopeCb = cb; };
  win.hasProductRows = function () { return true; };

  function mountDrawer() {
    drawerShiftX = 0;
    if (doc.getElementById('gWrap')) return;
    const wrap = doc.createElement('div');
    wrap.id = 'gWrap';
    wrap.style.cssText = 'position:fixed;left:0;top:0;z-index:1000';
    const mask = doc.createElement('div');
    mask.id = 'gMask';
    mask.style.cssText = 'position:fixed;left:0;top:0;opacity:0.4;z-index:1000';
    const drawer = doc.createElement('div');
    drawer.id = 'drawer';
    drawer.className = 'buyin-drawer';
    drawer.style.cssText = 'position:fixed;right:0;top:0;z-index:1001;background:#fff';
    drawer.innerHTML = opts.drawerHtmlOverride ? opts.drawerHtmlOverride() : drawerInnerHtml(opts);
    const cb = drawer.querySelector('#dCloseBtn');
    if (cb) cb.addEventListener('click', function () {
      if (Date.now() < refuseUntil) return;
      unmountDrawer();
    });
    wrap.appendChild(mask);
    wrap.appendChild(drawer);
    doc.body.appendChild(wrap);
  }

  function unmountDrawer() {
    const w = doc.getElementById('gWrap');
    if (w && w.parentNode) w.parentNode.removeChild(w);
  }

  /* 入口点击：模拟平台行为（默认开；opts.toggleEntry 时开着再点会关回去） */
  doc.getElementById('entry').addEventListener('click', function () {
    clicks.entry++;
    if (opts.toggleEntry && doc.getElementById('gWrap')) { unmountDrawer(); return; }
    mountDrawer();
  });

  /* 抽屉内「开始活动」：可选触发二次确认框或平台自动收起抽屉 */
  doc.addEventListener('click', function (e) {
    const t = e.target;
    if (t && t.id === 'dstart') {
      clicks.dstart++;
      if (opts.startOpensDialog) {
        setTimeout(function () {
          if (!opts.keepDrawerOnStart) unmountDrawer();   // 平台常见：弹确认框/开始活动后收起抽屉
          const nd = doc.createElement('div');
          nd.id = 'newDlg';
          nd.setAttribute('role', 'dialog');
          nd.style.cssText = 'position:fixed;z-index:2000;opacity:1';
          nd.innerHTML = '<button id="okBtn">确定</button>';
          /* 放在 body 最前，模拟平台二次确认框为顶层最新弹层
           *（tryClickConfirmOnce 只取文档序第一个可见 role=dialog） */
          doc.body.insertBefore(nd, doc.body.firstChild);
          nd.querySelector('#okBtn').addEventListener('click', function () {
            clicks.confirmOk++;
            const cur = doc.getElementById('newDlg');
            confirmOpacityAtClick = cur ? win.getComputedStyle(cur).opacity : '(removed)';
          });
        }, 60);
      }
      if (opts.closeOnStart) unmountDrawer();
    }
  });

  doc.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') {
      clicks.esc++;
      if (Date.now() < refuseUntil) return;
      /* opts.parkOffscreenOnEsc：模拟平台只把抽屉 transform 推出视口右侧、保留 DOM 与尺寸 */
      if (opts.parkOffscreenOnEsc && doc.getElementById('drawer')) drawerShiftX = 944;
      else unmountDrawer();
    }
  });

  if (opts.preOpenDrawer) mountDrawer();

  win.eval(LIVE_CODE);
  win.eval(GUARD_CODE);
  win.eval(CODE);
  await sleep(30);
  const api = win.__DYC_LUCKY_BAG__;
  api.setTimingForTest(Object.assign({ tick: 999999, lock: 0 }, opts.timing || {}));
  messages.length = 0;

  return {
    win, doc, api, messages, clicks,
    mountDrawer, unmountDrawer,
    refuseCloseFor: function (ms) { refuseUntil = Date.now() + ms; },
    unblockClose: function () { refuseUntil = 0; },
    watchNoFlash: function () {
      let flashed = 0;
      const iv = setInterval(function () {
        const d = doc.getElementById('drawer');
        if (d && d.isConnected && win.getComputedStyle(d).opacity !== '0') flashed++;
      }, 20);
      return {
        flashes: function () { return flashed; },
        stop: function () { clearInterval(iv); return flashed; }
      };
    },
    parkDrawerOffscreen: function () { drawerShiftX = 944; },
    unmountForCloseBtn: function () { unmountDrawer(); },
    getConfirmOpacity: function () { return confirmOpacityAtClick; },
    fireWatch: function (f) { if (watchCb) watchCb(f); },
    fireScope: function (inScope) { if (scopeCb) scopeCb(inScope); },
    close: function () { try { win.close(); } catch (e) {} }
  };
}

function ghostAttrCount(doc) {
  return doc.querySelectorAll('[data-dyc-bag-ghost]').length;
}

function cleanDom(env) {
  return !env.doc.getElementById('dyc-bag-ghost-style') && ghostAttrCount(env.doc) === 0;
}

(async function main() {
  console.log('===== 超级福袋 · 第 8 组（抽屉恒隐形运行） =====');
  let env;

  /* ---------- ① 纪律：无开关、无新存储键、不用 display:none ---------- */
  ok(!/\bluckyBagGhost\b|\bdycBagGhost\b/.test(CODE), '① 源码不定义隐形开关字段或存储键');
  ok(!/storage\.(local|sync)\.set\([^)]*[Gg]host/.test(CODE), '① 不写任何隐形开关存储项');

  /* ---------- ② 主链路：手动刷新 → 隐形/穿透/几何不变/圆钮不藏/收尾彻底清理 ---------- */
  env = await makeEnv({ rowStatus: '进行中 距结束 05:00', timing: { ghostCloseMs: 220 } });
  env.api.revealBadge();
  env.api.paintBadgeForTest();
  const badge = env.doc.getElementById('dyb-bag-badge');
  ok(badge && badge.style.visibility !== 'hidden', '② 铺垫：隐形开始前圆钮正常露脸');

  env.api.manualRefresh();
  const openedInstant = await waitFor(function () {
    return env.api.ghostStateForTest().active && !!env.doc.getElementById('drawer');
  }, 1500);
  ok(openedInstant, '② 手动刷新触发了插件自己开抽屉，且进入隐形会话');
  /* 不调手动同步，等内置 60/150/300ms 快拍自动追上后挂出的抽屉 */
  await sleep(200);
  env.api.syncGhostForTest();

  /* 首帧零裸奔验证：微任务跑完（60ms 加密定时器还没跑）时新插入的抽屉已经挂上标签且 opacity=0 */
  const envPre = await makeEnv({ timing: { ghostCloseMs: 120 } });
  const obsReady = await (async function () {
    envPre.api.manualRefresh();           // 入口点击同步插入抽屉 DOM
    await Promise.resolve();              // 清空本轮全部微任务（MutationObserver 通知 + 我们的补标 .then），不 sleep 不等定时器
    await Promise.resolve();
    const d = envPre.doc.getElementById('drawer');
    return !!(d && d.hasAttribute('data-dyc-bag-ghost') && envPre.win.getComputedStyle(d).opacity === '0' &&
      envPre.win.getComputedStyle(envPre.doc.getElementById('gMask')).opacity === '0');
  })();
  ok(obsReady, '②b 抽屉与遮罩插入 DOM 后的微任务内（60ms 定时器之前）就已透明，首帧不会裸画');
  envPre.close();

  const st = env.api.ghostStateForTest();
  const g = (id) => env.win.getComputedStyle(env.doc.getElementById(id));
  ok(st.active && st.sawOpen && st.hasStyle, '② 隐形会话处于 active 且已挂上样式表');
  ok(!!env.doc.getElementById('drawer') && g('drawer').opacity === '0', '② 抽屉面板计算样式 opacity = 0（眼睛看不见）');
  ok(g('gMask').opacity === '0', '② 抽屉遮罩计算样式 opacity = 0（灰蒙版也不显示）');
  ok(g('gMask').pointerEvents === 'none' && g('gWrap').pointerEvents === 'none', '② 遮罩与外壳 pointer-events = none（前台鼠标穿得过）');
  ok(g('drawer').pointerEvents === 'none', '② 抽屉空白区域不截获鼠标');
  const dstartHtml = '<a id="dstart" style="display:inline-block">开始活动</a>';
  env.doc.querySelector('#drawer table tbody').innerHTML = dstartHtml;
  const dstartEl = env.doc.getElementById('dstart');
  ok(g('dstart').pointerEvents === 'auto', '② 抽屉内「开始活动」链接 pointer-events 恢复为 auto（不破坏链接命中）');
  const dr = env.doc.getElementById('drawer').getBoundingClientRect();
  ok(dr.width === 480 && dr.height === 768 && env.doc.getElementById('drawer').style.display !== 'none',
    '② 抽屉矩形尺寸与 display 完全未动（读数几何判据不失效）');
  env.api.paintBadgeForTest();
  ok(badge.style.visibility !== 'hidden', '② 隐形会话期间福袋圆钮保持露脸、不跟着抽屉闪隐');
  env.win.dycOverlayGuard.invalidate();
  ok(!env.win.dycOverlayGuard.covers({ left: 600, top: 100, right: 660, bottom: 160, width: 60, height: 60 }, 0.2),
    '② overlay-guard 不把隐形的福袋抽屉算作遮挡层（其他扩展圆钮不被误藏）');

  /* 收尾：读完（或判没读到）自动关抽屉 → 关的那一下仍处隐形 → 超时后彻底还原 */
  await waitFor(function () { return env.api.ghostStateForTest().closing || !env.api.ghostStateForTest().active; }, 7000);
  const closingState = env.api.ghostStateForTest();
  ok(closingState.active || closingState.closing, '② 关抽屉阶段先保持隐形（关闭动画不闪一下）');
  const cleanedAfterClose = await waitFor(function () {
    return !env.api.ghostStateForTest().active && cleanDom(env);
  }, 1500);
  ok(cleanedAfterClose, '② 关窗收尾后隐形属性与 <style> 100% 清除、零残留');
  env.close();

  /* ---------- ③ 用户自己开着的抽屉：不隐、不关、圆钮与浮层让位照旧 ---------- */
  env = await makeEnv({ preOpenDrawer: true });
  const userDrawerBefore = env.doc.getElementById('drawer');
  ok(userDrawerBefore && !env.api.ghostStateForTest().active, '③ 铺垫：抽屉在插件动作前已由用户打开');
  env.api.manualRefresh();
  await sleep(500);
  ok(!env.api.ghostStateForTest().active && !userDrawerBefore.hasAttribute('data-dyc-bag-ghost') && ghostAttrCount(env.doc) === 0,
    '③ 用户自己开着的抽屉不套任何隐形标记');
  ok(env.win.getComputedStyle(env.doc.getElementById('gMask')).opacity !== '0' &&
    env.win.getComputedStyle(env.doc.getElementById('gWrap')).pointerEvents !== 'none',
    '③ 用户抽屉的遮罩不透明度与鼠标拦截保持平台原样');
  env.win.dycOverlayGuard.invalidate();
  ok(env.win.dycOverlayGuard.covers({ left: 600, top: 100, right: 660, bottom: 160, width: 60, height: 60 }, 0.2),
    '③ overlay-guard 对非隐形的抽屉照常判遮挡（说明上面②不是 guard 失灵）');
  env.api.paintBadgeForTest();
  ok(env.doc.getElementById('dyb-bag-badge').style.visibility === 'hidden',
    '③ 用户自己开着抽屉时福袋圆钮照常让位隐藏（原有红线未破）');
  await sleep(1200);
  ok(!!env.doc.getElementById('drawer'), '③ 手动刷新用完也不替用户关掉他开的抽屉');
  env.close();

  /* ---------- ④ 隐形途中用户亲手点入口：立即撤销隐形归还 ---------- */
  env = await makeEnv({ rowStatus: '进行中 距结束 04:00' });
  env.api.manualRefresh();
  await waitFor(function () { return env.api.ghostStateForTest().active && env.api.ghostStateForTest().sawOpen; }, 1500);
  env.api.userClickEntryForTest();
  ok(!env.api.ghostStateForTest().active && cleanDom(env), '④ 亲手点入口：同一拍内立即撤销隐形、清除全部样式与属性');
  ok(env.win.getComputedStyle(env.doc.getElementById('drawer')).opacity !== '0', '④ 抽屉立刻恢复可见交到用户手上');
  await sleep(220);
  ok(!!env.doc.getElementById('drawer') && env.clicks.entry === 1, '④ 抽屉没被平台关掉时不重开（不多点一次入口）');
  env.close();

  /* 子场景：平台入口是 toggle（点一下关回去）→ 归还后 120ms 替你重新点开可见抽屉 */
  env = await makeEnv({ toggleEntry: true });
  env.api.manualRefresh();
  await waitFor(function () { return env.api.ghostStateForTest().active && env.api.ghostStateForTest().sawOpen; }, 1500);
  env.api.userClickEntryForTest();
  /* 模拟平台在冒泡阶段接到同一手势：toggle 把开着的抽屉关掉了 */
  const tEntry = env.doc.getElementById('entry');
  tEntry.dispatchEvent(new env.win.MouseEvent('click', { bubbles: true, cancelable: true }));
  const reOpened = await waitFor(function () {
    return !!env.doc.getElementById('drawer') && !env.api.ghostStateForTest().active;
  }, 1200);
  ok(reOpened && env.clicks.entry >= 3 && env.win.getComputedStyle(env.doc.getElementById('drawer')).opacity !== '0' && ghostAttrCount(env.doc) === 0,
    '④ 平台 toggle 把抽屉关回时，自动替你重开为可见抽屉（归你使用、不套隐形）');
  env.close();

  /* ---------- ⑤ 二次确认框：限时窗内新弹出的隐形点掉，先前已开的弹窗不隐 ---------- */
  env = await makeEnv({
    preUserModal: true,
    startOpensDialog: true,
    drawerRowHtml: '<tr id="r1"><td><span>10元店铺红包 ID 8899</span></td><td><span>待开始</span><a id="dstart">开始活动</a></td></tr>',
    timing: { precheck: 120, scanMs: 600, ghostCloseMs: 150, reverify: 1500, ghostDialogMs: 4000 }
  });
  const userModal = env.doc.getElementById('userModal');
  env.api.manualStart();
  const okClicked = await waitFor(function () { return env.getConfirmOpacity() !== null; }, 6000);
  ok(okClicked && env.clicks.confirmOk === 1, '⑤ 隐形会话里新弹的「确定」确认框被自动点掉（确认链路不受隐形影响）');
  ok(env.getConfirmOpacity() === '0', '⑤ 点「确定」那一刻新确认框的计算样式 opacity 为 0（完全没闪出来）');
  ok(env.win.getComputedStyle(userModal).opacity === '1' && !userModal.hasAttribute('data-dyc-bag-ghost'),
    '⑤ 会话开始前用户已开着的对话框 opacity 保持 1、完全不碰');
  await waitFor(function () { return !env.api.ghostStateForTest().active; }, 6000);
  ok(!env.doc.getElementById('newDlg')?.hasAttribute('data-dyc-bag-ghost') && cleanDom(env),
    '⑤ 二次确认框的隐形标记在会话收尾后一并清理干净');
  env.close();

  /* ---------- ⑥ 总闸关闭 / 切出作用域：隐形中把自开抽屉关掉再零残留，回切后恢复 ---------- */
  env = await makeEnv({ timing: { ghostCloseMs: 120 } });
  env.api.manualRefresh();
  await waitFor(function () { return env.api.ghostStateForTest().active && env.api.ghostStateForTest().sawOpen; }, 1500);
  let w6 = env.watchNoFlash();
  env.fireWatch({ luckyBag: false });
  const gateClean6 = await waitFor(function () {
    return !env.api.ghostStateForTest().active && !env.doc.getElementById('drawer') && cleanDom(env);
  }, 2500);
  ok(gateClean6 && w6.stop() === 0, '⑥ 总闸 luckyBag 关闭 → 抽屉全程隐形关掉、样式零残留（过程中零次亮屏）');
  env.close();

  env = await makeEnv({ timing: { ghostCloseMs: 120 } });
  env.api.manualRefresh();
  await waitFor(function () { return env.api.ghostStateForTest().active && env.api.ghostStateForTest().sawOpen; }, 1500);
  w6 = env.watchNoFlash();
  env.fireScope(false);
  const scopeClean6 = await waitFor(function () {
    return !env.api.ghostStateForTest().active && !env.doc.getElementById('drawer') && cleanDom(env);
  }, 2500);
  ok(scopeClean6 && w6.stop() === 0, '⑥ 切出中控台作用域 → suspendByScope 隐形关抽屉后零残留');
  env.fireScope(true);
  env.api.manualRefresh();          // 注意 manualRefresh 有 3 秒防抖，直接走 force 新实例更稳，这里只验回切标志
  ok(!env.api.ghostStateForTest().active || env.api.isOn(), '⑥ 切回中控台后模块恢复可用');
  env.close();

  /* ---------- ⑦ 30 秒硬上限兜底（缩时到 400ms 验证同一条兜底路径） ---------- */
  env = await makeEnv({
    emptyShell: true,      // 抽屉只有空壳、永远读不到行与空态 → 读数轮询迟迟不结束
    timing: { ghostMaxMs: 400, panelReadMs: 8000, ghostCloseMs: 120 }
  });
  env.api.manualRefresh();
  await waitFor(function () { return env.api.ghostStateForTest().active && env.api.ghostStateForTest().sawOpen; }, 1500);
  await sleep(600);
  ok(!env.api.ghostStateForTest().active && cleanDom(env),
    '⑦ 读数卡死超过硬上限 → 超时兜底强制恢复可见并清除全部隐形标记');
  ok(env.clicks.esc >= 1, '⑦ 超时兜底在恢复可见后补发关抽屉动作（不留后台偷开的抽屉）');
  env.close();

  /* ---------- ⑧ 只读追读 runProbe：补记 openedByUs 后同样隐形、读完必关 ---------- */
  env = await makeEnv({
    rowStatus: '进行中 距结束 03:00',
    timing: { retryLadder: [120], ghostCloseMs: 120 }
  });
  env.api.startProbeForTest(true);
  const probeGhost = await waitFor(function () {
    return env.api.ghostStateForTest().active && !!env.doc.getElementById('drawer');
  }, 2000);
  ok(probeGhost, '⑧ 追读链路自己点开抽屉时同样进入隐形会话');
  await sleep(200);
  ok(env.win.getComputedStyle(env.doc.getElementById('drawer')).opacity === '0', '⑧ 追读抽屉渲染后计算样式保持 opacity 0');
  const probeClosed = await waitFor(function () {
    return !env.doc.getElementById('drawer') && !env.api.ghostStateForTest().active && cleanDom(env);
  }, 6000);
  ok(probeClosed, '⑧ 追读读完后自己开的抽屉被收掉（补记 openedByUs 生效）且隐形彻底还原');
  env.close();

  /* ---------- ⑨ 回归（2027-01-02 真机报告 r90）：抽屉被 transform 推到视口右侧外留 DOM 时不算开着 ---------- */
  env = await makeEnv({
    parkOffscreenOnEsc: true,
    drawerWidth: 960,
    rowStatus: '进行中 距结束 02:00',
    timing: { ghostCloseMs: 120, panelReadMs: 500 }
  });
  Object.defineProperty(env.win, 'innerWidth', { configurable: true, value: 1707 });
  Object.defineProperty(env.win, 'innerHeight', { configurable: true, value: 929 });
  const b9 = env.doc.getElementById('dyb-bag-badge');
  env.api.revealBadge();
  env.api.paintBadgeForTest();
  ok(b9.style.visibility !== 'hidden', '⑨ 铺垫：开抽屉前圆钮露脸');

  env.api.manualRefresh();
  const in9 = await waitFor(function () {
    return env.api.ghostStateForTest().active && env.api.pure.panelInfo().open;
  }, 1500);
  ok(in9 && env.doc.getElementById('drawer').getBoundingClientRect().left === 747,
    '⑨ 抽屉正常展开在视口内（left=747、宽 960 贴 vw=1707 右缘）时仍认「开着」');

  /* 等读完自动关：模拟平台 Esc 后 DOM 保留但滑到 left=1691 / right=2651 */
  await waitFor(function () { return env.api.ghostStateForTest().closing || !env.api.ghostStateForTest().active; }, 7000);
  await sleep(700);
  const d9 = env.doc.getElementById('drawer').getBoundingClientRect();
  ok(!!env.doc.getElementById('drawer') && d9.left === 1691 && d9.right === 2651 && d9.width === 960,
    '⑨ 真实现场复现：抽屉 DOM 未卸载且宽高 960×768 不变，整体停在视口右侧外 left=1691 / right=2651');
  ok(env.api.pure.panelInfo().open === false && env.api.pure.panelInfo().offscreen === true && env.api.pure.panelPresent() === false,
    '⑨ 滑出视口外的残留抽屉判 open=false、offscreen=true（不再误判开着）');
  ok(env.api.probe().offscreen === true, '⑨ 诊断 probe() 现场带出 offscreen 线索');

  env.api.tick();
  env.api.paintBadgeForTest();
  ok(b9.style.visibility !== 'hidden', '⑨ 滑出态残留抽屉不再把福袋圆钮藏起来（圆钮恢复可见）');
  ok(env.win.__dycBagPanelOpen === false, '⑨ 公布给自动刷新的 __dycBagPanelOpen 为 false（不再卡自动刷新让路）');
  ok(env.api.snapshot().check.closeNote !== '（没关掉）', '⑨ closeNote 不再卡「（没关掉）」（关抽屉 500ms 复核已认出关闭）');

  /* 复用恢复（新实例避开 3 秒防抖）：页面先残留滑出态抽屉，再手动刷新 → 必须点入口重开并拉回视口 */
  const env9b = await makeEnv({
    drawerWidth: 960,
    rowStatus: '进行中 距结束 02:00',
    timing: { ghostCloseMs: 120 }
  });
  Object.defineProperty(env9b.win, 'innerWidth', { configurable: true, value: 1707 });
  env9b.mountDrawer();
  env9b.parkDrawerOffscreen();
  const entryBefore9 = env9b.clicks.entry;
  env9b.api.manualRefresh();
  const reopenedFresh = await waitFor(function () {
    return env9b.clicks.entry === entryBefore9 + 1 && env9b.doc.getElementById('drawer').getBoundingClientRect().left === 747;
  }, 1500);
  ok(reopenedFresh, '⑨ 页面有滑出残留抽屉时手动刷新照常点入口重开，抽屉回到视口内（不再误判成用户开着而只读不收）');
  env9b.close();

  env.close();

  /* ---------- ⑩ 真机 16:00 报告复现：发福袋/停机/慢关途中抽屉亮在屏幕上的问题闭环 ---------- */

  /* ⑩-A doStop('stuck') 停机且平台前 900ms 拒关：旧版 700ms 硬撤透明把开着的抽屉亮出来 */
  env = await makeEnv({
    rowStatus: '进行中 距结束 03:00',
    timing: { ghostCloseMs: 120, ghostRetryMs: 320 }
  });
  env.api.manualRefresh();
  await waitFor(function () {
    return env.api.ghostStateForTest().active && env.api.ghostStateForTest().sawOpen && !!env.doc.getElementById('drawer');
  }, 1500);
  await sleep(220);
  const w10a = env.watchNoFlash();
  env.refuseCloseFor(900);               // 平台卡壳 900ms：前两次 Esc/关闭按钮都不收
  env.api.doStopForTest('stuck');
  await sleep(780);                      // 已过旧版 700ms 盲撤时刻
  const stuckDrawer = env.doc.getElementById('drawer');
  ok(!!stuckDrawer && env.win.getComputedStyle(stuckDrawer).opacity === '0' && env.api.ghostStateForTest().closing,
    '⑩-A 停机后平台 780ms 仍未关抽屉时，抽屉继续保持 opacity=0（不在此刻裸亮出来）');
  env.unblockClose();
  const closedAfterStop = await waitFor(function () {
    return !env.doc.getElementById('drawer') && !env.api.ghostStateForTest().active && cleanDom(env);
  }, 3000);
  ok(closedAfterStop && w10a.stop() === 0,
    '⑩-A 停机自动补关把自开抽屉关掉、撤净样式，且全程 20ms 采样零次亮屏');

  /* ⑩-B 报告主链路：finishConfirm 内 tick() 自动点了「开始活动」→ 绝不关抽屉、不进 closing */
  env = await makeEnv({
    rowStatus: '活动待开始',
    drawerRowHtml: '<tr id="r1"><td><span>10元店铺红包 ID 8899</span></td><td><span>活动待开始</span><a id="dstart">开始活动</a></td></tr>',
    timing: { ghostCloseMs: 120, reverify: 60000, reverifyWatchdog: 60000, lock: 0 }
  });
  env.api.setAutoForTest(true);
  env.api.setLiveForTest('live');
  env.api.passGapForTest();   // 间隔已过（本组验隐形不关窗，非间隔）
  const w10b = env.watchNoFlash();
  env.api.manualRefresh();
  const clickedInConfirm = await waitFor(function () {
    return env.clicks.dstart >= 1 && env.api.ghostStateForTest().active;
  }, 4500);
  await sleep(100);                       // 跨过原 finishConfirm 收尾那一刻
  ok(clickedInConfirm, '⑩-B 铺垫：确认节拍开抽屉读数时 tick 内自动点击了「开始活动」');
  const st10b = env.api.ghostStateForTest();
  ok(!!env.doc.getElementById('drawer') && st10b.active && !st10b.closing &&
    env.win.getComputedStyle(env.doc.getElementById('drawer')).opacity === '0',
    '⑩-B tick 刚触发开始活动后抽屉不关、不进 closing、继续保持隐形供校验与确认框');
  env.api.doStopForTest('no-effect');     // 收尾清理这一轮 pendingClick
  const bClean = await waitFor(function () {
    return !env.doc.getElementById('drawer') && !env.api.ghostStateForTest().active && cleanDom(env);
  }, 3000);
  ok(bClean && w10b.stop() === 0, '⑩-B 点击校验结束后抽屉在隐形状态下收净、全程零次亮屏');

  /* ⑩-C 关总闸/离页时平台也卡 700ms 拒关：同样保持透明直到关掉 */
  env = await makeEnv({ timing: { ghostCloseMs: 120, ghostRetryMs: 300 } });
  env.api.manualRefresh();
  await waitFor(function () { return env.api.ghostStateForTest().active && env.api.ghostStateForTest().sawOpen; }, 1500);
  await sleep(200);
  const w10c = env.watchNoFlash();
  env.refuseCloseFor(750);
  env.fireWatch({ luckyBag: false });
  await sleep(600);
  const d10c = env.doc.getElementById('drawer');
  ok(d10c && env.win.getComputedStyle(d10c).opacity === '0', '⑩-C 关总闸遇平台 750ms 拒关：开着期间始终保持 opacity=0');
  const gateSlowClean = await waitFor(function () {
    return !env.doc.getElementById('drawer') && !env.api.ghostStateForTest().active && cleanDom(env);
  }, 3000);
  ok(gateSlowClean && w10c.stop() === 0, '⑩-C 平台恢复可关后自动补关并零残留、全程零次亮屏');

  /* ---------- ⑪ 抽屉目击器（只观测不改行为，抓一闪即逝的非隐形抽屉与入口点击来源） ---------- */
  env = await makeEnv({ rowStatus: '进行中 距结束 03:00', timing: { ghostCloseMs: 120 } });
  // 1) 非福袋 role=dialog 弹层在屏幕里出现 → 被记 appear、bag=0
  const otherDlg = env.doc.createElement('div');
  otherDlg.id = 'otherDlg';
  otherDlg.setAttribute('role', 'dialog');
  otherDlg.style.cssText = 'position:fixed;opacity:1;z-index:800';
  otherDlg.textContent = '商品详情弹窗测试';
  env.doc.body.appendChild(otherDlg);
  const gotOtherAppear = await waitFor(function () {
    return env.api.probe().witness.some(function (w) { return w.kind === 'appear' && w.info.bag === 0; });
  }, 1500);
  ok(gotOtherAppear && !!env.doc.getElementById('otherDlg'), '⑪ 非福袋的可见弹窗也会被目击器记录，且不替用户关闭它');

  // 2) 非隐形福袋抽屉（非插件开的）出现 → 记 bag=1、插件开=0，且绝不关闭
  otherDlg.remove();
  await sleep(200);
  env.mountDrawer();
  const gotBagAppear = await waitFor(function () {
    return env.api.probe().witness.some(function (w) { return w.kind === 'appear' && w.info.bag === 1; });
  }, 1500);
  const bagWit = env.api.probe().witness.filter(function (w) { return w.kind === 'appear' && w.info.bag === 1; }).pop();
  ok(gotBagAppear && !!env.doc.getElementById('drawer') && /插件开=0/.test(bagWit.info.ctx),
    '⑪ 非隐形福袋抽屉出现被记录（标记非插件开）且目击器绝不关它');

  // 3) 跨刷新 sessionStorage 写入 + 真人/合成点击区分 + 诊断正文渲染
  const storedWit = JSON.parse(env.win.sessionStorage.getItem('dycBagDrawerWitness') || '[]');
  ok(Array.isArray(storedWit) && storedWit.length >= 2, '⑪ 目击记录已写入 sessionStorage 供刷新后延续追溯');
  env.doc.getElementById('entry').dispatchEvent(new env.win.MouseEvent('click', { bubbles: true }));
  await sleep(80);
  ok(env.api.probe().witness.some(function (w) { return w.kind === 'entry-click' && w.info.trusted === 0; }),
    '⑪ 程序合成点击福袋入口被记为 entry-click(trusted=0)，与真人点击可区分');

  env.win.eval(DIAG_CODE);
  const md11 = await Promise.resolve(env.win.__dycDiag.report());
  ok(typeof md11 === 'string' && md11.indexOf('- 抽屉目击') >= 0 && md11.indexOf('- 采报告瞬间可见大弹层:') >= 0 && md11.indexOf('屏幕出现福袋抽屉') >= 0,
    '⑪ 诊断报告「六、超级福袋」正文直接输出抽屉目击列表（闪退抽屉不再抓不到）');
  env.close();

  // 4) 插件隐形开启的福袋抽屉 opacity=0，绝不能被误记成「屏幕出现可见抽屉」
  env = await makeEnv({ rowStatus: '进行中 距结束 03:00', timing: { ghostCloseMs: 120 } });
  env.api.manualRefresh();
  await waitFor(function () {
    return env.api.ghostStateForTest().active && env.win.getComputedStyle(env.doc.getElementById('drawer') || env.doc.body).opacity === '0' && !!env.doc.getElementById('drawer');
  }, 1500);
  await sleep(300);
  const witGhost = env.api.probe().witness;
  ok(!witGhost.some(function (w) { return w.kind === 'appear'; }) && witGhost.some(function (w) { return w.kind === 'entry-click' && w.info.trusted === 0; }),
    '⑪ 插件隐形抽屉 opacity=0 不被误记为可见抽屉，但其合成开入口点击有据可查（闭合证据链）');
  env.close();

  /* ---------- ⑫ 过渡防淡入漏出 + body 直属独立遮罩 ---------- */
  env = await makeEnv({ rowStatus: '进行中 距结束 03:00', timing: { ghostCloseMs: 120 } });
  /* 构造「抽屉外壳只有 480px（非整屏）直接挂 body + 独立遮罩也直接挂 body」结构 */
  const bodyMask = env.doc.createElement('div');
  bodyMask.id = 'bodyMask';
  bodyMask.style.cssText = 'position:fixed;left:0;top:0;opacity:0.45;z-index:900';
  env.doc.body.appendChild(bodyMask);
  env.win.Element.prototype.getBoundingClientRect = (function (orig) {
    return function () {
      if (this.id === 'bodyMask') return rect(0, 0, 1024, 768);
      return orig.apply(this, arguments);
    };
  })(env.win.Element.prototype.getBoundingClientRect);
  env.api.manualRefresh();
  await waitFor(function () {
    return env.api.ghostStateForTest().active && env.doc.getElementById('drawer') &&
      env.win.getComputedStyle(env.doc.getElementById('drawer')).opacity === '0';
  }, 1500);
  await sleep(100);
  ok(env.win.getComputedStyle(env.doc.getElementById('bodyMask')).opacity === '0' &&
    env.win.getComputedStyle(env.doc.getElementById('bodyMask')).pointerEvents === 'none',
    '⑫ 直接挂在 body 下、与抽屉分离的独立遮罩也被隐藏并穿透');
  ok(env.win.getComputedStyle(env.doc.getElementById('drawer')).transitionProperty === 'transform',
    '⑫ 抽屉透明层 transition-property 限定为 transform（opacity 不走过渡曲线淡入淡出漏光）');
  env.close();

  /* ---------- ⑬ 真机报告复现：外框 960x929@830,0 在深层内层块上方 >14 层、搜索框在另一分支 ---------- */
  /* 抽屉由入口点击触发挂载（保证 openedByUs=true，按我们开的抽屉走完整隐形与收尾）：
   * 内部结构 = [标题/关闭/搜索框分支] + [18 层 nest 包裹 → deepBlock(最小面积块)] */
  function buildDeepInnerHtml() {
    let s = '<div class="qwrap"><div id="dTitle" style="font-weight:700">管理超级福袋活动</div>' +
      '<button id="dCloseBtn" type="button">关闭</button><div class="qwrap"><div class="qwrap">' +
      '<input id="q" placeholder="请输入奖品名称"></div></div></div>';
    let open = '', close = '';
    for (let i = 0; i < 18; i++) { open += '<div class="nest">'; close = '</div>' + close; }
    s += open + '<div id="deepBlock"><div>活动状态 奖品信息 创建活动</div><table><tbody>' +
      '<tr id="r1"><td>10元店铺红包 ID 8899 福袋</td><td>进行中 距结束 03:00</td></tr></tbody></table>' +
      '<button id="dstart" type="button" style="display:none">占位</button></div>' + close;
    return s;
  }
  env = await makeEnv({ drawerHtmlOverride: buildDeepInnerHtml, timing: { ghostCloseMs: 120 } });
  Object.defineProperty(env.win, 'innerWidth', { configurable: true, value: 1707 });
  Object.defineProperty(env.win, 'innerHeight', { configurable: true, value: 929 });
  env.win.Element.prototype.getBoundingClientRect = (function (orig) {
    return function () {
      if (this.id === 'drawer') return rect(830, 0, 960, 929);
      if (this.id === 'q') return rect(882, 90, 320, 32);
      if (this.id === 'dTitle') return rect(854, 16, 400, 22);
      if (this.id === 'dCloseBtn') return rect(1200, 20, 60, 24);
      if (this.id === 'deepBlock') return rect(850, 200, 900, 300);
      if (this.className === 'nest') return rect(845, 180, 920, 360);
      if (this.className === 'qwrap') return rect(860, 85, 360, 42);
      return orig.apply(this, arguments);
    };
  })(env.win.Element.prototype.getBoundingClientRect);

  /* 启动 20ms 连续零亮屏监控（采到第一次 drawer 出现即开始盯到会话结束），同时盯住 #drawer 与祖先链 */
  let everPanelLit = 0, samplesSeen = 0;
  const monitor = setInterval(function () {
    const d = env.doc.getElementById('drawer');
    if (!d) return;
    samplesSeen++;
    try {
      if (parseFloat(env.win.getComputedStyle(d).opacity || '1') >= 0.05 && env.api.ghostStateForTest().active) everPanelLit++;
    } catch (eM) {}
  }, 20);

  env.api.manualRefresh();
  const deepSawLitChain = await waitFor(function () {
    const d = env.doc.getElementById('drawer');
    return samplesSeen > 0 && (!d || !env.doc.getElementById('gWrap'));
  }, 6000);
  clearInterval(monitor);
  await sleep(150);
  ok(everPanelLit === 0 && deepSawLitChain, '⑬ 深层锚点场景下抽屉最外层面板从出现到关闭全程 opacity=0（20ms 采样零亮屏，次数=' + samplesSeen + '）');
  const deepWit = env.api.probe().witness.filter(function (w) { return w.kind === 'appear'; });
  ok(deepWit.length === 0, '⑬ 整个隐形期间目击器零可见抽屉记录（不再出现 960x929@830,0 外壳漏隐）' + (deepWit.length ? '：' + JSON.stringify(deepWit[0].info.rect) : ''));
  ok(!env.doc.getElementById('gWrap') && !env.doc.body.getAttribute('data-dyc-bag-ghost') &&
    env.doc.body.style.opacity !== '0',
    '⑬ 收尾后抽屉关净零残留，且 body 从未被压透明（安全护栏不误伤全屏）');
  env.close();

  /* ---------- ⑭ wrap 下兄弟层 / 锚点短暂空窗 / wrap 致目击失明（真机 16:45 刷新后复现现场） ---------- */
  /* ⑭-A：同一 portal wrap 下除锚点链外还有一层可见兄弟壳 #sibLayer → 也必须被压透明 */
  env = await makeEnv({ emptyShell: true, timing: { panelReadMs: 1300, ghostCloseMs: 120 } });
  env.win.Element.prototype.getBoundingClientRect = (function (orig) {
    return function () {
      if (this.id === 'sibLayer') return rect(830, 0, 960, 929);
      return orig.apply(this, arguments);
    };
  })(env.win.Element.prototype.getBoundingClientRect);
  env.api.manualRefresh();
  await waitFor(function () { return !!env.doc.getElementById('gWrap') && env.api.ghostStateForTest().active; }, 800);
  const sib = env.doc.createElement('div');
  sib.id = 'sibLayer';
  sib.style.cssText = 'position:fixed;left:830px;top:0;width:960px;height:929px;background:#fff;opacity:1;z-index:1002';
  sib.innerHTML = '<input placeholder="请输入关键词" style="position:static"><div>活动配置面板</div>';
  env.doc.getElementById('gWrap').appendChild(sib);
  let sibLit = 0;
  const ivSib = setInterval(function () {
    const el = env.doc.getElementById('sibLayer');
    if (el && env.api.ghostStateForTest().active && parseFloat(env.win.getComputedStyle(el).opacity || '1') >= 0.05) sibLit++;
  }, 20);
  await sleep(800);
  clearInterval(ivSib);
  ok(env.api.ghostStateForTest().active && sibLit === 0,
    '⑭-A 抽屉 portal 外壳下的非锚点兄弟分支层也被压透明（采样亮屏次数=' + sibLit + '）');
  env.api.stopGhostForTest(0);
  env.unblockClose();
  env.close();

  /* ⑭-B：已有过锚点（sawOpen）后抽屉内短暂骨架刷新 900ms（无搜索框/无特征词，外壳仍在）→ 不得提前裸撤透明 */
  env = await makeEnv({ emptyShell: true, timing: { panelReadMs: 2600, ghostCloseMs: 120, ghostGraceMs: 400 } });
  env.api.manualRefresh();
  await waitFor(function () {
    return env.api.ghostStateForTest().active && env.api.ghostStateForTest().sawOpen && !!env.doc.getElementById('drawer');
  }, 1200);
  const drawerB = env.doc.getElementById('drawer');
  drawerB.innerHTML = '<div id="skelBox">加载中</div>';
  let bLit = 0, bTicks = 0, bStoppedEarly = false;
  const ivB = setInterval(function () {
    bTicks++;
    const d = env.doc.getElementById('drawer');
    if (!env.api.ghostStateForTest().active) bStoppedEarly = true;
    if (d && parseFloat(env.win.getComputedStyle(d).opacity || '1') >= 0.05) bLit++;
  }, 20);
  await sleep(900);
  clearInterval(ivB);
  ok(!bStoppedEarly && bLit === 0 && !!env.doc.getElementById('drawer'),
    '⑭-B 抽屉短暂 loading 无锚点 900ms 期间隐形不提前退出、外壳持续透明（亮屏=' + bLit + '，早退=' + bStoppedEarly + '）');
  /* 恢复行让手动刷新自然收尾，确认最终干净关净 */
  env.doc.getElementById('drawer').innerHTML =
    '<div id="dTitle">管理超级福袋活动</div><input id="q" placeholder="请输入奖品名称">' +
    '<table><tbody><tr><td>10元福袋</td><td>进行中 距结束 03:00</td></tr></tbody></table>';
  await sleep(600);
  env.api.stopGhostForTest(0);
  env.close();

  /* ⑭-C：目击器诚实性——wrap 属性本身没有 opacity:0，wrap 下可见的 role=dialog 必须被记录，不能被当成已隐形漏记 */
  env = await makeEnv({});
  env.win.Element.prototype.getBoundingClientRect = (function (orig) {
    return function () {
      if (this.id === 'wWrap') return rect(0, 0, 1024, 768);
      if (this.id === 'wDlg') return rect(830, 0, 960, 929);
      return orig.apply(this, arguments);
    };
  })(env.win.Element.prototype.getBoundingClientRect);
  const wWrap = env.doc.createElement('div');
  wWrap.id = 'wWrap';
  wWrap.style.cssText = 'position:fixed;left:0;top:0;z-index:1000';
  wWrap.setAttribute('data-dyc-bag-ghost', 'wrap');
  const wDlg = env.doc.createElement('div');
  wDlg.id = 'wDlg';
  wDlg.setAttribute('role', 'dialog');
  wDlg.style.cssText = 'position:fixed;left:830px;top:0;width:960px;height:929px;background:#fff;opacity:1;z-index:1001';
  wDlg.textContent = '管理超级福袋活动 可见测试弹层';
  wWrap.appendChild(wDlg);
  env.doc.body.appendChild(wWrap);
  const sawUnderWrap = await waitFor(function () {
    return env.api.probe().witness.some(function (w) { return w.kind === 'appear'; });
  }, 1500);
  ok(sawUnderWrap && !!env.doc.getElementById('wDlg') && !env.api.ghostStateForTest().active,
    '⑭-C wrap 祖先下未贴 opacity:0 的可见弹层不再被目击器误判为已隐形（照常记录且不关闭）');
  env.close();

  /* ---------- ⑮ 浮动控件窗口避让边界：幽灵抽屉不藏按钮，真实可见弹窗照常让位（用户拍板 A） ---------- */
  env = await makeEnv({ rowStatus: '进行中 距结束 03:00', timing: { panelReadMs: 2000, ghostCloseMs: 120 } });
  const simBtn = env.doc.createElement('div');
  simBtn.id = 'simFloatBtn';
  simBtn.style.cssText = 'position:fixed;left:930px;top:650px;width:53px;height:53px;z-index:2147483000;visibility:visible';
  env.doc.body.appendChild(simBtn);
  env.win.Element.prototype.getBoundingClientRect = (function (orig) {
    return function () {
      if (this.id === 'simFloatBtn') return rect(930, 650, 53, 53);
      if (this.id === 'innerMenu15') return rect(900, 620, 200, 120);
      if (this.id === 'realModal15') return rect(600, 500, 600, 400);
      return orig.apply(this, arguments);
    };
  })(env.win.Element.prototype.getBoundingClientRect);
  env.win.dycOverlayGuard.bind(simBtn);

  env.api.manualRefresh();
  await waitFor(function () {
    return env.api.ghostStateForTest().active && env.doc.getElementById('drawer') &&
      !!env.doc.getElementById('drawer').getAttribute('data-dyc-bag-ghost');
  }, 1500);
  /* 隐形会话期间往抽屉内部再塞一个自身 opacity=1 的 auxo-dropdown 子层（跨组透明度穿透模拟） */
  const innerMenu = env.doc.createElement('div');
  innerMenu.id = 'innerMenu15';
  innerMenu.className = 'auxo-dropdown';
  innerMenu.style.cssText = 'position:fixed;left:900px;top:620px;width:200px;height:120px;opacity:1;z-index:2000';
  env.doc.getElementById('drawer').appendChild(innerMenu);
  await sleep(700);
  ok(env.win.dycOverlayGuard.covers(env.doc.getElementById('simFloatBtn').getBoundingClientRect()) === false &&
    env.win.getComputedStyle(simBtn).visibility !== 'hidden',
    '⑮ 福袋隐形抽屉开启时（含 wrap 壳与内部子下拉层）叠加避让控件不判遮挡、不隐身');
  const badge15 = env.doc.getElementById('dyb-bag-badge');
  ok(badge15 ? env.win.getComputedStyle(badge15).visibility !== 'hidden' : true,
    '⑮ 福袋圆钮在隐形会话期间同样保持可见不隐身');

  env.api.stopGhostForTest(0);
  env.unblockClose();
  env.unmountDrawer();
  await sleep(300);
  const realModal = env.doc.createElement('div');
  realModal.id = 'realModal15';
  realModal.className = 'auxo-modal';
  realModal.setAttribute('role', 'dialog');
  realModal.style.cssText = 'position:fixed;left:600px;top:500px;width:600px;height:400px;background:#fff;opacity:1;z-index:1500';
  env.doc.body.appendChild(realModal);
  env.win.dycOverlayGuard.invalidate();
  await sleep(350);
  ok(env.win.dycOverlayGuard.covers(simBtn.getBoundingClientRect()) === true &&
    env.win.getComputedStyle(simBtn).visibility === 'hidden',
    '⑮ 非隐形的平台可见弹窗盖住控件时仍照常让位隐藏（只豁免隐形抽屉）');
  realModal.remove();
  env.win.dycOverlayGuard.unbind(simBtn);
  env.close();

  /* ---------- ⑯ 关窗回弹守卫（真机 17:11 报告：手动刷新关窗还原 1.12s 后抽屉无人点入口自行弹回亮屏） ---------- */
  /* ⑯-A：我们关窗后非用户操作又挂出抽屉 → 绘制前微任务即透明，并隐形关净 */
  env = await makeEnv({ rowStatus: '进行中 距结束 03:00', timing: { ghostCloseMs: 100, bounceGuardMs: 4000 } });
  env.api.manualRefresh();
  const firstClosed = await waitFor(function () {
    return !env.api.ghostStateForTest().active && !env.doc.getElementById('gWrap');
  }, 4000);
  ok(firstClosed, '⑯-A 前置：第一轮手动刷新正常隐形关窗并还原');
  await sleep(350);   // 排干关窗尾部的 200ms 补关定时器（模拟真机关窗后 1.12s 才回弹的时刻）
  /* 模拟平台内部状态同步回弹：不点入口、不走 startGhost，直接把可见抽屉 DOM 重新插回页面 */
  const wBounce = env.watchNoFlash();     // 从回弹 DOM 插入前一拍就启动 20ms 连续亮屏监控
  env.mountDrawer();
  await Promise.resolve();
  await Promise.resolve();
  await sleep(5);
  const bounceGhost = env.api.ghostStateForTest();
  const bounceNode = env.doc.getElementById('drawer');
  const bounceOpacity = bounceNode ? env.win.getComputedStyle(bounceNode).opacity : 'gone';
  ok(bounceGhost.active && (!bounceNode || bounceOpacity === '0'),
    '⑯-A 回弹抽屉挂载后微任务内立即接管隐形（active=' + bounceGhost.active + ', 节点状态=' + (bounceNode ? 'opacity=' + bounceOpacity : '已在透明态关闭') + '）');
  const bounceClosedAgain = await waitFor(function () { return !env.doc.getElementById('gWrap'); }, 3500);
  const bounceLitAfter = wBounce.stop();
  await sleep(700);
  ok(bounceClosedAgain && bounceLitAfter === 0 && !env.api.ghostStateForTest().active && cleanDom(env),
    '⑯-A 回弹抽屉被隐形重新关净，全程零亮屏且收尾零残留（未走 5 秒慢速兜底）');
  env.close();

  /* ⑯-B：守卫窗内你亲手点入口 → 守卫立即解除，抽屉照常可见、不隐不关 */
  env = await makeEnv({ rowStatus: '进行中 距结束 03:00', timing: { ghostCloseMs: 100, bounceGuardMs: 4000 } });
  env.api.manualRefresh();
  await waitFor(function () { return !env.api.ghostStateForTest().active && !env.doc.getElementById('gWrap'); }, 4000);
  await sleep(350);
  env.api.userClickEntryForTest();          // 模拟真人捕获阶段点击入口（更新 userBagOpenAt）
  env.mountDrawer();
  await sleep(650);
  ok(!env.api.ghostStateForTest().active && !!env.doc.getElementById('drawer') &&
    env.win.getComputedStyle(env.doc.getElementById('drawer')).opacity !== '0',
    '⑯-B 用户在关窗守卫窗内亲手点入口后打开的抽屉不被守卫隐藏或关闭');
  env.close();

  /* ⑯-C：守卫时间窗过期后出现的抽屉不干涉 */
  env = await makeEnv({ rowStatus: '进行中 距结束 03:00', timing: { ghostCloseMs: 100, bounceGuardMs: 500 } });
  env.api.manualRefresh();
  await waitFor(function () { return !env.api.ghostStateForTest().active && !env.doc.getElementById('gWrap'); }, 4000);
  await sleep(350);
  await sleep(850);
  env.mountDrawer();
  await sleep(400);
  ok(!env.api.ghostStateForTest().active && !!env.doc.getElementById('drawer') &&
    env.win.getComputedStyle(env.doc.getElementById('drawer')).opacity !== '0',
    '⑯-C 超出关窗回弹守卫窗口后出现的抽屉不受干涉');
  env.close();

  /* ---------- ⑰ 首刷 dialog 壳先于输入框挂载 + 25ms 补标窗口（17:23 报告 17:21:41.465 appear 复现） ---------- */
  env = await makeEnv({ rowStatus: '进行中 距结束 03:00', preUserModal: true, timing: { ghostCloseMs: 120, panelReadMs: 1800 } });
  const userDlgBefore = env.doc.getElementById('userModal');   // 会话开始前就存在的用户弹窗，绝不能被隐
  env.api.manualRefresh();
  await waitFor(function () { return env.api.ghostStateForTest().active && !!env.doc.getElementById('drawer'); }, 1500);
  /* 先插一个普通元素触发一次 DOM 补标（进入旧版 25ms 节流间隔内） */
  const t0Bump = env.doc.createElement('i');
  env.doc.body.appendChild(t0Bump);
  await Promise.resolve();
  /* 8ms 后平台在 body 下另挂一个 role=dialog 抽屉壳（标题不含 DRAWER_MARKS，内部还没有搜索框） */
  await sleep(8);
  const dlgShell = env.doc.createElement('div');
  dlgShell.id = 'dlgShell17';
  dlgShell.setAttribute('role', 'dialog');
  dlgShell.style.cssText = 'position:fixed;left:978px;top:0;width:960px;height:929px;background:#fff;opacity:1;z-index:1500';
  dlgShell.textContent = '管理超级福袋活动审核中、审核驳回的活动不在此页面展示，查询全部';
  env.doc.body.appendChild(dlgShell);
  let shellLit = 0;
  const ivShell = setInterval(function () {
    const d = env.doc.getElementById('dlgShell17');
    if (d && parseFloat(env.win.getComputedStyle(d).opacity || '1') >= 0.05) shellLit++;
  }, 10);
  env.win.Element.prototype.getBoundingClientRect = (function (orig) {
    return function () {
      if (this.id === 'dlgShell17') return rect(978, 0, 960, 929);
      return orig.apply(this, arguments);
    };
  })(env.win.Element.prototype.getBoundingClientRect);
  await Promise.resolve();
  await Promise.resolve();
  await sleep(3);    // 距插入约 11ms（旧版 25ms 定时器还没跑），浏览器早已能画一帧
  ok(env.win.getComputedStyle(dlgShell).opacity === '0',
    '⑰ 无搜索框的 role=dialog 抽屉标题壳（不在祖先链、非全宽 wrap）在插入后当次微任务即 opacity=0（当前=' + env.win.getComputedStyle(dlgShell).opacity + '）');
  await sleep(350);
  clearInterval(ivShell);
  ok(shellLit === 0 && env.win.getComputedStyle(userDlgBefore).opacity !== '0' &&
    !env.api.probe().witness.some(function (w) { return w.kind === 'appear' && w.info.title.indexOf('审核中') >= 0; }),
    '⑰ 整个壳存活期零亮屏、目击器不误报，且会话前已存在的用户弹窗完全不受影响');
  env.api.stopGhostForTest(0);
  env.close();

  /* ---------- ⑱ 纯属性翻转无节点增删的抽屉目击 + 内联 !important 抗优先级覆盖与恢复（用户实证仍见抽屉而目击 0 条） ---------- */
  /* ⑱-A：抽屉节点预先就在 DOM 里 display:none，只靠改 style.display 显示（零 childList 增删）→ 目击器必须抓到 */
  env = await makeEnv({ rowStatus: '进行中 距结束 03:00' });
  env.mountDrawer();
  const preW = env.doc.getElementById('gWrap');
  const preD = env.doc.getElementById('drawer');
  preW.style.display = 'none';
  preD.style.display = 'none';
  await sleep(2300);   // 越过首屏 50/800/2000ms 三次一次性补拍，之后无节点增删就不应有其他触发源（暴露旧盲区）
  const witBefore18 = env.api.probe().witness.filter(function (w) { return w.kind === 'appear' && w.info.bag === 1; }).length;
  /* 纯改属性显示，不插入不删除任何 DOM 节点 */
  preW.style.display = 'block';
  preD.style.display = 'block';
  const sawAttrOnlyShow = await waitFor(function () {
    return env.api.probe().witness.filter(function (w) { return w.kind === 'appear' && w.info.bag === 1; }).length > witBefore18;
  }, 1800);
  ok(sawAttrOnlyShow && env.win.getComputedStyle(preD).display === 'block',
    '⑱-A 常驻抽屉节点只改 style/class 属性拉出来（零节点增删）时，目击器也能抓到可见记录');
  env.close();

  /* ⑱-B：节点自带内联 opacity:0.6 !important（或高优先级样式）时，内联透明仍能压成 0，收尾后原内联值恢复 */
  env = await makeEnv({ rowStatus: '进行中 距结束 03:00', timing: { ghostCloseMs: 100 } });
  const styleRule = env.doc.createElement('style');
  styleRule.textContent = '#drawer{opacity:1 !important;}';
  env.doc.head.appendChild(styleRule);
  env.mountDrawer();
  const dB = env.doc.getElementById('drawer');
  dB.style.setProperty('opacity', '0.6', 'important');
  /* 不预置显示避免提前开：先移掉 drawer 再手动触发入口开（保证插件自己开） */
  env.unmountDrawer();
  env.doc.getElementById('entry').addEventListener('click', function once18() {
    env.mountDrawer();
    const nd = env.doc.getElementById('drawer');
    nd.style.setProperty('opacity', '0.6', 'important');
  });
  env.api.manualRefresh();
  const tag18 = await waitFor(function () {
    return env.api.ghostStateForTest().active && !!env.doc.getElementById('drawer') &&
      env.doc.getElementById('drawer').getAttribute('data-dyc-bag-ghost') === 'panel';
  }, 1500);
  await sleep(80);
  const dTag18 = env.doc.getElementById('drawer');
  ok(tag18 && dTag18 && env.win.getComputedStyle(dTag18).opacity === '0' &&
    dTag18.style.getPropertyPriority('opacity') === 'important',
    '⑱-B 平台带 opacity:1!important/内联 0.6!important 时，幽灵面板内联 opacity:0!important 依然压成全透明');
  /* 关闭动画不卸节点的环境验证内联样式原值恢复：先让它读完不关（直接 stopGhostForTest 还原样式） */
  env.unblockClose();
  env.api.stopGhostForTest(0);
  await sleep(30);
  const dAfter18 = env.doc.getElementById('drawer');
  ok(!dAfter18 || dAfter18.style.getPropertyValue('opacity') === '0.6',
    '⑱-B 撤隐形后节点原内联 opacity（0.6）被精确还原，不留内联残留');
  env.close();

  /* ---------- ⑲ 无输入框回弹壳纯属性拉出（真机 17:50:18.014 appear 场景）与 wrap 容器不误报 ---------- */
  /* ⑲-A：平台常驻 .buyin-drawer 壳（内含 .buyin-drawer-content-wrapper + 审核中标题，无搜索框/无 DRAWER_MARKS）
   * 一直挂在 DOM 里 display:none；关窗后只靠改 style.display 拉出来（零 childList 增删）→ 守卫须在当次微任务隐形收掉 */
  env = await makeEnv({ rowStatus: '进行中 距结束 03:00', timing: { ghostCloseMs: 100, bounceGuardMs: 5000 } });
  Object.defineProperty(env.win, 'innerWidth', { configurable: true, value: 1707 });
  Object.defineProperty(env.win, 'innerHeight', { configurable: true, value: 929 });
  env.win.Element.prototype.getBoundingClientRect = (function (orig) {
    return function () {
      if (this.id === 'bWrap19') return this.style.display === 'none' ? rect(0, 0, 0, 0) : rect(0, 0, 1707, 929);
      if (this.id === 'bPanel19') return env.doc.getElementById('bWrap19') && env.doc.getElementById('bWrap19').style.display === 'none' ? rect(0, 0, 0, 0) : rect(1030, 0, 960, 929);
      if (this.id === 'bTitle19') return env.doc.getElementById('bWrap19') && env.doc.getElementById('bWrap19').style.display === 'none' ? rect(0, 0, 0, 0) : rect(1054, 16, 700, 22);
      return orig.apply(this, arguments);
    };
  })(env.win.Element.prototype.getBoundingClientRect);
  (function mountPersistentBounceShell() {
    const doc = env.doc;
    const w = doc.createElement('div');
    w.id = 'bWrap19';
    w.className = 'buyin-drawer buyin-drawer-right';
    w.style.cssText = 'position:fixed;left:0;top:0;display:none;z-index:1000';
    const p = doc.createElement('div');
    p.id = 'bPanel19';
    p.className = 'buyin-drawer-content-wrapper';
    p.style.cssText = 'position:fixed;top:0;background:#fff;opacity:1;z-index:1001';
    const h = doc.createElement('div');
    h.id = 'bTitle19';
    h.textContent = '管理超级福袋活动审核中、审核驳回的活动不在此页面展示';
    p.appendChild(h);
    w.appendChild(p);
    doc.body.appendChild(w);
    doc.addEventListener('keydown', function (e) {
      if (e.key === 'Escape') w.style.display = 'none';   // 平台常驻 DOM 关窗只隐藏不卸载
    });
  })();
  env.api.manualRefresh();
  await waitFor(function () { return !env.api.ghostStateForTest().active && !env.doc.getElementById('gWrap'); }, 4000);
  await sleep(350);
  const wShellB = env.watchNoFlash();   // 通用监控盯 #drawer；另盯 #bPanel19
  let bPanelLit = 0;
  const ivBp = setInterval(function () {
    const p = env.doc.getElementById('bPanel19');
    if (p && parseFloat(env.win.getComputedStyle(p).opacity || '1') >= 0.05 && env.doc.getElementById('bWrap19').style.display !== 'none') bPanelLit++;
  }, 15);
  /* 纯改属性拉出壳：无输入框、无节点增删 */
  env.doc.getElementById('bWrap19').style.display = 'block';
  await Promise.resolve();
  await Promise.resolve();
  await sleep(10);
  ok(env.api.ghostStateForTest().active, '⑲-A 无输入框的纯属性回弹壳在拉出后当次微任务即被守卫接管（不等 200ms 巡检）');
  const bpClosed = await waitFor(function () {
    return env.doc.getElementById('bWrap19').style.display === 'none';
  }, 3500);
  clearInterval(ivBp);
  const bpLitFrames = bPanelLit;
  wShellB.stop();
  await sleep(600);
  ok(bpClosed && bpLitFrames === 0 && !env.api.ghostStateForTest().active,
    '⑲-A 回弹壳在面板级 opacity=0 保护下被重新关净，全程零亮屏（亮屏采样次数=' + bpLitFrames + '，关净=' + bpClosed + '）');
  env.close();

  /* ⑲-B：带 buyin-drawer 类名的全屏 wrap 外壳（自身被贴 wrap 标签、内部子层已透明）不被目击器当可见面板误报 */
  env = await makeEnv({ rowStatus: '进行中 距结束 03:00', timing: { panelReadMs: 1500, ghostCloseMs: 120 } });
  env.api.manualRefresh();
  await waitFor(function () {
    const w = env.doc.getElementById('gWrap');
    return env.api.ghostStateForTest().active && w && (w.getAttribute('data-dyc-bag-ghost') === 'wrap');
  }, 1200);
  const gwWrap = env.doc.getElementById('gWrap');
  if (gwWrap) gwWrap.className = 'buyin-drawer buyin-drawer-right';   // 模拟真机全屏外壳类名（触发类名补扫规则）
  await sleep(700);
  const wrapWit = env.api.probe().witness.filter(function (w) { return w.kind === 'appear' && w.info.bag === 1; });
  ok(wrapWit.length === 0,
    '⑲-B 已贴 wrap 的全屏抽屉外壳（内部内容已透明）不会被目击器误记成可见福袋抽屉（误报数=' + wrapWit.length + '）');
  env.api.stopGhostForTest(0);
  env.close();

  /* ============================================================
   * ⑳ 面板不压浮动按钮与悬停气泡（2027-01-02 用户截图：面板右缘切掉黑气泡左半截）
   * ============================================================ */
  env = await makeEnv({ watch: true });
  const win20 = env.win, doc20 = env.doc;
  Object.defineProperty(win20, 'innerWidth', { configurable: true, value: 1707 });
  Object.defineProperty(win20, 'innerHeight', { configurable: true, value: 929 });
  let tipW20 = 190;
  const bx20 = 1629, by20 = 651.4;   // 圆钮左上（right=18, bottom=217.6）
  const bcx20 = bx20 + 30;
  function hit(a, b) {
    const ox = Math.min(a.left + a.w, b.left + b.width) - Math.max(a.left, b.left);
    const oy = Math.min(a.top + a.h, b.top + b.height) - Math.max(a.top, b.top);
    return ox > 0 && oy > 0;
  }
  const origRect20 = win20.Element.prototype.getBoundingClientRect;
  win20.Element.prototype.getBoundingClientRect = function () {
    if (this.id === 'dyb-bag-badge') return rect(bx20, by20, 60, 60);
    const host20 = this.getRootNode && this.getRootNode().host;
    if (host20 && host20.id === 'dyb-bag-badge' && this.classList.contains('tip')) {
      return rect(bcx20 - tipW20 / 2, by20 - 10 - 28, tipW20, 28);
    }
    if (this.id === 'btt20') return rect(1632.6, 759.2, 52.8, 52.8);
    if (this.id === 'btb20') return rect(1634.2, 820.2, 52.8, 52.8);
    if (this.id === 'dyb-test-float20') return rect(1290, 500, 56, 56);
    return origRect20.apply(this, arguments);
  };
  doc20.body.insertAdjacentHTML('beforeend',
    '<button id="btt20" style="position:fixed;width:52.8px;height:52.8px;visibility:visible">上</button>' +
    '<button id="btb20" style="position:fixed;width:52.8px;height:52.8px;visibility:visible">下</button>');
  env.api.togglePanel();
  const ph20 = doc20.getElementById('dyb-bag-panel');
  Object.defineProperty(ph20, 'offsetWidth', { configurable: true, value: 250 });
  Object.defineProperty(ph20, 'offsetHeight', { configurable: true, get: function () { var mx = ph20.shadowRoot.querySelector('.p').style.maxHeight; var cssMax = (win20.innerHeight || 768) - 16; return mx ? Math.min(520, cssMax, parseFloat(mx)) : Math.min(520, cssMax); } });
  env.api.placePanel();
  function panelRect20() {
    const l = parseFloat(ph20.style.left) || 0, t = parseFloat(ph20.style.top) || 0;
    return { left: l, top: t, w: 250, h: ph20.offsetHeight };
  }
  function tipRect20() { return { left: bcx20 - tipW20 / 2, top: by20 - 10 - 28, width: tipW20, height: 28 }; }
  function allClean20() {
    const pr = panelRect20();
    const badgeR = { left: bx20, top: by20, width: 60, height: 60 };
    const bttR = { left: 1632.6, top: 759.2, width: 52.8, height: 52.8 };
    const btbR = { left: 1634.2, top: 820.2, width: 52.8, height: 52.8 };
    return !hit(pr, badgeR) && !hit(pr, tipRect20()) && !hit(pr, bttR) && !hit(pr, btbR) &&
      pr.left >= 0 && pr.top >= 0 && pr.left + pr.w <= 1707 && pr.top + pr.h <= 929;
  }
  ok(allClean20() && doc20.getElementById('btt20').style.visibility === 'visible',
     '⑳ 面板与圆钮、长气泡、上下滑浮动按钮全部零相交（不压按钮也不靠藏按钮）');
  const cleanLeft20 = parseFloat(ph20.style.left);
  tipW20 = 240;   // 气泡文案变长 → 保护区变宽
  env.api.placePanel();
  ok(allClean20(), '⑳ 气泡文案变宽后重摆仍零相交');
  env.api.placePanel();
  const baseLeftBeforeExtra = parseFloat(ph20.style.left);
  doc20.body.insertAdjacentHTML('beforeend', '<div id="dyb-test-float20" style="position:fixed;width:56px;height:56px;visibility:visible;z-index:10">浮</div>');
  env.api.placePanel();
  const prExtra = panelRect20();
  const extraR = { left: 1290, top: 500, width: 56, height: 56 };
  const avoidedExtra = !hit(prExtra, extraR) && Math.abs(prExtra.left - baseLeftBeforeExtra) > 5;
  doc20.getElementById('dyb-test-float20').style.visibility = 'hidden';
  env.api.placePanel();
  ok(avoidedExtra && parseFloat(ph20.style.left) === baseLeftBeforeExtra,
     '⑳ 可见浮动按钮出现时面板让开（离开原位），它隐藏后不再强行避让（回到原避让位）');
  const pureAv = env.api.pure.avoidButtonZones(500, 100, 250, 300, [{ left: 480, top: 80, w: 300, h: 340 }], 1200, 800);
  ok(pureAv.left + 250 <= 480 && pureAv.top >= 0, '⑳ 纯函数 avoidButtonZones 挪到保护区左侧零相交');
  Object.defineProperty(win20, 'innerWidth', { configurable: true, value: 320 });
  Object.defineProperty(win20, 'innerHeight', { configurable: true, value: 240 });
  env.api.placePanel();
  const prTiny = panelRect20();
  ok(prTiny.left >= 0 && prTiny.top >= 0 && prTiny.left + 250 <= 320 && prTiny.top + prTiny.h <= 240,
     '⑳ 超窄超矮视口下面板始终完整不越界');
  env.api.togglePanel();
  env.close();

  console.log('');
  console.log('通过 ' + pass + ' 项' + (failures.length ? '，失败 ' + failures.length + ' 项' : '，全部通过'));
  if (failures.length) {
    failures.forEach(function (f) { console.log('   ✗ ' + f); });
  }
  process.exit(failures.length ? 1 : 0);
})();
