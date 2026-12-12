'use strict';
/**
 * 自测 · 菜单文案平台隔离（2026-12-13 建）
 *
 * 用户原话：「菜单里面的显示的文案……比如说直播下载，在抖店那里那个直播下载的
 *   按钮，它那个文案不要跟其他平台搭上关系。我记得那个功能是每个平台都做一个的，
 *   不是一个按钮兼容好几个的，所以你不能在那里写上一些其他平台的东西」
 *
 * 所以这条闸门守的是一句话：**在哪个平台的分组里露出来，文案就只许说这个平台的事。**
 * 只要某个平台段里出现另一个平台的名字，就是「一枚按钮兼容多平台」的错觉，
 * 一律判失败 —— 包括问号气泡里的说明与备注（那才是用户点开才看得到的半句话）。
 *
 * 同时钉住两条已知的具体错：
 *   ① 直播回放下载：抖音段只说抖音、小红书段只说小红书；
 *   ② 中控台布局设置：三档是「原生 / 常规 / 极简」，不许写成「抖音」。
 *
 * 用法：node scripts/自测-菜单文案平台隔离.js（run-selftests.py 自动带上）
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const flush = async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); };

/* 每个平台「只许自己说」的词。宁可多列几个：漏词 = 闸门形同虚设，
   多词最多逼着以后把文案写得更中性，不会误伤功能。 */
const OWN_WORDS = {
  dy: ['抖音', '抖店', '罗盘', '千川', '百应', '来客', '精选联盟'],
  // 「橱窗」不算微信专属：抖音侧也叫商品橱窗（shopPaste 就在抖店用这个词），
  // 把它当别家词会误伤一条本来正确的文案。
  wx: ['微信', '视频号', '小店'],
  xhs: ['小红书', '千帆', '蒲公英'],
  tb: ['淘宝', '天猫']
};

function fixture() {
  const errors = [];
  const dom = new JSDOM(read('src/popup/popup.html'), {
    url: 'https://extension.test/popup.html', runScripts: 'outside-only', pretendToBeVisual: true,
    virtualConsole: new VirtualConsole().on('jsdomError', (e) => errors.push(e.message))
  });
  const w = dom.window;
  const d = w.document;
  const data = { dybLastPlatform: 'dy', dybFeatures: {} };
  w.scrollTo = () => {};
  w.matchMedia = () => ({ matches: false });
  w.Element.prototype.animate = function () { return { finished: Promise.resolve(), cancel() {} }; };
  w.chrome = {
    runtime: {
      getManifest: () => manifest,
      getURL: (p) => 'https://extension.test/' + p,
      sendMessage(msg, cb) { if (cb) cb({ ok: true, state: {} }); }
    },
    storage: {
      onChanged: { addListener() {} },
      local: {
        get(key, cb) { cb({ [key]: data[key] }); },
        set(patch, cb) { Object.assign(data, patch); if (cb) cb(); }
      }
    },
    tabs: { query(q, cb) { cb([{ id: 1, url: 'https://fxg.jinritemai.com/' }]); }, create() {} },
    windows: { getAll(q, cb) { cb([]); } }
  };
  w.DYC_BACKUP = { list: () => Promise.resolve([]) };
  w.eval(read('src/content/flags.js'));
  w.eval(read('src/popup/popup.js'));
  return {
    w, d, errors,
    choose(id) {
      const btn = d.querySelector('.platform-option[data-plat="' + id + '"]');
      if (!btn) throw new Error('弹窗里没有平台按钮 ' + id);
      btn.click();
    },
    close() { dom.window.close(); }
  };
}

/** 当前平台段里「看得见」的行：所在分组框露着、行自己也没被藏。 */
function visibleRows(d) {
  const out = [];
  d.querySelectorAll('#flags-root [data-flag-row]').forEach((row) => {
    if (row.hidden) return;
    const box = row.closest('.group');
    if (box && box.hidden) return;
    out.push(row);
  });
  return out;
}

/** 一行的全部用户可见文字：行名 + 问号气泡里的说明与备注。 */
function rowText(row) {
  const name = row.querySelector('.name');
  const pop = row.querySelector('.help-pop');
  return [name ? name.textContent : '', pop ? pop.textContent : ''].join(' ');
}

let pass = 0;
const failures = [];
function check(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail(name, e.message); }
}
function fail(name, msg) { failures.push(name + ' —— ' + msg); console.log('  ✗ ' + name + '：' + msg); }

(async () => {
  const f = fixture();
  await flush();

  console.log('\n【一】逐平台扫：本平台段里不许出现别家平台的名字');
  for (const pid of Object.keys(OWN_WORDS)) {
    f.choose(pid);
    await flush();
    const rows = visibleRows(f.d);
    const foreign = Object.keys(OWN_WORDS)
      .filter((x) => x !== pid)
      .flatMap((x) => OWN_WORDS[x].map((word) => ({ pid: x, word })));

    const hits = [];
    rows.forEach((row) => {
      const text = rowText(row);
      // 行自带 platforms 白名单的，只看它在哪些平台露；这里已经是当前平台段，
      // 出现别家词就是写串了，没有例外。
      foreign.forEach(({ pid: other, word }) => {
        if (text.indexOf(word) !== -1) hits.push(row.dataset.flagRow + '（' + other + '：' + word + '）');
      });
    });
    check(pid + ' 段：' + rows.length + ' 行文案全部只说本平台', () => {
      assert.equal(hits.length, 0, '这些行的文案写进了别家平台：' + hits.join('、'));
    });
  }

  console.log('\n【二】直播回放下载：两个平台各说各的');
  const findRow = (pid, key) => {
    f.choose(pid);
    return Array.from(f.d.querySelectorAll('[data-flag-row="' + key + '"]'))[0];
  };
  check('抖音段：说明里写抖音，且完全看不到「小红书」', () => {
    const row = findRow('dy', 'dyReplayDownload');
    assert.ok(row && !row.hidden, '抖音段看不到直播回放下载这一行');
    const text = rowText(row);
    assert.ok(text.indexOf('抖音') !== -1, '抖音段应写明是抖音的回放，实际：' + text);
    assert.equal(text.indexOf('小红书'), -1, '抖音段不该出现小红书：' + text);
  });
  check('小红书段：说明里写小红书，且完全看不到「抖音」', () => {
    const row = findRow('xhs', 'xhsReplayDownload');
    assert.ok(row && !row.hidden, '小红书段看不到直播回放下载这一行');
    const text = rowText(row);
    assert.ok(text.indexOf('小红书') !== -1, '小红书段应写明是小红书的回放，实际：' + text);
    assert.equal(text.indexOf('抖音'), -1, '小红书段不该出现抖音：' + text);
  });
  check('抖音段与小红书段各是独立的一枚开关，互不出现', () => {
    f.choose('dy');
    const dyRow = f.d.querySelector('[data-flag-row="dyReplayDownload"]');
    const xhsRow = f.d.querySelector('[data-flag-row="xhsReplayDownload"]');
    assert.ok(dyRow && !dyRow.hidden, '抖音段应露出 dyReplayDownload');
    assert.ok(xhsRow && xhsRow.hidden, '抖音段不该露出 xhsReplayDownload');
    f.choose('xhs');
    assert.ok(xhsRow && !xhsRow.hidden, '小红书段应露出 xhsReplayDownload');
    assert.ok(dyRow.hidden, '小红书段不该露出 dyReplayDownload');
  });
  check('小红书段不露出指向抖音复盘页的跳转链接', () => {
    f.choose('dy');
    const dyLink = f.d.querySelector('.replay-page-link');
    assert.ok(dyLink && !dyLink.hidden, '抖音段应露出复盘页链接');
    f.choose('xhs');
    const link = f.d.querySelector('.replay-page-link');
    assert.ok(!link || link.hidden, '小红书段仍露出指向抖音复盘页的链接');
    f.choose('dy');
  });

  console.log('\n【三】中控台布局设置：三档叫「原生 / 常规 / 极简」');
  check('备注里没有「抖音」，档位名与页面胶囊一致', () => {
    const row = findRow('wx', 'wxLiveLayout');
    assert.ok(row && !row.hidden, '微信段看不到中控台布局设置');
    const text = rowText(row);
    assert.equal(text.indexOf('抖音'), -1, '备注里还写着「抖音」：' + text);
    assert.ok(/原生/.test(text) && /常规/.test(text) && /极简/.test(text),
      '三档应写作原生 / 常规 / 极简，实际：' + text);
  });

  console.log('\n【四】没改动渲染骨架');
  check('切平台仍然只切显隐 + 换文案，不重建 DOM', () => {
    const js = read('src/popup/popup.js');
    const body = js.slice(js.indexOf('function applyPlatform('), js.indexOf('function rememberPlatform('));
    assert.equal(body.indexOf('renderFlags('), -1, 'applyPlatform 里又调 renderFlags() 了 —— 开关会闪、滚动位置会丢');
    assert.ok(body.indexOf('applyRowText(') !== -1, 'applyPlatform 没有换文案 —— 平台专属文案不会生效');
  });
  check('运行期没有 JS 报错', () => {
    assert.deepEqual(f.errors, []);
  });

  f.close();
  console.log('\n菜单文案平台隔离：' + pass + ' 条通过' + (failures.length ? '，' + failures.length + ' 条失败' : ''));
  if (failures.length) { failures.forEach((x) => console.log('  · ' + x)); process.exit(1); }
})();
