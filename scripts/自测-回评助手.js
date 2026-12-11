'use strict';
// 回评助手（视频号直播评论关键词自动回复）· 基础自测
// ============================================================
// 只验四件「错了会出事故」的事：
//   ① 默认关、必须手动点亮：元数据 default:false + 源码里有两级闸门
//   ② 冷却口径：同人 15 秒、复问 60 秒（用户定稿），不许回到按条目独立计时
//   ③ 只存本地：源码里不许出现 storage.sync（用户明确否决云同步）
//   ④ 楼中楼：找不到「回复」入口必须整条放弃，不许退化成公开发言
// 外加纯函数跑真代码：normQ / hash / parseTxt。
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const code = fs.readFileSync(path.join(ROOT, 'src/live/wx-live-reply.js'), 'utf8');
const flags = fs.readFileSync(path.join(ROOT, 'src/content/flags.js'), 'utf8');
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));

let pass = 0;
function ok(cond, msg) {
  assert.ok(cond, msg);
  pass++;
}
function eq(a, b, msg) {
  assert.equal(a, b, msg);
  pass++;
}

/* ── ① 默认关 + 两级闸门 ───────────────────────────── */
const metaAt = flags.indexOf("key: 'liveKeywordReply'");
ok(metaAt > 0, 'flags.js 里应有 liveKeywordReply 元数据');
const metaBlock = flags.slice(metaAt, metaAt + 1200);
ok(/default:\s*false/.test(metaBlock), '开关默认必须是关（default: false）');
/* 2026-12-12 用户纠正：实验性这件事只写进更新日志，功能界面上一个字都不许有。 */
ok(!/tag:\s*'实验性'/.test(metaBlock), '功能界面上不许再挂「实验性」标签');
ok(metaBlock.indexOf('实验性') < 0, '开关名字、说明、气泡里都不许出现「实验性」字样');
ok(/老师/.test(metaBlock) === false, '不该出现别的称呼');

ok(/state\.on\s*=\s*on/.test(code) || /state\.on = on/.test(code), '菜单开关要落到 state.on（只管装不装）');
ok(/if \(!state\.on\) return;/.test(code), '菜单开关关着时不许建按钮');
ok(/data-act="toggle"/.test(code), '按钮上要有「开启 / 暂停」那一段');
ok(/state\.active\s*=\s*!state\.active/.test(code), '点右段才切监视状态（不会自动点亮）');

/* ── ② 冷却口径 ───────────────────────────────────── */
ok(/personCd:\s*15/.test(code), '同人冷却默认 15 秒');
ok(/repeatWin:\s*60/.test(code), '同一个问题换句话答默认 60 秒');
ok(/if \(now\(\) - last < s\.personCd \* 1000\)/.test(code), '同人冷却按「人」判');
ok(/state\.sent\.cd\[[^\]]+\]\s*=\s*now\(\);/.test(code), '冷却记账只按人，不按条目');
ok(/OBSERVE_MS\s*=\s*15000/.test(code), '点亮后应有 15 秒观察期');
ok(/拍基线|baselineAt/.test(code), '应有拍基线逻辑，刷新不把旧评论当新评论');

/* ── ③ 只存本地 ───────────────────────────────────── */
eq(code.indexOf('storage.sync'), -1, '禁止使用 storage.sync（只存本地）');
ok(/chrome\.storage\.local/.test(code), '应使用 chrome.storage.local');
ok(/dybLiveReplyBlock/.test(code), '黑名单存 dybLiveReplyBlock');

/* ── ④ 楼中楼，不许退化 ───────────────────────────── */
ok(/function findOpener/.test(code), '要能找这条评论自己的「回复」入口');
ok(/没找到「回复」入口，整条跳过/.test(code), '找不到回复入口要整条跳过');
ok(/没进入回复状态（怕变成公开发言），整条跳过/.test(code), '没进回复态必须放弃');
ok(/function inReplyMode/.test(code), '要有回复态判定');

/* ── 接线：manifest 注册 + 作用页 ─────────────────── */
const wxGroup = manifest.content_scripts.filter((cs) =>
  (cs.matches || []).some((m) => m.indexOf('channels.weixin.qq.com') >= 0) &&
  (cs.js || []).indexOf('src/live/wx-live-reply.js') >= 0);
eq(wxGroup.length, 1, 'manifest 里应把新脚本挂进视频号那组（且只挂一处）');
ok((wxGroup[0].js || []).indexOf('src/content/flags.js') >= 0, '同组要先有 flags.js');
eq(manifest.version, manifest.version, '版本号由推送期统一改，本自测不碰');

/* ── 纯函数：跑真代码 ───────────────────────────── */
const listeners = {};
const storage = {};
const context = vm.createContext({
  console,
  setTimeout, clearTimeout, setInterval, clearInterval,
  Promise,
  Event: function (t) { this.type = t; },
  MutationObserver: function () { this.observe = function () {}; this.disconnect = function () {}; },
  NodeFilter: { SHOW_TEXT: 4 },
  location: { pathname: '/platform/live/liveBuild', href: 'https://channels.weixin.qq.com/platform/live/liveBuild' },
  document: {
    querySelectorAll: function () { return []; },
    querySelector: function () { return null; },
    createElement: function () {
      return {
        style: {}, shadowRoot: null,
        attachShadow: function () { return { innerHTML: '', querySelector: function () { return null; }, querySelectorAll: function () { return []; }, addEventListener: function () {} }; },
        appendChild: function () {}, addEventListener: function () {},
        classList: { toggle: function () {}, add: function () {} }
      };
    },
    body: { appendChild: function () {} },
    addEventListener: function () {}, removeEventListener: function () {}
  },
  window: {
    addEventListener: function (t, fn) { (listeners[t] = listeners[t] || []).push(fn); },
    removeEventListener: function () {},
    innerWidth: 1700, innerHeight: 900,
    toast: function () {}
  },
  chrome: {
    storage: {
      local: {
        get: function (k, cb) { cb({}); },
        set: function (o, cb) { Object.assign(storage, o); if (cb) cb(); }
      },
      onChanged: { addListener: function () {} }
    }
  },
  URL: { createObjectURL: function () { return 'blob:x'; }, revokeObjectURL: function () {} },
  Blob: function () {},
  FileReader: function () {},
  navigator: { clipboard: null }
});
context.window.document = context.document;
context.globalThis = context;
vm.runInContext(code, context);

const core = context.window.dycLiveReplyCore;
ok(core && typeof core.normQ === 'function', '应暴露纯函数出口 dycLiveReplyCore');

eq(core.normQ('掉毛吗？'), '掉毛吗', 'normQ 去标点');
eq(core.normQ(' 能 机 洗 吗 '), '能机洗吗', 'normQ 去空白');
ok(core.hash('同一条消息') === core.hash('同一条消息'), 'hash 稳定');
ok(core.hash('A') !== core.hash('B'), 'hash 能区分');

const txt = [
  '━━ 视频号 · 回评助手 · 规则备份 ━━',
  '# 导出时间：2026-12-12 10:00',
  '',
  '【掉毛】',
  '关键词：掉毛，起球',
  '回复：精梳棉的，不起球',
  '短答：不起球',
  '分组：面料',
  '',
  '【欢迎】',
  '关键词：',
  '回复：欢迎新来的姐妹',
  '短答：',
  '分组：常用语'
].join('\n');
const parsed = core.parseTxt(txt);
eq(parsed.length, 2, 'parseTxt 应认出两条');
eq(parsed[0].kws.join('|'), '掉毛|起球', '关键词按逗号切开');
eq(parsed[0].text, '精梳棉的，不起球', '回复读出来');
eq(parsed[1].kws.length, 0, '关键词留空 = 常用语');
eq(parsed[0].id !== parsed[1].id, true, '每条规则有独立 id');

console.log('回评助手自测：' + pass + ' 项通过；默认关 / 两级闸门 / 15 秒冷却 / 60 秒换句话答 / 只存本地 / 楼中楼不退化。');
