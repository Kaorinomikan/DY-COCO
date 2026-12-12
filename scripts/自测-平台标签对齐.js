'use strict';
// 平台标签「图标 + 平台名」对齐自测（2026-12-13 用户反馈）
//
// 用户看到的毛病：更新日志里「微信」前的微信图标与「微信」两个字不在一条水平线上。
// 根因不是居中写错，而是图标比字大一号 —— 图标 12px、10.5px 的汉字字面只有约 10px，
// 上下各溢出一截，满幅深色的抖音方块最明显。口径：图标边长 ≈ 字号（差 ≤1px）。
//
// 改到 11px 之后还剩 0.38px 的系统性偏差：图标盒按 flex 居中，而汉字墨迹在字框里
// 偏下（字体 metrics 的上留白大于下留白）。4 倍缩放截图逐像素量墨迹包围盒，四个标签
// 一致偏高 0.38px —— 所以图标再 translateY(0.5px)，余差 0.13px 才算真共线。
//
// 还有第二层：同一条规则在三个地方各写一份（feedback.html / panel.js 内联样式 /
// update.css），改一处忘其余是这类「对不齐」反复出现的真正原因。本自测同时盯住
// 「三处声明必须完全同口径」。
//
// 源文件：src/feedback/feedback.html、src/feedback/panel.js、src/update/update.css

const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

/** 从一段 CSS 文本里抠出某条规则的声明体。 */
function ruleOf(text, selector) {
  const esc = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const m = new RegExp(esc + '\\s*\\{([^}]*)\\}').exec(text);
  return m ? m[1] : null;
}

/** 声明体 → { 属性: 值 }，空白归一，便于跨文件比较（先剥掉 CSS 注释）。 */
function decls(body) {
  const out = {};
  const clean = String(body).replace(/\/\*[\s\S]*?\*\//g, '');
  for (const part of clean.split(';')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = part.slice(i + 1).trim().replace(/\s+/g, ' ');
    if (k) out[k] = v;
  }
  return out;
}

/** 把 JS 里拼 CSS 的单引号片段接起来（panel.js 的样式是字符串数组）。 */
function cssFromJs(src) {
  const pieces = [];
  for (const m of src.matchAll(/'((?:[^'\\]|\\.)*)'/g)) {
    if (/\.(cl|news)-/.test(m[1]) || /^\s{2}[a-z-]+\s*:/.test(m[1])) pieces.push(m[1]);
  }
  return pieces.join('');
}

const page = read('src/feedback/feedback.html');
const panel = cssFromJs(read('src/feedback/panel.js'));
const upd = read('src/update/update.css');

const spots = [
  { name: '反馈页 feedback.html', tag: '.cl-plat', body: ruleOf(page, '.cl-plat'), img: ruleOf(page, '.cl-plat img') },
  { name: '页面浮层 panel.js', tag: '.cl-plat', body: ruleOf(panel, '.cl-plat'), img: ruleOf(panel, '.cl-plat img') },
  { name: '更新页 update.css', tag: '.news-plat', body: ruleOf(upd, '.news-plat'), img: ruleOf(upd, '.news-plat img') }
];

for (const s of spots) {
  assert.ok(s.body, s.name + ' 里没找到平台标签规则（' + s.tag + '），结构变了');
  assert.ok(s.img, s.name + ' 里没找到平台图标规则（' + s.tag + ' img），结构变了');
}
const tagDecl = spots.map((s) => decls(s.body));
const imgDecl = spots.map((s) => decls(s.img));

// ① 三处标签声明必须一字不差（同口径；只比字段，不比顺序）
const key = (o) => Object.keys(o).sort().join(',');
const tagKeys = key(tagDecl[0]);
for (let i = 1; i < spots.length; i++) {
  assert.equal(key(tagDecl[i]), tagKeys,
    spots[i].name + ' 的平台标签属性集与 feedback.html 不一致：三处必须同口径');
  for (const k of Object.keys(tagDecl[0])) {
    assert.equal(tagDecl[i][k], tagDecl[0][k],
      spots[i].name + ' 的 ' + k + ' 与 feedback.html 不一致（' + tagDecl[i][k] + ' vs ' + tagDecl[0][k] + '）');
  }
}

// ② 图标尺寸三处一致
for (let i = 1; i < spots.length; i++) {
  for (const k of ['width', 'height']) {
    assert.equal(imgDecl[i][k], imgDecl[0][k],
      spots[i].name + ' 的图标 ' + k + ' 与 feedback.html 不一致（' + imgDecl[i][k] + ' vs ' + imgDecl[0][k] + '）');
  }
}

// ③ 图标不能比字大：边长与字号差 ≤1px，否则上下溢出、看着不共线
const fontSize = parseFloat(tagDecl[0]['font-size']);
assert.ok(Number.isFinite(fontSize), '平台标签没写 font-size，无法校验图标比例');
for (const k of ['width', 'height']) {
  const px = parseFloat(imgDecl[0][k]);
  assert.ok(Number.isFinite(px), '图标没写 ' + k + '（应为固定 px，见铁律 15）');
  assert.ok(Math.abs(px - fontSize) <= 1,
    '图标 ' + k + ' ' + px + 'px 与字号 ' + fontSize + 'px 相差超过 1px：会上下溢出，'
    + '看上去就是「图标和平台名不在一条水平线上」');
}

// ④ 居中的前提不能丢：inline-flex + align-items:center
assert.equal(tagDecl[0].display, 'inline-flex', '平台标签必须是 inline-flex，否则图标文字无法同轴居中');
assert.equal(tagDecl[0]['align-items'], 'center', '平台标签必须 align-items:center');
assert.ok(imgDecl[0].display === 'block', '图标必须 display:block，去掉行内基线留下的空隙');

// ④b 亚像素补偿：图标盒按 flex 居中，但汉字墨迹在字框里偏下，逐像素实测
//     （4 倍缩放截图 → 墨迹包围盒）图标墨迹中心比汉字墨迹中心高 0.38px，
//     四个标签完全一致。不下移半像素就还是「看着偏高一点」。
//     改字号、换字体、改 line-height 都要重新实测这个值，不能凭感觉删。
const shift = imgDecl[0].transform || '';
assert.ok(/^translateY\(0?\.5px\)$/.test(shift),
  '图标垂直补偿应为 translateY(0.5px)，实得「' + (shift || '无') + '」：图标会整体偏高约 0.4px');
for (let i = 1; i < spots.length; i++) {
  assert.equal(imgDecl[i].transform, shift,
    spots[i].name + ' 的图标垂直补偿与 feedback.html 不一致（' + (imgDecl[i].transform || '无') + ' vs ' + shift + '）');
}

// ⑤ 五个大类都要有标签：三个平台 + 通用 + 其他（2026-12-13 用户：通用/其他
//    没有标记只剩一个圆点，风格不统一）。表里缺一个，那类要点就会退化成裸圆点。
const fbJs = read('src/feedback/feedback.js');
const panelJs = read('src/feedback/panel.js');
const updJs = read('src/update/update.js');
const TABLES = [
  { name: 'feedback.js', src: fbJs, base: 'src/feedback' },
  { name: 'panel.js', src: panelJs, base: null },      // 图标是内嵌 base64，不查文件
  { name: 'update.js', src: updJs, base: 'src/update' }
];
for (const t of TABLES) {
  for (const id of ['dy', 'wx', 'xhs', 'all', 'other']) {
    assert.ok(new RegExp('\\b' + id + ': \\{').test(t.src),
      t.name + ' 的平台表缺 ' + id + '：该大类的要点会没有标签，只剩一个圆点');
  }
}

// ⑥ 图标路径必须从自己那页解析得到真实文件。更新页写成 ../icons（少一层）时
//    整排图标静默 404，页面只剩文字 —— 2026-12-13 就是这么坏的。
for (const t of TABLES) {
  if (!t.base) continue;
  const re = new RegExp("['\"]([^'\"]*icons/platforms/[a-z]+\\.png)['\"]", 'g');
  const seen = new Set();
  for (const m of t.src.matchAll(re)) seen.add(m[1]);
  assert.ok(seen.size >= 4, t.name + ' 里应至少引用 4 个平台图标，实得 ' + seen.size);
  for (const rel of seen) {
    const abs = path.resolve(ROOT, t.base, rel);
    assert.ok(fs.existsSync(abs), t.name + ' 的图标路径解析不到文件：' + rel + ' → ' + abs);
  }
}

// ⑦ 通用/其他共用一张中性图标（同一个文件），免得两套风格各走一路
const allIcon = (src) => {
  const m = /\ball: \{ name: '通用'[^}]*?icon: '([^']+)'/.exec(src);
  return m ? m[1] : null;
};
const otherIcon = (src) => {
  const m = /\bother: \{ name: '其他'[^}]*?icon: '([^']+)'/.exec(src);
  return m ? m[1] : null;
};
for (const t of [TABLES[0], TABLES[2]]) {
  assert.ok(allIcon(t.src), t.name + ' 没给「通用」配图标');
  assert.ok(otherIcon(t.src), t.name + ' 没给「其他」配图标');
  assert.equal(allIcon(t.src), otherIcon(t.src), t.name + ' 的通用与其他的图标应是同一张');
}

console.log('平台标签对齐自测：三处样式同口径、图标 11px ≈ 字面高，图标与平台名同轴；'
  + '五个大类的图标都配齐且路径可达。');
