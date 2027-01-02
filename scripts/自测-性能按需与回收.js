/**
 * 性能优化（2027-01-02）按需加载与离屏回收 · 行为回归自测
 *
 * 被测文件（引号路径供 run-selftests.py --changed 反查）：
 *   - src/background/service-worker.js
 *   - src/replay/replay-download.js
 *   - manifest.json（mux.min.js 不再预注入）
 *
 * 验证口径：
 *   A. SW 冷启动不再预载 flags.js / gitee.js；首次写开关时按需 importScripts 并落库成功
 *   B. dyc:ensureMuxJs 用 scripting.executeScript 注入 vendor/mux.min.js：同标签并发合并、跨标签独立
 *   C. 回放下载侧：muxjs 在场不发请求、直通模式不发请求、缺失时才发请求并等回执
 *   D. 离屏文档：有循环标签或在途剪贴板时不关；空闲关闭后清缓存、下次自动重建
 */
'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ROOT = path.resolve(__dirname, '..');
const SW_FILE = 'src/background/service-worker.js';
const SW_PATH = path.join(ROOT, SW_FILE);
const SW_SRC = fs.readFileSync(SW_PATH, 'utf8');
const RD_FILE = 'src/replay/replay-download.js';
const RD_SRC = fs.readFileSync(path.join(ROOT, RD_FILE), 'utf8');

let pass = 0;
const failures = [];
async function test(name, fn) {
  try { await fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { failures.push(name + ': ' + ((e && e.message) || e)); console.error('  ✗ ' + name + ' -> ' + (e && e.message)); }
}

/* ---------------- 通用 chrome API 桩：未特化的调用安全返回 ---------------- */
function stubApi() {
  const target = function () { return undefined; };
  return new Proxy(target, {
    get(t, k) {
      if (k === 'then') return undefined;
      return stubApi();
    },
    apply() { return Promise.resolve({}); }
  });
}

/* ---------------- 在 vm 中启动完整 SW ---------------- */
function startSW() {
  const msgListeners = [];
  const executeCalls = [];
  const createCalls = [];
  let closeCount = 0;
  const localData = {};
  let hasDoc = false;

  const chrome = {
    storage: {
      local: {
        get(k, cb) {
          const out = {};
          if (typeof k === 'string') { if (k in localData) out[k] = localData[k]; }
          else if (Array.isArray(k)) k.forEach(x => { if (x in localData) out[x] = localData[x]; });
          else Object.assign(out, localData);
          if (cb) cb(out);
          return Promise.resolve(out);
        },
        set(obj, cb) {
          Object.keys(obj || {}).forEach(k => { localData[k] = obj[k]; });
          if (cb) cb();
          return Promise.resolve();
        }
      },
      session: {
        get(k, cb) { if (cb) cb({}); return Promise.resolve({}); },
        set(obj, cb) { if (cb) cb(); return Promise.resolve(); }
      },
      onChanged: { addListener() {}, removeListener() {} }
    },
    runtime: {
      lastError: null,
      getManifest: () => ({ version: '27.01.02.1' }),
      onInstalled: { addListener() {} },
      onStartup: { addListener() {} },
      onMessage: { addListener(fn) { msgListeners.push(fn); }, removeListener() {} },
      onSuspend: { addListener() {} },
      sendMessage(msg, cb) {
        // 模拟 SW 发给离屏文档的消息：代读剪贴板成功回执
        if (msg && msg.type === 'dyc:offscreenReadClipboard') {
          if (cb) cb({ ok: true, text: 'https://example.com/item/1' });
          return Promise.resolve({ ok: true });
        }
        if (msg && msg.type === 'dyc:offscreenReadClipboardImage') {
          if (cb) cb({ ok: true, dataUrl: 'data:image/png;base64,AA==', mime: 'image/png', size: 1 });
          return Promise.resolve({ ok: true });
        }
        if (cb) cb({ ok: true });
        return Promise.resolve({ ok: true });
      }
    },
    offscreen: {
      createDocument(opts, cb) { hasDoc = true; createCalls.push(opts); if (cb) cb(); },
      closeDocument(cb) { hasDoc = false; closeCount++; if (cb) cb(); }
    },
    scripting: {
      executeScript(opts, cb) {
        executeCalls.push(opts);
        const results = [{ result: true }];
        if (cb) cb(results);
        return Promise.resolve(results);
      },
      insertCSS(opts, cb) { if (cb) cb(); return Promise.resolve(); }
    },
    alarms: {
      create() {}, clear(name, cb) { if (cb) cb(true); return Promise.resolve(true); },
      onAlarm: { addListener() {} }, get() { return Promise.resolve(null); }
    },
    tabs: { onRemoved: { addListener() {} }, onUpdated: { addListener() {} }, sendMessage(id, m, cb) { if (cb) cb(); } },
    windows: { onRemoved: { addListener() {} }, getAll(cb) { if (cb) cb([]); return Promise.resolve([]); } },
    declarativeNetRequest: { getDynamicRules() { return Promise.resolve([]); }, updateDynamicRules() { return Promise.resolve(); } },
    action: { onClicked: { addListener() {} } },
    commands: { onCommand: { addListener() {} } }
  };

  function wrapDeep(obj) {
    if (!obj || typeof obj !== 'object') return obj;
    return new Proxy(obj, {
      get(o, k, r) {
        if (k in o) {
          const v = Reflect.get(o, k, r);
          return (v && typeof v === 'object') ? wrapDeep(v) : v;
        }
        return stubApi();
      }
    });
  }

  const sandbox = {
    chrome: wrapDeep(chrome),
    console: { log() {}, warn() {}, error() {} },
    addEventListener() {}, removeEventListener() {},
    setTimeout, clearTimeout, setInterval, clearInterval,
    Promise, Date, JSON, Object, Array, String, Number, Boolean, Math, RegExp, Error, TypeError,
    URL, TextEncoder, TextDecoder, AbortController, Uint8Array, ArrayBuffer, Map, Set,
    fetch: () => Promise.reject(new Error('network disabled in test')),
    importScripts(...urls) {
      for (const u of urls) {
        const full = path.resolve(path.dirname(SW_PATH), u);
        const code = fs.readFileSync(full, 'utf8');
        vm.runInContext(code, sandbox, { filename: full });
      }
    }
  };
  sandbox.self = sandbox;
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(SW_SRC, sandbox, { filename: SW_PATH });

  function sendToSW(msg, sender) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('SW 消息未回执：' + msg.type)), 3000);
      const fn = msgListeners.find(l => {
        try { return l(msg, sender, r => { clearTimeout(timer); resolve(r); }); }
        catch (e) { clearTimeout(timer); reject(e); return true; }
      });
      if (!fn) { clearTimeout(timer); reject(new Error('没有监听器处理 ' + msg.type)); }
    });
  }

  return {
    ctx: sandbox, executeCalls, createCalls, sendToSW,
    closeCount: () => closeCount,
    hasDoc: () => hasDoc,
    localData,
    dispose() {}
  };
}

(async () => {
  console.log('A. SW 冷启动与按需 importScripts');
  {
    const env = startSW();
    assert.strictEqual(typeof env.ctx.DYC_GITEE, 'undefined', 'SW 启动后不应预载 gitee.js');
    assert.strictEqual(typeof env.ctx.dycFlagMeta, 'undefined', 'SW 启动后不应预载 flags.js');
    assert.strictEqual(typeof env.ctx.DYC_INJECT_GROUPS, 'object', '资产注册表仍预载');
    pass++; console.log('  ✓ SW 冷启动未预载 flags.js / gitee.js（资产清单仍在）');

    const r = await env.sendToSW({ type: 'dyc:writeFlag', key: 'liveLocate', value: false, store: 'features' }, {});
    assert.strictEqual(r && r.ok, true, '写开关应成功：' + JSON.stringify(r));
    assert.strictEqual(env.localData.dybFeatures.liveLocate, false);
    assert.strictEqual(typeof env.ctx.dycFlagMeta, 'function', '写开关后 flags.js 已按需加载');
    assert.strictEqual(typeof env.ctx.DYC_GITEE, 'undefined', '写开关不应顺带加载 gitee.js');
    pass++; console.log('  ✓ 首次写开关触发 flags.js 按需加载并成功落库，未顺带加载 gitee.js');

    // 让定时器自然退出：不跑 runCheck 以免真实 fetch
  }

  console.log('B. dyc:ensureMuxJs 注入通道');
  {
    const env = startSW();
    const [r1, r2] = await Promise.all([
      env.sendToSW({ type: 'dyc:ensureMuxJs' }, { tab: { id: 101 } }),
      env.sendToSW({ type: 'dyc:ensureMuxJs' }, { tab: { id: 101 } })
    ]);
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(env.executeCalls.length, 1, '同标签并发请求应合并为一次注入');
    assert.strictEqual(env.executeCalls[0].files.join(','), 'src/replay/vendor/mux.min.js');
    assert.strictEqual(env.executeCalls[0].target.tabId, 101);
    assert.strictEqual(env.executeCalls[0].target.frameIds[0], 0);

    await Promise.all([
      env.sendToSW({ type: 'dyc:ensureMuxJs' }, { tab: { id: 102 } }),
      env.sendToSW({ type: 'dyc:ensureMuxJs' }, { tab: { id: 103 } })
    ]);
    assert.strictEqual(env.executeCalls.length, 3, '不同标签各自注入互不串用');
    pass++; console.log('  ✓ dyc:ensureMuxJs 注入指定 vendor/mux.min.js；同标签并发合并、跨标签独立');
  }

  console.log('C. 回放下载侧按需判断');
  {
    // 从 replay-download.js 中抽取按需辅助函数单独在可控 vm 中验证
    function sliceFn(src, name) {
      const start = src.indexOf('function ' + name + '(');
      assert(start !== -1, 'missing ' + name);
      // 向后找同缩进层级的 '  }\n'
      const end = src.indexOf('\n  }\n', start) + 5;
      return src.slice(start, end);
    }
    const varM = RD_SRC.match(/var muxLoadPromise = null;/);
    assert(varM, 'missing muxLoadPromise');
    const parts = [
      varM[0],
      sliceFn(RD_SRC, 'hasMuxVendor'),
      sliceFn(RD_SRC, 'ensureMuxJs'),
      sliceFn(RD_SRC, 'ensureMuxForDownload')
    ].join('\n') + '\nthis.api = { ensureMuxForDownload, ensureMuxJs };';

    // C1: 直通模式 & muxjs 已在场 → 不发消息
    const sent1 = [];
    const sb1 = { Promise, setTimeout, clearTimeout, chrome: { runtime: { sendMessage(m) { sent1.push(m); } } }, window: {} };
    sb1.window.muxjs = { mp4: { Transmuxer: function () {} } };
    vm.createContext(sb1);
    vm.runInContext(parts, sb1);
    await sb1.api.ensureMuxForDownload(false);
    await sb1.api.ensureMuxForDownload(true);
    assert.strictEqual(sent1.length, 0, 'muxjs 已在场时不应发消息');

    // C2: muxjs 缺失但为直通 → 不发消息
    const sent2 = [];
    const sb2 = { Promise, setTimeout, clearTimeout, chrome: { runtime: { sendMessage(m, cb) { sent2.push(m); if (cb) cb({ ok: true }); } } }, window: {} };
    vm.createContext(sb2);
    vm.runInContext(parts, sb2);
    await sb2.api.ensureMuxForDownload(true);
    assert.strictEqual(sent2.length, 0, '直通流不应请求转封装组件');

    // C3: muxjs 缺失、需转封装 → 发一次消息，并发合并，注入后成功 resolve
    let gotMsgCount = 0;
    const sb3 = {
      Promise, setTimeout, clearTimeout,
      chrome: {
        runtime: {
          sendMessage(m, cb) {
            if (m && m.type === 'dyc:ensureMuxJs') {
              gotMsgCount++;
              setTimeout(() => {
                sb3.window.muxjs = { mp4: { Transmuxer: function () {} } };
                cb({ ok: true });
              }, 10);
            } else if (cb) cb({ ok: true });
          }
        }
      },
      window: {}
    };
    vm.createContext(sb3);
    vm.runInContext(parts, sb3);
    const [ok1, ok2] = await Promise.all([sb3.api.ensureMuxJs(), sb3.api.ensureMuxJs()]);
    assert.strictEqual(ok1, true);
    assert.strictEqual(ok2, true);
    assert.strictEqual(gotMsgCount, 1, '并发按需加载应合并为一条消息');
    pass++; console.log('  ✓ muxjs 在场/直通不请求；TS 转封装缺失时按需请求并合并并发');
  }

  console.log('D. 离屏文档空闲回收与重建');
  {
    const env = startSW();
    const r1 = await env.sendToSW({ type: 'dyc:readClipboard' }, { tab: { id: 1 } });
    assert.strictEqual(r1.ok, true);
    assert.strictEqual(r1.text, 'https://example.com/item/1');
    assert.strictEqual(env.createCalls.length, 1);
    assert.strictEqual(env.hasDoc(), true);
    assert.strictEqual(env.closeCount(), 0, '刚用完不应立刻关');

    // 空闲关闭（beatTabs 空、clipboardPending=0）
    const closed = await env.ctx.closeOffscreenIfIdle();
    assert.strictEqual(closed, true);
    assert.strictEqual(env.hasDoc(), false, 'closeDocument 已被调用');
    assert.strictEqual(env.closeCount(), 1);

    // 再次读剪贴板：自动重建离屏页
    const r2 = await env.sendToSW({ type: 'dyc:readClipboard' }, { tab: { id: 1 } });
    assert.strictEqual(r2.ok, true);
    assert.strictEqual(env.createCalls.length, 2, '关闭后再次使用会自动 createDocument 重建');
    pass++; console.log('  ✓ 离屏文档空闲关闭后清缓存，下次剪贴板代读自动重建并正常返回');

    // 有循环标签登记时不关闭
    env.ctx.beatTabs[77] = true;
    const closed2 = await env.ctx.closeOffscreenIfIdle();
    assert.strictEqual(closed2, false);
    assert.strictEqual(env.hasDoc(), true, 'beatTabs 非空时离屏文档必须保留');
    delete env.ctx.beatTabs[77];
    pass++; console.log('  ✓ 有循环标签登记收拍点时离屏文档不被关闭');

    // 离屏回收后闹钟链路仍可用：注册拍点会重建离屏
    const br = await env.sendToSW({ type: 'dyc:beatEnsure' }, { tab: { id: 88 } });
    assert.strictEqual(br.ok, true);
    assert.strictEqual(env.hasDoc(), true);
    pass++; console.log('  ✓ 离屏回收后循环讲解注册拍点可重新拉起离屏闹钟');
  }

  console.log('E. manifest 不再预注入 mux.min.js');
  {
    const mf = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
    let cnt = 0;
    mf.content_scripts.forEach(cs => (cs.js || []).forEach(j => { if (j.indexOf('mux.min.js') >= 0) cnt++; }));
    assert.strictEqual(cnt, 0);
    pass++; console.log('  ✓ manifest 各注入组均已不含 vendor/mux.min.js');
  }

  console.log('\n────────────────────────────────────────');
  if (failures.length) {
    console.log('失败 ' + failures.length + ' 条，通过 ' + pass + ' 条');
    process.exit(1);
  }
  console.log('全部通过：' + pass + ' 项测试');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
