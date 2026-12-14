'use strict';

/**
 * 更新清单签名自测。
 *
 * 覆盖三件事：
 *   ① 扩展侧验签（src/shared/gitee.js）：签名对 → 放行；版本号 / 文件哈希 /
 *      大小 / 文件清单被改、没有签名、公钥不配对 → 一律拒绝；
 *   ② 读清单的两条路：主源清单被篡改时自动改验备用源，备用源干净就放行；
 *      两边都不可信就报「签名」而不是报网络错误；
 *   ③ 发布端（scripts/update-signing.js + make-update-manifest.py）与扩展侧
 *      对「签名内容」的理解一致：发布端签的，扩展侧验得过。
 *
 * 约束：网络为内存桩，签名用临时生成的密钥，不读、不依赖本机正式私钥。
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');
const SRC_PATH = path.join(root, 'src/shared/gitee.js');
const SIGNER = path.join(__dirname, 'update-signing.js');
const MANIFEST_GEN = path.join(__dirname, 'make-update-manifest.py');
const GITEE_RAW = 'https://gitee.com/lyrical-adagio/DY-COCO/raw/';
const CDN_FASTLY = 'https://fastly.jsdelivr.net/gh/Kaorinomikan/DY-COCO';

/**
 * 找得到、真能跑的 python。
 * ★ 为什么不能写裸 `python`（2026-12-14 发布期实测）：publish.sh 用的是
 *   收窄过的 PATH（/usr/bin:/bin:<PortableGit>/cmd:System32:Windows），里面没有
 *   python —— spawnSync 一路失败，status=null，用例只报「退出码 null」，
 *   看着像脚本崩了，实际是环境问题，直接把整轮发布拦下。
 *   所以这里按「环境变量 → PATH 上的 python/python3 → 本机固定路径」依次试跑。
 */
const PY_BIN = (function () {
  const cands = [process.env.PYTHON, process.env.PY, 'python', 'python3'];
  if (process.platform === 'win32') {
    cands.push('C:/Users/79412/.workbuddy/binaries/python/versions/3.13.12/python.exe');
  }
  for (const c of cands) {
    if (!c) continue;
    try {
      const r = spawnSync(c, ['-c', 'import sys; sys.exit(0)'], { encoding: 'utf8', timeout: 15000 });
      if (!r.error && r.status === 0) return c;
    } catch (_) { /* 换下一个 */ }
  }
  return 'python';   // 都试不出来就原样报错，由 py() 给出「起不来解释器」的明确信息
})();
console.log('python 解释器：' + PY_BIN);

const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), 'dyc-sig-'));
const KEY_A = path.join(tmpBase, 'key-a.json');
const KEY_B = path.join(tmpBase, 'key-b.json');

function runSigner(args, input) {
  const r = spawnSync(process.execPath, [SIGNER].concat(args), {
    input: JSON.stringify(input == null ? {} : input),
    encoding: 'utf8'
  });
  assert.equal(r.status, 0, '签名工具应成功：' + (r.stderr || r.stdout));
  return JSON.parse(r.stdout);
}

const PUB_A = runSigner(['gen-key', '--key', KEY_A]).publicKey;
const PUB_B = runSigner(['gen-key', '--key', KEY_B]).publicKey;

/** 一份与 make-update-manifest.py 产出同形的清单（未签名）。 */
function baseManifest() {
  return {
    version: '26.12.31.1',
    algorithm: 'sha256',
    files: [
      { path: 'manifest.json', size: 17700, sha256: 'a'.repeat(64) },
      { path: 'icons/icon16.png', size: 1200, sha256: 'b'.repeat(64) },
      { path: 'src/shared/gitee.js', size: 65000, sha256: 'c'.repeat(64) }
    ]
  };
}

function signed(mutate, keyPath) {
  const data = baseManifest();
  if (mutate) mutate(data);
  const sig = runSigner(['sign', '--key', keyPath || KEY_A], data);
  return Object.assign(data, sig);
}

function clone(x) {
  return JSON.parse(JSON.stringify(x));
}

/** 把源码里的内置公钥换成临时公钥，再跑进隔离环境。 */
function loadGitee(pub) {
  let src = fs.readFileSync(SRC_PATH, 'utf8');
  const pattern = /var UPDATE_SIG_PUB = '[^']*';/;
  assert.ok(pattern.test(src), '源码里应有内置公钥常量');
  src = src.replace(pattern, "var UPDATE_SIG_PUB = '" + pub + "';");
  const ctx = {
    console, Promise, Object, Array, String, Number, Boolean, Date, Error, TypeError, JSON, Math,
    isFinite, Uint8Array, ArrayBuffer, TextEncoder, TextDecoder, AbortController,
    setTimeout, clearTimeout, fetch: () => Promise.reject(new Error('本组用例不发网络请求')),
    atob, btoa, crypto: crypto.webcrypto
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: 'gitee.js' });
  return ctx.DYC_GITEE;
}

/** 读清单的环境：按 URL 前缀给不同的清单文本。 */
function loadGiteeWithRoutes(pub, routes) {
  let src = fs.readFileSync(SRC_PATH, 'utf8');
  src = src.replace(/var UPDATE_SIG_PUB = '[^']*';/, "var UPDATE_SIG_PUB = '" + pub + "';");
  const calls = [];
  const fetchImpl = (url) => {
    const u = String(url);
    calls.push(u);
    for (const r of routes) {
      if (u.startsWith(r.prefix)) {
        const text = r.text();
        const bytes = new TextEncoder().encode(text);
        return Promise.resolve({
          ok: true, status: 200, url: u,
          text: () => Promise.resolve(text),
          arrayBuffer: () => Promise.resolve(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength))
        });
      }
    }
    return Promise.reject(new Error('未预期的请求：' + u));
  };
  const ctx = {
    console, Promise, Object, Array, String, Number, Boolean, Date, Error, TypeError, JSON, Math,
    isFinite, Uint8Array, ArrayBuffer, TextEncoder, TextDecoder, AbortController,
    setTimeout, clearTimeout, fetch: fetchImpl, atob, btoa, crypto: crypto.webcrypto
  };
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: 'gitee.js' });
  return { G: ctx.DYC_GITEE, calls };
}

async function expectSigReject(promise, what) {
  let caught = null;
  try { await promise; } catch (e) { caught = e; }
  assert.ok(caught, what + '：应当拒绝');
  assert.match(String(caught.message), /签名/, what + '：报错应说明是签名问题，实得：' + caught.message);
  assert.equal(caught.noRetry, true, what + '：应标记 noRetry');
  assert.equal(caught.sigFailed, true, what + '：应标记 sigFailed');
}

async function expectExitCode(fn, nonzero) {
  let caught = null;
  try { await fn(); } catch (e) { caught = e; }
  if (nonzero) assert.ok(caught, '命令应以非零状态退出');
  else assert.equal(caught, null, '命令应成功，实得：' + (caught && caught.message));
}

/** 跑 Python 命令行（始终指定临时仓库根），非零退出时抛错（stdout+stderr 都带出来）。 */
function py(dir, args, env) {
  const r = spawnSync(PY_BIN, [MANIFEST_GEN, '--root', dir].concat(args || []), {
    encoding: 'utf8', env: Object.assign({}, process.env, env || {})
  });
  const out = (r.stdout || '') + (r.stderr || '');
  if (r.error) {
    // spawn 本身失败（PATH 里没有解释器）与「脚本跑完返回非零」必须分开报，
    // 否则一律显示「退出码 null」，看起来像脚本崩了，实际是环境缺 python。
    throw new Error('起不来 python 解释器（' + PY_BIN + '）：' + r.error.message);
  }
  if (r.status !== 0) throw new Error('make-update-manifest.py 退出码 ' + r.status + '\n' + out);
  return out;
}

function makeTempRepo(pub) {
  const dir = fs.mkdtempSync(path.join(tmpBase, 'repo-'));
  fs.mkdirSync(path.join(dir, 'icons'));
  fs.mkdirSync(path.join(dir, 'src', 'shared'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify({ version: '26.12.31.1', name: 't' }) + '\n');
  fs.writeFileSync(path.join(dir, 'icons', 'icon16.png'), Buffer.from([137, 80, 78, 71]));
  fs.writeFileSync(path.join(dir, 'src', 'shared', 'gitee.js'), "var UPDATE_SIG_PUB = '" + pub + "';\n");
  return dir;
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log('通过：' + name);
  } catch (error) {
    failed++;
    console.error('失败：' + name + '：' + (error && error.stack || error));
  }
}

(async () => {
  /* ---------------- ① 扩展侧验签 ---------------- */
  const G = loadGitee(PUB_A);

  await test('签名正确 → 放行并原样返回清单', async () => {
    const m = signed(null);
    const out = await G.verifyUpdateManifestSignature(m, PUB_A);
    assert.deepEqual(clone(out), clone(m));
  });

  await test('改了一个文件的哈希 → 拒绝', async () => {
    const m = signed(null);
    m.files[1].sha256 = 'd'.repeat(64);
    await expectSigReject(G.verifyUpdateManifestSignature(m, PUB_A), '改文件哈希');
  });

  await test('改了版本号 → 拒绝', async () => {
    const m = signed(null);
    m.version = '26.12.31.9';
    await expectSigReject(G.verifyUpdateManifestSignature(m, PUB_A), '改版本号');
  });

  await test('改了文件大小 → 拒绝', async () => {
    const m = signed(null);
    m.files[2].size = 65001;
    await expectSigReject(G.verifyUpdateManifestSignature(m, PUB_A), '改文件大小');
  });

  await test('往清单里多塞一个文件 → 拒绝', async () => {
    const m = signed(null);
    m.files.push({ path: 'src/content/extra.js', size: 10, sha256: 'e'.repeat(64) });
    await expectSigReject(G.verifyUpdateManifestSignature(m, PUB_A), '多塞文件');
  });

  await test('删掉一个文件 → 拒绝', async () => {
    const m = signed(null);
    m.files.pop();
    await expectSigReject(G.verifyUpdateManifestSignature(m, PUB_A), '删文件');
  });

  await test('没有签名 → 拒绝', async () => {
    const m = baseManifest();
    await expectSigReject(G.verifyUpdateManifestSignature(m, PUB_A), '没有签名');
  });

  await test('签名算法名被改 → 拒绝', async () => {
    const m = signed(null);
    m.sigAlg = 'none';
    await expectSigReject(G.verifyUpdateManifestSignature(m, PUB_A), '改算法名');
  });

  await test('公钥不配对（换了另一把钥匙签的） → 拒绝', async () => {
    const m = signed(null, KEY_B);
    await expectSigReject(G.verifyUpdateManifestSignature(m, PUB_A), '公钥不配对');
  });

  /* ---------------- ② 读清单的两条路 ---------------- */

  await test('主源清单签名正确 → 直接采用，不碰备用源', async () => {
    const good = signed(null);
    const { G: g, calls } = loadGiteeWithRoutes(PUB_A, [
      { prefix: GITEE_RAW, text: () => JSON.stringify(good) }
    ]);
    const out = await g.fetchUpdateManifest('v26.12.31.1');
    assert.equal(out.version, '26.12.31.1');
    assert.equal(calls.length, 1);
    assert.ok(calls[0].indexOf('update-manifest.json') > 0);
  });

  await test('主源清单被篡改、备用源干净 → 自动改用备用源的清单', async () => {
    const good = signed(null);
    const bad = clone(good);
    bad.files[2].sha256 = 'f'.repeat(64);
    const { G: g, calls } = loadGiteeWithRoutes(PUB_A, [
      { prefix: GITEE_RAW, text: () => JSON.stringify(bad) },
      { prefix: CDN_FASTLY, text: () => JSON.stringify(good) }
    ]);
    const out = await g.fetchUpdateManifest('v26.12.31.1');
    assert.equal(out.files[2].sha256, 'c'.repeat(64), '应采用备用源的干净清单');
    assert.ok(calls.some((u) => u.startsWith(CDN_FASTLY)), '应去问备用源');
  });

  await test('主源与备用源的清单都被篡改 → 报签名问题，不下载', async () => {
    const bad = signed(null);
    bad.files[0].sha256 = '0'.repeat(64);
    const { G: g } = loadGiteeWithRoutes(PUB_A, [
      { prefix: GITEE_RAW, text: () => JSON.stringify(bad) },
      { prefix: CDN_FASTLY, text: () => JSON.stringify(bad) }
    ]);
    await expectSigReject(g.fetchUpdateManifest('v26.12.31.1'), '两边都被篡改');
  });

  await test('主源与备用源的清单都没有签名 → 拒绝', async () => {
    const plain = baseManifest();
    const { G: g } = loadGiteeWithRoutes(PUB_A, [
      { prefix: GITEE_RAW, text: () => JSON.stringify(plain) },
      { prefix: CDN_FASTLY, text: () => JSON.stringify(plain) }
    ]);
    let caught = null;
    try { await g.fetchUpdateManifest('v26.12.31.1'); } catch (e) { caught = e; }
    assert.ok(caught, '应当拒绝');
    assert.match(String(caught.message), /没有签名/, '应明确说没有签名，实得：' + caught.message);
    assert.equal(caught.noRetry, true);
  });

  await test('主源清单被篡改、备用源网络又出错 → 仍报签名问题', async () => {
    const bad = signed(null);
    bad.version = '26.12.31.7';
    const { G: g } = loadGiteeWithRoutes(PUB_A, [
      { prefix: GITEE_RAW, text: () => JSON.stringify(bad) }
    ]);
    await expectSigReject(g.fetchUpdateManifest('v26.12.31.1'), '主源篡改且备用源出错');
  });

  /* ---------------- ③ 发布端与扩展侧口径一致 ---------------- */

  await test('发布端签的清单，扩展侧验得过；发布端自己的验签也过', async () => {
    const m = signed(null);
    await G.verifyUpdateManifestSignature(m, PUB_A);
    const v = runSigner(['verify', '--pubkey', PUB_A], m);
    assert.equal(v.ok, true);
  });

  await test('发布端验签：清单被手改一个字节也过不了', async () => {
    const m = signed(null);
    m.files[0].size += 1;
    const r = spawnSync(process.execPath, [SIGNER, 'verify', '--pubkey', PUB_A], {
      input: JSON.stringify(m), encoding: 'utf8'
    });
    assert.notEqual(r.status, 0, '验签应失败');
    assert.match(String(r.stderr), /签名不对/);
  });

  await test('生成清单：自动带签名，--check 通过', async () => {
    const dir = makeTempRepo(PUB_A);
    const env = { DYC_UPDATE_SIGNING_KEY: KEY_A };
    py(dir, [], env);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'update-manifest.json'), 'utf8'));
    assert.equal(saved.sigAlg, 'ECDSA-P256-SHA256');
    assert.match(saved.sig, /^[A-Za-z0-9+/]{86,88}={0,2}$/);
    assert.deepEqual(saved.files.map((e) => e.path), ['icons/icon16.png', 'manifest.json', 'src/shared/gitee.js']);
    // 扩展侧也认这份由 Python 命令行签出来的清单
    await G.verifyUpdateManifestSignature(saved, PUB_A);
    assert.match(py(dir, ['--check'], env), /签名有效/);
  });

  await test('--check：清单内容被手改 → 中止发布', async () => {
    const dir = makeTempRepo(PUB_A);
    const env = { DYC_UPDATE_SIGNING_KEY: KEY_A };
    py(dir, [], env);
    const file = path.join(dir, 'update-manifest.json');
    const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
    saved.files[1].sha256 = '1'.repeat(64);
    fs.writeFileSync(file, JSON.stringify(saved, null, 2) + '\n');
    assert.throws(() => py(dir, ['--check'], env), /哈希不符|签名不对/);
  });

  await test('--check：代码改了但清单没刷新 → 中止发布', async () => {
    const dir = makeTempRepo(PUB_A);
    const env = { DYC_UPDATE_SIGNING_KEY: KEY_A };
    py(dir, [], env);
    fs.appendFileSync(path.join(dir, 'src', 'shared', 'gitee.js'), '// x\n');
    assert.throws(() => py(dir, ['--check'], env), /哈希不符/);
  });

  await test('没有私钥 → 生成不了清单（不会产出没签名的清单）', async () => {
    const dir = makeTempRepo(PUB_A);
    assert.throws(() => py(dir, [], { DYC_UPDATE_SIGNING_KEY: path.join(tmpBase, 'no-such-key.json') }), /缺少更新清单签名私钥/);
    assert.equal(fs.existsSync(path.join(dir, 'update-manifest.json')), false);
  });

  await test('私钥与扩展内置公钥不配对 → 中止', async () => {
    const dir = makeTempRepo(PUB_A);
    assert.throws(() => py(dir, [], { DYC_UPDATE_SIGNING_KEY: KEY_B }), /不配对/);
    assert.equal(fs.existsSync(path.join(dir, 'update-manifest.json')), false);
  });

  await test('扩展里没写公钥 → 中止', async () => {
    const dir = makeTempRepo(PUB_A);
    fs.writeFileSync(path.join(dir, 'src', 'shared', 'gitee.js'), 'var other = 1;\n');
    assert.throws(() => py(dir, [], { DYC_UPDATE_SIGNING_KEY: KEY_A }), /找不到内置公钥/);
  });

  await test('gen-key 不覆盖已有私钥', async () => {
    const r = spawnSync(process.execPath, [SIGNER, 'gen-key', '--key', KEY_A], { encoding: 'utf8' });
    assert.notEqual(r.status, 0);
    assert.match(String(r.stderr), /已存在/);
    assert.equal(runSigner(['verify', '--pubkey', PUB_A], signed(null)).ok, true, '原私钥应保持可用');
  });

  fs.rmSync(tmpBase, { recursive: true, force: true });
  console.log('');
  console.log('签名自测：' + passed + ' 通过，' + failed + ' 失败。');
  process.exit(failed ? 1 : 0);
})();
