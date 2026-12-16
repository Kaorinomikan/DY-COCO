'use strict';
// 回评助手（视频号直播评论关键词自动回复）· 基础自测
// ============================================================
// 只验四件「错了会出事故」的事：
//   ① 默认开、仍必须手动点亮：元数据 default:true + 源码里有两级闸门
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

/* ── ① 默认开 + 两级闸门 ───────────────────────────── */
const metaAt = flags.indexOf("key: 'liveKeywordReply'");
ok(metaAt > 0, 'flags.js 里应有 liveKeywordReply 元数据');
const metaBlock = flags.slice(metaAt, metaAt + 1200);
ok(/default:\s*true/.test(metaBlock), '开关默认开启（2026-12-16 用户令：default: true）');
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
ok(code.indexOf('repeatWin') < 0, '「同一个问题换句话答」已按用户要求整块删掉，不许再留计时');
ok(code.indexOf('短答') < 0, '导出 / 导入里不许再有「短答」这一行');
ok(code.indexOf('换句答') < 0, '日志徽标不许再出「换句答」');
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

/* ── ⑤ 一张卡两段 + 点着填（用户 2026-12-12 定）──────
   关键词（空格隔开、每个带叉）+ 一段回话；左边勾勾只管「要不要自动回」；
   平时点那句话就填进输入框，右边不再挂「填入输入框」。 */
ok(/function isAuto/.test(code), '「会自动回」要有独立判据 isAuto');
ok(code.indexOf("itemKind(it) !== 'quick'") < 0, '不许再用 itemKind 把带关键词的条目挡在点击之外');
ok(code.indexOf("'纯话术'") < 0, '筛选不许再把「纯话术」单列成一类');
ok(/el\('label', 'pick'\)/.test(code), '每张卡左边要有勾勾（启用自动回复）');
ok(/it\.on\s*=\s*!!box\.checked/.test(code), '勾勾要落成 it.on（自动回复的开关）');
ok(/box\.disabled\s*=\s*true/.test(code), '没填关键词时勾勾要灰着，不许假装能自动回');
ok(/el\('button', 'kx', '×'\)/.test(code), '编辑态每个关键词要有独立叉号');
ok(/split\(\/\[\\s,，、\/\]\+\/\)/.test(code), '关键词要按空格/逗号切开');
ok(/el\('div', 'long'/.test(code), '平时那一行是可点的回话');
ok(/el\('div', 'short'\)/.test(code) === false, '短句那层已经删掉，不许再长回来');
ok(/el\('button', 'fill', '填入输入框'\)/.test(code) === false, '右边不再挂「填入输入框」按钮，改成点那句话就填');
ok(/function prefill\(text\)/.test(code), '填入要走统一的 prefill（只填不发）');
ok(/lng\.onclick = function \(\) \{ prefill\(it\.text\); \}/.test(code), '点回话那句 = 填进输入框');
eq(code.indexOf('常用语：否'), -1, '不再有「只自动回不准填框」这条路');

/* ── ⑦ 统一编辑模式：完成才存 / 取消全废 / 离开先问（用户 2026-12-12 定）── */
ok(/data-act="edit"[^]*?编辑/.test(code) === false || /data-act="edit">编辑</.test(code),
  '底栏要有一个统一的「编辑」总开关');
ok(code.indexOf('data-act="edit"') > 0, '编辑入口在底栏，不是每行一个');
ok(/data-act="done">完成</.test(code), '编辑态要有「完成」');
ok(/data-act="cancel">取消</.test(code), '编辑态要有「取消」');
ok(/function enterEdit/.test(code) && /function exitEdit/.test(code), '要有进/出编辑态的成对函数');
ok(/state\.draft = JSON\.parse\(JSON\.stringify\(state\.data\.items \|\| \[\]\)\)/.test(code),
  '进编辑态先拷一份草稿，改动不直接动真数据');
ok(/if \(save\) \{[^]*?state\.data\.items = /.test(code), '点「完成」才把草稿写回数据并落库');
ok(/state\.draft = null/.test(code), '点「取消」把草稿整份丢掉');
ok(/function guardEdit/.test(code), '离开前要有守卫函数');
ok(/window\.confirm\('刚编辑的自动回复还没保存/.test(code), '离开要弹「是不是放弃刚编辑的内容」');
ok(/beforeunload/.test(code), '关页面 / 刷新也要兜一道');
ok(!/bEdit\.onclick/.test(code), '不许再每行塞一个「编辑」按钮');

/* ── ⑥ 页签：自动回复 / 黑名单 / 日志（用户 2026-12-12 定）── */
ok(/data-tab="lib" class="on">自动回复</.test(code), '第一页签叫「自动回复」且默认选中');
ok(/data-tab="bl">黑名单</.test(code), '第二页签是「黑名单」');
ok(code.indexOf('data-tab="log">日志<') > code.indexOf('data-tab="bl">黑名单<'),
  '日志排在黑名单后面（第二页留给黑名单）');
ok(/水军小号/.test(code) && /管理员号/.test(code),
  '黑名单的注释要写清用途：水军小号 / 自己的管理员号');
ok(/sroot\.querySelector\('\.ft'\)/.test(code) && /state\.panelTab === 'lib' \? '' : 'none'/.test(code),
  '「新增 / 导入 / 导出」只留在第一页，别的页签收起来');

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
  '分组：面料',
  '',
  '【欢迎】',
  '关键词：',
  '回复：欢迎新来的姐妹',
  '分组：常用语'
].join('\n');
const parsed = core.parseTxt(txt);
eq(parsed.length, 2, 'parseTxt 应认出两条');
eq(parsed[0].kws.join('|'), '掉毛|起球', '关键词按逗号切开');
eq(parsed[0].text, '精梳棉的，不起球', '回复读出来');
eq(parsed[1].kws.length, 0, '关键词留空 = 不会自动回');
eq(parsed[0].id !== parsed[1].id, true, '每条规则有独立 id');
/* 关键词用空格隔开也该认成多个词（跟编辑框同一口径） */
const parsedSp = core.parseTxt([
  '【空格】',
  '关键词：掉毛 起球  掉不掉',
  '回复：不起球'
].join('\n'));
eq(parsedSp.length, 1, 'parseTxt 应认出空格分隔那条');
eq(parsedSp[0].kws.join('|'), '掉毛|起球|掉不掉', '关键词按空格也切开，连续空格不产生空词');
/* 老备份文件里还带着「短答」行：读的时候直接跳过，不许报错、也不许把话串进去 */
const legacy = core.parseTxt([
  '【旧文件】',
  '关键词：掉毛',
  '回复：不起球',
  '短答：不起球～',
  '分组：面料'
].join('\n'));
eq(legacy.length, 1, '老文件仍能读');
eq(legacy[0].text, '不起球', '老的「短答」行跳过，不影响回复正文');
eq(legacy[0].short, undefined, '读进来的条目里不该再有 short 字段');

console.log('回评助手自测：' + pass + ' 项通过；默认开 / 两级闸门 / 15 秒冷却 / 只存本地 / 楼中楼不退化 / 一卡两段·点着填 / 统一编辑模式。');
