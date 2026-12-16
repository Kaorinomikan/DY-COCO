/**
 * 视频号中控台 · 隐藏「结束直播」按钮 自测（2026-12-16 建）
 * ============================================================
 * 被测文件：src/content/wx-hide-end-live.js、src/content/flags.js、manifest.json
 *
 * 口径：
 *   A. 默认启用 + 影子根（wujie）里也能命中：只对顶栏操作区的「结束直播」按钮打标，
 *      样式注入到按钮所在根（shadowRoot / 文档 / iframe），保留占位不挪布局。
 *   B. 不误伤：弹窗 / 别处同名按钮、普通按钮一律不碰。
 *   C. 三种中控台布局（原生 / 常规 / 极简）切换时仍然生效、样式规则不依赖布局。
 *   D. 点击与回车被拦截，别的按钮照常可点。
 *   E. 开关即时生效、离页还原、重渲染/迟到挂载后自愈。
 *
 * 用法：node scripts/自测-视频号隐藏结束直播.js（退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SRC = read('src/content/wx-hide-end-live.js');
const FLAGS = read('src/content/flags.js');
const MANIFEST = JSON.parse(read('manifest.json'));

const LIVE_URL = 'https://channels.weixin.qq.com/platform/live/liveBuild';
const ONSALE_URL = 'https://channels.weixin.qq.com/platform/live/commodity/onsale/index';
const STYLE_ID = 'dyc-wx-hide-end-live-style';
const ATTR = 'data-dyc-wx-hide-end';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
async function check(name, fn) {
  try { await fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) {
    console.log('  ✗ ' + name + '\n     ' + (e && e.message));
    process.exitCode = 1;
  }
}

async function waitFor(fn, ms) {
  const limit = ms || 3000;
  const t0 = Date.now();
  while (Date.now() - t0 < limit) {
    let ok = false;
    try { ok = !!fn(); } catch (e) { ok = false; }
    if (ok) return true;
    await sleep(30);
  }
  try { return !!fn(); } catch (e) { return false; }
}

function headerHtml(o) {
  o = o || {};
  const end = o.end === false ? '' :
    '<button class="lc-basic-info__btn lc-basic-info__btn--danger" id="end">结束直播</button>';
  return '<div class="lc-basic-info" id="hd">'
    + '<div class="lc-basic-info__left"><span id="meta">3时24分5秒</span></div>'
    + '<div class="lc-basic-info__actions" id="bar">'
      + '<button class="lc-basic-info__btn" id="other">设置</button>'
      + end
    + '</div></div>';
}

function makePage(o) {
  o = o || {};
  const dom = new JSDOM('<!doctype html><html><head></head><body>'
    + '<div id="app"></div></body></html>', {
    url: o.url || LIVE_URL, pretendToBeVisual: true, runScripts: 'outside-only'
  });
  const win = dom.window;
  const app = win.document.getElementById('app');
  let root = win.document;

  if (o.shadow !== false) {
    const host = win.document.createElement('div');
    host.id = 'wujie-host';
    host.setAttribute('data-dyc-wxl-preset', o.preset || 'A');
    app.appendChild(host);
    root = host.attachShadow({ mode: 'open' });
    root.innerHTML = o.empty ? '' : headerHtml(o);
  } else {
    app.innerHTML = o.empty ? '' : headerHtml(o);
  }

  const end = root.querySelector('#end');
  const rect = { left: 1543, top: 56, width: 108, height: 40, right: 1651, bottom: 96 };
  if (end) end.getBoundingClientRect = () => rect;

  win.__flags = Object.assign({ wxHideEndLive: true }, o.flags || {});
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = (cb) => { win.__watchFlags = cb; };
  return { dom, win, doc: win.document, root, host: win.document.getElementById('wujie-host'), end };
}

async function boot(o) {
  const page = makePage(o);
  page.win.eval(SRC);
  await waitFor(() => page.win.dycWxHideEndLiveDiag && page.win.dycWxHideEndLiveDiag().marked > 0, 1500)
    .catch(() => {});
  await sleep(80);
  return page;
}

function styleText(root) {
  const st = root.querySelector ? root.querySelector('#' + STYLE_ID) : null;
  return st ? st.textContent : '';
}

(async function main() {
  console.log('视频号中控台 · 隐藏「结束直播」按钮 自测');

  /* ---------- 0. 开关登记 / 清单 ---------- */
  console.log('\n0. 开关登记与清单');

  await check('wxHideEndLive 已登记：wxChannels 组、默认开、作用页 wxChannelsPlatform', () => {
    const m = /key:\s*'wxHideEndLive'[\s\S]*?\n  \}/.exec(FLAGS);
    assert.ok(m, 'flags.js 里找不到 wxHideEndLive');
    const blk = m[0];
    assert.match(blk, /group:\s*'wxChannels'/);
    assert.match(blk, /default:\s*true/);
    assert.match(blk, /pages:\s*\['wxChannelsPlatform'\]/);
    assert.ok(!/hidden:\s*true|forceOn:\s*true/.test(blk), '不该隐藏或强制开启');
  });

  await check('manifest 微信域 content_scripts 已加载该脚本', () => {
    const hit = (MANIFEST.content_scripts || []).some((cs) =>
      (cs.matches || []).includes('https://channels.weixin.qq.com/*')
      && (cs.js || []).includes('src/content/wx-hide-end-live.js'));
    assert.ok(hit, 'manifest.json 里没有 src/content/wx-hide-end-live.js');
  });

  /* ---------- A. 默认生效 / shadowRoot 穿透 ---------- */
  console.log('\nA. 默认启用与影子根穿透');

  await check('A1 影子根里的「结束直播」按钮被打标，样式注入到影子根', async () => {
    const { win, doc, root, end } = await boot({});
    assert.equal(doc.getElementById(STYLE_ID), null, '主文档不该被塞样式');
    const css = styleText(root);
    assert.match(css, /opacity:\s*0\s*!important/, '要透明隐藏');
    assert.match(css, /pointer-events:\s*none\s*!important/, '要禁止鼠标点击');
    assert.ok(end && end.getAttribute(ATTR) === '1', '按钮要打标');
    assert.ok(!/display:\s*none/.test(css), '不许 display:none 摘掉布局盒子');
    assert.ok(!/visibility:\s*hidden/.test(css), '不许 visibility:hidden');
    win.close();
  });

  await check('A2 按钮仍留在 DOM，几何/文本/内联样式原样不动（占位保留）', async () => {
    const { win, end } = await boot({});
    assert.ok(end.isConnected, '按钮不能被删');
    assert.equal(end.textContent, '结束直播');
    assert.equal(end.getAttribute('style'), null, '不许写内联样式');
    assert.equal(end.getAttribute(ATTR), '1');
    const r = end.getBoundingClientRect();
    assert.equal(r.width, 108);
    assert.equal(r.height, 40);
    win.close();
  });

  await check('A3 主文档（非 shadow）里同样生效，样式带 html body 前缀', async () => {
    const { win, doc, end } = await boot({ shadow: false });
    const st = doc.getElementById(STYLE_ID);
    assert.ok(st, '主文档应注入样式');
    assert.match(st.textContent, /html body \.lc-basic-info__actions \.lc-basic-info__btn--danger/);
    assert.equal(end.getAttribute(ATTR), '1');
    win.close();
  });

  await check('A4 同源 iframe 里的按钮也能被找到并隐藏', async () => {
    const page = makePage({ shadow: false, end: false });
    const { win, doc } = page;
    const ifr = doc.createElement('iframe');
    doc.body.appendChild(ifr);
    const idoc = ifr.contentDocument;
    idoc.body.innerHTML = headerHtml({});
    const btn = idoc.getElementById('end');
    btn.getBoundingClientRect = () => ({ left: 1543, top: 56, width: 108, height: 40, right: 1651, bottom: 96 });
    win.eval(SRC);
    const ok = await waitFor(() => btn.getAttribute(ATTR) === '1', 1500);
    assert.ok(ok, 'iframe 内的按钮应被打标');
    assert.ok(idoc.getElementById(STYLE_ID), '样式要注入 iframe 文档');
    win.close();
  });

  /* ---------- B. 不误伤 ---------- */
  console.log('\nB. 不误伤别的按钮');

  await check('B1 弹窗里的同名「结束直播」确认按钮不碰', async () => {
    const { win, root } = await boot({});
    const dlgBtn = root.ownerDocument.createElement('button');
    dlgBtn.textContent = '结束直播';
    root.appendChild(dlgBtn);
    await sleep(1150);
    assert.equal(dlgBtn.hasAttribute(ATTR), false, '弹窗同名按钮不许打标');
    assert.equal(root.querySelector('#other').hasAttribute(ATTR), false, '普通按钮不许打标');
    assert.equal(root.querySelector('#end').getAttribute(ATTR), '1');
    win.close();
  });

  /* ---------- C. 三种布局兼容 ---------- */
  console.log('\nC. 三种中控台布局兼容');

  await check('C1 预设 A/B/C 切换时样式与标记都不受布局影响', async () => {
    const { win, root, host, end } = await boot({ preset: 'A' });
    assert.equal(end.getAttribute(ATTR), '1');
    for (const p of ['B', 'C', 'A']) {
      host.setAttribute('data-dyc-wxl-preset', p);
      const html = win.document.documentElement;
      html.setAttribute('data-dyc-wxl-preset', p);
      await sleep(450);
      assert.equal(end.getAttribute(ATTR), '1', '预设 ' + p + ' 下按钮仍要打标');
      const css = styleText(root);
      assert.match(css, /lc-basic-info__btn--danger/);
      assert.ok(!/data-dyc-wxl-preset/.test(css), '隐藏规则不许依赖布局标记');
    }
    win.close();
  });

  await check('C2 三档布局下的按钮几何保持可见尺寸（顶栏排版可继续把它当参照）', async () => {
    const { win, end } = await boot({});
    for (const p of ['A', 'B', 'C']) {
      win.document.documentElement.setAttribute('data-dyc-wxl-preset', p);
      const r = end.getBoundingClientRect();
      assert.equal(r.width, 108);
      assert.equal(r.height, 40);
      assert.equal(end.style.display, '');
      assert.equal(end.style.visibility, '');
    }
    win.close();
  });

  /* ---------- D. 点击拦截 ---------- */
  console.log('\nD. 点击与键盘拦截');

  await check('D1 点「结束直播」被拦住，点「设置」照常放行', async () => {
    const { win, root, end } = await boot({});
    let hit = 0;
    end.addEventListener('click', () => { hit++; });
    const ev = new win.MouseEvent('click', { bubbles: true, cancelable: true });
    end.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true, '结束直播点击应被 preventDefault');
    assert.equal(hit, 0, '业务监听不该收到点击');

    const other = root.querySelector('#other');
    let otherHit = 0;
    other.addEventListener('click', () => { otherHit++; });
    const ev2 = new win.MouseEvent('click', { bubbles: true, cancelable: true });
    other.dispatchEvent(ev2);
    assert.equal(ev2.defaultPrevented, false);
    assert.equal(otherHit, 1);
    win.close();
  });

  await check('D2 焦点在「结束直播」上按回车也被拦住', async () => {
    const { win, end } = await boot({});
    const ev = new win.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true });
    end.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, true, '回车应被拦');
    win.close();
  });

  /* ---------- E. 开关 / 离页 / 自愈 ---------- */
  console.log('\nE. 开关与生命周期');

  await check('E1 关开关即时还原：样式/标记/监听全清，再点击正常', async () => {
    const { win, root, end } = await boot({});
    win.__watchFlags({ wxHideEndLive: false });
    await sleep(80);
    assert.equal(root.querySelector('#' + STYLE_ID), null, '样式要摘掉');
    assert.equal(end.hasAttribute(ATTR), false, '标记要去掉');
    const ev = new win.MouseEvent('click', { bubbles: true, cancelable: true });
    end.dispatchEvent(ev);
    assert.equal(ev.defaultPrevented, false, '关掉后应可点');
    win.close();
  });

  await check('E2 再开开关即时恢复隐藏', async () => {
    const { win, root, end } = await boot({ flags: { wxHideEndLive: false } });
    assert.equal(end.hasAttribute(ATTR), false);
    win.__watchFlags({ wxHideEndLive: true });
    const ok = await waitFor(() => end.getAttribute(ATTR) === '1', 1500);
    assert.ok(ok, '重新开启应恢复标记');
    assert.ok(root.querySelector('#' + STYLE_ID), '样式应重新注入');
    win.close();
  });

  await check('E3 开关关闭（flags=false）→ 一个节点都不碰', async () => {
    const { win, root, end } = await boot({ flags: { wxHideEndLive: false } });
    await sleep(1100);
    assert.equal(end.hasAttribute(ATTR), false);
    assert.equal(root.querySelector('#' + STYLE_ID), null);
    win.close();
  });

  await check('E4 离开 liveBuild 自动还原，回来重新生效', async () => {
    const { win, root, end } = await boot({});
    win.history.pushState({}, '', ONSALE_URL);
    const gone = await waitFor(() => !end.hasAttribute(ATTR) && !root.querySelector('#' + STYLE_ID), 1500);
    assert.ok(gone, '离页后应摘掉标记和样式');
    win.history.pushState({}, '', LIVE_URL);
    const back = await waitFor(() => end.getAttribute(ATTR) === '1', 1500);
    assert.ok(back, '回到 liveBuild 应重新隐藏');
    win.close();
  });

  await check('E5 迟到挂载：页面先空、按钮后出现，随后自动隐藏', async () => {
    const page = makePage({ empty: true });
    const { win, root } = page;
    win.eval(SRC);
    await sleep(120);
    root.innerHTML = headerHtml({});
    const btn = root.querySelector('#end');
    const ok = await waitFor(() => btn.getAttribute(ATTR) === '1', 1800);
    assert.ok(ok, '迟到挂载的按钮应被自动命中');
    assert.ok(root.querySelector('#' + STYLE_ID));
    win.close();
  });

  await check('E6 平台重渲染换掉按钮后，下一轮扫描自动补标', async () => {
    const { win, root } = await boot({});
    const old = root.querySelector('#end');
    old.remove();
    const box = root.querySelector('#bar');
    const fresh = win.document.createElement('button');
    fresh.className = 'lc-basic-info__btn lc-basic-info__btn--danger';
    fresh.textContent = '结束直播';
    box.appendChild(fresh);
    const ok = await waitFor(() => fresh.getAttribute(ATTR) === '1', 1800);
    assert.ok(ok, '新按钮应被重新打标');
    win.close();
  });

  console.log('\n通过 ' + pass + ' 项');
})();
