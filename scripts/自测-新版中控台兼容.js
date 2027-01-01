/**
 * 自测 · 新版中控台兼容（反馈 #182 / #183 / #184 / #185 / #186 · 2027-01-01 更新）
 * ============================================================
 * 被测文件：src/live/auto-loop-lecture.js、src/content/live-state.js
 *
 * 覆盖这些用户口径：
 *   A. 新版播前准备页（顶部模块页签含「直播商品 187个」+ 商品面板页签叫「上架商品 187」）：
 *      · 锚点必须落在商品面板标题行（panelHeader），不能被顶部模块页签栏抢走；
 *      · 胶囊固定在【上架商品 / 待上架商品】所在面板标题行（定位按钮上一行）动作区、自动刷新灯左侧；
 *      · 未开播 / 开播 / 状态判不出都常驻显示（2027-01-01 用户拍板，覆盖旧「开播后才显示」）；
 *      · 胶囊末端「开启 / 停止」小按钮保留，状态翻转不强关已打开的设置面板。
 *   B. 旧版布局（页签仍叫「直播商品 / 待上架商品」）：
 *      · 保持原显示口径 —— 不需要直播信号，锚点命中就显示在面板标题行里。
 *   C. 新版播前页文案「暂未开始直播」「立即开播」能被 liveState 认成 prelive（#183）。
 *
 * 用法：node scripts/自测-新版中控台兼容.js
 */

'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const SRC_UNDER_TEST = ['src/live/auto-loop-lecture.js', 'src/content/live-state.js',
  'src/live/auto-refresh.js', 'src/content/overlay-guard.js', 'src/content/diag.js'];
const ROOT = path.resolve(__dirname, '..');
const lecture = fs.readFileSync(path.join(ROOT, SRC_UNDER_TEST[0]), 'utf8');
const liveState = fs.readFileSync(path.join(ROOT, SRC_UNDER_TEST[1]), 'utf8');
const autoRefresh = fs.readFileSync(path.join(ROOT, SRC_UNDER_TEST[2]), 'utf8');
const overlayGuardSrc = fs.readFileSync(path.join(ROOT, SRC_UNDER_TEST[3]), 'utf8');
const diagSrc = fs.readFileSync(path.join(ROOT, SRC_UNDER_TEST[4]), 'utf8');

/* 新版播前准备页（#182/#183 反馈页结构节选） */
const NEW_PAGE = `
  <div class="preparationHeader-d32588">
    <div class="heading-d32588">
      <span class="title-d32588">直播中控台</span>
      <span class="status-d32588">未直播</span>
    </div>
    <div class="modules-d32588">
      <button class="module-d32588"><span>直播商品</span><span>187个</span></button>
      <button class="module-d32588"><span>画面装修</span></button>
      <button class="module-d32588"><span>营销互动</span></button>
      <button class="module-d32588"><span>评论回复</span></button>
    </div>
  </div>
  <div class="comment-body">
    <div class="noLiveData-cf639a"><div class="text-cf639a">暂未开始直播</div></div>
  </div>
  <div class="footerAnchor-d32588">
    <div class="footer-d32588"><button><span>立即开播</span></button></div>
  </div>
  <div class="goodsHeader-b29860 live-control-filter-live">
    <div class="header-b29860">
      <div id="dyc-toolbar">
        <span class="dyc-tool" data-dyc-tool="liveLocate" title="商品序号定位">
          <div id="dyb-nav-box">
            <input id="dyb-nav-input" type="text">
            <button id="dyb-nav-go" type="button">定位</button>
            <span class="dyb-nav-count">共 187 个商品</span>
          </div>
        </span>
      </div>
      <div class="actions-b29860">
        <button class="dyc-cartpaste-btn">粘贴加车</button>
      </div>
    </div>
  </div>
  <div class="goodsPanel-da5099 redesigned-da5099">
    <div class="panelHeader-da5099">
      <div class="switch-da5099">
        <div class="switchItem-da5099 active-da5099">上架商品 187</div>
        <div class="switchItem-da5099">待上架商品 —</div>
      </div>
      <div class="actions-da5099">
        <span class="dyc-ar-lamp" title="自动刷新"></span>
        <div class="actionItem-da5099">刷新列表</div>
        <div class="actionItem-da5099">管理内容卡</div>
        <div class="actionItem-da5099">设置商品推荐卡</div>
      </div>
    </div>
    <div class="panelBody-da5099">
      <div class="goodsItem-d7a4a8" data-rbd-draggable-id="1">商品甲</div>
    </div>
  </div>
`;

/* 旧版布局（升级前）：没有顶部模块条，商品面板页签是「直播商品 / 待上架商品」 */
const OLD_PAGE = `
  <div class="goodsPanel-da5099">
    <div class="panelHeader-da5099">
      <div class="switch-da5099">
        <div class="switchItem-da5099 active-da5099">直播商品</div>
        <div class="switchItem-da5099">待上架商品</div>
      </div>
      <div class="actions-da5099">
        <div class="actionItem-da5099">刷新列表</div>
        <div class="actionItem-da5099">管理内容卡</div>
      </div>
    </div>
    <div class="panelBody-da5099">
      <div class="goodsItem-d7a4a8" data-rbd-draggable-id="1">商品甲</div>
    </div>
  </div>
`;

function R(l, t, w, h) { return { left: l, top: t, width: w, height: h, right: l + w, bottom: t + h }; }

/** 兜底几何：按平台类名给出与真机一致的尺寸关系（不依赖真实布局引擎） */
function installRects(w) {
  w.Element.prototype.getBoundingClientRect = function () {
    const cls = (typeof this.className === 'string') ? this.className : '';
    if (this.id === 'dyc-auto-loop-host') return R(1640, 170, 224, 26);
    if (/(^|\s)preparationHeader-/.test(cls)) return R(100, 100, 1300, 90);
    if (/(^|\s)modules-/.test(cls)) return R(100, 180, 1300, 56);
    if (/(^|\s)module-/.test(cls)) return R(120, 188, 130, 36);
    if (/(^|\s)panelHeader-/.test(cls)) return R(1100, 160, 720, 40);
    if (/(^|\s)panelBody-/.test(cls)) return R(1100, 200, 720, 600);
    if (/(^|\s)switch-/.test(cls)) return R(1116, 167, 240, 26);
    if (/(^|\s)switchItem-/.test(cls)) return R(1120, 167, 120, 26);
    if (/(^|\s)actions-/.test(cls)) return R(1480, 167, 320, 26);
    if (/(^|\s)actionItem-/.test(cls)) return R(1500, 167, 80, 26);
    if (/(^|\s)goodsItem-/.test(cls)) return R(1120, 260, 680, 90);
    if (/(^|\s)endLive-/.test(cls)) return R(900, 60, 100, 32);
    if (/(^|\s)liveTools-/.test(cls)) return R(900, 60, 100, 32);
    if (this.tagName === 'SPAN' || this.tagName === 'DIV') return R(1120, 170, 60, 20);
    return R(0, 0, 0, 0);
  };
}

function boot(html) {
  const dom = new JSDOM('<!doctype html><html><body>' + html + '</body></html>', {
    url: 'https://buyin.jinritemai.com/dashboard/live/control?scene=prepare',
    runScripts: 'outside-only',
    pretendToBeVisual: true
  });
  const w = dom.window;
  installRects(w);
  w.setInterval = () => 1;
  w.clearInterval = () => {};
  w.setTimeout = () => 1;
  w.clearTimeout = () => {};
  w.requestAnimationFrame = () => 0;
  w.cancelAnimationFrame = () => {};
  w.chrome = {
    storage: { local: { get: async () => ({}), set: async () => {} }, onChanged: { addListener() {} } },
    runtime: { lastError: null, sendMessage: (m, cb) => { if (typeof cb === 'function') cb({ ok: true }); } }
  };
  w.eval(liveState);
  w.dycLiveState.setTimingForTest(0);
  const hook = `
    masterEnabled = true;
    readSettings = function () { state.on = false; state.stopped = true; return Promise.resolve(); };
    checkNow = function () {};
    window.__t = {
      place: function () { place(); },
      openPanel: function () { openPanel(); return panelOpen; },
      panelOpen: function () { return panelOpen; },
      host: function () { return host; },
      header: function () { return cartHeader; },
      mode: function () { return anchorMode; }
    };
  `;
  assert.ok(lecture.includes('  boot();'), '源码应有 boot(); 入口');
  w.eval(lecture.replace('  boot();', hook + '\n  start();'));
  return { dom, w, t: w.__t };
}

(async () => {
  let passed = 0, failed = 0;
  async function test(name, fn) {
    try { await fn(); passed++; console.log('✓ ' + name); }
    catch (e) { failed++; console.log('✗ ' + name + ': ' + (e && e.message || e)); }
  }

  await test('新版播前页：锚点落到商品面板标题行，不落顶部模块页签栏', async () => {
    const f = boot(NEW_PAGE);
    try {
      const h = f.t.header();
      assert.ok(h, '应找到锚点');
      assert.ok(/刷新列表/.test(h.textContent), '锚点应是带「刷新列表」的商品面板标题行');
      assert.ok(/上架商品/.test(h.textContent), '锚点应是新版商品面板标题行');
      assert.ok(!/画面装修/.test(h.textContent), '锚点不能是顶部模块页签栏');
      assert.equal(f.t.mode(), 'title');
    } finally { f.dom.window.close(); }
  });

  await test('新版播前页：胶囊常驻显示在面板标题行、自动刷新左边，且保留启停小按钮（#184/#185）', async () => {
    const f = boot(NEW_PAGE);
    try {
      f.t.place();
      assert.equal(f.w.dycLiveState.once(), 'prelive', '新版播前文案仍判 prelive（#183），但不再隐藏胶囊');
      const host = f.t.host();
      assert.ok(host && host.parentNode, '播前胶囊也应挂进平台 DOM');
      assert.equal(host.style.display, 'inline-flex');
      const cap = host.shadowRoot.querySelector('.cap');
      assert.equal(cap.hidden, false);
      assert.ok(host.parentElement.className.includes('actions-da5099'), '应挂在面板标题行动作区 actions-*');
      assert.ok(host.parentElement.parentElement.className.includes('panelHeader-da5099'), '父行应是商品面板标题行 panelHeader-*');
      assert.ok(host.nextElementSibling && /(^|\s)dyc-ar-lamp(\s|$)/.test(host.nextElementSibling.className),
        '胶囊应紧挨自动刷新灯左边');
      assert.equal(host.closest('#dyc-toolbar'), null, '不能再挂进定位所在的工具栏行');
      assert.equal(host.closest('#dyb-nav-box'), null);
      assert.ok(host.shadowRoot.querySelector('.power'), '末端「开启/停止」小按钮必须保留');
    } finally { f.dom.window.close(); }
  });

  await test('新版开播后：胶囊同样在面板标题行、自动刷新左边（不进定位工具栏）', async () => {
    const f = boot(NEW_PAGE + '<button class="endLive-btn">结束直播</button>');
    try {
      f.t.place();
      const host = f.t.host();
      assert.ok(host.parentNode, '开播后胶囊应挂载');
      assert.equal(host.style.display, 'inline-flex');
      assert.ok(host.parentElement.className.includes('actions-da5099'),
        '应挂在面板标题行动作区，实际=' + (host.parentElement.id || host.parentElement.className));
      assert.ok(host.parentElement.parentElement.className.includes('panelHeader-da5099'));
      assert.ok(host.nextElementSibling && /dyc-ar-lamp/.test(host.nextElementSibling.className), '自动刷新左边');
      assert.equal(host.closest('#dyc-toolbar'), null, '不再挂进 #dyc-toolbar');
      assert.equal(host.closest('#dyb-nav-box'), null);
      assert.equal(host.closest('.modules-d32588'), null, '不能插进顶部模块页签栏');
      const cap = host.shadowRoot.querySelector('.cap');
      assert.equal(cap.hidden, false);
      assert.ok(host.shadowRoot.querySelector('.power'), '启停小按钮保留');
      assert.equal(f.w.dycLiveState.once(), 'live', '页面在播状态本身可识别（胶囊位置不依赖它）');
    } finally { f.dom.window.close(); }
  });

  await test('新版从直播回到播前：胶囊保持原位不卸下、设置面板不强关', async () => {
    const f = boot(NEW_PAGE + '<button class="endLive-btn">结束直播</button>');
    try {
      f.t.place();
      const host = f.t.host();
      assert.ok(host.parentNode, '开播时先显示');
      assert.equal(f.t.openPanel(), true, '设置面板先打开');
      const btn = f.w.document.querySelector('.endLive-btn');
      btn.parentNode.removeChild(btn);
      for (let i = 0; i < 4; i++) f.t.place();
      assert.ok(host.parentNode, '回到播前后胶囊仍保留在 DOM');
      assert.equal(host.style.display, 'inline-flex');
      assert.ok(host.parentElement.className.includes('actions-da5099'));
      assert.equal(f.t.panelOpen(), true, '回到播前不得强关已打开的设置面板');
    } finally { f.dom.window.close(); }
  });

  await test('旧版布局：不需要直播信号，照之前的显示（锚点命中即显示）', async () => {
    const f = boot(OLD_PAGE);
    try {
      f.t.place();
      const host = f.t.host();
      assert.ok(host, 'host 节点应已创建');
      assert.ok(host.parentNode, '旧版播前也应照常显示（不能被新门控误伤）');
      assert.equal(host.style.display, 'inline-flex');
      const cap = host.shadowRoot.querySelector('.cap');
      assert.equal(cap.hidden, false);
      assert.ok(host.parentElement.className.includes('actions-da5099'));
      const h = f.t.header();
      assert.ok(h && /直播商品/.test(h.textContent) && /刷新列表/.test(h.textContent));
      assert.equal(f.w.dycLiveState.get(), 'unknown', '旧版路径不应被新门控驱动判定');
    } finally { f.dom.window.close(); }
  });

  await test('旧版布局即使有定位工具栏，也仍按旧位置显示（不进定位控件）', async () => {
    const TOOLBAR = `
      <div class="header-b29860">
        <div id="dyc-toolbar">
          <span class="dyc-tool" data-dyc-tool="liveLocate">
            <div id="dyb-nav-box">
              <button id="dyb-nav-go" type="button">定位</button>
              <span class="dyb-nav-count">共 187 个商品</span>
            </div>
          </span>
        </div>
      </div>`;
    const f = boot(OLD_PAGE + TOOLBAR);
    try {
      f.t.place();
      const host = f.t.host();
      assert.ok(host.parentNode, '旧版应照常显示');
      assert.ok(host.parentElement.className.includes('actions-da5099'),
        '旧版仍插面板标题行动作区，实际=' + host.parentElement.className);
      assert.notEqual(host.parentElement.id, 'dyb-nav-box');
      assert.equal(f.w.dycLiveState.get(), 'unknown');
    } finally { f.dom.window.close(); }
  });

  await test('新旧版识别隔离：旧版标题行内嵌定位框与自动刷新灯时，仍走旧版规则挂载（不被新版跳过/隐藏）', async () => {
    // 这一行的动作区里有 #dyb-nav-box：新版的 panelTitleActions 会主动跳过这种行；
    // 只有正确识别为「旧版」并走旧版分支，胶囊才能照常挂载显示。
    const OLD_MIXED = OLD_PAGE.replace('<div class="actions-da5099">',
      '<div class="actions-da5099"><span class="dyc-ar-lamp"></span>' +
      '<div id="dyc-toolbar"><span class="dyc-tool" data-dyc-tool="liveLocate">' +
      '<div id="dyb-nav-box"><button id="dyb-nav-go" type="button">定位</button></div></span></div>');
    const f = boot(OLD_MIXED);
    try {
      f.t.place();
      const host = f.t.host();
      assert.ok(host.parentNode && host.isConnected, '旧版即使行内带定位框也应挂载');
      assert.equal(host.style.display, 'inline-flex', '旧版不得被新版规则隐藏');
      assert.ok(host.parentElement.className.includes('actions-da5099'), '旧版仍挂面板标题行动作区');
      assert.notEqual(host.parentElement.id, 'dyb-nav-box');
      assert.equal(host.closest('#dyb-nav-box'), null, '不进定位盒内部');
      assert.equal(f.w.dycLiveState.get(), 'unknown', '旧版不触发新版状态判定');
    } finally { f.dom.window.close(); }
  });

  await test('新版自动刷新灯未渲染时：胶囊排在「刷新列表」左边', async () => {
    const f = boot(NEW_PAGE);
    try {
      const lamp = f.w.document.querySelector('.dyc-ar-lamp');
      lamp.parentNode.removeChild(lamp);
      f.t.place();
      const host = f.t.host();
      assert.ok(host.parentNode && host.parentElement.className.includes('actions-da5099'));
      assert.ok(host.nextElementSibling && /刷新列表/.test(host.nextElementSibling.textContent),
        '自动刷新灯不在时应排在「刷新列表」左边');
    } finally { f.dom.window.close(); }
  });

  await test('新版面板标题行尚未渲染时：不乱挂定位行，标题行出现后自动挂回', async () => {
    const cut = NEW_PAGE.indexOf('<div class="goodsPanel-da5099');
    assert.ok(cut > 0, '前提：能切出面板标题行片段');
    const panelHtml = NEW_PAGE.slice(cut);
    const headHtml = NEW_PAGE.slice(0, cut);
    const f = boot(headHtml);
    try {
      f.t.place();
      const host = f.t.host();
      assert.equal(host.closest('#dyc-toolbar'), null, '标题行未出来时不得挂进定位行');
      assert.equal(host.closest('.actions-da5099'), null, '标题行未出来时不得挂进商品动作区');
      assert.equal(host.style.display, 'none', '标题行未出来前保持隐藏');
      const wrap = f.w.document.createElement('div');
      wrap.innerHTML = panelHtml;
      f.w.document.body.appendChild(wrap.firstElementChild);
      f.t.place();
      assert.ok(host.parentNode && host.isConnected, '标题行出现后胶囊应挂载');
      assert.ok(host.parentElement.className.includes('actions-da5099'));
      assert.equal(host.closest('#dyc-toolbar'), null);
      assert.equal(host.style.display, 'inline-flex');
    } finally { f.dom.window.close(); }
  });

  await test('新版页头状态徽标：未直播 ⇒ prelive，直播中 ⇒ live；普通文本未直播不算', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'https://buyin.jinritemai.com/dashboard/live/control?scene=prepare', runScripts: 'outside-only'
    });
    const w = dom.window;
    try {
      w.Element.prototype.getBoundingClientRect = function () { return R(0, 0, 120, 24); };
      w.eval(liveState);
      w.dycLiveState.setTimingForTest(0);
      w.document.body.innerHTML = '<div class="preparationHeader-d32588"><div class="heading-d32588">' +
        '<span class="title-d32588">直播中控台</span><span class="status-d32588">未直播</span></div></div>';
      assert.equal(w.dycLiveState.once(), 'prelive', '页头徽标「未直播」应判 prelive');
      w.dycLiveState.reset();
      w.document.body.innerHTML = '<div class="preparationHeader-d32588"><div class="heading-d32588">' +
        '<span class="title-d32588">直播中控台</span><span class="status-d32588">直播中</span></div></div>';
      assert.equal(w.dycLiveState.once(), 'live', '页头徽标「直播中」应判 live');
      w.dycLiveState.reset();
      w.document.body.innerHTML = '<div class="nav-item">未直播</div>';
      assert.equal(w.dycLiveState.once(), 'unknown', '普通文本「未直播」不得当徽标采信');
    } finally { dom.window.close(); }
  });

  await test('新版徽标是权威状态：确认在播后回到「未直播」解除单向锁（下播后自动刷新恢复）', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'https://buyin.jinritemai.com/dashboard/live/control?scene=live', runScripts: 'outside-only'
    });
    const w = dom.window;
    try {
      w.Element.prototype.getBoundingClientRect = function () { return R(0, 0, 120, 24); };
      w.eval(liveState);
      w.dycLiveState.setTimingForTest(0);
      w.document.body.innerHTML = '<div class="preparationHeader-d32588"><span class="status-d32588">直播中</span></div>' +
        '<button class="end-btn">结束直播</button>';
      assert.equal(w.dycLiveState.judge(), 'live', '先确认在播');
      // 下播：SPA 不刷新页面，页头徽标回到「未直播」
      w.document.body.innerHTML = '<div class="preparationHeader-d32588"><span class="status-d32588">未直播</span></div>';
      assert.equal(w.dycLiveState.judge(), 'prelive', '徽标明确未直播时应解除单向锁');
    } finally { dom.window.close(); }
  });

  await test('新版播前文案：暂未开始直播 / 立即开播 均判 prelive', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'https://example.com', runScripts: 'outside-only' });
    const w = dom.window;
    try {
      w.Element.prototype.getBoundingClientRect = function () { return R(0, 0, 120, 24); };
      w.eval(liveState);
      for (const label of ['暂未开始直播', '立即开播']) {
        w.document.body.innerHTML = '<div>' + label + '</div>';
        w.dycLiveState.reset();
        assert.equal(w.dycLiveState.once(), 'prelive', label + ' 应判 prelive');
      }
    } finally { dom.window.close(); }
  });


  await test('状态切换（live / unknown / prelive）：胶囊均常驻且不强关设置面板', async () => {
    const f = boot(NEW_PAGE + '<button class="endLive-btn">结束直播</button>');
    try {
      f.t.place();
      const host = f.t.host();
      assert.ok(host.parentNode, '先确认在播并挂载');
      assert.equal(f.t.openPanel(), true, '设置面板已打开');
      for (const st of ['unknown', 'prelive', 'live']) {
        f.w.dycLiveState.judge = function () { return st; };
        f.t.place();
        assert.ok(host.parentNode, st + ' 时不得卸下胶囊');
        assert.equal(host.style.display, 'inline-flex', st + ' 时不得把胶囊 display 改 none');
        assert.equal(f.t.panelOpen(), true, st + ' 时不得强关设置面板');
        assert.ok(host.parentElement.className.includes('actions-da5099'), st + ' 时位置不变');
      }
    } finally { f.dom.window.close(); }
  });

  await test('3A 布局标记加固：无 preparationHeader 但带 redesigned-* 容器仍按新版位置常驻', async () => {
    const html = '<div class="pageWrap redesigned-da5099">' + OLD_PAGE.replace('goodsPanel-da5099', 'goodsPanel-x') +
      '<button class="dyc-cartpaste-btn">粘贴加车</button></div>' +
      '<span class="status-d32588">未直播</span>';
    const f = boot(html);
    try {
      f.t.place();
      assert.ok(f.t.host().parentNode, '带 redesigned-* 标记按新版处理，未直播也常驻挂载');
      assert.ok(f.t.host().parentElement.className.includes('actions-da5099'));
      f.w.document.body.innerHTML += '<button class="endLive-btn">结束直播</button>';
      f.w.dycLiveState.reset();
      for (let i = 0; i < 5; i++) f.w.dycLiveState.judge(true);
      f.t.place();
      assert.ok(f.t.host().parentNode, '开播后仍按新版位置挂载');
      assert.ok(f.t.host().closest('.panelHeader-da5099'), '开播后仍在面板标题行内');
    } finally { f.dom.window.close(); }
  });

  await test('3A 页头徽标带子节点（圆点/计时 span）：直播中 00:12:33 ⇒ live，圆点+未直播 ⇒ prelive', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'https://buyin.jinritemai.com/dashboard/live/control?scene=live', runScripts: 'outside-only'
    });
    const w = dom.window;
    try {
      w.Element.prototype.getBoundingClientRect = function () { return R(0, 0, 160, 24); };
      w.eval(liveState);
      w.dycLiveState.setTimingForTest(0);
      w.document.body.innerHTML = '<div class="preparationHeader-d32588"><span class="status-d32588">' +
        '<i class="dot"></i><span>直播中</span><span> 00:12:33</span></span></div>';
      assert.equal(w.dycLiveState.once(), 'live', '带子节点且带空格的「直播中 00:12:33」应判 live');
      w.document.body.innerHTML = '<div class="preparationHeader-d32588"><span class="status-d32588">' +
        '<i class="dot"></i><span>未直播</span></span></div>';
      w.dycLiveState.reset();
      assert.equal(w.dycLiveState.once(), 'prelive', '圆点+文字「未直播」应判 prelive');
    } finally { dom.window.close(); }
  });

  function sliceFn(src, name) {
    const at = src.indexOf('function ' + name + '(');
    assert.ok(at >= 0, '找不到函数 ' + name);
    const i = src.indexOf('{', at);
    let depth = 0;
    for (let j = i; j < src.length; j++) {
      if (src[j] === '{') depth++;
      else if (src[j] === '}' && --depth === 0) return src.slice(at, j + 1);
    }
    throw new Error('花括号未配平 ' + name);
  }
  function sliceVarStr(src, name) {
    const m = src.match(new RegExp('var\\s+' + name + '\\s*=[\\s\\S]*?;(?=\\n)'));
    assert.ok(m, '找不到 var ' + name);
    return m[0];
  }

  await test('2A 自动刷新浮层判定：可见 aurora 浮层算开；aurora-popover-hidden / display:none 不算开', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="wrap"></div></body></html>', {
      url: 'https://buyin.jinritemai.com/dashboard/live/control?scene=prepare', runScripts: 'outside-only'
    });
    const w = dom.window;
    try {
      const code = sliceVarStr(autoRefresh, 'OVERLAY_SEL') + '\n' +
        sliceVarStr(autoRefresh, 'OVERLAY_MIN_AREA') + '\n' +
        sliceVarStr(autoRefresh, 'OVERLAY_WORD_RE') + '\n' +
        sliceFn(autoRefresh, 'classStr') + '\n' +
        sliceFn(autoRefresh, 'overlayRects') + '\n' +
        sliceFn(autoRefresh, 'popupOpen') + '\n' +
        'window.__ov = { popupOpen: popupOpen, rects: overlayRects };';
      w.eval(code);
      const wrap = w.document.getElementById('wrap');
      function add(cls, extraStyle) {
        const el = w.document.createElement('div');
        el.className = cls;
        el.style.width = '360px';
        el.style.height = '240px';
        if (extraStyle) el.style.cssText += ';' + extraStyle;
        el.getBoundingClientRect = function () { return R(100, 100, 360, 240); };
        wrap.appendChild(el);
        return el;
      }
      // 常驻隐藏态 aurora popover（只靠 class 标隐藏，模拟无样式表/样式未加载）
      add('aurora-popover aurora-popover-hidden');
      assert.equal(w.__ov.popupOpen(), false, 'aurora-popover-hidden 不得判为弹层开着');
      assert.equal(w.__ov.rects().length, 0, '隐藏态不得产生浮层矩形');
      // display:none 的 aurora 下拉
      add('aurora-dropdown', 'display:none');
      assert.equal(w.__ov.popupOpen(), false, 'display:none 的 aurora-dropdown 不算开着');
      // 可见 aurora popover
      const vis = add('aurora-popover');
      assert.equal(w.__ov.popupOpen(), true, '可见 aurora-popover 必须判为开着（触发自动刷新让位）');
      assert.equal(w.__ov.rects().length, 1);
      vis.style.display = 'none';
      assert.equal(w.__ov.popupOpen(), false, '关掉后恢复不算开着');
      add('aurora-modal-wrap');
      assert.equal(w.__ov.popupOpen(), true, '可见 aurora-modal-wrap 判为开着');
      // 常驻 container 外壳本身不算浮层
      wrap.innerHTML = '<div class="aurora-popover-container"></div>';
      assert.equal(w.__ov.popupOpen(), false, '常驻 aurora-popover-container 外壳不算弹层');
    } finally { dom.window.close(); }
  });

  await test('2A 浮层守卫（overlay-guard）：可见 aurora 浮层计入矩形；隐藏态 aurora 被排除', async () => {
    const dom = new JSDOM('<!doctype html><html><body></body></html>', {
      url: 'https://buyin.jinritemai.com/dashboard/live/control?scene=prepare',
      runScripts: 'outside-only', pretendToBeVisual: true
    });
    const w = dom.window;
    try {
      w.eval(overlayGuardSrc);
      function mk(cls, styleCss) {
        const el = w.document.createElement('div');
        el.className = cls;
        el.style.cssText = 'position:fixed;left:100px;top:100px;width:500px;height:400px;z-index:1000;' + (styleCss || '');
        el.getBoundingClientRect = function () {
          return R(100, 100, 500, 400);
        };
        w.document.body.appendChild(el);
        return el;
      }
      const hid = mk('aurora-popover aurora-popover-hidden');
      w.dycOverlayGuard.invalidate();
      assert.equal(w.dycOverlayGuard.rects().length, 0, '守卫不应采到 aurora-popover-hidden');
      hid.remove();
      const disp = mk('aurora-popover', 'display:none;');
      w.dycOverlayGuard.invalidate();
      assert.equal(w.dycOverlayGuard.rects().length, 0, '守卫不应采到 display:none 的 aurora-popover');
      disp.style.display = 'block';
      w.dycOverlayGuard.invalidate();
      assert.equal(w.dycOverlayGuard.rects().length, 1, '可见 aurora-popover 应被守卫采到');
    } finally { dom.window.close(); }
  });

  await test('5A 诊断 page_structure 采集深度上限已从 26 提升到 30', async () => {
    assert.ok(/var DS_MAX_DEPTH = 30;/.test(diagSrc), 'diag.js 的 DS_MAX_DEPTH 应为 30');
  });

  console.log('新版中控台兼容自测：通过 ' + passed + '，失败 ' + failed);
  process.exitCode = failed ? 1 : 0;
})().catch(e => { console.error(e); process.exitCode = 1; });
