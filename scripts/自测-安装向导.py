#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""安装向导自测：生成 exe → 静默装到临时目录 → 逐文件核对。

全程不开窗口（DYC_SILENT=1）、不动真实的 C:\\DY-COCO，只在仓库 .tmp 内操作。
编译器缺失时整组跳过（别的机器没装 .NET Framework 时不该判红）。
"""
import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

# 反查登记：改下面这些文件时，run-selftests.py 的 SCRIPT_TARGETS 会把本自测带出来
SRC_UNDER_TEST = 'scripts/make-setup.py'
PROGRAM_UNDER_TEST = 'install/setup/Program.cs'
STEPS_UNDER_TEST = ('install/setup/step1.png', 'install/setup/step2.png', 'install/setup/step3.png')
GATHER_UNDER_TEST = 'scripts/make-dist.py'

PY = sys.executable
# Win10 / Win11 自带；32 位系统退到不带 64 的那个
CSC_CANDIDATES = (
    r'C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe',
    r'C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe',
)


def sha256(path):
    h = hashlib.sha256()
    with open(path, 'rb') as f:
        for block in iter(lambda: f.read(1 << 20), b''):
            h.update(block)
    return h.hexdigest()


def source_files():
    """仓库里应当被装出去的文件（与 make-dist.gather 同口径：清单、许可、图标、源码）。"""
    out = {n: ROOT / n for n in ('manifest.json', 'LICENSE')}
    for d in ('icons', 'src'):
        for p in (ROOT / d).rglob('*'):
            if p.is_file():
                out[p.relative_to(ROOT).as_posix()] = p
    return out


class SetupTests(unittest.TestCase):
    tmp = None
    exe = None
    version = None

    @classmethod
    def setUpClass(cls):
        if not any(os.path.isfile(c) for c in CSC_CANDIDATES):
            raise unittest.SkipTest('本机没有 Windows 自带的 .NET 编译器，无法生成安装向导')
        parent = ROOT / '.tmp'
        parent.mkdir(exist_ok=True)
        # 保留本次沙箱供审查；自测不批量清理目录，避免触发累计删除保护
        cls.tmp = Path(tempfile.mkdtemp(prefix='setup-selftest-', dir=parent))
        dist = cls.tmp / 'dist'
        r = cls.run_python([str(ROOT / 'scripts' / 'make-setup.py'), '--out', str(dist)], {})
        if r.returncode != 0:
            raise AssertionError('生成安装向导失败：\n' + r.stdout)
        built = sorted(dist.glob('*.exe'))
        if len(built) != 1:
            raise AssertionError('dist 里应当恰好一个 exe，实际：%s' % [p.name for p in built])
        cls.exe = built[0]
        cls.version = json.loads((ROOT / 'manifest.json').read_text(encoding='utf-8'))['version']

    # ---------- 工具 ----------
    @staticmethod
    def run_python(args, env_extra):
        env = dict(os.environ)
        env.update(env_extra)
        p = subprocess.run([PY] + args, cwd=str(ROOT), env=env, capture_output=True, timeout=300)
        # 向导是无窗口程序，输出走本地代码页
        return subprocess.CompletedProcess(args, p.returncode,
                                            p.stdout.decode('gbk', 'replace'), p.stderr.decode('gbk', 'replace'))

    @staticmethod
    def install(exe, target):
        p = subprocess.run([str(exe)], env=dict(os.environ, DYC_SILENT='1', DYC_TARGET=str(target)),
                           capture_output=True, timeout=120)
        return p.returncode, p.stdout.decode('gbk', 'replace').strip(), p.stderr.decode('gbk', 'replace').strip()

    @staticmethod
    def installed_files(target):
        return {p.relative_to(target).as_posix(): p for p in target.rglob('*') if p.is_file()}

    def fresh_target(self, name):
        return self.tmp / name

    # ---------- 用例 ----------
    def test_装出的文件与仓库逐字节一致(self):
        target = self.fresh_target('t-ok')
        code, out, err = self.install(self.exe, target)
        self.assertEqual(code, 0, err or out)
        want = source_files()
        got = self.installed_files(target)
        self.assertEqual(sorted(set(want) - set(got)), [], '有文件没装出来')
        self.assertEqual(sorted(set(got) - set(want)), [], '装出了不该有的文件（含 .tmp 半截文件）')
        wrong = sorted(k for k in want if k in got and sha256(want[k]) != sha256(got[k]))
        self.assertEqual(wrong, [], '内容与仓库不一致的文件')
        self.assertIn(self.version, out, '静默模式应回报这次装的版本号')

    def test_重复安装不报错且内容不变(self):
        target = self.fresh_target('t-twice')
        self.install(self.exe, target)
        before = {k: sha256(v) for k, v in self.installed_files(target).items()}
        code, _out, err = self.install(self.exe, target)
        self.assertEqual(code, 0, err)
        after = {k: sha256(v) for k, v in self.installed_files(target).items()}
        self.assertEqual(before, after)

    def test_写不进去时退出码为一并说明原因(self):
        # 让目标位置被一个同名文件占着，目录就建不出来
        blocker = self.tmp / 'blocked'
        blocker.write_text('', encoding='utf-8')
        code, _out, err = self.install(self.exe, blocker)
        self.assertEqual(code, 1)
        self.assertTrue(err.strip(), '失败时必须留下一句原因，不能静默退出')

    def test_找不到编译器时中止并说明(self):
        env = {'DYC_CSC': str(self.tmp / '没有这个编译器.exe')}
        r = self.run_python([str(ROOT / 'scripts' / 'make-setup.py'), '--out', str(self.tmp / 'dist-none')], env)
        self.assertEqual(r.returncode, 1)
        self.assertTrue(r.stdout.strip(), '中止时必须说明原因')
        self.assertFalse((self.tmp / 'dist-none').exists() and list((self.tmp / 'dist-none').glob('*.exe')),
                         '编译器都没有，却留下了 exe')

    def test_向导源码只用了编译器认得的旧语法(self):
        """系统自带的编译器只认 C# 5。下面这些写法一旦出现，编译必挂 —— 提前拦住比等编译报错快。"""
        text = (ROOT / 'install' / 'setup' / 'Program.cs').read_text(encoding='utf-8')
        code_only = '\n'.join(l.split('//')[0] for l in text.splitlines())
        self.assertNotIn('$"', code_only, 'C# 6 的 $"..." 字符串，系统编译器不认')
        self.assertNotIn('?.', code_only, 'C# 6 的 ?. 空条件运算符，系统编译器不认')
        self.assertNotIn('nameof(', code_only, 'C# 6 的 nameof，系统编译器不认')


if __name__ == '__main__':
    unittest.main(verbosity=2)
