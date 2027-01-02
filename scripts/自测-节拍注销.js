'use strict';

/**
 * 节拍注销自测（2026-12-07）。
 *
 * 背景：离屏文档每秒发一拍，谁没注销谁就让它空转，后台跟着每秒被唤醒。
 * 覆盖三处：
 *   ① 后台转发遇「接收端不存在」→ 注销该标签（刷新 / 跳转 / 关页都可能留下登记）；
 *   ② 关标签时后台要同时通知离屏文档注销（两边各有一份登记）；
 *   ③ 抖音循环讲解在页面卸载时主动注销（原先只有小红书那边有）。
 *
 * 约束：全部为内存桩，不访问浏览器、网络、磁盘。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const swSource = fs.readFileSync(path.join(root, 'src/background/service-worker.js'), 'utf8');
const lectureSource = fs.readFileSync(path.join(root, 'src/live/auto-loop-lecture.js'), 'utf8');

/** 从源码抠出一个函数（大括号配平，跳过字符串与注释）。 */
function extractFunction(source, name) {
  const re = new RegExp('(?:async\\s+)?function\\s+' + name + '\\s*\\(');
  const match = re.exec(source);
  if (!match) throw new Error('找不到函数：' + name);
  const start = match.index;
  const brace = source.indexOf('{', start);
  let depth = 0;
  let quote = '';
  let escaped = false;
  let lineComment = false;
  let blockComment = false;
  for (let i = brace; i < source.length; i++) {
    const c = source[i];
    const n = source[i + 1];
    if (lineComment) { if (c === '\n') lineComment = false; continue; }
    if (blockComment) { if (c === '*' && n === '/') { blockComment = false; i++; } continue; }
    if (quote) {
      if (escaped) escaped = false;
      else if (c === '\\') escaped = true;
      else if (c === quote) quote = '';
      continue;
    }
    if (c === '/' && n === '/') { lineComment = true; i++; continue; }
    if (c === '/' && n === '*') { blockComment = true; i++; continue; }
    if (c === '"' || c === "'" || c === '`') { quote = c; continue; }
    if (c === '{') depth++;
    if (c === '}') { depth--; if (depth === 0) return source.slice(start, i + 1); }
  }
  throw new Error('函数边界不完整：' + name);
}

/** 以某个锚点为起点取一段窗口（不绑死行号，窗口足够大）。 */
function windowFrom(source, anchor, size) {
  const at = source.indexOf(anchor);
  assert.ok(at >= 0, '源码里找不到锚点：' + anchor);
  return source.slice(at, at + size);
}

/** 搭一个只含 beatTabs / dropBeatTab / relayBeat 的运行环境。 */
function makeBeatEnv(failIds) {
  const env = {
    beatTabs: {},
    savedCount: 0,
    alarmCleared: 0,
    runtimeMsgs: [],
    sendAttempts: [],
    lastError: null
  };
  (failIds || []).forEach((id) => { env.beatTabs[id] = true; });
  const ctx = {
    Number, Object, console, JSON, setTimeout, clearTimeout,
    saveBeatTabs() { env.savedCount++; },
    /* 2027-01-02 新增依赖：dropBeatTab 释放最后一个循环标签后会调度离屏空闲回收。
       这里用计数桩接住该副作用（真实 closeDocument 逻辑在 自测-性能按需与回收.js 验证）。 */
    scheduleOffscreenIdleClose() { env.idleScheduled = (env.idleScheduled || 0) + 1; }
  };
  ctx.beatTabs = env.beatTabs;
  ctx.BEAT_ALARM = 'dyc:beatAlarm';   // service-worker.js 里的同名常量（兜底闹钟名）
  ctx.chrome = {
    runtime: {
      get lastError() { return env.lastError; },
      sendMessage(msg, cb) {
        env.runtimeMsgs.push(msg);
        if (cb) { const e = env.lastError; env.lastError = null; cb(); env.lastError = e; }
      }
    },
    alarms: {
      clear() { env.alarmCleared++; }
    },
    tabs: {
      sendMessage(id, msg, cb) {
        env.sendAttempts.push(id);
        if (cb) {
          const fail = !!(env.failSet && env.failSet[id]);
          env.lastError = fail
            ? { message: 'Could not establish connection. Receiving end does not exist.' }
            : null;
          cb();
          const e = env.lastError;
          env.lastError = null;
          void e;
        }
      }
    }
  };
  env.failSet = {};
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(extractFunction(swSource, 'maybeStopBeatAlarm'), ctx, { filename: 'sw.js' });
  vm.runInContext(extractFunction(swSource, 'dropBeatTab'), ctx, { filename: 'sw.js' });
  vm.runInContext(extractFunction(swSource, 'relayBeat'), ctx, { filename: 'sw.js' });
  return { ctx, env };
}

let passed = 0;
let failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log('通过：' + name);
  } catch (error) {
    failed++;
    console.error('失败：' + name + '：' + (error && error.message || error));
  }
}

/* ---------------- ① 转发遇无接收端 → 就地注销 ---------------- */

test('转发成功时保留登记、不发注销消息', () => {
  const { ctx, env } = makeBeatEnv([11, 22]);
  ctx.relayBeat(1000);
  assert.deepEqual(Object.keys(env.beatTabs).sort(), ['11', '22'], '接收端正常时不该注销任何标签');
  assert.equal(env.runtimeMsgs.length, 0, '正常转发不该发任何 runtime 消息');
  assert.equal(env.alarmCleared, 0);
});

test('某个标签没有接收端 → 只注销它，并通知离屏文档', () => {
  const { ctx, env } = makeBeatEnv([11, 22]);
  env.failSet[11] = true;
  ctx.relayBeat(2000);
  assert.deepEqual(Object.keys(env.beatTabs), ['22'], '只应注销失败的那个标签');
  assert.equal(env.savedCount, 1, '注销后应落盘一次');
  assert.equal(env.alarmCleared, 0, '还有标签在收拍点，不该停兜底闹钟');
  const off = env.runtimeMsgs.filter((m) => m && m.type === 'dyc:beatOff');
  assert.equal(off.length, 1, '应发一条注销消息给离屏文档');
  assert.equal(Number(off[0].tabId), 11, '注销消息要带具体标签号');
});

test('全部标签都没有接收端 → 登记清空且停掉兜底闹钟', () => {
  const { ctx, env } = makeBeatEnv([11, 22]);
  env.failSet[11] = true;
  env.failSet[22] = true;
  ctx.relayBeat(3000);
  assert.deepEqual(Object.keys(env.beatTabs), [], '两个都应被注销');
  assert.equal(env.alarmCleared, 1, '没有标签了应停掉兜底闹钟');
  assert.equal(env.runtimeMsgs.filter((m) => m.type === 'dyc:beatOff').length, 2);
});

/* ---------------- ② 关标签：后台要通知离屏文档 ---------------- */

test('dropBeatTab 对未登记的标签也会通知离屏（两边登记可能不同步）', () => {
  const { ctx, env } = makeBeatEnv([]);
  ctx.dropBeatTab(33);
  assert.equal(env.savedCount, 0, '本来没登记，不必落盘');
  const off = env.runtimeMsgs.filter((m) => m.type === 'dyc:beatOff');
  assert.equal(off.length, 1, '仍要通知离屏文档');
  assert.equal(Number(off[0].tabId), 33);
});

test('tabs.onRemoved 走统一的注销入口', () => {
  const block = windowFrom(swSource, 'chrome.tabs.onRemoved.addListener', 400);
  assert.match(block, /dropBeatTab\(\s*tabId\s*\)/, '关标签必须走 dropBeatTab（否则离屏侧不会注销）');
  const fn = windowFrom(swSource, 'function dropBeatTab', 900);
  assert.match(fn, /dyc:beatOff/, 'dropBeatTab 必须给离屏文档发注销消息');
  assert.match(fn, /tabId\s*:/, '注销消息必须带标签号');
});

/* ---------------- ③ 抖音循环讲解：页面卸载时注销 ---------------- */

test('循环讲解在页面卸载时注销节拍', () => {
  const block = windowFrom(lectureSource, "chrome.runtime.sendMessage({ type: 'dyc:beatEnsure' }", 1200);
  assert.match(block, /addEventListener\(\s*'pagehide'/, '应挂 pagehide（覆盖关页 / 刷新 / 跳转）');
  assert.match(block, /dyc:beatOff/, 'pagehide 里要发注销消息');
});

console.log('');
console.log('节拍注销自测：' + passed + ' 通过，' + failed + ' 失败。');

test('dropBeatTab 注销标签后会调度一次离屏空闲回收', () => {
  const { ctx, env } = makeBeatEnv([11]);
  ctx.dropBeatTab(11);
  assert.equal(env.idleScheduled, 1, '注销后应触发空闲回收调度');
  assert.equal(env.alarmCleared, 1, '最后一个标签注销后兜底闹钟仍照常清理');
});

process.exit(failed ? 1 : 0);
