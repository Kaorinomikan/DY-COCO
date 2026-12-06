#!/usr/bin/env node
'use strict';

/**
 * 更新清单签名工具
 *
 * 更新清单（update-manifest.json）原先只有 sha256，而清单与文件来自同一个源：
 * sha256 只能防传输损坏，防不了源站被篡改 —— 源站账号一旦失守，清单和文件
 * 可以一起换掉，sha256 照样对得上，所有商家的扩展就会被写入任意代码。
 *
 * 现在清单带签名：发布端用本机私钥签名，扩展用内置公钥验签，
 * 验不过就拒绝更新。算法 ECDSA P-256 + SHA-256（老内核的 WebCrypto 也支持）。
 *
 * 用法：
 *   node scripts/update-signing.js gen-key --key <私钥文件>
 *       生成一对新密钥并写入私钥文件（已存在则拒绝覆盖）。
 *       标准输出一行 JSON：{"publicKey":"<SPKI DER base64>","path":"..."}
 *   node scripts/update-signing.js sign --key <私钥文件>
 *       从标准输入读清单 JSON，标准输出一行 JSON：{"sigAlg":"...","sig":"<base64>"}
 *   node scripts/update-signing.js verify --pubkey <公钥>
 *       从标准输入读清单 JSON，用公钥验签；通过输出 {"ok":true}，不通过以非零退出。
 * 日常不必直接跑它，入口是：
 *   python scripts/make-update-manifest.py --gen-key   生成密钥
 *   python scripts/make-update-manifest.py             生成清单（自动签名）
 *
 * ★ 签名内容（message）的拼法必须与 src/shared/gitee.js 的
 *   updateManifestSigMessage 逐字一致；自测「自测-更新清单签名.js」会用本工具
 *   签、用扩展那边的函数验，两边不一致会直接报红。
 */

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const SIG_ALG = 'ECDSA-P256-SHA256';
const KEY_FORMAT = 1;
const MAX_INPUT_BYTES = 4 * 1024 * 1024;

function fail(msg) {
  process.stderr.write('[中止] ' + msg + '\n');
  process.exit(1);
}

/** 待签名文本：首行固定标识，第二行版本号，其后每行一个文件。 */
function manifestMessage(data) {
  const lines = ['DYC-UPDATE-MANIFEST-SIG-1', String(data.version == null ? '' : data.version)];
  const files = Array.isArray(data.files) ? data.files : [];
  for (let i = 0; i < files.length; i++) {
    const e = files[i] || {};
    lines.push(
      String(e.path == null ? '' : e.path) + '\t' +
      String(e.size == null ? '' : e.size) + '\t' +
      String(e.sha256 == null ? '' : e.sha256)
    );
  }
  return lines.join('\n') + '\n';
}

function parseArgs(argv) {
  const out = { cmd: null, key: null, pubkey: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--key') {
      out.key = argv[++i];
      if (!out.key) fail('--key 后面要跟私钥文件路径');
    } else if (a === '--pubkey') {
      out.pubkey = argv[++i];
      if (!out.pubkey) fail('--pubkey 后面要跟公钥（SPKI DER base64）');
    } else if (!out.cmd) {
      out.cmd = a;
    } else {
      fail('无法识别的参数：' + a);
    }
  }
  return out;
}

function genKey(keyPath) {
  if (fsExists(keyPath)) fail('私钥文件已存在，不覆盖：' + keyPath + '\n       要换密钥请先把它移走，再重新生成。');
  const dir = path.dirname(keyPath);
  fs.mkdirSync(dir, { recursive: true });
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const record = {
    format: KEY_FORMAT,
    alg: SIG_ALG,
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
    createdAt: new Date().toISOString()
  };
  // 独占创建（wx）：即使有并发也不会覆盖已有私钥
  fs.writeFileSync(keyPath, JSON.stringify(record, null, 2) + '\n', { flag: 'wx' });
  process.stdout.write(JSON.stringify({ publicKey: record.publicKey, path: keyPath }) + '\n');
  process.stderr.write(
    '已生成更新清单签名密钥\n' +
    '  私钥文件：' + keyPath + '\n' +
    '  ⚠ 私钥丢失后无法再签发更新，商家只能手动重装扩展 —— 请立即另存一份备份。\n' +
    '  下一步：把下面这串公钥写进 src/shared/gitee.js 的 UPDATE_SIG_PUB。\n' +
    '  公钥：' + record.publicKey + '\n'
  );
}

function readStdin() {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    process.stdin.on('data', (c) => {
      total += c.length;
      if (total > MAX_INPUT_BYTES) {
        reject(new Error('输入超过 4MB，不是更新清单'));
        process.stdin.destroy();
        return;
      }
      chunks.push(c);
    });
    process.stdin.on('end', () => resolve(Buffer.concat(chunks)));
    process.stdin.on('error', reject);
  });
}

function loadKey(keyPath) {
  if (!keyPath) fail('缺少 --key <私钥文件>');
  let record;
  try {
    record = JSON.parse(fs.readFileSync(keyPath, 'utf8'));
  } catch (e) {
    fail('读不到私钥文件 ' + keyPath + '：' + e.message);
  }
  if (!record || record.format !== KEY_FORMAT || record.alg !== SIG_ALG || typeof record.privateKey !== 'string') {
    fail('私钥文件格式不对：' + keyPath);
  }
  return record;
}

async function sign(keyPath) {
  const record = loadKey(keyPath);
  const buf = await readStdin();
  let data;
  try {
    data = JSON.parse(buf.toString('utf8'));
  } catch (e) {
    fail('清单不是合法 JSON：' + e.message);
  }
  if (!data || !Array.isArray(data.files) || !data.files.length) fail('清单没有 files，拒绝签名');
  const privateKey = crypto.createPrivateKey({
    key: Buffer.from(record.privateKey, 'base64'),
    format: 'der',
    type: 'pkcs8'
  });
  // ieee-p1363 = 原始 r||s（64 字节），正是 WebCrypto ECDSA 的签名格式
  const sig = crypto.sign(null, Buffer.from(manifestMessage(data), 'utf8'), {
    key: privateKey,
    dsaEncoding: 'ieee-p1363'
  });
  process.stdout.write(JSON.stringify({ sigAlg: SIG_ALG, sig: Buffer.from(sig).toString('base64') }) + '\n');
}

/**
 * 用公钥验一份清单的签名（发布闸门用：证明仓库里的清单确实出自本机私钥，
 * 且内容没被改过）。与扩展那边用同一种验法，只是这里的公钥由参数传入。
 */
async function verify(pubB64) {
  const buf = await readStdin();
  let data;
  try {
    data = JSON.parse(buf.toString('utf8'));
  } catch (e) {
    fail('清单不是合法 JSON：' + e.message);
  }
  if (!data || data.sigAlg !== SIG_ALG || typeof data.sig !== 'string' || !data.sig) {
    fail('清单没有签名（sigAlg / sig 缺失或算法不符）');
  }
  const publicKey = crypto.createPublicKey({ key: Buffer.from(pubB64, 'base64'), format: 'der', type: 'spki' });
  const ok = crypto.verify(null, Buffer.from(manifestMessage(data), 'utf8'), {
    key: publicKey,
    dsaEncoding: 'ieee-p1363'
  }, Buffer.from(data.sig, 'base64'));
  if (!ok) fail('清单签名不对：清单内容与签名对不上');
  process.stdout.write(JSON.stringify({ ok: true }) + '\n');
}

function fsExists(p) {
  try { return fs.statSync(p).isFile(); } catch (_) { return false; }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.cmd === 'gen-key') {
    genKey(path.resolve(args.key || ''));
    return;
  }
  if (args.cmd === 'sign') {
    sign(path.resolve(args.key || '')).catch((e) => fail(e.message));
    return;
  }
  if (args.cmd === 'verify') {
    if (!args.pubkey) fail('verify 需要 --pubkey <公钥>');
    verify(args.pubkey).catch((e) => fail(e.message));
    return;
  }
  fail('用法：node scripts/update-signing.js gen-key|sign --key <私钥文件>；verify --pubkey <公钥>');
}

main();
