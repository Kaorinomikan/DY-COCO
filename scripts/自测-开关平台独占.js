'use strict';
/**
 * 自测 · 开关平台独占（2026-12-13 建）
 *
 * 用户原话：「不要做跨平台共用同一个开关按钮的功能，就是每个平台的控件独立管理，
 *   独立开关，独立启用，独立关闭。然后他们的代码，这些东西可以互相学习，
 *   互相升级和共用。」
 *
 * 所以这条闸门守三件事：
 *   ① **一个开关只属于一个平台** —— META 里任何一行都不许声明两个以上平台，
 *      「一枚开关管抖音 + 小红书」在数据层就写不出来；
 *   ② **老存档的旧键必须被搬过去**，而且是逐键补缺：用户升级后只拨了一边，
 *      另一边不能悄悄回到默认值（那次会把用户关掉的功能自己打开）；
 *   ③ **内容脚本各读各的键**，旧键只作兜底 —— 抖音页关掉不影响小红书页。
 *
 * 用法：node scripts/自测-开关平台独占.js（run-selftests.py 自动带上）
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

const ROOT = path.resolve(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'https://fxg.jinritemai.com/', runScripts: 'outside-only'
});
const win = dom.window;
win.eval(read('src/content/flags.js'));
const META = win.DYC_FLAGS_META;
const normalize = win.dycNormalizeFlags;

let pass = 0;
const failures = [];
function check(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { failures.push(name + ' —— ' + e.message); console.log('  ✗ ' + name + '：' + e.message); }
}

console.log('\n【一】数据层：一个开关只属于一个平台');
check('没有任何开关声明两个及以上平台', () => {
  const bad = META.filter((m) => m.platforms && m.platforms.length > 1)
    .map((m) => m.key + '→' + m.platforms.join('+'));
  assert.equal(bad.length, 0,
    '这些开关同时管多个平台，必须拆成一平台一枚：' + bad.join('、'));
});
check('拆出来的四枚新键都在，且各自只声明自己的平台', () => {
  const want = {
    dyReplayDownload: 'dy', xhsReplayDownload: 'xhs',
    dyGoodsImagePaste: 'dy', wxGoodsImagePaste: 'wx'
  };
  Object.keys(want).forEach((key) => {
    const meta = META.filter((m) => m.key === key)[0];
    assert.ok(meta, 'DYC_FLAGS_META 里没有 ' + key);
    assert.equal(Array.from(meta.platforms || []).join(','), want[key],
      key + ' 的 platforms 应为 ' + want[key]);
    assert.equal(meta.default, true, key + ' 应默认开');
  });
});
check('旧键不再出现在菜单里（只作为迁移来源存在）', () => {
  ['replayDownload', 'goodsImagePaste'].forEach((key) => {
    assert.equal(META.filter((m) => m.key === key).length, 0,
      key + ' 还留在 META 里 —— 弹窗会多出一行管两个平台的开关');
  });
});
check('没有孤儿开关：每一枚至少在一个平台看得见', () => {
  const groupsOf = win.dycPlatformGroups;
  const PLATS = win.DYC_PLATFORMS;
  META.forEach((m) => {
    if (!m.key || m.hidden) return;
    const seen = PLATS.some((p) =>
      Array.from(groupsOf(p.id)).indexOf(m.group) !== -1 ||
      (m.platforms || []).indexOf(p.id) !== -1);
    assert.ok(seen, m.key + ' 在任何平台都看不见（分组没被认领，又没声明 platforms）');
  });
});

console.log('\n【二】老存档迁移：逐键补缺，不许把用户关掉的功能开回来');
check('老存档只有旧键 false → 两个新键都是 false', () => {
  const out = normalize({ replayDownload: false, goodsImagePaste: false });
  assert.equal(out.dyReplayDownload, false, '抖音回放被迁成开了');
  assert.equal(out.xhsReplayDownload, false, '小红书回放被迁成开了');
  assert.equal(out.dyGoodsImagePaste, false, '抖音粘贴被迁成开了');
  assert.equal(out.wxGoodsImagePaste, false, '微信粘贴被迁成开了');
});
check('老存档旧键 true → 新键也是 true', () => {
  const out = normalize({ replayDownload: true });
  assert.equal(out.dyReplayDownload, true);
  assert.equal(out.xhsReplayDownload, true);
});
check('新键已存值 → 绝不被旧值覆盖', () => {
  const out = normalize({ replayDownload: false, dyReplayDownload: true });
  assert.equal(out.dyReplayDownload, true, '旧键把用户在新开关上的选择盖掉了');
  assert.equal(out.xhsReplayDownload, false, '小红书那枚应仍按旧值兜底为关');
});
check('只存了一边的新键 → 另一边仍由旧值兜底（逐键补缺）', () => {
  const out = normalize({ goodsImagePaste: false, wxGoodsImagePaste: true });
  assert.equal(out.wxGoodsImagePaste, true, '用户在新开关上开的被旧值盖了');
  assert.equal(out.dyGoodsImagePaste, false, '抖音那枚丢了旧值的兜底，会自己开回来');
});
check('旧键本身原样保留（降级回旧版本还读得到）', () => {
  const out = normalize({ replayDownload: false });
  assert.equal(out.replayDownload, false, '旧键被清掉了，降级后用户设置会丢');
});
check('没有任何旧键时不影响默认值与别的开关', () => {
  const out = normalize({ hideElements: false });
  assert.equal(out.dyReplayDownload, true, '默认值被改坏了');
  assert.equal(out.wxGoodsImagePaste, true, '默认值被改坏了');
  assert.equal(out.hideElements, false, '迁移误伤了别的开关');
});

console.log('\n【三】内容脚本：各读各的键，旧键只兜底');
check('回放下载按页面平台取开关（两个新键都在，旧键只出现一次）', () => {
  const src = read('src/replay/replay-download.js');
  assert.ok(/'xhsReplayDownload'/.test(src), '没读小红书那枚');
  assert.ok(/'dyReplayDownload'/.test(src), '没读抖音那枚');
  const legacyHits = src.split('flags.replayDownload').length - 1;
  assert.equal(legacyHits, 1,
    '旧键只能在兜底那一行出现（实际 ' + legacyHits + ' 处）——多一处就会跨平台串开关');
});
check('粘贴图片按页面平台取开关（两个新键都在，旧键只出现一次）', () => {
  const src = read('src/content/goods-image-paste.js');
  assert.ok(/wxGoodsImagePaste/.test(src), '没读微信那枚');
  assert.ok(/dyGoodsImagePaste/.test(src), '没读抖音那枚');
  const legacyHits = src.split('f.goodsImagePaste').length - 1;
  assert.equal(legacyHits, 1,
    '旧键只能在兜底那一行出现（实际 ' + legacyHits + ' 处）');
});
check('弹窗的复盘页入口只挂在抖音那一行', () => {
  const src = read('src/popup/popup.js');
  assert.ok(/meta\.key === 'dyReplayDownload'/.test(src), 'popup 里复盘链接没改到抖音那枚');
  assert.equal(src.indexOf("meta.key === 'replayDownload'"), -1, 'popup 还在按旧键名挂入口');
});

dom.window.close();
console.log('\n开关平台独占：' + pass + ' 条通过' + (failures.length ? '，' + failures.length + ' 条失败' : ''));
if (failures.length) { failures.forEach((x) => console.log('  · ' + x)); process.exit(1); }
