'use strict';

/**
 * 自测 · 微信小店带货助手「橱窗」两功能（2026-11-30）
 *
 * 功能本体在 src/content/wx-window.js，作用页
 *   https://store.weixin.qq.com/talent/channel/window
 * 依据是用户 2026-11-30 提供的页面结构报告（1707×929 @1.5x）：
 *   行 tr.t-table__row、容器 tbody.t-table__body；
 *   名称 div.commodity-title.max-w-[100%].line-clamp-2（180×44，文本高 66/44）；
 *   容器 div.flex.mb-[2px]（204×44，flex）里还有 div.id；
 *   业务 DOM 在 <micro-app> 的 open shadowRoot 内（2064 个元素中 1792 个在 shadow）。
 *
 * 本脚本钉死六件事（都是真机上「没用」的高发原因）：
 *   ① **穿透 shadow** —— 顶层 document.querySelectorAll 找不到这些节点；
 *   ② **解开的是纵向钳制**（-webkit-line-clamp:2），不是商品列表那种单行 nowrap
 *      —— 照抄 wx-goods-title 的判据会「开关开着、名字仍两行」；
 *   ③ **不误伤** —— 同容器里的 div.id、同行的价格列一律不动；
 *   ④ **幂等** —— 平台重渲染抹掉内联样式后，2 秒兜底轮询要能补涂回来；
 *   ⑤ **货号取号与失败口径** —— 行内带标签编码优先 → 商品名末尾 → 「无货号」不复制；
 *   ⑥ **商品 ID 一步复制**（2026-12-01）—— 只读页面已渲染的「ID：…」，
 *      三档（明文 / 元素属性 / 链接），取不到显示「无ID」，绝不拿价格等数字顶替；
 *   ⑦ **开关还原** —— 关掉后内联样式回到平台原值、按钮消失、容器 flex-wrap 复原。
 *
 * ⚠️ jsdom 没有布局引擎：尺寸按元素打补丁喂进去，测的是**判据逻辑**，
 *    不是浏览器排版。真机行高变化、micro-app 重建时的表现仍需实机验证。
 *
 * 用法：node scripts/自测-微信橱窗.js（run-selftests.py 自动带上）
 */

const assert = require('assert/strict');
const fs = require('fs');
const path = require('path');

let JSDOM;
try { ({ JSDOM } = require('jsdom')); }
catch (_) { ({ JSDOM } = require('C:/Users/79412/.workbuddy/binaries/node/workspace/node_modules/jsdom')); }

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CODE = read('src/content/item-code.js') + '\n' +
  read('src/content/overlay-guard.js') + '\n' + read('src/content/wx-window.js');

let pass = 0;
let fail = 0;
const failures = [];
function check(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; failures.push(name + ' —— ' + e.message); console.log('  ✗ ' + name); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** 脚本自带 2 秒兜底轮询；每个仿真 window 用完必须 close，否则 node 不退出 */
const WINS = [];
function closeAll() {
  for (const w of WINS) { try { w.close(); } catch (e) { /* 已关 */ } }
}

function patchSizes(win, sizeOf) {
  if (!win || !win.Element) return;
  for (const [prop, key, dflt] of [
    ['clientWidth', 'cw', 180], ['scrollWidth', 'sw', 180],
    ['clientHeight', 'ch', 44], ['scrollHeight', 'sh', 66]
  ]) {
    Object.defineProperty(win.Element.prototype, prop, {
      configurable: true,
      get() {
        const s = sizeOf(this) || {};
        return s[key] === undefined ? dflt : s[key];
      }
    });
  }
}

const NAME_LONG = '加厚秋冬保暖半高领针织打底衫女修身显瘦百搭长袖上衣';

/**
 * 仿真页面 + 跑真实脚本。
 * @param {object} opt
 *   url         页面地址（决定是否本页）
 *   rows        行数
 *   withClass   名称是否带 .commodity-title（false 测特征兜底）
 *   names       {i: 名称文本} 覆盖（测无货号）
 *   inlineCode  在行内加「货号：AB12345-01」
 *   flags       开关初值
 */
async function boot(opt) {
  const o = Object.assign({
    url: 'https://store.weixin.qq.com/talent/channel/window',
    rows: 6, withClass: true, names: {}, inlineCode: false, noId: false,
    idInHref: false, hostFlex: true, flags: {}
  }, opt);

  const dom = new JSDOM(`<!doctype html><html><body>
    <div id="shell"><div class="menu">菜单</div><micro-app id="biz"></micro-app></div>
  </body></html>`, { url: o.url, runScripts: 'outside-only', pretendToBeVisual: true });

  const win = dom.window;
  const doc = win.document;
  const sr = doc.getElementById('biz').attachShadow({ mode: 'open' });

  const nameCls = o.withClass ? 'commodity-title max-w-[100%] line-clamp-2' : 'title-x';
  sr.innerHTML = `<table class="t-table"><tbody class="t-table__body">${
    Array.from({ length: o.rows }, (_, i) => `
      <tr class="shop-table-row t-table__row">
        <td><div class="commodity-info-wrap" style="${o.hostFlex === false ? 'display:block' : 'display:flex;align-items:flex-start'}"><div class="commodity-abstract">
          <div class="flex mb-[2px]">
            <div class="${nameCls}" style="display:-webkit-box;-webkit-line-clamp:2;overflow:hidden">${o.names[i] || (NAME_LONG + 'NE1C114' + i + 'W')}</div>
            <div class="id">自营</div>
          </div>
          <div class="flex items-center text-[12px] font-normal truncate">KIKI红人店</div>
          <div class="price" style="display:-webkit-box;-webkit-line-clamp:2;overflow:hidden">¥99.0</div>
          ${o.noId ? '' : '<div class="goods-id">ID：1000181661479' + i + '</div>'}
          ${o.idInHref ? '<a class="goods-link" href="/shop/a/abcd?productId=10001816699999">查看</a>' : ''}
          ${o.inlineCode ? '<div class="code-line">货号：AB12345-01</div>' : ''}
        </div></div></td>
      </tr>`).join('')
  }</tbody></table>`;

  const rows = Array.from(sr.querySelectorAll('tr'));
  const names = rows.map((tr) => tr.querySelector('.' + (o.withClass ? 'commodity-title' : 'title-x')));
  const ids = rows.map((tr) => tr.querySelector('.id'));
  const prices = rows.map((tr) => tr.querySelector('.price'));
  const boxes = names.map((el) => el.parentElement);
  const hosts = rows.map((tr) => tr.querySelector('.commodity-info-wrap'));
  const shops = rows.map((tr) => tr.querySelector('.flex.items-center.truncate'));

  // 名称 180×44、文本高 66（两行钳制，报告实测）；价格列同样被钳制，用来验不误伤
  const SIZE = new WeakMap();
  names.forEach((el) => SIZE.set(el, { cw: 180, sw: 180, ch: 44, sh: 66 }));
  prices.forEach((el) => SIZE.set(el, { cw: 300, sw: 300, ch: 20, sh: 20 }));
  patchSizes(win, (el) => SIZE.get(el));

  // jsdom 没有排版：按报告行高 139 摆出每行的 rect，供 fixed 定位算 left/top
  const RECTS = new WeakMap();
  const putRect = (el, left, top, width, height) => RECTS.set(el, { left, top, width, height });
  rows.forEach((tr, i) => {
    putRect(tr, 100, i * 140, 1200, 139);
    putRect(hosts[i], 100, i * 140 + 8, 300, 123);
    putRect(names[i], 130, i * 140 + 20, 204, 44);
    putRect(shops[i], 130, i * 140 + 88, 204, 22);   // 店铺名行 204×22
  });
  win.Element.prototype.getBoundingClientRect = function () {
    const r = RECTS.get(this);
    if (!r) return { left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
    return { left: r.left, top: r.top, width: r.width, height: r.height,
      right: r.left + r.width, bottom: r.top + r.height, x: r.left, y: r.top };
  };

  const toasts = [];
  const copied = [];
  let watchCb = null;

  WINS.push(win);
  win.dycReadFlags = () => Promise.resolve(Object.assign({
    wxWindowNameWrap: true, wxWindowCopyCode: true
  }, o.flags));
  win.dycWatchFlags = (cb) => { watchCb = cb; };
  win.toast = (text, type, opts) => { toasts.push({ text, type, opts: opts || {} }); };
  doc.execCommand = (cmd) => {
    if (cmd !== 'copy') return false;
    const ae = doc.activeElement;
    copied.push(ae && ae.value ? ae.value : '');
    return true;
  };

  let error = null;
  try { win.eval(CODE); } catch (e) { error = e; }
  await sleep(80);

  const layer = doc.getElementById('dyb-wxw-layer');
  const groups = Array.from(doc.querySelectorAll('[data-dyc-wxw-group]'));
  return { dom, win, doc, sr, rows, names, ids, prices, boxes, hosts, shops, groups, toasts, copied, error,
    layer, rects: RECTS, putRect, getWatchCb: () => watchCb };
}

const click = (win, el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true, cancelable: true }));

(async function main() {
  /* ========== 一、商品名完整显示 ========== */
  console.log('\n【一】穿透 shadow 解开纵向钳制');
  const A = await boot({});
  const N0 = A.names[0];

  check('脚本无异常', () => {
    assert.equal(A.error, null, '抛错：' + (A.error && A.error.message));
  });

  check('shadow 内的名称被解开 line-clamp（核心）', () => {
    assert.equal(N0.style.display, 'block', 'display 没从 -webkit-box 改成 block');
    assert.equal(N0.style.getPropertyValue('-webkit-line-clamp'), 'unset', '-webkit-line-clamp 没解');
    assert.equal(N0.style.overflow, 'visible', 'overflow 没放开');
  });

  check('高度交给内容、去掉 nowrap（1.5x 下的次要截断源一并解）', () => {
    assert.equal(N0.style.height, 'auto', 'height 不是 auto');
    assert.equal(N0.style.maxHeight, 'none', 'max-height 不是 none');
    assert.equal(N0.style.whiteSpace, 'normal', 'white-space 不是 normal');
  });

  check('款号不腰斩', () => {
    assert.equal(N0.style.wordBreak, 'normal');
    assert.equal(N0.style.overflowWrap, 'break-word');
  });

  check('全部 6 行都处理（不是只处理第一行）', () => {
    const done = A.names.filter((el) => el.style.display === 'block').length;
    assert.equal(done, 6, '只处理了 ' + done + ' 行');
  });

  check('折成两行以上时补行距（报告：文本高 66 / 可见 44）', () => {
    assert.equal(N0.style.lineHeight, '1.55', 'line-height 没设：' + N0.style.lineHeight);
    assert.equal(N0.style.paddingBottom, '2px');
  });

  console.log('\n【一·二】不误伤（反向断言）');
  check('同容器的 div.id 未被动过', () => {
    A.ids.forEach((el, i) => {
      assert.notEqual(el.style.display, 'block', '第 ' + i + ' 行 id 标签被改');
      assert.ok(!el.hasAttribute('data-dyc-wxw-name'), '第 ' + i + ' 行 id 标签被标记');
    });
  });
  check('同行的价格列未被动过', () => {
    A.prices.forEach((el, i) => {
      assert.equal(el.style.display, '-webkit-box', '第 ' + i + ' 行价格被改');
      assert.equal(el.style.getPropertyValue('-webkit-line-clamp'), '2', '第 ' + i + ' 行价格钳制被解');
    });
  });

  const B = await boot({ withClass: false });
  check('改名后仍能认出商品名（类名改版兜底）', () => {
    const done = B.names.filter((el) => el.style.display === 'block').length;
    assert.ok(done >= 5, '兜底只处理了 ' + done + ' 行');
    assert.equal(B.prices[0].style.display, '-webkit-box', '价格被误伤');
  });

  /* ========== 二、复制货号 ========== */
  console.log('\n【二】货号按钮与取号');
  check('每行两枚按钮「货号」「商品ID」，都摆在店铺名那一行的右侧', () => {
    assert.equal(A.groups.length, A.rows.length, '按钮组数 ' + A.groups.length + '，行数 ' + A.rows.length);
    A.groups.forEach((g, i) => {
      assert.equal(g.parentNode, A.doc.body, '第 ' + i + ' 行按钮组没挂在 body 下（不在文档坐标里）');
      const codes = g.querySelectorAll('[data-dyc-wxw-btn="code"]');
      const ids = g.querySelectorAll('[data-dyc-wxw-btn="id"]');
      assert.equal(codes.length, 1, '第 ' + i + ' 行货号按钮数 = ' + codes.length);
      assert.equal(ids.length, 1, '第 ' + i + ' 行 ID 按钮数 = ' + ids.length);
      assert.equal(codes[0].textContent, '货号');
      assert.equal(ids[0].textContent, '商品ID');
      assert.equal(g.__dycAnchor, A.shops[i], '第 ' + i + ' 行按钮没锚到店铺名行');
      const shopTop = 88 + i * 140;
      // 店铺名行 204 宽、文字没占满 → 贴行右缘：130+204-100 = 234
      assert.equal(g.style.left, '234px', '第 ' + i + ' 行 left=' + g.style.left);
      assert.equal(g.style.top, (shopTop + 1) + 'px', '第 ' + i + ' 行 top=' + g.style.top);
      // 首屏外的行不再 display:none —— 原生滚动会把它带出去，收起只会在视口边缘闪
      assert.equal(g.style.display, 'inline-flex', '第 ' + i + ' 行被自己藏了');
    });
  });
  check('按钮组脱流：absolute + 文档坐标、父级是 body（不进任何平台盒子）', () => {
    const g = A.groups[0];
    assert.equal(g.style.position, 'absolute', 'position 不是 absolute：' + g.style.position);
    assert.equal(g.style.display, 'inline-flex');
    assert.equal(g.parentNode, A.doc.body, '父级不是 body');
    assert.match(g.style.zIndex, /2147482\d{3}/, '层级不对：' + g.style.zIndex);
    // 老版本那只 0×0 固定层不该再出现（诊断报告里的「⚠ 尺寸为 0」假异常就是它）
    assert.equal(A.doc.getElementById('dyb-wxw-layer'), null, '又建了 0×0 固定层');
  });
  check('平台节点里一个注入节点都没有（这是「不再撑高行」的根）', () => {
    A.hosts.forEach((h, i) => {
      assert.equal(h.querySelectorAll('[data-dyc-wxw-group]').length, 0, '第 ' + i + ' 行宿主里被塞了按钮组');
      assert.equal(h.querySelectorAll('[data-dyc-wxw-btn]').length, 0, '第 ' + i + ' 行宿主里被塞了按钮');
    });
    assert.equal(A.sr.querySelectorAll('[data-dyc-wxw-btn]').length, 0, 'shadow 里还有按钮');
  });

  console.log('\n【二·一】钉在行上：滚动由浏览器原生带走 / 行离开视口不再收起');
  A.putRect(A.shops[0], 130, 300, 204, 22);
  A.win.dispatchEvent(new A.win.Event('scroll'));
  await sleep(60);
  check('行真的动了才重排（不是停在旧坐标）', () => {
    assert.equal(A.groups[0].style.top, '301px', 'top=' + A.groups[0].style.top);
  });
  A.putRect(A.shops[0], 130, 5000, 204, 22);
  A.win.dispatchEvent(new A.win.Event('scroll'));
  await sleep(60);
  check('行滚出视口后按钮**不收起**（靠原生滚动出去，不靠 display:none 闪一下）', () => {
    assert.equal(A.groups[0].style.display, 'inline-flex', 'display=' + A.groups[0].style.display);
    assert.equal(A.groups[0].style.top, '5001px', 'top=' + A.groups[0].style.top);
  });
  A.putRect(A.shops[0], 130, 88, 204, 22);
  A.win.dispatchEvent(new A.win.Event('scroll'));
  await sleep(60);

  const S = await boot({ rows: 1 });
  const sLeft = S.groups[0].style.left;
  const sTop = S.groups[0].style.top;
  // 模拟真实整页滚动 600px：视口原点与行一起上移 ⇒ 文档坐标理应一个字都不变
  S.putRect(S.doc.documentElement, 0, -600, 1700, 4002);
  S.putRect(S.shops[0], 130, 88 - 600, 204, 22);
  S.win.dispatchEvent(new S.win.Event('scroll'));
  await sleep(60);
  check('整页滚动后按钮的文档坐标没变（说明它没在靠 JS 追行，不会慢半拍）', () => {
    assert.equal(S.groups[0].style.left, sLeft, 'left 变了：' + S.groups[0].style.left);
    assert.equal(S.groups[0].style.top, sTop, 'top 变了：' + S.groups[0].style.top);
  });

  /* ========== 二·一之二、浮层打开时让位（穿透 shadow 的影子根判据） ========== */
  console.log('\n【二·一·二】平台浮层压过来就让位');
  const K0 = await boot({ rows: 2 });
  K0.groups.forEach((g, i) => K0.putRect(g, 100, 100 + i * 50, 104, 20));
  const mask = K0.doc.createElement('div');
  mask.className = 'weui-desktop-mask';
  mask.style.cssText = 'position:fixed;left:0;top:0;width:1700px;height:900px;z-index:1000';
  K0.putRect(mask, 0, 0, 1700, 900);
  K0.doc.body.appendChild(mask);
  await sleep(120);
  check('全屏遮罩打开：两行的按钮都让位（共享层用 visibility，不破坏布局）', () => {
    K0.groups.forEach((g, i) => {
      assert.equal(g.style.visibility, 'hidden', '第 ' + i + ' 行没让位：' + g.style.visibility);
      assert.equal(g.getAttribute('data-dyc-overlay-hidden'), '1', '第 ' + i + ' 行缺共享让位标记');
      assert.equal(g.style.display, 'inline-flex', '第 ' + i + ' 行布局被改写');
    });
  });
  mask.remove();
  await sleep(120);
  check('遮罩关掉：按钮自己回来（位置照旧）', () => {
    K0.groups.forEach((g, i) => {
      assert.equal(g.style.display, 'inline-flex', '第 ' + i + ' 行没回来');
      assert.notEqual(g.style.visibility, 'hidden', '第 ' + i + ' 行仍不可见');
      assert.equal(g.hasAttribute('data-dyc-overlay-hidden'), false, '第 ' + i + ' 行让位标记没撤');
    });
  });

  const small = K0.doc.createElement('div');
  small.className = 'weui-desktop-dropdown';
  small.style.cssText = 'position:absolute;left:1500px;top:600px;width:120px;height:120px;z-index:50';
  K0.putRect(small, 1500, 600, 120, 120);
  K0.doc.body.appendChild(small);
  await sleep(120);
  check('页面别处飘的小下拉不碰按钮（不按「有弹窗就全藏」）', () => {
    assert.equal(K0.groups[0].style.display, 'inline-flex', '被小下拉误伤：' + K0.groups[0].style.display);
  });
  small.remove();
  await sleep(60);

  const BF = await boot({ rows: 1, hostFlex: false });
  check('宿主是不是 flex 都不影响（按钮根本不进宿主）', () => {
    const g = BF.groups[0];
    assert.ok(g, '没建按钮组');
    assert.equal(g.style.position, 'absolute');
    assert.equal(BF.hosts[0].querySelectorAll('[data-dyc-wxw-group]').length, 0, '宿主被塞了按钮组');
    assert.equal(BF.shops[0].getAttribute('style'), null, '店铺名行被写了样式');
  });

  check('店铺名那一行一个像素都没动（不挤压、不塞子节点）', () => {
    A.shops.forEach((el, i) => {
      assert.ok(el, '第 ' + i + ' 行没找到店铺名元素');
      assert.equal(el.getAttribute('style'), null, '第 ' + i + ' 行店铺名被写了内联样式');
      assert.equal(el.querySelectorAll('[data-dyc-wxw-btn]').length, 0, '第 ' + i + ' 行店铺名里被塞了按钮');
    });
  });
  check('商品名容器保持原样（不挂按钮、不改 flex-wrap）', () => {
    A.boxes.forEach((box, i) => {
      assert.equal(box.querySelectorAll('[data-dyc-wxw-btn]').length, 0, '第 ' + i + ' 行名称容器里还有按钮');
      assert.equal(box.getAttribute('data-dyc-wxw-box'), null, '第 ' + i + ' 行名称容器被改过');
      assert.equal(box.style.flexWrap, '', '第 ' + i + ' 行名称容器被设了 flex-wrap');
    });
  });
  check('按钮尺寸固定 px（不随文案抖动）', () => {
    const code = A.groups[0].querySelector('[data-dyc-wxw-btn="code"]');
    const id = A.groups[0].querySelector('[data-dyc-wxw-btn="id"]');
    assert.equal(code.style.width, '40px');
    assert.equal(id.style.width, '56px');
    assert.equal(code.style.height, '20px');
    assert.equal(id.style.height, '20px');
  });
  check('组内顺序：商品ID 在左、货号在右（用户 2026-12-01 口径）', () => {
    A.groups.forEach((g, i) => {
      const order = Array.from(g.children).map((b) => b.getAttribute('data-dyc-wxw-btn'));
      assert.deepEqual(order, ['id', 'code'], '第 ' + i + ' 行顺序是 ' + order.join(' → '));
    });
  });
  A.groups[0].querySelector('[data-dyc-wxw-btn="code"]').remove();
  await sleep(150);      // 观察器补建 + orderGroup 纠序
  check('补建单枚时也纠回顺序（货号被平台抹掉后重建，仍排在右边）', () => {
    const order = Array.from(A.groups[0].children).map((b) => b.getAttribute('data-dyc-wxw-btn'));
    assert.deepEqual(order, ['id', 'code'], '补建后顺序是 ' + order.join(' → '));
  });

  click(A.win, A.groups[0].querySelector('[data-dyc-wxw-btn="code"]'));
  check('点一下复制商品名末尾的款号', () => {
    assert.equal(A.copied.length, 1, '没有写剪贴板');
    assert.equal(A.copied[0], 'NE1C1140W', '复制到 ' + A.copied[0]);
  });
  check('成功消息是三段式「货号复制 ｜ 值 ｜ 已复制」', () => {
    const t = A.toasts[A.toasts.length - 1];
    assert.equal(t.opts.source, '货号复制');
    assert.equal(t.text, 'NE1C1140W');
    assert.equal(t.opts.count, '已复制');
    assert.equal(t.type, 'success');
  });
  check('按钮原地闪「已复制」后复原', () => {
    const btn = A.groups[0].querySelector('[data-dyc-wxw-btn="code"]');
    assert.equal(btn.textContent, '已复制');
  });

  console.log('\n【二·二】行内带标签的编码优先于名字末尾');
  const C = await boot({ rows: 2, inlineCode: true });
  click(C.win, C.groups[0].querySelector('[data-dyc-wxw-btn="code"]'));
  check('行内「货号：AB12345-01」→ 整段复制 AB12345-01', () => {
    assert.equal(C.copied[0], 'AB12345-01', '复制到 ' + C.copied[0]);
  });

  console.log('\n【二·三】取不到就不复制（绝不复制半截）');
  const D = await boot({ rows: 2, names: { 0: '纯中文商品名称没有任何编码信息' } });
  click(D.win, D.groups[0].querySelector('[data-dyc-wxw-btn="code"]'));
  check('按钮显示「无货号」，剪贴板未被写', () => {
    assert.equal(D.copied.length, 0, '不该写剪贴板');
    assert.equal(D.groups[0].querySelector('[data-dyc-wxw-btn="code"]').textContent, '无货号');
  });
  check('警告消息带来源「货号复制」', () => {
    const t = D.toasts[D.toasts.length - 1];
    assert.equal(t.opts.source, '货号复制');
    assert.equal(t.type, 'warning');
  });

  console.log('\n【二·四】商品 ID：一步复制页面给的值（2026-12-01）');
  click(A.win, A.groups[0].querySelector('[data-dyc-wxw-btn="id"]'));
  check('点一下直接把行内「ID：…」复制过来（零点击、零请求）', () => {
    assert.equal(A.copied[A.copied.length - 1], '10001816614790', '复制到 ' + A.copied[A.copied.length - 1]);
  });
  check('ID 消息也是三段式「商品ID复制 ｜ 值 ｜ 已复制」', () => {
    const t = A.toasts[A.toasts.length - 1];
    assert.equal(t.opts.source, '商品ID复制');
    assert.equal(t.text, '10001816614790');
    assert.equal(t.opts.count, '已复制');
    assert.equal(t.type, 'success');
  });
  check('ID 按钮自己闪「已复制」', () => {
    assert.equal(A.groups[0].querySelector('[data-dyc-wxw-btn="id"]').textContent, '已复制');
  });
  await sleep(1300);   // 等两枚按钮的闪字回退
  check('闪完各自回原文案（ID 回「商品ID」、货号回「货号」，不串字）', () => {
    assert.equal(A.groups[0].querySelector('[data-dyc-wxw-btn="id"]').textContent, '商品ID',
      'ID 按钮回退成了别的文案');
    assert.equal(A.groups[0].querySelector('[data-dyc-wxw-btn="code"]').textContent, '货号');
  });

  const L = await boot({ rows: 2, noId: true, idInHref: true });
  click(L.win, L.groups[0].querySelector('[data-dyc-wxw-btn="id"]'));
  check('没有明文 ID 时从行内链接的 productId 取', () => {
    assert.equal(L.copied[0], '10001816699999', '复制到 ' + L.copied[0]);
  });

  const M = await boot({ rows: 2, noId: true });
  click(M.win, M.groups[0].querySelector('[data-dyc-wxw-btn="id"]'));
  check('页面没有 ID：显示「无ID」，绝不拿价格等数字顶替', () => {
    assert.equal(M.copied.length, 0, '不该写剪贴板');
    assert.equal(M.groups[0].querySelector('[data-dyc-wxw-btn="id"]').textContent, '无ID');
    const t = M.toasts[M.toasts.length - 1];
    assert.equal(t.opts.source, '商品ID复制');
    assert.equal(t.type, 'warning');
  });

  /* ========== 三、幂等 ========== */
  console.log('\n【三】平台重渲染抹掉内联样式后能补涂');
  const F = await boot({ rows: 2 });
  F.names[0].style.cssText = 'display:-webkit-box;-webkit-line-clamp:2;overflow:hidden';
  await sleep(2300);    // 2 秒兜底轮询
  check('被抹掉的样式在 2 秒内补回', () => {
    assert.equal(F.names[0].style.display, 'block', '没补涂');
    assert.equal(F.names[0].style.getPropertyValue('-webkit-line-clamp'), 'unset');
  });
  check('补涂不重复备份（备份里仍是平台原值）', () => {
    const orig = JSON.parse(F.names[0].getAttribute('data-dyc-wxw-orig') || '{}');
    assert.equal(orig.display, '-webkit-box', '备份被自己写进去的值污染：' + JSON.stringify(orig));
  });

  /* ========== 四、开关 ========== */
  console.log('\n【四】开关门控与还原');
  const G = await boot({ rows: 3, flags: { wxWindowNameWrap: false } });
  check('关掉名称开关：名称不动，按钮照旧（两个开关独立）', () => {
    assert.equal(G.names[0].style.display, '-webkit-box', '名称被展开了');
    assert.ok(!G.names[0].hasAttribute('data-dyc-wxw-name'));
    assert.equal(G.doc.querySelectorAll('[data-dyc-wxw-btn]').length, 6, '3 行应有 6 枚按钮');
  });

  const H = await boot({ rows: 3, flags: { wxWindowCopyCode: false } });
  check('关掉货号开关：名称照旧展开，无按钮', () => {
    assert.equal(H.names[0].style.display, 'block');
    assert.equal(H.groups.length, 0, '按钮组不该建');
    assert.equal(H.doc.querySelectorAll('[data-dyc-wxw-group]').length, 0, '不该建按钮组');
    assert.equal(H.doc.getElementById('dyb-wxw-layer'), null, '也不该建 0×0 固定层');
  });

  const I = await boot({ rows: 3 });
  I.getWatchCb()({ wxWindowNameWrap: false, wxWindowCopyCode: false });
  check('运行中关掉两个开关：样式还原、按钮移除、容器复原', () => {
    const el = I.names[0];
    assert.equal(el.style.display, '-webkit-box', 'display 没还原');
    assert.equal(el.style.getPropertyValue('-webkit-line-clamp'), '2', '钳制没还原');
    assert.ok(!el.hasAttribute('data-dyc-wxw-name'), '标记没摘');
    assert.ok(!el.hasAttribute('data-dyc-wxw-orig'), '备份没摘');
    assert.equal(el.style.lineHeight, '', '行距没清');
    assert.equal(I.doc.querySelectorAll('[data-dyc-wxw-group]').length, 0, '按钮组没移除');
    assert.equal(I.doc.getElementById('dyb-wxw-layer'), null, '不该留 0×0 固定层');
    assert.equal(I.doc.querySelectorAll('[data-dyc-wxw-btn]').length, 0, '按钮没移除');
    assert.equal(I.boxes[0].style.flexWrap, '', '名称容器不该被留 flex-wrap');
    assert.equal(I.shops[0].getAttribute('style'), null, '店铺名行不该被留样式');
  });
  check('关开关时各报一声（来源各自独立）', () => {
    const sources = I.toasts.map((t) => t.opts.source);
    assert.ok(sources.includes('橱窗商品名'), '缺「橱窗商品名 ｜ 已关闭」');
    assert.ok(sources.includes('橱窗货号'), '缺「橱窗货号 ｜ 已关闭」');
    const t = I.toasts.find((x) => x.opts.source === '橱窗商品名');
    assert.equal(t.text, '已关闭');
  });

  /* ========== 五、范围与幂等注入 ========== */
  console.log('\n【五】只管这一页');
  const J = await boot({ rows: 2, url: 'https://store.weixin.qq.com/shop/goods/list' });
  check('商品列表页不受影响（那页有自己的脚本）', () => {
    assert.equal(J.names[0].style.display, '-webkit-box', '别的页面被改了');
    assert.equal(J.groups.length, 0, '别的页面被塞了按钮');
  });

  const K = await boot({ rows: 2 });
  let twice = null;
  try { K.win.eval(CODE); twice = null; } catch (e) { twice = e; }
  check('重复注入不叠按钮（SPA 回切 / 脚本重跑）', () => {
    assert.equal(twice, null, '第二次注入抛错：' + (twice && twice.message));
    assert.equal(K.doc.querySelectorAll('[data-dyc-wxw-btn]').length, 4, '2 行应有 4 枚按钮');
    assert.equal(K.doc.querySelectorAll('[data-dyc-wxw-group]').length, 2, '按钮组被叠了');
  });

  /* ========== 六、开关登记与注入范围 ========== */
  console.log('\n【六】开关与注入范围');
  const mf = JSON.parse(read('manifest.json'));
  check('两个开关都登记在「带货助手」分组、只作用于本页、默认开', () => {
    const dom2 = new JSDOM('<!doctype html><html><body></body></html>',
      { url: 'https://store.weixin.qq.com/talent/channel/window', runScripts: 'outside-only' });
    const w = dom2.window;
    const store = {};
    w.chrome = {
      runtime: { getManifest: () => mf, lastError: null, id: 'selftest', sendMessage() {}, onMessage: { addListener() {} } },
      storage: {
        local: {
          get(keys, cb) {
            const out = typeof keys === 'string' ? { [keys]: store[keys] } : Object.assign({}, store);
            if (typeof cb === 'function') cb(out);
            return Promise.resolve(out);
          },
          set(obj, cb) { Object.assign(store, obj); if (typeof cb === 'function') cb(); return Promise.resolve(); }
        },
        onChanged: { addListener() {} }
      }
    };
    w.eval(read('src/content/flags.js'));
    for (const [key, label] of [['wxWindowNameWrap', '橱窗商品名完整显示'], ['wxWindowCopyCode', '橱窗复制货号与商品ID']]) {
      const meta = w.DYC_FLAGS_META.find((m) => m.key === key);
      assert.ok(meta, '缺开关 ' + key);
      assert.equal(meta.group, 'wxTalent', key + ' 应归「带货助手」分组（不是微信小店）');
      assert.equal(meta.default, true, key + ' 应默认开');
      assert.deepEqual(Array.from(meta.pages), ['wxTalentWindow'], key + ' 的作用页应只有本页');
      assert.equal(meta.label, label);
    }
  });
  check('脚本注入在微信域条目里，且面在页面判定键之前', () => {
    let entry = null;
    for (const cs of mf.content_scripts) {
      const js = cs.js || [];
      if (js.includes('src/content/wx-window.js')) entry = cs;
    }
    assert.ok(entry, 'manifest 没注入 wx-window.js');
    assert.ok(entry.matches.includes('https://store.weixin.qq.com/*'));
    assert.ok(entry.matches.includes('https://channels.weixin.qq.com/*'));
    const js = entry.js;
    assert.ok(js.indexOf('src/content/flags.js') < js.indexOf('src/content/wx-window.js'),
      'flags.js 必须在前（开关层）');
  });
  check('页面判定键存在且归类正确', () => {
    const dom3 = new JSDOM('<!doctype html><html><body></body></html>',
      { url: 'https://store.weixin.qq.com/talent/channel/window', runScripts: 'outside-only' });
    const w = dom3.window;
    w.chrome = { runtime: { getManifest: () => mf, lastError: null, id: 'selftest' },
      storage: { local: { get(k, cb) { if (typeof cb === 'function') cb({}); return Promise.resolve({}); }, set() {} },
        onChanged: { addListener() {} } } };
    w.eval(read('src/content/flags.js'));
    assert.ok(w.DYC_PAGE_PATTERNS.wxTalentWindow, '缺 wxTalentWindow');
    assert.ok(w.DYC_PAGE_PATTERNS.wxTalentWindow.test('https://store.weixin.qq.com/talent/channel/window'));
    assert.equal(w.dycDetectPlatform('https://store.weixin.qq.com/talent/channel/window'), 'wx');
  });

  closeAll();

  console.log('\n' + '='.repeat(62));
  console.log('通过 ' + pass + ' / ' + (pass + fail));
  if (fail === 0) console.log('全绿 ✓  —— 橱窗三功能：穿透 / 解钳制 / 取号 / 取ID / 幂等 / 还原都成立');
  else { console.log('失败：'); failures.forEach((f) => console.log('  · ' + f)); }
  process.exitCode = fail === 0 ? 0 : 1;
})();
