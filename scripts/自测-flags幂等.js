/**
 * flags.js 整文件幂等与全局导出回归自测
 * ============================================================
 * 背景（2027-01-02 性能优化）：manifest 多个独立 content_scripts 条目都带
 * src/content/flags.js，Chrome 会在同一页重复执行它。旧版靠「var/function 覆盖
 * 幂等 + __DYC_FLAGS_WATCH__ 守卫」保证不叠监听，但每次都要重新编译函数体、
 * 重建全部元数据表（开关表 36.8KB 等），单页最多重复执行 5 次。
 * 现改为 IIFE 包裹 + 首次导出全部全局绑定 + 后续重复执行直接跳过。
 *
 * 本自测守护三件事（只断言最终行为，不绑死排版）：
 *   1. 首次执行后，全部必需开关接口/元数据表都出现在全局 window 上且可用；
 *   2. 重复执行 N 次：已有全局函数/常量表引用零变化、不叠 storage.onChanged 监听、
 *      不重复发起 storage.local.get 初始化；
 *   3. DYC_DEBUG_ON 的真身在全局对象属性上（不在 IIFE 局部变量里自我拷贝）：
 *      storage 变更回调触发后 window.DYC_DEBUG_ON 与 dycIsDebugMode() 同步更新；
 *      半旧页面（已有 __DYC_FLAGS_WATCH__）首次加载也不丢调试状态。
 *
 * 用法：node scripts/自测-flags幂等.js
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '..');
const FLAGS_FILE = 'src/content/flags.js';
const CODE = fs.readFileSync(path.join(ROOT, FLAGS_FILE), 'utf8');

let pass = 0;
const failures = [];
function ok(name, cond, extra) {
  if (cond) { pass++; return; }
  failures.push(name + (extra ? ' → ' + extra : ''));
}

function makeEnv(initDebug, opts) {
  const o = opts || {};
  const listeners = [];
  const timers = [];
  let getCalls = 0;
  const sb = {
    location: { href: o.href || 'https://fxg.jinritemai.com/ffa/g/list' },
    console: { log() {}, warn() {}, error() {} },
    setTimeout(fn, ms) { const id = setTimeout(fn, ms); timers.push(['t', id]); return id; },
    clearTimeout(id) { clearTimeout(id); },
    setInterval(fn, ms) { const id = setInterval(fn, ms); timers.push(['i', id]); return id; },
    clearInterval(id) { clearInterval(id); },
    CustomEvent: function CustomEvent(type, init) { this.type = type; this.detail = init && init.detail; },
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    chrome: {
      storage: {
        local: {
          get(key, cb) { getCalls++; if (cb) cb({ dybDebug: !!initDebug }); },
          set(obj, cb) { if (cb) cb(); }
        },
        onChanged: { addListener(fn) { listeners.push(fn); } }
      },
      runtime: {
        sendMessage(msg, cb) { if (cb) cb({ ok: true }); },
        lastError: null
      }
    }
  };
  if (o.preWatchFlag) {
    sb.__DYC_FLAGS_WATCH__ = true;
    sb.DYC_DEBUG_ON = !!initDebug;
  }
  sb.window = sb;
  vm.createContext(sb);
  return {
    sb, listeners,
    getCalls: () => getCalls,
    dispose() {
      timers.forEach(([kind, id]) => { if (kind === 't') clearTimeout(id); else clearInterval(id); });
    }
  };
}

const REQUIRED = [
  'DYC_BUILD_TAG', 'DYC_PAGE_PATTERNS', 'DYC_FLAG_GROUPS', 'DYC_PLATFORM_ENTRIES',
  'DYC_FLAGS_META', 'DYC_FLAGS_DEFAULTS', 'DYC_HIDE_TARGETS', 'DYC_DIAG_WIDGET_NAMES',
  'dycReadFlags', 'dycReadAllFlags', 'dycWriteFlag', 'dycWatchFlags', 'dycFlagMeta',
  'dycNormalizeFlags', 'dycIsSupportedPage', 'dycIsLiveControl', 'dycWatchPageScope',
  'dycWatchLiveScope', 'dycReadHideList', 'dycWriteHideList', 'dycWatchHideList',
  'dycIsDebugMode'
];

// 1. 首次执行：接口齐全可用
{
  const env = makeEnv(false);
  vm.runInContext(CODE, env.sb, { filename: 'flags-run-1.js' });
  const missing = REQUIRED.filter(k => env.sb[k] === undefined || env.sb[k] === null);
  ok('首次执行后全部必需全局接口与常量表都在 window 上', missing.length === 0, '缺 ' + missing.join(','));
  ok('函数导出类型正确', typeof env.sb.dycReadFlags === 'function' && typeof env.sb.dycFlagMeta === 'function');
  ok('开关表非空且 dycFlagMeta 按首项键可查', Array.isArray(env.sb.DYC_FLAGS_META) && env.sb.DYC_FLAGS_META.length > 10 &&
    (function () { const m0 = env.sb.DYC_FLAGS_META.filter(x => x && x.key)[0]; return !!m0 && env.sb.dycFlagMeta(m0.key) === m0; })());
  ok('dycNormalizeFlags 返回对象', (function () { const v = env.sb.dycNormalizeFlags({}); return v && typeof v === 'object'; })());

  // 2. 连续再执行 4 次：幂等
  const keysBefore = Object.keys(env.sb).filter(k => k !== 'window').sort();
  const refBefore = {};
  keysBefore.forEach(k => { refBefore[k] = env.sb[k]; });
  const listenersBefore = env.listeners.length;
  const getCallsBefore = env.getCalls();
  for (let i = 0; i < 4; i++) vm.runInContext(CODE, env.sb, { filename: 'flags-run-repeat.js' });

  const keysAfter = Object.keys(env.sb).filter(k => k !== 'window').sort();
  const changed = keysBefore.filter(k => env.sb[k] !== refBefore[k]);
  ok('连续重复执行 4 次后全局键数量不增加', keysAfter.length === keysBefore.length,
    keysBefore.length + ' → ' + keysAfter.length);
  ok('连续重复执行 4 次后所有函数与常量表引用零变化', changed.length === 0, '被改写 ' + changed.join(','));
  ok('重复执行不叠加 chrome.storage.onChanged 监听', env.listeners.length === listenersBefore,
    listenersBefore + ' → ' + env.listeners.length);
  ok('重复执行不重复发起 dybDebug 初始化 storage.get', env.getCalls() === getCallsBefore,
    getCallsBefore + ' → ' + env.getCalls());

  // 3. DYC_DEBUG_ON 同步
  ok('初始 dybDebug=false 时 dycIsDebugMode 为 false', env.sb.dycIsDebugMode() === false);
  env.listeners.forEach(fn => fn({ dybDebug: { newValue: true } }, 'local'));
  ok('onChanged 改 dybDebug=true 后 window.DYC_DEBUG_ON 同步为 true', env.sb.DYC_DEBUG_ON === true);
  ok('onChanged 改 dybDebug=true 后 dycIsDebugMode() 为 true', env.sb.dycIsDebugMode() === true);
  env.listeners.forEach(fn => fn({ dybDebug: { newValue: false } }, 'local'));
  ok('onChanged 改回 false 后 window 属性与函数同步为 false', env.sb.DYC_DEBUG_ON === false && env.sb.dycIsDebugMode() === false);

  const urlEnv = makeEnv(false, { href: 'https://fxg.jinritemai.com/ffa/g/list?dyb_debug=1' });
  vm.runInContext(CODE, urlEnv.sb, { filename: 'flags-url-debug.js' });
  ok('URL 带 dyb_debug=1 时 dycIsDebugMode() 为 true', urlEnv.sb.dycIsDebugMode() === true);

  const half = makeEnv(true, { preWatchFlag: true });
  vm.runInContext(CODE, half.sb, { filename: 'flags-half-old.js' });
  ok('半旧页面已有 __DYC_FLAGS_WATCH__ 与 DYC_DEBUG_ON=true 时加载不丢调试态',
    half.sb.DYC_DEBUG_ON === true && half.sb.dycIsDebugMode() === true);

  env.dispose(); urlEnv.dispose(); half.dispose();

  // 4. 分离沙箱（window 为独立 {}，globalThis 为 context 本身）：两种读法都能拿到接口
  const sep = { window: {}, chrome: { runtime: { lastError: null }, storage: { local: { get(k, cb) { if (cb) cb({ dybDebug: true }); } }, onChanged: { addListener() {} } } } };
  vm.runInNewContext(CODE, sep);
  ok('分离沙箱下全局对象 ctx 可直接读取 DYC_FLAGS_META 与 dycReadFlags',
    Array.isArray(sep.DYC_FLAGS_META) && typeof sep.dycReadFlags === 'function');
  ok('分离沙箱下 window 对象上同步挂有同一引用',
    sep.window.DYC_FLAGS_META === sep.DYC_FLAGS_META && sep.window.dycReadFlags === sep.dycReadFlags);
  ok('分离沙箱下 window.DYC_DEBUG_ON 也随 storage 初值同步为 true', sep.window.DYC_DEBUG_ON === true);
}

process.stdout.write('\n────────────────────────────────────────\n');
if (failures.length) {
  process.stdout.write('失败 ' + failures.length + ' 条，通过 ' + pass + ' 条：\n');
  failures.forEach(f => process.stdout.write('  ✗ ' + f + '\n'));
  process.exit(1);
}
process.stdout.write('全部通过：' + pass + ' 条断言\n');
