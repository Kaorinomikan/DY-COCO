/** 调试面板：生产 DOM 构建、日志纯文本与旧内核样式隔离。 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { JSDOM } = require('jsdom');
const source = fs.readFileSync(path.join(__dirname, '../src/content/debug-panel.js'), 'utf8');
const dom = new JSDOM('<!doctype html><body></body>');
const context = vm.createContext({ document: dom.window.document, console, Date });
function fn(name) {
  const match = source.match(new RegExp('  function ' + name + '\\([^]*?\\n  }\\n'));
  assert.ok(match, '找不到生产函数 ' + name);
  return match[0];
}
const css = source.match(/  var CSS = `([^]*?)`;/);
assert.ok(css);
vm.runInContext('var HOST_ID="dyb-debug-panel", shadow=null;' + css[0]
  + fn('scopedCss') + fn('buildHost') + fn('appendLogLine'), context);
const host = vm.runInContext('buildHost()', context);
dom.window.document.body.appendChild(host);
const root = host.shadowRoot;
assert.ok(root, '现代内核应隔离面板样式');
assert.equal(root.querySelector('.head .close').id, 'dyb-debug-close');
assert.deepEqual(Array.from(root.querySelectorAll('.btns button'), b => b.id), [
  'dyb-debug-report', 'dyb-debug-netarm', 'dyb-debug-clear'
]);
// 2026-11-30：诊断报告与页面结构合并成一键，按钮文案换成「复制诊断信息」。
// 按钮少了不等于能力少了 —— 合并后点一次同时带走两段（断言在按钮文案上，
// 防止有人只删按钮、把页面结构那半条链路一起丢了还以为正常）。
assert.equal(root.querySelector('#dyb-debug-report').textContent, '复制诊断信息');
// 2026-12-13：收起按钮箭头改成**向左**（与「收回左侧圆球」同向），仍是矢量图标。
// 早先靠 content:'\2304'（字符 ⌄）拼箭头，字符来自 Symbol 区，回退字体一变就歪。
assert.ok(!/\\2304/.test(source), '收起按钮不应再用字符箭头');
assert.ok(root.querySelector('.head .close svg path'), '收起按钮应有矢量箭头');
// 开合动效（2026-12-13 起）：以左侧中线为原点横向展开 / 收回，**仍不许纵向位移**。
//  起点 .is-entering（淡入 + 从左侧 14px 归位 + 0.96→1）→ .is-in（终态）；
//  收起走同一条路径反向（.is-closing，比开更快）。
//  断言钉在「不能出现 translateY」上 —— 用户 2026-12-11 否掉过「下坠」。
assert.ok(/\.panel\.is-entering\s*\{[^}]*opacity:\s*0[^}]*translateX\(-14px\)/.test(css[1]),
  '缺少展开起点');
assert.ok(/\.panel\.is-in\s*\{[^}]*opacity:\s*1/.test(css[1]), '缺少展开终态');
assert.ok(/\.panel\.is-closing/.test(source), '缺少收起动效');
assert.ok(!/dyb-panel-in/.test(source), '旧的「落进盒子」动效应随交互一起作废');
assert.ok(!/translateY/.test(css[1]), '开合动效不许带位移（用户明确不要下坠）');
const log = root.querySelector('#dyb-debug-log');
context.log = log;
const message = '<img src=x onerror="alert(1)"> 商品\n第二行';
context.message = message;
vm.runInContext('appendLogLine(log, message)', context);
assert.equal(log.querySelector('.log-text').textContent, message, '日志内容完整保留');
assert.equal(log.querySelectorAll('img').length, 0, '日志中的 HTML 不能执行');
assert.ok(log.querySelector('.log-time').textContent, '时间独立显示');
assert.equal(log.children.length, 1);
assert.equal(log.scrollTop, log.scrollHeight, '追加后仍跟随最新日志');
// 模拟无 Shadow DOM 的旧内核，验证同一套按钮与所有规则仍有宿主前缀。
const create = dom.window.document.createElement.bind(dom.window.document);
dom.window.document.createElement = function (tag) {
  const node = create(tag);
  if (tag === 'div') node.attachShadow = () => { throw new Error('unsupported'); };
  return node;
};
const fallback = vm.runInContext('buildHost()', context);
// 2026-11-30 合并后按钮为 3 枚（诊断信息 / 接口取样 / 清空日志）
assert.equal(fallback.querySelectorAll('.btns button').length, 3);
const style = fallback.querySelector('style').textContent;
for (const selector of style.matchAll(/(?:^|\n)([^\n{}]+)\{/g)) {
  assert.ok(selector[1].trim().startsWith('#dyb-debug-panel '), '规则没有隔离：' + selector[1]);
}
dom.window.close();
console.log('调试面板外观：DOM、日志纯文本与样式降级检查通过');
