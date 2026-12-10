'use strict';

/**
 * 自测 · 分组直达按钮（2026-12-01 建）
 *
 * 用户要求：平台操作页面「在百度找不到，我担心平时用的时候找不到页面」，
 * 所以**每张卡标题行最右边加一枚超链接小按钮**，跟「直播回放」那枚同一形态，
 * 点一下跳到该分组对应的后台。
 *
 * 三条最容易坏的地方，本脚本盯死：
 *   ① 链接挂错卡 / 漏挂：六个后台逐条点名它对的是哪张卡（用户给的原样）。
 *   ② 按钮没跟着卡走：卡片被平台过滤掉时，按钮不许独立冒出来 ——
 *      它的归属完全由所在卡片决定，所以只断言「可见卡里的按钮」。
 *   ③ 只有图标没有说明：纯图标按钮必须带 title / aria-label，
 *      否则用户看不出这枚箭头是跳哪里。
 *
 * 用法：node scripts/自测-平台入口.js（run-selftests.py 自动带上）
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const manifest = JSON.parse(read('manifest.json'));
const flush = async () => { for (let i = 0; i < 25; i++) await Promise.resolve(); };

/* 用户给的入口地址，原样钉在这里 —— 改链接必须同步改本表，
   免得「表里改了、用户那边打不开」。第一列是它该挂的分组。
   2026-12-01 首次登记六条；2026-12-10 追加千川投放管理（用户令「新分类【千川】」）。 */
const REQUIRED = [
  ['live', 'https://buyin.jinritemai.com/dashboard/live/control'],
  ['shop', 'https://fxg.jinritemai.com/ffa/g/list'],
  ['qc', 'https://qianchuan.jinritemai.com/uni-prom'],
  ['wxTalent', 'https://store.weixin.qq.com/talent/home?from=platform'],
  ['wxChannels', 'https://channels.weixin.qq.com/platform'],
  ['xhsLive', 'https://pgy.xiaohongshu.com/commerce/redlive/live_center_control'],
  ['xhsShop', 'https://ark.xiaohongshu.com/app-system/home']
];

/* 按分组取地址：登记表增删会挪下标，断言一律走这张表，不再写 URL_OF.wxChannels。
   2026-12-10 插了千川（qc）之后，写死下标的断言集体错位，就是这个坑。 */
const URL_OF = Object.fromEntries(REQUIRED.map(([gid, url]) => [gid, url]));

function fixture(url) {
  const errors = [];
  const created = [];
  let closed = false;
  const dom = new JSDOM(read('src/popup/popup.html'), {
    url: 'https://extension.test/popup.html',
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole: new VirtualConsole().on('jsdomError', (e) => errors.push(e.message))
  });
  const w = dom.window;
  const d = w.document;
  const data = { dybLastPlatform: 'dy', dybFeatures: {} };

  w.scrollTo = () => {};
  w.matchMedia = () => ({ matches: false });
  w.Element.prototype.animate = () => ({ finished: Promise.resolve(), cancel() {} });
  // 点按钮后弹窗会自关 —— jsdom 的 close() 会把窗口作废，这里只记一笔。
  w.close = () => { closed = true; };
  w.open = (href) => { created.push(href); return null; };

  w.chrome = {
    runtime: {
      getManifest: () => manifest,
      getURL: (p) => 'https://extension.test/' + p,
      sendMessage: (_msg, cb) => { if (cb) cb({ ok: true, state: {} }); }
    },
    storage: {
      onChanged: { addListener() {} },
      local: {
        get(key, cb) { cb({ [key]: data[key] }); },
        set(patch, cb) { Object.assign(data, patch); if (cb) cb(); }
      }
    },
    tabs: {
      query: (_q, cb) => cb([{ id: 1, url }]),
      create: (opts) => { created.push(opts.url); }
    },
    windows: { getAll: (_q, cb) => cb([]) }
  };

  w.DYC_BACKUP = { list: () => Promise.resolve([]) };
  w.eval(read('src/content/flags.js'));
  w.eval(read('src/popup/popup.js'));

  const boxOf = (gid) => d.querySelector('#flags-root > [data-gid="' + gid + '"]');
  const linksIn = (gid) => Array.from(boxOf(gid).querySelectorAll('.group-link'));
  return {
    dom, w, d, errors, created,
    didClose: () => closed,
    boxOf, linksIn,
    visibleLinks: () => Array.from(d.querySelectorAll('#flags-root .group-link'))
      .filter((a) => !a.closest('[data-gid]').hidden),
    choose(id) { d.querySelector('.platform-option[data-plat="' + id + '"]').click(); },
    close() { dom.window.close(); }
  };
}

let passed = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); passed++; console.log('  通过：' + name); }
  catch (e) { failures.push(name + ' —— ' + e.message); console.log('  失败：' + name + '\n        ' + e.message); }
}

(async () => {
  /* ================= 一、数据表 ================= */
  console.log('\n【一】链接表（flags.js 的 DYC_PLATFORM_ENTRIES）');
  const probe = fixture('https://buyin.jinritemai.com/dashboard/live/control');
  await flush();
  const ENTRIES = Array.from(probe.w.DYC_PLATFORM_ENTRIES || []);
  const GROUPS = Array.from(probe.w.DYC_FLAG_GROUPS || []);
  const PLATS = Array.from(probe.w.DYC_PLATFORMS || []);
  probe.close();

  await test('用户给的链接一条不少，地址原样，各挂各的卡', () => {
    for (const [gid, url] of REQUIRED) {
      const hit = ENTRIES.find((e) => e.url === url);
      assert.ok(hit, '表里缺这条地址：' + url);
      assert.equal(hit.group, gid, url + ' 应挂在「' + gid + '」卡上');
    }
    assert.equal(ENTRIES.length, REQUIRED.length, '链接条数与登记表不一致');
  });

  await test('每条链接挂的都是真实分组，且被某个平台认领（否则按钮永远看不到）', () => {
    const gids = GROUPS.map((g) => g.id);
    const owned = PLATS.reduce((acc, p) => acc.concat(p.groups), []);
    for (const e of ENTRIES) {
      assert.ok(typeof e.group === 'string' && e.group, e.url + ' 缺 group');
      assert.ok(gids.indexOf(e.group) !== -1, e.url + ' 挂在不存在的新分组「' + e.group + '」');
      assert.ok(owned.indexOf(e.group) !== -1, e.url + ' 的分组没被任何平台认领');
    }
  });

  await test('地址都是 https，且不指向本扩展自己', () => {
    for (const e of ENTRIES) {
      assert.ok(/^https:\/\/[^\s]+$/.test(e.url), '地址不合法：' + e.url);
      assert.ok(e.url.indexOf('chrome-extension') === -1, '入口不该指向扩展自身：' + e.url);
    }
  });

  await test('每枚按钮都有说明语（纯图标，靠 title / aria-label 说清跳哪）', () => {
    for (const e of ENTRIES) {
      assert.ok(typeof e.label === 'string' && e.label.trim(), e.url + ' 缺说明语');
      assert.ok(/^打开/.test(e.label), '说明语应以「打开」起手，实际：' + e.label);
      assert.ok(Array.from(e.label).length <= 20, '说明语过长：' + e.label);
    }
  });

  /* ================= 二、弹窗渲染 ================= */
  console.log('\n【二】弹窗：按钮落在对应卡片的标题行');
  await test('抖音段：中控台一枚（巨量百应）、抖店一枚（商品列表），其余卡没有', async () => {
    const f = fixture('https://buyin.jinritemai.com/dashboard/live/control');
    await flush();
    const live = f.linksIn('live');
    assert.equal(live.length, 1, '「中控台」卡应有 1 枚按钮');
    assert.equal(live[0].getAttribute('href'), URL_OF.live);
    const shop = f.linksIn('shop');
    assert.equal(shop.length, 1, '「抖店」卡应有 1 枚按钮');
    assert.equal(shop[0].getAttribute('href'), URL_OF.shop);
    assert.equal(f.linksIn('other').length, 0, '「其他」卡不该有按钮');
    assert.deepEqual(f.errors, []);
    f.close();
  });

  await test('按钮紧跟平台名称之后（不是甩到标题行最右端）', async () => {
    const f = fixture('https://buyin.jinritemai.com/dashboard/live/control');
    await flush();
    const head = f.boxOf('live').querySelector('.group-head');
    const link = f.linksIn('live')[0];
    assert.equal(link.parentNode, head, '按钮必须挂在 .group-head 里');
    // 图标前面就是标题文字（文本节点），中间没有别的元素把它推到行尾
    let prev = link.previousSibling;
    while (prev && prev.nodeType === 3 && !prev.textContent.trim()) prev = prev.previousSibling;
    assert.equal(prev && prev.nodeType, 3, '按钮必须紧跟在标题文字后面');
    assert.equal(prev.textContent.trim(), '中控台');
    assert.deepEqual(f.errors, []);
    f.close();
  });

  await test('外观与「直播回放」那枚 1:1 一致（尺寸 / 颜色 / 悬停 / 图标）', async () => {
    const f = fixture('https://buyin.jinritemai.com/dashboard/live/control');
    await flush();
    const groupSvg = f.linksIn('live')[0].querySelector('svg').outerHTML;
    const replaySvg = f.d.querySelector('.replay-page-link svg');
    assert.ok(replaySvg, '没找到「直播回放」那枚按钮，无法比对');
    assert.equal(groupSvg, replaySvg.outerHTML, '图标必须与「直播回放」同款（16px / viewBox 24 / stroke 1.8）');

    // 样式层面逐项比：容器尺寸、常态色、圆角、悬停色与底色
    const css = read('src/popup/popup.html');
    const blockOf = (sel) => {
      const i = css.indexOf('\n    ' + sel + ' {');
      assert.ok(i > 0, '样式里没找到 ' + sel);
      return css.slice(i, css.indexOf('}', i));
    };
    const decl = (block, prop) => {
      const m = block.match(new RegExp('(?:^|[;{\\s])' + prop + ':\\s*([^;]+);'));
      return m ? m[1].trim() : '';
    };
    const g = blockOf('.group-link');
    const r = blockOf('.replay-page-link');
    for (const prop of ['width', 'height', 'color', 'border-radius']) {
      assert.equal(decl(g, prop), decl(r, prop), '按钮的 ' + prop + ' 要与「直播回放」一致');
    }
    const gh = blockOf('.group-link:hover');
    const rh = blockOf('.replay-page-link:hover');
    for (const prop of ['color', 'background']) {
      assert.equal(decl(gh, prop), decl(rh, prop), '悬停态 ' + prop + ' 要与「直播回放」一致');
    }
    assert.ok(!/margin-left:\s*auto/.test(g), '不许再靠 margin-left:auto 把它顶到行尾');
    assert.deepEqual(f.errors, []);
    f.close();
  });

  await test('微信段：视频号助手一枚（中控台）、带货助手一枚（主页），两卡各归各的', async () => {
    const f = fixture('https://store.weixin.qq.com/shop');
    await flush();
    const ch = f.linksIn('wxChannels');
    assert.equal(ch.length, 1, '「视频号助手」卡应有 1 枚按钮');
    assert.deepEqual(ch.map((a) => a.getAttribute('href')), [URL_OF.wxChannels]);
    const talent = f.linksIn('wxTalent');
    assert.equal(talent.length, 1, '「带货助手」卡应有 1 枚按钮');
    assert.deepEqual(talent.map((a) => a.getAttribute('href')), [URL_OF.wxTalent]);
    assert.equal(f.linksIn('wx').length, 0, '「微信小店」卡这次没有对应页面，不该有按钮');
    assert.deepEqual(f.errors, []);
    f.close();
  });

  await test('小红书段：蒲公英中控台一枚、千帆一枚', async () => {
    const f = fixture('https://pgy.xiaohongshu.com/commerce/redlive');
    await flush();
    assert.deepEqual(f.linksIn('xhsLive').map((a) => a.getAttribute('href')), [URL_OF.xhsLive]);
    assert.deepEqual(f.linksIn('xhsShop').map((a) => a.getAttribute('href')), [URL_OF.xhsShop]);
    assert.deepEqual(f.errors, []);
    f.close();
  });

  await test('按钮跟着卡片走：整卡被平台过滤掉时，按钮不会独立冒出来', async () => {
    const f = fixture('https://www.taobao.com/');
    await flush();
    assert.equal(f.visibleLinks().length, 0, '淘宝段不该出现任何入口按钮');
    f.close();
  });

  await test('切平台不重建标题行（同一节点，按钮随卡显隐）', async () => {
    const f = fixture('https://buyin.jinritemai.com/dashboard/live/control');
    await flush();
    const head = f.boxOf('live').querySelector('.group-head');
    f.choose('wx');
    await flush();
    assert.equal(f.boxOf('live').querySelector('.group-head'), head, '切平台不许重建标题行');
    assert.equal(f.boxOf('live').hidden, true, '抖音的卡在微信段应整卡隐藏');
    assert.equal(f.visibleLinks().length, 2, '微信段可见按钮应为带货助手两枚');
    f.close();
  });

  /* ================= 三、点击行为 ================= */
  console.log('\n【三】点击：新开标签 + 关弹窗，不顶掉当前页');
  await test('点一枚 → 新标签打开该地址并关掉弹窗', async () => {
    const f = fixture('https://buyin.jinritemai.com/dashboard/live/control');
    await flush();
    f.linksIn('live')[0].click();
    assert.deepEqual(f.created, [URL_OF.live], '应向 chrome.tabs.create 传这条地址');
    assert.equal(f.didClose(), true, '打开后应关掉弹窗');
    assert.deepEqual(f.errors, []);
    f.close();
  });

  await test('按钮带 title 与 aria-label（键盘/读屏也知道跳哪）', async () => {
    const f = fixture('https://buyin.jinritemai.com/dashboard/live/control');
    await flush();
    const link = f.linksIn('live')[0];
    assert.equal(link.getAttribute('title'), '打开巨量百应中控台');
    // 与「直播回放」同款口径：说明语后缀「（新标签页）」
    assert.equal(link.getAttribute('aria-label'), '打开巨量百应中控台（新标签页）');
    assert.equal(link.getAttribute('target'), '_blank', '应声明新标签打开（与回放那枚一致）');
    f.close();
  });

  console.log('\n' + (failures.length ? '未通过 ' + failures.length + ' 项：\n  ' + failures.join('\n  ')
    : '全部通过（' + passed + ' 项）'));
  process.exit(failures.length ? 1 : 0);
})();
