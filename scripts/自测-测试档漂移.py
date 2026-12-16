#!/usr/bin/env python3
"""测试档同步防覆盖闸门自测(2026-12-16 建)

被测: scripts/sync-coco-test.sh

起因: 隔壁对话把抖店清空库存直提升级直接改在桌面测试档 COCO TEST 的
stock-direct.js 上(没进仓库源码),随后推送同步按仓库覆盖测试档,改动被
静默抹掉,更新日志也漏了它。

本测试只在临时沙盒里跑(不碰真实桌面测试档、不碰真实 .tmp):
  1. 首次同步成功并建立基线快照 .tmp/coco-test-synced.sha256
  2. 测试档被仓库之外直接改过 → 下一次同步拒绝覆盖(rc!=0),先把整份测试档
     备份到备份目录,且测试档里的外部改动原封不动
  3. 只有 DYC_ALLOW_TEST_DRIFT=1 才强制覆盖并刷新基线
  4. 测试档文件被外部删除同样拦住
  5. 没有外部改动时正常同步(幂等)
"""
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
SRC_UNDER_TEST = 'scripts/sync-coco-test.sh'
TOOL_SH = 'scripts/中文工具.sh'
BASH = shutil.which('bash')

passed = 0
failed = 0


def check(name, cond, detail=''):
    global passed, failed
    if cond:
        passed += 1
        print('  ✓ ' + name)
    else:
        failed += 1
        print('  ✗ ' + name + (' —— ' + detail if detail else ''))


def run_sync(repo, test, backup, allow=False):
    env = os.environ.copy()
    env['DYC_SYNC_REPO'] = str(repo).replace('\\', '/')
    env['DYC_SYNC_TEST_DIR'] = str(test).replace('\\', '/')
    env['DYC_SYNC_BACKUP_DIR'] = str(backup).replace('\\', '/')
    env.pop('DYC_ALLOW_TEST_DRIFT', None)
    if allow:
        env['DYC_ALLOW_TEST_DRIFT'] = '1'
    return subprocess.run(
        [BASH, str(repo / 'scripts' / 'sync-coco-test.sh')],
        env=env, capture_output=True, text=True, encoding='utf-8', errors='replace'
    )


def main():
    if not BASH:
        print('找不到 bash，无法运行测试档漂移自测')
        return 2
    tmp = Path(tempfile.mkdtemp(prefix='mock-synctest-'))
    try:
        repo = tmp / 'repo'
        (repo / 'scripts').mkdir(parents=True)
        shutil.copy2(ROOT / SRC_UNDER_TEST, repo / 'scripts' / 'sync-coco-test.sh')
        shutil.copy2(ROOT / TOOL_SH, repo / 'scripts' / '中文工具.sh')
        (repo / 'manifest.json').write_text('{"version":"1.0.0"}', encoding='utf-8')
        (repo / 'update-manifest.json').write_text('{"version":"1.0.0"}', encoding='utf-8')
        (repo / 'icons').mkdir()
        (repo / 'icons' / 'icon.png').write_bytes(b'PNG1')
        (repo / 'src' / 'content').mkdir(parents=True)
        (repo / 'src' / 'content' / 'a.js').write_text('var a = 1;\n', encoding='utf-8')
        (repo / 'src' / 'content' / 'b.js').write_text('var b = 1;\n', encoding='utf-8')
        (repo / 'install').mkdir()
        (repo / 'install' / 'note.txt').write_text('i', encoding='utf-8')
        test = tmp / 'COCO TEST'
        backup = tmp / 'backup'
        snap = repo / '.tmp' / 'coco-test-synced.sha256'

        # 1) 首次同步：建立测试档与基线快照
        r = run_sync(repo, test, backup)
        check('首次同步成功', r.returncode == 0, 'rc=%s %s' % (r.returncode, (r.stdout or '')[-200:]))
        check('测试档拿到扩展本体', (test / 'src' / 'content' / 'a.js').is_file() and (test / 'manifest.json').is_file())
        check('同步后建立基线快照', snap.is_file(), '缺少 .tmp/coco-test-synced.sha256')

        # 无改动再同步一次：幂等、不触发闸门
        r = run_sync(repo, test, backup)
        check('没有外部改动时重复同步正常通过', r.returncode == 0, 'rc=%s' % r.returncode)

        # 2) 模拟隔壁对话：绕过仓库直接改测试档里的现有文件；同时主源码也前进了
        (test / 'src' / 'content' / 'a.js').write_text('var a = 999; // unlogged upgrade\n', encoding='utf-8')
        (repo / 'src' / 'content' / 'a.js').write_text('var a = 2;\n', encoding='utf-8')

        r = run_sync(repo, test, backup)
        check('测试档被仓库外改过 → 同步拒绝覆盖', r.returncode != 0, 'rc=%s' % r.returncode)
        check('拒绝覆盖时外部改动原样保留', '999' in (test / 'src' / 'content' / 'a.js').read_text(encoding='utf-8'))
        bdirs = sorted(backup.glob('coco-test-drift-*')) if backup.is_dir() else []
        check('拒绝前先把整份测试档备份到备份目录', len(bdirs) == 1, '备份目录数 %s' % len(bdirs))
        if bdirs:
            b = bdirs[0]
            check('备份里带着被改的文件内容', (b / 'src' / 'content' / 'a.js').is_file()
                  and '999' in (b / 'src' / 'content' / 'a.js').read_text(encoding='utf-8'))
            check('备份里带着快照清单', (b / '_snapshot.sha256').is_file())
        check('源码没有被测试档反向污染', (repo / 'src' / 'content' / 'a.js').read_text(encoding='utf-8') == 'var a = 2;\n')

        # 3) 显式允许丢弃 → 强制覆盖并刷新基线
        r = run_sync(repo, test, backup, allow=True)
        check('DYC_ALLOW_TEST_DRIFT=1 才强制覆盖', r.returncode == 0, 'rc=%s' % r.returncode)
        check('强制覆盖后测试档等于源码', (test / 'src' / 'content' / 'a.js').read_text(encoding='utf-8') == 'var a = 2;\n')
        check('强制覆盖后基线已刷新(再同步正常通过)', run_sync(repo, test, backup).returncode == 0)

        # 4) 外部删除文件同样拦住；允许后补回并刷新基线
        (test / 'src' / 'content' / 'b.js').unlink()
        r = run_sync(repo, test, backup)
        check('测试档文件被外部删除 → 同步也拒绝', r.returncode != 0, 'rc=%s' % r.returncode)
        check('拒绝时未动测试档其它文件', 'var a = 2;' in (test / 'src' / 'content' / 'a.js').read_text(encoding='utf-8'))
        bdirs2 = sorted(backup.glob('coco-test-drift-*')) if backup.is_dir() else []
        check('删除场景同样先备份', len(bdirs2) == 2, '备份目录数 %s' % len(bdirs2))
        r = run_sync(repo, test, backup, allow=True)
        check('允许后补回缺失文件且校验通过', r.returncode == 0 and (test / 'src' / 'content' / 'b.js').is_file(), 'rc=%s' % r.returncode)
        check('补回后基线已刷新', run_sync(repo, test, backup).returncode == 0)

        # 5) 外部新增文件也拦住；同步不自动删残留，需手工清掉后再同步
        (test / 'src' / 'content' / 'extra.js').write_text('var x;\n', encoding='utf-8')
        r = run_sync(repo, test, backup)
        check('测试档被外部新增文件 → 同步拒绝', r.returncode != 0, 'rc=%s' % r.returncode)
        bdirs3 = sorted(backup.glob('coco-test-drift-*')) if backup.is_dir() else []
        check('新增场景同样先备份', len(bdirs3) == 3, '备份目录数 %s' % len(bdirs3))
        r = run_sync(repo, test, backup, allow=True)
        check('强制同步不自动删残留文件(校验仍报多余)', r.returncode != 0 and (test / 'src' / 'content' / 'extra.js').is_file(),
              'rc=%s' % r.returncode)
        (test / 'src' / 'content' / 'extra.js').unlink()
        check('手工清掉残留后同步通过', run_sync(repo, test, backup, allow=True).returncode == 0)
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    print('测试档漂移自测：%d 通过 / %d 失败' % (passed, failed))
    return 0 if failed == 0 else 1


if __name__ == '__main__':
    sys.exit(main())
