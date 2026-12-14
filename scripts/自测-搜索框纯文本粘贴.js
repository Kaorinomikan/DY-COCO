'use strict';
// 官方搜索框「只取纯文本」粘贴（2026-12-14 反馈 #145）
// 用户口径（逐字）：「我只希望你是只取纯文本，不要做一些什么去除全角空格啊，这些自动去除的操作
// 千万不要做，你只要改变成只取纯文本这个方法就行了。其他的不要做。」
// 所以本用例除了验「能粘进去」，还要**反向守住**「一个字都不许改」。
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const assert = require('node:assert/strict');

const SRC_UNDER_TEST = 'src/live/search.js';
const code = fs.readFileSync(path.join(__dirname, '..', SRC_UNDER_TEST), 'utf8');

/** 按大括号配平截取一个函数（从 `function 名字(` 起） */
function cutFunction(src, header) {
  const start = src.indexOf(header);
  assert.ok(start > 0, '源码里没找到 ' + header + '，结构变了');
  const brace = src.indexOf('{', start);
  assert.ok(brace > start, header + ' 没有函数体');
  let depth = 0;
  for (let i = brace; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}') {
      depth--;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  assert.fail(header + ' 的函数体没有闭合');
}

const pasteFn = cutFunction(code, 'function dycPastePlain(');
const intoFn = cutFunction(code, 'function pastePlainInto(');
const attrMatch = /const ATTR_OURS = '([^']+)';/.exec(code);
assert.ok(attrMatch, '源码里没找到 ATTR_OURS 常量');
const ATTR_OURS = attrMatch[1];

/* ---- 反向守卫：这两个函数里不许出现任何「内容加工」 ---- */
for (const [name, body] of [['dycPastePlain', pasteFn], ['pastePlainInto', intoFn]]) {
  assert.equal(/\.trim\s*\(/.test(body), false, name + ' 不许 trim（用户明确不要自动去除）');
  assert.equal(/\.replace\s*\(/.test(body), false, name + ' 不许 replace（防「顺手清理」）');
  assert.equal(/\\u3000|\\u200b|\\u200B|\\ufeff/.test(body), false, name + ' 不许出现全角空格/零宽字符/BOM 的清理');
}

/* ---- 假输入框 ---- */
function makeInput(value, sel) {
  return {
    tagName: 'INPUT',
    value: value || '',
    selectionStart: sel ? sel[0] : (value || '').length,
    selectionEnd: sel ? sel[1] : (value || '').length,
    attrs: {},
    focused: 0,
    getAttribute(k) { return this.attrs[k] === undefined ? null : this.attrs[k]; },
    setAttribute(k, v) { this.attrs[k] = v; },
    focus() { this.focused++; },
    setSelectionRange(a, b) { this.selectionStart = a; this.selectionEnd = b; }
  };
}
function makeEvent(target, types, plain) {
  const ev = {
    target,
    defaultPrevented: false,
    stopped: false,
    clipboardData: {
      types,
      getData(t) { return t === 'text/plain' ? plain : (t === 'text/html' ? '<table><tr><td>x</td></tr></table>' : ''); }
    },
    preventDefault() { ev.defaultPrevented = true; },
    stopImmediatePropagation() { ev.stopped = true; }
  };
  return ev;
}

/* ---- 夹逼：真跑源码里的两个函数 ---- */
const state = { on: true, cmdOk: false, cmdExpected: null, cmdInput: null, mirrors: [], pasteListeners: [], marks: [] };
const context = vm.createContext({
  ATTR_OURS,
  console,
  enabled: () => state.on,
  /* 诊断包留痕(2026-12-14 #145):源码在接管/放弃接管时各调一次。
     这里只收一句说明,并断言里面**不含正文** —— 诊断包不许当剪贴板仓库。 */
  markPasteDiag(text) { state.marks.push(String(text)); },
  mirrorToPlatformInput(input, value) {
    state.mirrors.push(value);
    input.value = value;
  },
  document: {
    execCommand(cmd, ui, text) {
      assert.equal(cmd, 'insertText', '应走 insertText');
      if (!state.cmdOk) return false;
      if (state.cmdInput) state.cmdInput.value = state.cmdExpected;
      return true;
    },
    addEventListener(type, fn, capture) {
      if (type === 'paste') state.pasteListeners.push({ fn, capture });
    }
  }
});
vm.runInContext(pasteFn + '\n' + intoFn + '\n', context);

/* ---- 0. 注册方式：必须挂在 document 的**捕获**阶段 ---- */
assert.match(code, /document\.addEventListener\('paste', dycPastePlain, true\)/,
  'paste 监听必须以 capture 注册在 document 上 —— 否则平台先跑，字还是丢');
const listener = context.dycPastePlain;
assert.equal(typeof listener, 'function', 'dvPastePlain 未在 vm 里生成');

function paste(target, types, plain) {
  const ev = makeEvent(target, types, plain);
  listener(ev);
  return ev;
}

/* ---- 1. 带 text/html：接管，且纯文本**逐字**写入（全角空格/零宽/制表符/换行都不许动） ---- */
const RAW = '　NC1D0531　\n\tA\u200bB  C';
const box = makeInput('');
box.setAttribute(ATTR_OURS, '1');
const ev1 = paste(box, ['text/plain', 'text/html'], RAW);
assert.equal(ev1.defaultPrevented, true, '带 text/html 时必须 preventDefault，否则平台继续丢字');
assert.equal(ev1.stopped, true, '必须 stopImmediatePropagation，不让平台那条 HTML 分支再跑');
assert.equal(state.mirrors.length, 1, '应当写一次');
assert.equal(state.mirrors[0], RAW, '写进去的必须与剪贴板纯文本逐字一致（不许 trim / 去全角空格 / 去零宽）');
assert.equal(box.value, RAW, '框里的值应与剪贴板纯文本一致');
assert.equal(state.marks.length, 1, '接管时给诊断包留一条标记');
assert.match(state.marks[0], /^接管/, '标记要写明「接管了」');
assert.ok(!state.marks[0].includes('NC1D0531') && !state.marks[0].includes('　') && !state.marks[0].includes('\u200b'),
  '诊断标记只准带字数,不许带剪贴板正文:' + state.marks[0]);

/* ---- 2. 只有 text/plain：完全不接管，行为零变化 ---- */
const box2 = makeInput('');
box2.setAttribute(ATTR_OURS, '1');
const ev2 = paste(box2, ['text/plain'], 'NC1D0531');
assert.equal(ev2.defaultPrevented, false, '纯文本粘贴不许接管（放行给平台）');
assert.equal(state.mirrors.length, 1, '纯文本粘贴不该写第二次');

/* ---- 3. 只有 HTML、没有纯文本：不接管（无字可写，也不去 HTML 里提正文） ---- */
const box3 = makeInput('');
box3.setAttribute(ATTR_OURS, '1');
const ev3 = paste(box3, ['text/html'], '');
assert.equal(ev3.defaultPrevented, false, '没有纯文本时不该接管');
assert.equal(state.mirrors.length, 1, '没有纯文本时不该写');
assert.equal(state.marks.length, 2, '放弃接管也要留一条标记(区分「没接管」与「接管了没写进」)');
assert.match(state.marks[1], /^未接管/, '标记要写明「没接管」及原因');

/* ---- 4. 未接管的输入框（别的输入框 / 浮层）：一律不碰 ---- */
const other = makeInput('');
const ev4 = paste(other, ['text/plain', 'text/html'], 'NC1D0531');
assert.equal(ev4.defaultPrevented, false, '不是我们接管的搜索框，不许接管');
assert.equal(state.mirrors.length, 1, '别的输入框不该被写');

/* ---- 5. 光标在中间：按光标插入，原文与粘贴文本都不许被改 ---- */
const box5 = makeInput('AB', [1, 1]);
box5.setAttribute(ATTR_OURS, '1');
const ev5 = paste(box5, ['text/plain', 'text/html'], '　X　');
assert.equal(ev5.defaultPrevented, true, '应接管');
assert.equal(box5.value, 'A　X　B', '应插在光标处，且全角空格原样保留');
assert.equal(box5.selectionStart, 1 + '　X　'.length, '光标应落在插入内容之后');

/* ---- 6. 模块停用（liveSearch 关）：不接管 ---- */
state.on = false;
const box6 = makeInput('');
box6.setAttribute(ATTR_OURS, '1');
const ev6 = paste(box6, ['text/plain', 'text/html'], 'NC1D0531');
assert.equal(ev6.defaultPrevented, false, '模块停用后不许接管');
assert.equal(box6.value, '', '模块停用后不该写入');
state.on = true;

/* ---- 7. execCommand 真能写时走原生路径（保留撤销栈），不再二次写入 ---- */
const box7 = makeInput('');
box7.setAttribute(ATTR_OURS, '1');
state.cmdOk = true;
state.cmdInput = box7;
state.cmdExpected = 'NC1D0531  ';
const before7 = state.mirrors.length;
const ev7 = paste(box7, ['text/plain', 'text/html'], 'NC1D0531  ');
assert.equal(ev7.defaultPrevented, true, '应接管');
assert.equal(box7.value, 'NC1D0531  ', 'execCommand 成功时按原样入框');
assert.equal(state.mirrors.length, before7, 'execCommand 已写入时不该再 mirror 一次');
state.cmdOk = false;

console.log('搜索结果纯文本粘贴：8 组断言通过（含诊断标记 3 项）');
