/**
 * 视频号「直播商品 · 在售」· 行内复制货号 / 商品ID 自测（2026-12-11 建）
 * ============================================================
 * 结构依据：2026-12-11 诊断报告 v26.12.10.5（1707×929 @1.5x）
 *   行 div.table-row-wrap
 *     └ .commodity-info-core-wrap > img.commodity-cover + .commodity-abstract
 *         ├ .textoverflow-popover-wrap.title（商品名）
 *         ├ .commodity-meta-line（商品ID：… 库存 …）
 *         └ .commodity-interact-line（讲解 · 更多）
 *
 * 这组断言只盯用户看得见的结果：
 *   A. 每行有没有两枚按钮、顺序对不对、挂没挂进互动行
 *   B. 货号算得对不对（名字末尾 / 连字符 / 中文夹英文 / 括号说明 / 取不到）
 *   C. 商品ID 读得对不对（明文 / 属性 / 链接 / 掩码一律不复制）
 *   D. 开关门控与还原（关掉后页面回到原样、position 还原）
 *   E. 不碰别的页面、不重复挂
 *
 * 用法：node scripts/自测-视频号在售复制.js   （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const SRC = read('src/content/item-code.js') + '\n' + read('src/content/wx-onsale-copy.js');

const PAGE_URL = 'https://channels.weixin.qq.com/platform/live/commodity/onsale/index';
const LIVE_URL = 'https://channels.weixin.qq.com/platform/live/liveBuild';
const OTHER_URL = 'https://channels.weixin.qq.com/platform/live/commodity/offline/index';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
function ok(name) { pass++; console.log('  ✓ ' + name); }
async function check(name, fn) {
  try { await fn(); ok(name); }
  catch (e) { console.log('  ✗ ' + name + '\n     ' + (e && e.message)); throw e; }
}

function rowHtml(o) {
  return '<div class="table-row-wrap" ' + (o.attrs || '') + '>'
    + '<div class="cell-item cell-prop-index"><div class="index-count-wrap">'
    + '<span class="text-area">' + (o.idx || 1) + '</span></div></div>'
    + '<div class="cell-item cell-prop-productinfo"><div class="commodity-info-wrap">'
    + '<div class="commodity-info-core-wrap">'
    + '<img class="commodity-cover" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">'
    + '<div class="commodity-abstract">'
    + '<div class="textoverflow-popover-wrap title textoverflow-popover-wrap--block">' + o.name + '</div>'
    + '<div class="commodity-meta-line">' + o.meta + '</div>'
    + (o.noInteract ? '' : '<div class="commodity-interact-line">讲解 · 更多</div>')
    + '</div></div></div></div>'
    + '<div class="cell-item cell-prop-action"><span class="price">' + (o.price || '¥399') + '</span></div>'
    + '</div>';
}

function makePage(opts) {
  const o = opts || {};
  const dom = new JSDOM('<!doctype html><body><div id="app"><wujie-app id="wj"></wujie-app></div></body>',
    { url: o.url || PAGE_URL, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  const doc = win.document;
  const sr = doc.getElementById('wj').attachShadow({ mode: 'open' });

  const rows = (o.rows || [
    { idx: 1, name: 'AW 云朵绒立领羽绒服 短款 显瘦 三色可选 A2311', meta: '商品ID：10001816614795 · 库存 128' },
    { idx: 2, name: 'PM 直筒加绒牛仔裤 高腰 九分 NE1C1142W-35-38', meta: '商品ID：10001816220148 · 库存 64' },
    { idx: 3, name: 'PM 羊羔毛外套 短款 焦糖 均码', meta: '商品ID：100018…795 · 库存 21',
      attrs: 'data-id="a1b2c3d4e5f60718293a4b5c"' },
    { idx: 4, name: 'AW 加厚打底衫 半高领 黑 A2321（赠腰带）', meta: 'ID: 10001815771206 · 库存 310' },
    { idx: 5, name: 'AW 直筒阔腿裤 加长 2XL', meta: '库存 9',
      attrs: 'data-goods-id="10001815000002"' },
    { idx: 6, name: 'PM 短款风衣 卡其 S', meta: '库存 3',
      attrs: 'data-href="https://channels.weixin.qq.com/platform/product/detail?productId=10001815000001"' },
    { idx: 7, name: 'PM 针织开衫 米白 均码', meta: '库存 5', noInteract: true }
  ]).map(rowHtml).join('');

  sr.innerHTML = '<div class="finder-page LiveCommodityOnSale">'
    + '<div class="toolbar"><input placeholder="输入商品名称/商品ID搜索"></div>'
    + '<div class="table-body">' + rows + '</div>'
    + '</div>';

  // 第 6 行：把 data-href 变成真实链接（模拟平台把 ID 挂在商品链接上）
  const linkRow = sr.querySelectorAll('.table-row-wrap')[5];
  if (linkRow) {
    const a = doc.createElement('a');
    a.setAttribute('href', linkRow.getAttribute('data-href'));
    a.textContent = '查看';
    linkRow.querySelector('.commodity-abstract').appendChild(a);
    linkRow.removeAttribute('data-href');
  }

  win.__flags = { wxOnsaleRowCopy: o.on !== false };
  win.__toasts = [];
  win.__copied = [];
  win.dycReadFlags = () => Promise.resolve(win.__flags);
  win.dycWatchFlags = (cb) => { win.__watchFlags = cb; };
  win.toast = (text, type, opt) => win.__toasts.push({ text, type, opt });

  // 剪贴板：execCommand 通道优先；记录被选中的 textarea 的值
  doc.execCommand = function () {
    const el = doc.activeElement;
    win.__copied.push(el && el.value ? el.value : '');
    return true;
  };

  return { dom, win, doc, sr };
}

function groups(sr) {
  return Array.from(sr.querySelectorAll('[data-dyc-wx-onsale-group]'));
}
function btns(group) {
  return Array.from(group.querySelectorAll('[data-dyc-wx-onsale-btn]'));
}
function lastToast(win) {
  return win.__toasts[win.__toasts.length - 1] || {};
}

async function boot(opts) {
  const page = makePage(opts);
  page.win.eval(SRC);
  await sleep(60);
  return page;
}

/* ============================================================ */
async function main() {
  console.log('视频号在售商品 · 复制货号 / 商品ID 自测');

  console.log('\nA. 按钮挂载与外观');

  await check('7 行商品各挂 1 组 2 枚按钮，顺序为「商品ID → 货号」', async () => {
    const { win, sr } = await boot({});
    assert.equal(groups(sr).length, 7, '7 行都该有按钮组');
    groups(sr).forEach((g, i) => {
      const list = btns(g);
      assert.equal(list.length, 2, '第 ' + (i + 1) + ' 组应有 2 枚按钮');
      assert.equal(list[0].textContent, '商品ID', '第 ' + (i + 1) + ' 组左钮必须是商品ID');
      assert.equal(list[1].textContent, '货号', '第 ' + (i + 1) + ' 组右钮必须是货号');
      assert.equal(list[0].style.width, '56px', '商品ID 固定宽 56');
      assert.equal(list[1].style.width, '40px', '货号固定宽 40');
      assert.equal(list[0].style.height, '20px');
    });
    win.close();
  });

  await check('按钮组挂在「讲解 · 更多」互动行里；该行设为定位上下文，组绝对定位', async () => {
    const { win, sr } = await boot({});
    const g = groups(sr)[0];
    assert.ok(g.parentElement.classList.contains('commodity-interact-line'), '第一组应挂进互动行');
    assert.equal(g.parentElement.style.position, 'relative', '互动行要变成定位上下文');
    assert.equal(g.style.position, 'absolute', '组要绝对定位，不能参与该行 flex 排版');
    assert.ok(/right:\s*0/.test(g.style.cssText), '要贴右端');
    win.close();
  });

  await check('没有互动行的那一行，退到信息块末尾补一行，仍然有 2 枚按钮', async () => {
    const { win, sr } = await boot({});
    const g = groups(sr).find((x) => x.parentElement.classList.contains('commodity-abstract'));
    assert.ok(g, '没有互动行的那一行应兜底挂到信息块');
    assert.equal(btns(g).length, 2);
    win.close();
  });

  console.log('\nB. 货号计算');

  await check('名字末尾英文款号 A2311 → 复制 A2311', async () => {
    const { win, sr } = await boot({});
    btns(groups(sr)[0])[1].click();
    await sleep(20);
    assert.equal(win.__copied[win.__copied.length - 1], 'A2311');
    const t = lastToast(win);
    assert.equal(t.text, 'A2311');
    assert.equal(t.opt.source, '货号复制');
    assert.equal(t.opt.count, '已复制');
    win.close();
  });

  await check('名字末尾 NE1C1142W-35-38 → 整段保留 NE1C1142W-35-38', async () => {
    const { win, sr } = await boot({});
    btns(groups(sr)[1])[1].click();
    await sleep(20);
    assert.equal(win.__copied[win.__copied.length - 1], 'NE1C1142W-35-38');
    win.close();
  });

  await check('名字末尾款号后挂中文括号说明 A2321（赠腰带）→ 仍取 A2321', async () => {
    const { win, sr } = await boot({});
    btns(groups(sr)[3])[1].click();
    await sleep(20);
    assert.equal(win.__copied[win.__copied.length - 1], 'A2321');
    win.close();
  });

  await check('名字没有款号 → 按钮闪「无货号」、不写剪贴板、消息盒子说清楚', async () => {
    const { win, sr } = await boot({});
    const before = win.__copied.length;
    btns(groups(sr)[2])[1].click();
    await sleep(20);
    assert.equal(win.__copied.length, before, '取不到时不许写剪贴板');
    assert.equal(btns(groups(sr)[2])[1].textContent, '无货号');
    const t = lastToast(win);
    assert.equal(t.text, '这一行没找到货号');
    assert.equal(t.type, 'warning');
    assert.equal(t.opt.source, '货号复制');
    win.close();
  });

  console.log('\nC. 商品ID读取');

  await check('行内明文「商品ID：10001816614795 · 库存 128」→ 复制完整数字', async () => {
    const { win, sr } = await boot({});
    btns(groups(sr)[0])[0].click();
    await sleep(20);
    assert.equal(win.__copied[win.__copied.length - 1], '10001816614795');
    const t = lastToast(win);
    assert.equal(t.text, '10001816614795');
    assert.equal(t.opt.source, '商品ID复制');
    assert.equal(t.opt.count, '已复制');
    win.close();
  });

  await check('只写「ID: 10001815771206」也认', async () => {
    const { win, sr } = await boot({});
    btns(groups(sr)[3])[0].click();
    await sleep(20);
    assert.equal(win.__copied[win.__copied.length - 1], '10001815771206');
    win.close();
  });

  await check('商品名末尾与 ID 粘连（数字/字母结尾）也能取到', async () => {
    const { win, sr } = await boot({
      rows: [
        { idx: 1, name: 'PM 菱格纹针织毛衣Y8913-8', meta: 'ID:10001990705952 · 库存 600' },
        { idx: 2, name: 'PM 直筒牛仔裤NE1C1142W', meta: 'ID:10001990859899 · 库存 140' }
      ]
    });
    btns(groups(sr)[0])[0].click();
    await sleep(20);
    assert.equal(win.__copied[win.__copied.length - 1], '10001990705952', '数字结尾也要取到');
    btns(groups(sr)[1])[0].click();
    await sleep(20);
    assert.equal(win.__copied[win.__copied.length - 1], '10001990859899', '字母结尾也要取到');
    win.close();
  });

  await check('页面只显示掩码「100018…795」，且行上挂着 24 位哈希 data-id → 按「无ID」，绝不拿哈希顶替', async () => {
    const { win, sr } = await boot({});
    const before = win.__copied.length;
    btns(groups(sr)[2])[0].click();
    await sleep(20);
    assert.equal(win.__copied.length, before, '掩码行不许写剪贴板');
    assert.equal(btns(groups(sr)[2])[0].textContent, '无ID');
    const t = lastToast(win);
    assert.equal(t.text, '这一行没找到商品ID');
    assert.equal(t.opt.source, '商品ID复制');
    win.close();
  });

  await check('通用 data-id 是纯数字时才认（8 位以上）；不再是「只要长得像 ID 就复制」', async () => {
    const { win, sr } = await boot({
      rows: [
        { idx: 1, name: 'PM 测试款 一', meta: '库存 1', attrs: 'data-id="10001815000003"' },
        { idx: 2, name: 'PM 测试款 二', meta: '库存 1', attrs: 'data-id="a1b2c3d4e5f60718293a4b5c"' }
      ]
    });
    btns(groups(sr)[0])[0].click();
    await sleep(20);
    assert.equal(win.__copied[win.__copied.length - 1], '10001815000003', '纯数字 data-id 是商品ID');

    const before = win.__copied.length;
    btns(groups(sr)[1])[0].click();
    await sleep(20);
    assert.equal(win.__copied.length, before, '24 位哈希 data-id 不能当商品ID');
    assert.equal(btns(groups(sr)[1])[0].textContent, '无ID');
    win.close();
  });

  await check('行内没有明文时，退到 data-goods-id', async () => {
    const { win, sr } = await boot({});
    btns(groups(sr)[4])[0].click();
    await sleep(20);
    assert.equal(win.__copied[win.__copied.length - 1], '10001815000002');
    win.close();
  });

  await check('行内没有明文时，退到商品链接 ?productId=', async () => {
    const { win, sr } = await boot({});
    btns(groups(sr)[5])[0].click();
    await sleep(20);
    assert.equal(win.__copied[win.__copied.length - 1], '10001815000001');
    win.close();
  });

  console.log('\nD. 开关门控与还原');

  await check('开关默认关 → 一个按钮都不挂', async () => {
    const { win, sr } = await boot({ on: false });
    assert.equal(groups(sr).length, 0, '关着的时候不许有按钮组');
    win.close();
  });

  await check('开关打开 → 按钮出现且消息盒子报「已开启」；关掉 → 组没了、position 还原', async () => {
    const { win, sr } = await boot({ on: false });
    const interact = sr.querySelector('.commodity-interact-line');

    win.__watchFlags({ wxOnsaleRowCopy: true });
    await sleep(60);
    assert.equal(groups(sr).length, 7, '打开后 7 行都要挂上');
    assert.equal(lastToast(win).text, '已开启');
    assert.equal(lastToast(win).opt.source, '在售复制');

    win.__watchFlags({ wxOnsaleRowCopy: false });
    await sleep(30);
    assert.equal(groups(sr).length, 0, '关掉后按钮组要清干净');
    assert.equal(sr.querySelectorAll('[data-dyc-wx-onsale-btn]').length, 0, '按钮也不许残留');
    assert.equal(interact.style.position, '', '互动行的 position 要还原成原值');
    assert.equal(interact.hasAttribute('data-dyc-wx-onsale-host'), false, '定位标记要清掉');
    assert.equal(lastToast(win).text, '已关闭');
    win.close();
  });

  console.log('\nE. 边界');

  await check('不是「在售商品」页 → 一个节点都不注入', async () => {
    const { win, sr } = await boot({ url: OTHER_URL });
    assert.equal(groups(sr).length, 0);
    assert.equal(win.dycWxOnsaleDiag().page, false);
    win.close();
  });

  await check('中控台 liveBuild 同样挂按钮（2026-12-11 兼容）', async () => {
    const { win, sr } = await boot({ url: LIVE_URL });
    assert.equal(win.dycWxOnsaleDiag().page, true, '中控台要认成作用页');
    assert.equal(groups(sr).length, 7, '中控台 7 行都要挂上');
    groups(sr).forEach((g) => assert.equal(btns(g).length, 2, '每组仍是「商品ID → 货号」两枚'));

    // 窄卡里没有 .commodity-interact-line 时不许硬塞：退到信息块末尾补一行
    const noInteract = await boot({ url: LIVE_URL, rows: [
      { idx: 1, name: 'PM 针织开衫 米白 均码', meta: '商品ID：10001816220148 · 库存 5', noInteract: true }
    ] });
    assert.equal(groups(noInteract.sr).length, 1, '没有互动行也要挂上');
    assert.equal(groups(noInteract.sr)[0].parentNode.className, 'commodity-abstract', '退到信息块末尾');
    noInteract.win.close();
    win.close();
  });

  await check('平台重渲染后再扫一遍：按钮组和按钮都不重复', async () => {
    const { win, sr } = await boot({});
    const list = sr.querySelector('.table-body');
    list.appendChild(win.document.createElement('div'));   // 制造一次 childList 变动
    await sleep(400);
    assert.equal(groups(sr).length, 7, '重扫后仍是 7 组');
    groups(sr).forEach((g) => assert.equal(btns(g).length, 2, '每组仍是 2 枚'));
    win.close();
  });

  await check('按钮组自己的文字不会被算进货号（铁律 23）', async () => {
    const { win, sr } = await boot({});
    const row = sr.querySelectorAll('.table-row-wrap')[0];
    const name = row.querySelector('.textoverflow-popover-wrap.title');
    const btn = btns(groups(sr)[0])[1];

    // 把按钮塞进商品名里，模拟「读名字时把扩展节点读进去」的最坏情况
    name.appendChild(groups(sr)[0]);
    btn.click();
    await sleep(20);
    assert.equal(win.__copied[win.__copied.length - 1], 'A2311', '名字里混入按钮文字也必须仍取 A2311');
    win.close();
  });

  await check('行整层不可见（切到数据页那种）→ 按钮摘掉；恢复可见 → 补挂回来', async () => {
    const { win, sr } = await boot({});
    assert.equal(groups(sr).length, 7, '先正常挂上');
    // 组和按钮都必须 inherit 可见性：all:initial 会把 visibility 复位成 visible，
    // 平台把商品列表整层隐藏时按钮就会浮在别的页面上（2026-12-11 事故）
    groups(sr).forEach((g) => {
      assert.match(g.getAttribute('style') || '', /visibility:\s*inherit/, '按钮组要继承可见性');
      btns(g).forEach((b) => assert.match(b.getAttribute('style') || '', /visibility:\s*inherit/, '按钮也要继承可见性'));
    });

    const rows = Array.from(sr.querySelectorAll('.table-row-wrap'));
    rows.forEach((r) => { r.style.visibility = 'hidden'; });   // 平台切页的隐藏形态
    sr.querySelector('.table-body').appendChild(win.document.createElement('div'));
    await sleep(400);
    assert.equal(groups(sr).length, 0, '行不可见时不许留着按钮');

    rows.forEach((r) => { r.style.visibility = ''; });
    sr.querySelector('.table-body').appendChild(win.document.createElement('div'));
    await sleep(400);
    assert.equal(groups(sr).length, 7, '恢复可见后要补挂回来');
    win.close();
  });

  await check('行没隐藏但被上层卡片盖住（中控台「数据」那种）→ 按钮藏；卡片撤掉 → 露出', async () => {
    const { win, sr } = await boot({ url: LIVE_URL });
    assert.equal(groups(sr).length, 7, '先正常挂上');
    // 不许抬层：抬了 z-index 就会穿到上层卡片之上（2026-12-11 第二次事故）
    groups(sr).forEach((g) => assert.doesNotMatch(g.getAttribute('style') || '', /z-index/, '按钮组不许抬 z-index'));

    // jsdom 没有排版：给每行一个固定盒子（按顺序往下排），命中测试才跑得起来
    const rows = Array.from(sr.querySelectorAll('.table-row-wrap'));
    rows.forEach((r, i) => {
      const b = { left: 360, top: 300 + i * 160, width: 681, height: 137 };
      b.right = b.left + b.width; b.bottom = b.top + b.height;
      r.getBoundingClientRect = () => b;
    });

    const overlay = win.document.createElement('div');
    overlay.className = 'lc-core-data';
    win.document.body.appendChild(overlay);
    win.document.elementFromPoint = () => overlay;          // 行还在原位，但最上面是数据卡片

    sr.querySelector('.table-body').appendChild(win.document.createElement('div'));
    await sleep(500);
    assert.equal(groups(sr).length, 7, '被盖住不等于换行，组不能删');
    groups(sr).forEach((g) => {
      assert.equal(g.style.visibility, 'hidden', '被盖住时按钮组要藏起来');
    });
    assert.equal(win.dycWxOnsaleDiag().hidden, 7, '自查要能报出藏了几组');

    // 卡片撤掉：落点回到对应行自己身上
    win.document.elementFromPoint = (x, y) => rows.find((r) => {
      const b = r.getBoundingClientRect();
      return y >= b.top && y < b.bottom;
    }) || overlay;
    sr.querySelector('.table-body').appendChild(win.document.createElement('div'));
    await sleep(500);
    groups(sr).forEach((g) => assert.equal(g.style.visibility, 'inherit', '揭开后要露回来'));
    assert.equal(win.dycWxOnsaleDiag().hidden, 0);
    win.close();
  });

  console.log('\n全绿：' + pass + ' 条断言通过');
  process.exit(0);
}

main().catch((e) => {
  console.error('\n自测失败：' + (e && e.message));
  process.exit(1);
});
