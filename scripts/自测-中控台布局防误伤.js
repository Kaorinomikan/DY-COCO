/**
 * 视频号中控台布局 ·「认错列 / 堆成长条」防误伤（2026-12-11 立）
 * ============================================================
 * 真机事故（诊断报告 v26.12.11.1）：
 *   用户点右上角布局胶囊切档，轨迹连续三次记「中列 2→2（已补强制横排）→ fail」，
 *   结构报告里 app-body 文本高 16765px、可见高 929px —— 整个中控台被堆成一长条。
 *   根因两条：
 *     ① 认列只按「孩子 ≥120×200」筛，页面重渲染后照样能凑出三块假列；
 *     ② 宽度没变时给行容器强塞 display:flex/nowrap 兜底，一塞就把页面压扁。
 *
 * 所以这组断言只盯三件事：
 *   A. 三列真横排 → 认得出、标记打对、评论/观众照旧换位；
 *   B. 三种「假结构」（竖排堆叠 / 中列过窄 / 识别后节点被换成 2px）→ 一律不动页面；
 *   C. 旧的「强制横排」兜底不许回潮，诊断接口与构建号必须就位。
 *
 * 用法：node scripts/自测-中控台布局防误伤.js   （退出码 0 = 全绿）
 * ============================================================
 */
'use strict';

const fs = require('fs');
const path = require('path');
const assert = require('assert/strict');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const LAYOUT = read('src/content/wx-live-layout.js');
const DIAG = read('src/content/diag.js');
const FLAGS = read('src/content/flags.js');
const MANIFEST = JSON.parse(read('manifest.json'));

const PAGE_URL = 'https://channels.weixin.qq.com/platform/live/liveBuild';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let pass = 0;
async function check(name, fn) {
  try {
    await fn();
    pass++;
    console.log('  ✓ ' + name);
  } catch (e) {
    console.log('  ✗ ' + name + '\n     ' + (e && e.message));
    throw e;
  }
}

function rect(left, top, width, height) {
  return {
    left, top, width, height,
    right: left + width, bottom: top + height,
    x: left, y: top, toJSON() { return this; }
  };
}

/**
 * 造一页「侧边栏 + 三列」：三列与卡片全在 wujie-app 的 shadowRoot 里（真机如此），
 * 侧边栏在顶层 document。mode 决定这是不是真三列。
 *   row      左 420 / 中 670 / 右 400，三列同一行 —— 应该认得出
 *   stack    三列同 left=985、top 依次下移 —— 纵向堆叠，不许动
 *   narrow   中列只有 150px（过不了 ≥200 硬闸）—— 不许动
 *   ghost    认列时中列 670，一转身就变 2px（真机事故复刻）—— 不许留下标记
 */
function makePage(mode, opt) {
  opt = opt || {};
  const dom = new JSDOM('<!doctype html><body><div id="app"><wujie-app id="wj"></wujie-app></div></body>',
    { url: PAGE_URL, pretendToBeVisual: true, runScripts: 'outside-only' });
  const win = dom.window;
  const doc = win.document;

  const side = doc.createElement('ul');
  side.id = 'menuBar';
  side.className = 'finder-ui-desktop-menu__wrp';
  doc.body.appendChild(side);

  const sr = doc.getElementById('wj').attachShadow({ mode: 'open' });
  /* cart-right：小黄车整列排最右（车不在中间列）——r27 真机放宽点的复刻 */
  /* chain：复刻 r28 真机的小黄车面板层级 —— 中列 > 面板(头部+外框) > 外框 > 车卡
     > 卡身 > 列表根 > 列表容器 > 列表视口。头部与车列表同处一个纵向弹性容器，
     * 车列表内容极高时会把头部压扁（r32 真机「粘贴加车按钮不见了」的形态） */
  const html = mode === 'chain'
    ? '<div class="app-body">'
      + '<div id="row" class="live-row">'
      + '  <div id="left" class="col-left"><div id="aud"><span>在线观众</span></div></div>'
      + '  <div id="mid" class="col-mid">'
      + '    <div id="core"><span>核心数据</span></div>'
      + '    <div id="panel" class="live-ec">'
      + '      <div id="hd"><span>添加商品 设置</span></div>'
      + '      <div id="slot" class="lc-ec-slot">'
      + '        <div id="cart" class="live-ec__card">'
      + '          <div id="body" class="live-ec__body">'
      + '            <div id="lroot" class="on-live-list-root">'
      + '              <div id="lwrap" class="commodity-list-wrap">'
      + '                <div id="tbody" class="table-body-wrap"><span>小黄车</span></div>'
      + '              </div>'
      + '            </div>'
      + '          </div>'
      + '        </div>'
      + '      </div>'
      + '    </div>'
      + '  </div>'
      + '  <div id="right" class="col-right">'
      + '    <div id="gift"><span>送礼记录</span></div>'
      + '    <div id="cmt"><span>评论</span></div>'
      + '  </div>'
      + '</div></div>'
    : mode === 'cart-right'
    ? '<div class="app-body">'
      + '<div id="row" class="live-row">'
      + '  <div id="left" class="col-left"><div id="aud"><span>在线观众</span></div></div>'
      + '  <div id="mid" class="col-mid"><div id="core"><span>核心数据</span></div></div>'
      + '  <div id="right" class="col-right">'
      + '    <div id="cart" class="live-ec__card"><span>小黄车</span></div>'
      + '    <div id="cmt"><span>评论</span></div>'
      + '  </div>'
      + '</div></div>'
    : '<div class="app-body">'
    + '<div id="row" class="live-row">'
    + '  <div id="left" class="col-left"><div id="aud"><span>在线观众</span></div></div>'
    + '  <div id="mid" class="col-mid">'
    + '    <div id="core"><span>核心数据</span></div>'
    + '    <div id="cart" class="live-ec__card"><span>小黄车</span></div>'
    + '  </div>'
    + '  <div id="right" class="col-right">'
    + '    <div id="gift"><span>送礼记录</span></div>'
    + '    <div id="cmt"><span>评论</span></div>'
    + '  </div>'
    + '</div></div>';
  sr.innerHTML = opt.empty ? '' : html;   // empty：进页面时三列还没渲出来（晚渲染场景）
  const lateRender = () => { sr.innerHTML = html; };

  const geoOf = {};
  const put = (id, r) => { geoOf[id] = r; };

  if (mode === 'row' || mode === 'ghost' || mode === 'chain') {
    put('row', rect(0, 100, 1660, 800));
    put('left', rect(0, 100, 420, 800));
    put('mid', rect(420, 100, 670, 800));
    put('right', rect(1090, 100, 400, 800));
    put('aud', rect(0, 100, 420, 300));
    put('core', rect(420, 100, 670, 300));
    put('cart', rect(420, 400, 670, 450));
    put('gift', rect(1090, 100, 400, 300));
    put('cmt', rect(1090, 400, 400, 300));
  } else if (mode === 'stack') {
    put('row', rect(985, 0, 720, 9000));
    put('left', rect(985, 0, 720, 3000));
    put('mid', rect(985, 3000, 720, 3000));
    put('right', rect(985, 6000, 720, 3000));
    put('aud', rect(985, 0, 720, 300));
    put('core', rect(985, 3000, 720, 300));
    put('cart', rect(985, 3300, 720, 2600));
    put('gift', rect(985, 6000, 720, 300));
    put('cmt', rect(985, 6300, 720, 300));
  } else if (mode === 'inner') {
    /* 三块凑成的小组件（整行只有 500px 宽）：不是整页级的列行，认它就会改错地方 */
    put('row', rect(0, 100, 500, 800));
    put('left', rect(0, 100, 150, 800));
    put('mid', rect(150, 100, 210, 800));
    put('right', rect(360, 100, 140, 800));
    put('aud', rect(0, 100, 150, 300));
    put('core', rect(150, 100, 210, 300));
    put('cart', rect(150, 400, 210, 400));
    put('gift', rect(360, 100, 140, 300));
    put('cmt', rect(360, 400, 140, 300));
  } else if (mode === 'cart-right') {
    /* r27 真机第三轮放宽点：小黄车所在列不居中（这里排最右）也要认出，
       它右侧没有邻居列 → right 列不存在，样式只能动 left/mid */
    put('row', rect(0, 100, 1660, 800));
    put('left', rect(280, 100, 350, 800));
    put('mid', rect(630, 100, 630, 800));
    put('right', rect(1260, 100, 400, 800));
    put('aud', rect(280, 100, 350, 300));
    put('core', rect(630, 100, 630, 300));
    put('cart', rect(1260, 100, 400, 800));
    put('cmt', rect(1260, 400, 400, 300));
  }
  put('side', rect(0, 0, 200, 760));

  let midReads = 0;
  const ghostBoot = Date.now();
  win.Element.prototype.getBoundingClientRect = function () {
    if (this.id === 'mid' && mode === 'ghost') {
      midReads++;
      // 认列 + 落盘前量宽（前 200ms）都是 670；verifyLayout 的 400ms 复查拍
      // 一量就变 2px —— 真机 r28 报告就是「认得出、落盘、复查塌」
      return (Date.now() - ghostBoot < 200) ? rect(420, 100, 670, 800) : rect(420, 100, 2, 800);
    }
    const g = geoOf[this.id];
    return g || rect(0, 0, 0, 0);
  };
  win.Element.prototype.getBoundingClientRect.self = true;

  win.__toasts = [];
  win.toast = (text, type, extra) => { win.__toasts.push(Object.assign({ text, type }, extra || {})); };
  /* 诊断轨迹桩：布局的 note() 走 window.__dycDiag.note，真机由 diag.js 接住，
     自测里接住才能断言「不回撤也要留一条 fail」。 */
  win.__dycNotes = [];
  win.__dycDiag = { note: (a, d, r) => { win.__dycNotes.push({ a, d, r }); } };
  win.__storeWrites = [];
  win.__storeBox = { dybWxLayout: opt.store === undefined ? 'B' : opt.store };  // 扩展存储桩（状态化）
  win.chrome = {
    storage: { local: {
      get: (k, cb) => cb({ dybWxLayout: win.__storeBox.dybWxLayout }),
      set: (o, cb) => {
        win.__storeBox.dybWxLayout = o.dybWxLayout;
        win.__storeWrites.push(o.dybWxLayout);
        if (cb) cb();
      }
    } }
  };
  win.dycReadFlags = () => Promise.resolve({ wxLiveLayout: true });
  win.dycWatchFlags = () => {};

  return { dom, win, doc, sr, lateRender };
}

const marksIn = (sr) => sr.querySelectorAll('[data-dyc-wxl-col]');
const presetOn = (sr) => sr.host.getAttribute('data-dyc-wxl-preset');

/**
 * 取出本拍真正注入的样式表全文。
 * 2026-12-11 第九轮：源码字符串里同一条声明可能属于中列也可能属于左右列，
 * 只有看「生成后的 CSS + 选择器归属」才算约束到最终行为（铁律：断言不绑实现细节）。
 */
function cssIn(sr, doc) {
  let out = '';
  sr.querySelectorAll('style').forEach((s) => { out += s.textContent + '\n'; });
  doc.querySelectorAll('style').forEach((s) => { out += s.textContent + '\n'; });
  return out;
}

/** 取「选择器（逗号拆开后逐段）能被 selRe 命中」的规则声明 */
function declsFor(css, selRe) {
  const res = [];
  css.split('}').forEach((chunk) => {
    const i = chunk.indexOf('{');
    if (i < 0) return;
    const sels = chunk.slice(0, i).split(',').map((s) => s.trim());
    if (sels.some((s) => selRe.test(s))) res.push(chunk.slice(i + 1));
  });
  return res.join(';');
}

/* ============================================================ */
async function main() {
  console.log('视频号中控台布局 · 防误伤 自测');

  await check('A. 真三列：认得出、标记打对、评论与观众照旧换位', async () => {
    const { win, sr } = makePage('row');
    win.eval(LAYOUT);
    await sleep(120);
    await sleep(420);   // 等 verifyLayout 那一拍

    const left = sr.getElementById('left');
    const mid = sr.getElementById('mid');
    const right = sr.getElementById('right');
    assert.equal(mid.getAttribute('data-dyc-wxl-col'), 'mid', '中列没打上标记');
    assert.equal(left.getAttribute('data-dyc-wxl-col'), 'left');
    assert.equal(right.getAttribute('data-dyc-wxl-col'), 'right');
    assert.equal(sr.getElementById('cart').getAttribute('data-dyc-wxl-role'), 'cart', '小黄车没认到');
    assert.equal(sr.getElementById('core').getAttribute('data-dyc-wxl-role'), 'core', '核心数据没认到');
    assert.equal(presetOn(sr), 'B', '预设属性必须挂在 shadow host 上（样式靠它生效）');
    assert.equal(sr.getElementById('cmt').parentElement, left, '评论卡应搬到左列最上');
    assert.equal(sr.getElementById('aud').parentElement, right, '观众卡应搬到右列最下');

    const d = win.dycWxLayoutDiag();
    assert.equal(d.preset, 'B');
    assert.ok(d.mid >= 600, '诊断里要能量到中列真实宽度，实际 ' + d.mid);

    /* 2026-12-11 用户令：胶囊放页面左上角 */
    const host = win.document.getElementById('dyb-wxl-switch');
    assert.ok(host, '控件宿主没建出来');
    assert.ok(/left:\s*12px/.test(host.style.cssText), '胶囊必须贴左边 12px，实际：' + host.style.cssText);
    assert.ok(!/right:\s*\d/.test(host.style.cssText), '还挂着 right 定位，左上角就不到位');

    /* 2026-12-11 用户令（第七轮）：控件是三档分段滑块（原生/常规/极简），
       存档 B 时「常规」段高亮，且**不要任何下拉** */
    const sh = host.shadowRoot;
    const its = sh.querySelectorAll('.seg .it');
    assert.equal(its.length, 3, '分段滑块要有三个档位（原生/常规/极简），实际 ' + its.length);
    assert.equal(its[0].textContent, '原生');
    assert.equal(its[1].textContent, '常规');
    assert.equal(its[2].textContent, '极简');
    assert.ok(its[1].classList.contains('on'), '存档 B 打开页面，「常规」段要高亮');
    assert.ok(!its[0].classList.contains('on') && !its[2].classList.contains('on'),
      '没选中的段不许高亮');
    assert.equal(sh.querySelector('.menu'), null, '不许再有下拉菜单');
    assert.equal(sh.querySelector('.tbtn'), null, '不许再有档位小按钮');
    win.close();
  });

  await check('A3. 三档分段滑块：点档即切（A/B/C 全档可达），页面上没有任何下拉', async () => {
    const { win, sr } = makePage('row');
    win.eval(LAYOUT);
    await sleep(120);
    await sleep(420);

    const sh = win.document.getElementById('dyb-wxl-switch').shadowRoot;
    const seg = sh.getElementById('seg');
    const itOf = (k) => seg.querySelector('.it[data-k="' + k + '"]');
    const click = (el) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

    // 点「原生」→ 完全还原，标记全清
    click(itOf('A'));
    assert.equal(marksIn(sr).length, 0, '切回原生后所有列标记要清干净');
    assert.equal(presetOn(sr), null, '原生档不许挂预设属性');
    assert.ok(itOf('A').classList.contains('on'), '原生段要高亮');
    assert.ok(!itOf('B').classList.contains('on'), '切走后旧档高亮要摘掉');

    // 点「常规」→ B
    click(itOf('B'));
    assert.equal(presetOn(sr), 'B', '点「常规」要切到 B');
    assert.ok(itOf('B').classList.contains('on'));

    // 点「极简」→ C（三档都在，不再只有开/关两态）
    click(itOf('C'));
    assert.equal(presetOn(sr), 'C', '点「极简」要切到 C');
    assert.ok(itOf('C').classList.contains('on'));
    assert.ok(!itOf('B').classList.contains('on'), '切到 C 后 B 段高亮要摘掉');

    /* 2026-12-13 用户令：三档共用一个滑动胶囊，**每档底色都不一样** */
    const pill = sh.getElementById('pill');
    assert.ok(pill, '三档共用的滑块本体（#pill）必须在');
    const bg = () => String(pill.style.backgroundColor || '');
    click(itOf('C')); const bgC = bg();
    click(itOf('B')); const bgB = bg();
    click(itOf('A')); const bgA = bg();
    assert.ok(bgA && bgB && bgC, '滑块每一档都要有底色，实际 ' + [bgA, bgB, bgC].join(' / '));
    assert.ok(bgA !== bgB && bgB !== bgC && bgA !== bgC,
      '三档滑块底色必须互不相同，实际 ' + [bgA, bgB, bgC].join(' / '));

    assert.equal(sh.querySelector('.menu'), null, '不许再有下拉菜单');
    win.close();
  });

  await check('A2. 小黄车在列尾（右侧没有邻居列）：也要认出，右列不打标记', async () => {
    const { win, sr } = makePage('cart-right');
    win.eval(LAYOUT);
    await sleep(120);
    await sleep(420);   // 等 verifyLayout 那一拍

    assert.equal(sr.getElementById('cart').closest('[data-dyc-wxl-col]').getAttribute('data-dyc-wxl-col'),
      'mid', '小黄车在哪一列，哪列就该是「中列」');
    assert.equal(sr.getElementById('left').getAttribute('data-dyc-wxl-col'), 'left');
    assert.equal(sr.querySelectorAll('[data-dyc-wxl-col="right"]').length, 0,
      '右侧没有邻居列时，不许硬凑一个右列出来');
    assert.equal(presetOn(sr), 'B', '预设属性必须挂上，样式才生效');
    assert.equal(sr.getElementById('cmt').parentElement, sr.getElementById('right'),
      '右侧没有邻居列时，观众↔评论互换整组不执行（卡不挪窝）');

    const d = win.dycWxLayoutDiag();
    assert.ok(Array.isArray(d.trace) && d.trace.length >= 2, '爬楼记录要落进诊断（含车那层 + 命中层）');
    win.close();
  });

  await check('A4. 小黄车面板多层包裹：车卡到中列之间每层都进高度链，头部不被挤压', async () => {
    const { win, sr } = makePage('chain');
    win.eval(LAYOUT);
    await sleep(120);
    await sleep(420);

    const role = (id) => sr.getElementById(id).getAttribute('data-dyc-wxl-role');
    assert.equal(role('cart'), 'cart', '车卡要打 cart');
    assert.equal(role('panel'), 'cartwrap', '直接挂在中列下的那一层是车外框');
    assert.equal(role('slot'), 'chain', '车卡与外框之间的中间层要进高度链（chain）');
    assert.equal(role('hd'), null, '面板头部不许被打上任何标记');
    assert.equal(win.dycWxLayoutDiag().mark.chain, 1, '诊断要如实报出中间层数');

    // 切回原生：中间层的标记也要一并摘掉
    const sh = win.document.getElementById('dyb-wxl-switch').shadowRoot;
    sh.querySelector('.it[data-k="A"]')
      .dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    assert.equal(marksIn(sr).length, 0, '切回原生后 chain / cartwrap 标记要清干净');
    win.close();
  });

  await check('B1. 纵向堆叠：一块标记都不许打（堆成长条时的形态）', async () => {
    const { win, sr } = makePage('stack');
    win.eval(LAYOUT);
    await sleep(160);

    assert.equal(marksIn(sr).length, 0, '竖向堆叠时还打标记 → 样式一上身就是长条');
    assert.equal(presetOn(sr), null, '不许挂预设属性');
    const d = win.dycWxLayoutDiag();
    assert.ok(/纵向堆叠|没认出|横排|60%/.test(d.gate || ''), '要把「为什么没认」写进诊断，实际：' + d.gate);
    assert.ok(Array.isArray(d.trace) && d.trace.some(t => /不在同一行/.test(t.note || '')),
      '爬楼记录要写明卡在哪层');
    win.close();
  });

  await check('B2. 内部小组件（整行只有 500px）：不是整页列行，不许动', async () => {
    const { win, sr } = makePage('inner');
    win.eval(LAYOUT);
    await sleep(160);

    assert.equal(marksIn(sr).length, 0, '500px 宽的小组件被当成三列接管了');
    const d = win.dycWxLayoutDiag();
    assert.ok(d.gate, '诊断要写清「为什么没认」');
    assert.ok(/500|60%|中列/.test(d.gate), '诊断要写清是行太窄，实际：' + d.gate);
    win.close();
  });

  await check('B3. 落盘后中列被换成 2px：只记账、不回撤（用户令「回撤删掉」）', async () => {
    const { win, sr } = makePage('ghost');
    win.eval(LAYOUT);
    await sleep(120);
    await sleep(620);   // 跨过 verifyLayout 的 400ms 复查拍（1200ms 重试拍未到，不干扰）

    /* 2026-12-11 第八轮：用户令「布局失败的回撤删掉吧」——
       复查量到什么都不许自己弹回原生，否则用户看到的就是「切了又弹回去」。 */
    assert.equal(marksIn(sr).length, 3, '复查不合规也不许清标记（回撤已删）');
    assert.equal(presetOn(sr), 'B', '复查不合规也不许摘预设属性（布局要留着）');
    const d = win.dycWxLayoutDiag();
    assert.ok(d.mid < 200, '自查要如实报出 2px，实际 ' + d.mid);
    assert.ok(/认列成功/.test(d.gate || ''), '认列命中后 gate 要如实更新，不能停在默认句，实际：' + d.gate);
    assert.ok(Array.isArray(d.probe) && d.probe.length >= 3,
      '复查现场要留档（行/左/中/右/车链），实际 ' + JSON.stringify((d.probe || []).length));
    win.close();
  });

  await check('B4. 复查不合规时必须留一条 fail 轨迹（不回撤，但要能看见）', async () => {
    const { win } = makePage('ghost');
    win.eval(LAYOUT);
    await sleep(120);
    await sleep(620);
    const fails = (win.__dycNotes || []).filter((x) => x.r === 'fail');
    assert.ok(fails.length >= 1, '诊断轨迹里要有一条 fail（中列只剩 2px）');
    assert.ok(/不回滚/.test(fails[fails.length - 1].d || ''),
      'fail 文案要写明「保留布局，不回滚」，实际：' + (fails[fails.length - 1] || {}).d);
    win.close();
  });

  await check('C1. 行容器强转 flex 只许条件化使用（第七轮恢复的旧版成功关键）', () => {
    assert.ok(/A_ROW/.test(LAYOUT), 'A_ROW 常量要在（条件化兜底，真机行容器多半不是 flex）');
    assert.ok(/display\s*!==\s*'flex'/.test(LAYOUT),
      '打标前必须检查 computed display，不许无条件给行容器强塞 flex');
    assert.ok(/function ensureRowFlex/.test(LAYOUT), '强转逻辑要收在 ensureRowFlex 里');
    assert.ok(/removeAttribute\(A_ROW\)/.test(LAYOUT), '清标记/还原时必须把 A_ROW 摘掉');
    assert.ok(/ensureRowFlex\(\)/.test(LAYOUT), 'applyPreset/onChurn 要真的调它');
  });

  await check('C4. 中列不许再「basis 归零 + 允许缩到 0」（r28 真机连塌三次的根因）', async () => {
    let m, ok = true;
    const re = /\{flex:\s*1 1 0%[^}]*\}/g;
    while ((m = re.exec(LAYOUT))) {
      // basis 归零只许用在车高度链上（它必须只分剩余高）；套回中列就会重演 2px
      const ctx = LAYOUT.slice(Math.max(0, m.index - 200), m.index);
      if (!/cartwrap|="cart"|="chain"/.test(ctx)) { ok = false; break; }
    }
    assert.ok(ok, 'flex-basis 归零的规则只许用在车外框附近');
    const { win, sr, doc } = makePage('row');
    win.eval(LAYOUT);
    await sleep(120);
    assert.ok(!/min-width:\s*0/.test(declsFor(cssIn(sr, doc), /\[data-dyc-wxl-col="mid"\]$/)),
      '中列 min-width:0 又回来了（会被挤成 2px）');
    assert.ok(/flex-grow:1!important;max-width:none!important;min-width:200px!important/.test(LAYOUT),
      '中列要有 grow + 200px 硬托底');
    win.close();
  });

  await check('D2. 行容器本来就是 flex 时，行高锁也必须上身（r34 真机 17109 的根因）', async () => {
    const { win, sr, doc } = makePage('row');
    sr.getElementById('row').style.display = 'flex';   // 真机 lc-console__columns 就是 flex
    win.eval(LAYOUT);
    await sleep(120);
    const rowEl = sr.getElementById('row');
    assert.ok(rowEl.hasAttribute('data-dyc-wxl-row'),
      '行身份标记必须无条件打 —— 行高锁挂在它身上，行是 flex 就更需要锁');
    assert.ok(!rowEl.hasAttribute('data-dyc-wxl-rowflex'), '本来就是 flex，不许打「强转」标记');
    const css = cssIn(sr, doc);
    const decl = declsFor(css, /^\[data-dyc-wxl-row="1"\]$/);
    assert.ok(/height:\s*\d+px!important/.test(decl) && /max-height:\s*\d+px!important/.test(decl),
      '行高锁必须挂在身份标记上（否则行是 flex 时整条规则不匹配，行照样被撑到 17109），实际：' + decl);
    assert.ok(/display:\s*flex!important/.test(declsFor(css, /^\[data-dyc-wxl-rowflex="1"\]$/)),
      '「强转 display:flex」要单独一条规则，只对原来不是 flex 的行生效');
    win.close();
  });

  await check('D1. 对调不许把左右列顶宽（第九轮：min-width:0 才是那个开关）', async () => {
    const { win, sr, doc } = makePage('row');
    win.eval(LAYOUT);
    await sleep(120);
    const css = cssIn(sr, doc);
    const l = declsFor(css, /\[data-dyc-wxl-col="left"\]$/);
    const r = declsFor(css, /\[data-dyc-wxl-col="right"\]$/);
    assert.ok(/flex:0 0 \d+px/.test(l) && /min-width:\s*0/.test(l),
      '左列必须「钉原生宽 + min-width:0」，否则评论卡（标题不换行、内容最小宽上千）会把列顶宽、把中列挤扁');
    assert.ok(/flex:0 0 \d+px/.test(r) && /min-width:\s*0/.test(r),
      '右列同理：钉宽 + min-width:0');
    assert.ok(/min-width:\s*0/.test(declsFor(css, /\[data-dyc-wxl-col="left"\] > \*$/)),
      '搬进左列的卡自己也要能缩到列宽（min-width:0）');
    /* 对调真的发生了才算数：只改样式不换位，这条断言就没意义 */
    const lcol = sr.getElementById('left'), rcol = sr.getElementById('right');
    assert.ok(/评论/.test(lcol.textContent), '评论卡应搬到左列');
    assert.ok(/在线观众/.test(rcol.textContent), '观众卡应搬到右列');
    win.close();
  });

  await check('D3. 三列高度必须钉成 px（r35 真机 height:100% 算不出来，中列 17108px）', async () => {
    const { win, sr, doc } = makePage('row');
    win.eval(LAYOUT);
    await sleep(120);
    const css = cssIn(sr, doc);
    const rowH = Math.round(sr.getElementById('row').getBoundingClientRect().height);
    ['mid', 'left', 'right'].forEach((k) => {
      const decl = declsFor(css, new RegExp('\\[data-dyc-wxl-col="' + k + '"\\]$'));
      assert.ok(new RegExp('height:\\s*' + rowH + 'px!important').test(decl),
        k + ' 列高度要钉成行高 ' + rowH + 'px（百分比在真机退化成 auto，列按内容算），实际：' + decl);
      assert.ok(/max-height:\s*\d+px!important/.test(decl), k + ' 列要有 max-height 兜住内容高');
    });
    win.close();
  });

  await check('D4. 常规档要收起送礼记录（用户：常规模式送礼没有屏蔽掉）', async () => {
    const { win, sr, doc } = makePage('row');
    win.eval(LAYOUT);
    await sleep(120);
    const css = cssIn(sr, doc);
    const gift = declsFor(css, /\[data-dyc-wxl-role="gift"\]$/);
    assert.ok(/display:\s*none!important/.test(gift),
      '送礼记录卡（role=gift）在 B/C 档必须 display:none，实际：' + gift);
    assert.ok(sr.getElementById('gift').getAttribute('data-dyc-wxl-role') === 'gift',
      '送礼卡要先认出来打上标记，规则才挂得上');
    /* 核心数据的收起规则不许被这次改动带走 */
    assert.ok(/display:\s*none!important/.test(declsFor(css, /\[data-dyc-wxl-role="core"\]$/)),
      '核心数据的收起规则必须在');
    win.close();
  });

  await check('C5. 车高链封顶 + 保滚动（r30 真机行高 16561px 的根因）', () => {
    assert.ok(!/\{flex:1 1 auto!important;height:auto!important;min-height:0!important\}/.test(LAYOUT),
      'cart 外框 basis=内容高 的旧写法又回来了（会把行撑到 16561px）');
    assert.ok(/="cartwrap"\]/.test(LAYOUT) && /both\(W \+ ',' \+ H \+ ',' \+ C/.test(LAYOUT),
      '车外框（cartwrap）必须和中间层、车卡一起进「只分剩余高 + 裁溢出」的高度链');
    assert.ok(!/max-height:100%!important/.test(LAYOUT),
      '「每层 max-height:100% 封顶」的旧写法又回来了（管不住同层兄弟，会把面板头部压扁）');
    assert.ok(/flex:1 1 0%!important;/.test(LAYOUT) &&
      /height:auto!important;min-height:0!important;max-height:none!important;overflow:hidden!important/.test(LAYOUT),
      '高度链上的容器要「只分剩余高 + 裁溢出」');
    assert.ok(/="chain"\]/.test(LAYOUT), '中间层（chain）必须进高度链样式');
    assert.ok(/flex:0 0 auto!important;min-height:auto!important/.test(LAYOUT),
      '链上容器的非链子元素（面板头部等）必须不参与收缩');
    assert.ok(/:not\(\.table-body-wrap\)/.test(LAYOUT), '列表视口不许被当成「头部」保护起来');
    assert.ok(/both\(C \+ ' \.table-body-wrap'/.test(LAYOUT) &&
      /min-height:0!important;' \+\s*'max-height:none!important;overflow-y:auto!important/.test(LAYOUT),
      '列表视口要吃剩余高并保住自己的滚动（overflow-y:auto）');
  });

  await check('C6. 行高必须锁成 px + 回撤必须删掉（第八轮定稿）', () => {
    assert.ok(!/function rollback/.test(LAYOUT), '回撤函数要整段删掉（用户令「回撤删掉吧」）');
    assert.ok(!/已回滚原生/.test(LAYOUT), '「已回滚原生」这条轨迹文案不许再出现');
    assert.ok(/function pinNativeGeometry/.test(LAYOUT), '落盘前要把原生几何量下来钉死');
    assert.ok(/pinNativeGeometry\(\);\s*\/\/ 此刻还没打标记/.test(LAYOUT),
      'ensureLayout 里要在「打标记之前」量原生行高（打过标记就量不到原样了）');
    assert.ok(/height:' \+ rowH \+ 'px!important;max-height:' \+ rowH \+ 'px!important;/.test(LAYOUT),
      '行容器规则必须把行高钉成 px（只强转 flex 不锁高 ⇒ 车列表把行撑到 17k）');
    assert.ok(/function repinRowHeight/.test(LAYOUT) && /addEventListener\('resize'/.test(LAYOUT),
      '窗口缩放要重钉行高（锁的是 px）');
    assert.ok(/function probeChain/.test(LAYOUT) && /probe:\s*lastProbe/.test(LAYOUT),
      '不回撤了就靠复查现场留证，probeChain 与诊断字段都要在');
  });

  await check('C2. 诊断接口与报告段就位', () => {
    assert.ok(/window\.dycWxLayoutDiag\s*=/.test(LAYOUT), '布局模块没暴露自查接口');
    assert.ok(/trace:\s*\(lastTrace \|\| \[\]\)\.slice\(-12\)/.test(LAYOUT), '诊断快照没收爬楼记录');
    assert.ok(/wxLayout:\s*collectWxLayout\(\)/.test(DIAG), '诊断快照没收布局自查');
    assert.ok(/六·七、中控台布局自查/.test(DIAG), '诊断报告缺「六·七」这一节');
    assert.ok(/爬楼记录/.test(DIAG), '诊断报告没有逐层爬楼记录的渲染');
  });

  await check('C3. 内容脚本构建号与 manifest 同源（假警报不许再出现）', () => {
    const m = /var DYC_BUILD_TAG = '([^']+)'/.exec(FLAGS);
    assert.ok(m, 'flags.js 里找不到 DYC_BUILD_TAG');
    assert.equal(m[1].split('+')[0], MANIFEST.version,
      '构建号 ' + m[1] + ' 与 manifest ' + MANIFEST.version + ' 不同源，诊断会报「可能加载了旧包」');
  });

  await check('E1. 档位记忆：本机记忆优先，进页面直接回到上次那一档', async () => {
    /* 用户最新反馈「上次保存的布局，刷新进去不会自动应用」：
       页面本地记忆有值就立刻用（同步、不等异步），扩展存储是兜底真源。 */
    const { win, sr } = makePage('row', { store: 'A' });   // 故意让扩展存储里是 A
    win.localStorage.setItem('dycWxLayout', 'C');          // 本机记忆是 C
    win.eval(LAYOUT);
    await sleep(120);

    assert.equal(win.dycWxLayoutDiag().preset, 'C', '本机记忆 C 要压过扩展存储的 A');
    assert.equal(presetOn(sr), 'C', '上次存的档位要真的套到页面上');
    assert.equal(win.dycWxLayoutDiag().storeSrc, 'page', '诊断要写明这拍读自本机记忆');
    win.close();
  });

  await check('E2. 档位记忆：点档位两边一起写，下次进页面读得到', async () => {
    const { win } = makePage('row');
    win.eval(LAYOUT);
    await sleep(120);
    const sh = win.document.getElementById('dyb-wxl-switch').shadowRoot;
    sh.querySelector('.it[data-k="C"]').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

    assert.equal(win.localStorage.getItem('dycWxLayout'), 'C', '本机记忆要写进 C');
    assert.ok(win.__storeWrites.indexOf('C') >= 0, '扩展存储也要写一份 C，实际 ' + JSON.stringify(win.__storeWrites));
    assert.equal(win.dycWxLayoutDiag().storeEcho, 'C', '写完要回读核对，诊断里要能看到 C');
    win.close();
  });

  await check('E3. 进页面时三列还没渲出来：晚些渲出来也要自动套上上次的档位', async () => {
    /* 真机报告：16:31:39 进页面，三次重试都在 6 秒内打完，三列 20 秒后才出来。
       现在改成一直等（1.5 秒一拍），不用用户再点一次。 */
    const { win, sr, lateRender } = makePage('row', { empty: true });
    win.localStorage.setItem('dycWxLayout', 'B');
    win.eval(LAYOUT);
    await sleep(200);            // 这一拍三列还不存在 —— 不许崩，也不许乱打标记
    assert.equal(marksIn(sr).length, 0);

    lateRender();                // 页面过了两秒才把三列渲出来
    await sleep(2000);           // 等自动重试那一拍（1.5 秒一拍）

    assert.equal(win.dycWxLayoutDiag().preset, 'B', '档位记忆不能被晚渲染冲掉');
    assert.equal(presetOn(sr), 'B', '三列出来后要自动套上上次保存的档位（B），不用再点一次');
    assert.equal(sr.getElementById('mid').getAttribute('data-dyc-wxl-col'), 'mid', '认列要真的跑起来');
    win.close();
  });

  await check('E4. 切档提示：仍然要弹，但不进消息盒子、颜色统一（用户：别灰绿混着）', async () => {
    const { win } = makePage('row');
    win.eval(LAYOUT);
    await sleep(120);
    const sh = win.document.getElementById('dyb-wxl-switch').shadowRoot;
    const click = (k) => sh.querySelector('.it[data-k="' + k + '"]')
      .dispatchEvent(new win.MouseEvent('click', { bubbles: true }));

    win.__toasts.length = 0;
    click('C');
    click('A');
    click('B');

    const t = win.__toasts;
    assert.equal(t.length, 3, '每次切档都要弹一条提示，实际 ' + t.length);
    t.forEach((x) => {
      assert.equal(x.keepHistory, false, '切布局的提示不许进消息盒子，实际：' + JSON.stringify(x));
      assert.equal(x.type, 'success', '提示颜色要统一一种，实际：「' + x.text + '」是 ' + x.type);
    });
    assert.ok(t.every((x) => x.source === '中控台布局'), '提示来源统一写「中控台布局」');
    win.close();
  });

  console.log('\n共 ' + pass + ' 条全部通过。');
}

main().catch((e) => {
  console.error('\n自测失败：' + ((e && e.stack) || e));
  process.exit(1);
});
