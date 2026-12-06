#!/usr/bin/env python3
"""清理临时目录自测（2026-12-07）。

覆盖 `scripts/清临时.sh`：
  ① 五类已登记前缀、超过时间窗的目录会被清掉；
  ② 时间窗内的目录保留（可能正被别的会话使用）；
  ③ 不在登记范围内的目录（runtime / codex-bash 等）与文件一律不动；
  ④ 名字不在「前缀 + 8 位小写字母数字下划线」白名单内的目录不动（安全闸）。

约束：全部在本工程 `.tmp` 下的沙盒目录里跑，不碰真实的自测临时目录、不碰桌面。
"""

import os
import shutil
import subprocess
import sys
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASH = shutil.which('bash') or 'bash'
CLEANER = ROOT / 'scripts' / '清临时.sh'
OLD = 4 * 60 * 60  # 比时间窗（3 小时）更旧


def make_sandbox():
    base = ROOT / '.tmp'
    base.mkdir(exist_ok=True)
    box = base / ('自测-清理临时-' + uuid.uuid4().hex[:8])
    tmp = box / '.tmp'
    tmp.mkdir(parents=True)
    return box, tmp


def touch(path, age_seconds):
    path.mkdir(parents=True, exist_ok=True)
    (path / 'x.txt').write_text('x', encoding='utf-8')
    stamp = time.time() - age_seconds
    for p in (path, path / 'x.txt'):
        os.utime(p, (stamp, stamp))


def run_cleaner(tmp, mode):
    env = dict(os.environ)
    env['DYC_TMP_DIR'] = tmp.as_posix()
    return subprocess.run([BASH, str(CLEANER), mode], cwd=str(ROOT),
                          capture_output=True, text=True, encoding='utf-8',
                          errors='replace', env=env)


def main():
    passed = failed = 0

    def test(name, fn):
        nonlocal passed, failed
        try:
            fn()
            passed += 1
            print('通过：' + name)
        except Exception as err:
            failed += 1
            print('失败：' + name + '：' + type(err).__name__ + ': ' + str(err))

    def test_old_registered_dirs_removed():
        box, tmp = make_sandbox()
        try:
            gone = ['flow-selftest-abcd1234', 'release-fingerprint-abcd1234',
                    'syntax-gate-abcd1234', '自测-回收预检-abcd1234',
                    'setup-selftest-xruy_0tb']
            for name in gone:
                touch(tmp / name, OLD)
            (tmp / 'runtime').mkdir()
            (tmp / 'runtime' / 'bash.exe').write_text('x', encoding='utf-8')
            (tmp / 'codex-bash').mkdir()
            (tmp / 'selftest-durations.json').write_text('{}', encoding='utf-8')
            (tmp / 'a.log').write_text('x', encoding='utf-8')

            res = run_cleaner(tmp, '')
            assert res.returncode == 0, res.stderr
            for name in gone:
                assert not (tmp / name).exists(), '应清掉：' + name
            for name in ('runtime', 'codex-bash', 'selftest-durations.json', 'a.log'):
                assert (tmp / name).exists(), '不该动：' + name
        finally:
            shutil.rmtree(box, ignore_errors=True)

    def test_fresh_dirs_kept():
        box, tmp = make_sandbox()
        try:
            touch(tmp / 'flow-selftest-new1new1', 60)
            touch(tmp / 'setup-selftest-new1new1', 60)
            res = run_cleaner(tmp, '')
            assert res.returncode == 0, res.stderr
            assert (tmp / 'flow-selftest-new1new1').exists(), '时间窗内的目录应保留'
            assert (tmp / 'setup-selftest-new1new1').exists(), '时间窗内的目录应保留'
        finally:
            shutil.rmtree(box, ignore_errors=True)

    def test_odd_names_kept():
        box, tmp = make_sandbox()
        try:
            odd = ['flow-selftest-', 'flow-selftest-x', 'flow-selftest-abcd123',
                   'flow-selftest-ABCD1234', 'flow-selftest-abcd-234',
                   'syntax-gate-abcd;123', 'setup-selftest-a b', 'xhs-loop-preview']
            for name in odd:
                touch(tmp / name, OLD)
            res = run_cleaner(tmp, '')
            assert res.returncode == 0, res.stderr
            for name in odd:
                assert (tmp / name).exists(), '名字不在白名单内，不该删：' + name
        finally:
            shutil.rmtree(box, ignore_errors=True)

    def test_dry_run_removes_nothing():
        box, tmp = make_sandbox()
        try:
            touch(tmp / 'syntax-gate-abcd1234', OLD)
            res = run_cleaner(tmp, '看')
            assert res.returncode == 0, res.stderr
            assert (tmp / 'syntax-gate-abcd1234').exists(), '预检不该删任何东西'
            assert '1 个' in res.stdout, res.stdout
        finally:
            shutil.rmtree(box, ignore_errors=True)

    def test_unsafe_path_refused():
        box = Path(ROOT) / '.tmp' / ('自测-清理临时-' + uuid.uuid4().hex[:8]) / 'not-tmp'
        box.mkdir(parents=True)
        try:
            (box / 'flow-selftest-abcd1234').mkdir()
            env = dict(os.environ)
            env['DYC_TMP_DIR'] = box.as_posix()
            res = subprocess.run([BASH, str(CLEANER), ''], cwd=str(ROOT),
                                 capture_output=True, text=True, encoding='utf-8',
                                 errors='replace', env=env)
            assert res.returncode != 0, '路径不是 .tmp 时必须中止'
            assert (box / 'flow-selftest-abcd1234').exists(), '中止时一个文件都不能删'
        finally:
            shutil.rmtree(box.parent, ignore_errors=True)

    test('五类已登记且过期的目录被清掉，其它目录与文件不动', test_old_registered_dirs_removed)
    test('时间窗内的目录保留', test_fresh_dirs_kept)
    test('名字不在白名单内的目录不动', test_odd_names_kept)
    test('预检只报数、不删', test_dry_run_removes_nothing)
    test('目标路径不是 .tmp 时中止', test_unsafe_path_refused)

    print('')
    print('清理临时自测：%d/%d 通过' % (passed, passed + failed))
    return 1 if failed else 0


if __name__ == '__main__':
    sys.exit(main())
