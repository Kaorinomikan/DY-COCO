#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
抖音可可助手（DY-COCO）· 安装向导生成器

用途
    把「单文件安装向导」打出来：商家解压后只看到一个
    「可可助手安装-v<版本>.exe」，双击 → 点【安装】 → 照着窗口里的图装进浏览器。
    插件文件全部内嵌在 exe 里，不依赖旁边的任何文件，
    所以就算没解压、在压缩软件的预览窗口里直接双击也能跑。

设计要点（改这个脚本前请先读）
    1. 【硬性】插件文件清单直接复用 make-dist.py 的 gather()：
       它带着两道闸门（manifest 反查完整性、图标必须是真 PNG），
       这里不另写一套，免得两边闸门走样。
    2. 【硬性】用 Windows 自带的 .NET Framework 编译器生成，不引入任何第三方
       打包工具。产物不加壳、不混淆，Win10 / Win11 都自带运行环境。
       —— 正因如此，install/setup/Program.cs 只能写 C# 5 语法。
    3. 【硬性】回读校验：生成的 exe 里必须原样包含刚打出来的 payload.zip
       和三张步骤图、Logo。对不上就中止，不许把残缺的 exe 留在 dist/。
    4. 编译器位置可用环境变量 DYC_CSC 覆盖（只为在没有系统编译器的环境里
       跑自测时模拟「找不到编译器」，正式使用不设）。

用法
    python make-setup.py                    # 输出到 <仓库根>/dist/
    python make-setup.py --out D:\\somewhere
    python make-setup.py --root <仓库根>     # 默认取本脚本的上一级目录
"""

import argparse
import hashlib
import importlib.util
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile

# 允许在 cmd 里正常打印中文
try:
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
except Exception:
    pass

HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ROOT = os.path.dirname(HERE)

SETUP_DIR = os.path.join("install", "setup")
SOURCE = "Program.cs"
# 三张步骤图在 install/setup/；Logo 直接用插件自己的图标。
# 这些文件名会被编译进 exe 当资源名，改文件名就要同步改 Program.cs。
STEPS = ("step1.png", "step2.png", "step3.png")
RESOURCES = STEPS + ("logo.png",)
LOGO_SOURCE = os.path.join("icons", "icon128.png")

EXE_NAME = "可可助手安装-v%s.exe"
CSC_CANDIDATES = (
    r"C:\Windows\Microsoft.NET\Framework64\v4.0.30319\csc.exe",
    r"C:\Windows\Microsoft.NET\Framework\v4.0.30319\csc.exe",
)
CSC_REFERENCES = (
    "System.Windows.Forms.dll",
    "System.Drawing.dll",
    "System.IO.Compression.dll",
    "System.IO.Compression.FileSystem.dll",
)


def fail(msg):
    print("[中止] " + msg)
    sys.exit(1)


def load_make_dist():
    """make-dist.py 文件名带连字符不能 import，按路径加载。"""
    spec = importlib.util.spec_from_file_location(
        "make_dist", os.path.join(HERE, "make-dist.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def sha256(data):
    return hashlib.sha256(data).hexdigest()


def make_ico(png_path, ico_path):
    """用插件自己的 Logo 生成 exe 图标；没有 Pillow 就不出图标，不算失败。"""
    try:
        from PIL import Image
    except ImportError:
        return False
    with Image.open(png_path) as im:
        im = im.convert("RGBA")
        im.save(ico_path, sizes=[(128, 128), (64, 64), (48, 48), (32, 32), (16, 16)])
    return True


def build(root, out_dir):
    make_dist = load_make_dist()
    # 两道硬闸门都在 gather() 里：引用完整性、图标真 PNG
    _manifest, version, items = make_dist.gather(root)

    setup_dir = os.path.join(root, SETUP_DIR)
    source = os.path.join(setup_dir, SOURCE)
    if not os.path.isfile(source):
        fail("找不到向导源码：%s" % os.path.relpath(source, root))
    for name in STEPS:
        if not os.path.isfile(os.path.join(setup_dir, name)):
            fail("缺少步骤图：%s（没有它，第二屏就没有图可照）" % os.path.join(SETUP_DIR, name))
    if not os.path.isfile(os.path.join(root, LOGO_SOURCE)):
        fail("缺少图标：%s（向导窗口和 exe 图标都用它）" % LOGO_SOURCE)

    csc = os.environ.get("DYC_CSC") or ""
    if not csc:
        for cand in CSC_CANDIDATES:
            if os.path.isfile(cand):
                csc = cand
                break
    if not csc or not os.path.isfile(csc):
        fail("找不到 Windows 自带的 .NET 编译器，没法生成安装向导。\n"
             "        预期位置之一：\n"
             + "".join("        - %s\n" % c for c in CSC_CANDIDATES)
             + "        （也可用环境变量 DYC_CSC 指定路径）")

    if not os.path.isdir(out_dir):
        os.makedirs(out_dir, exist_ok=True)

    # 临时目录放在仓库自己的 .tmp 下，收工时整个删掉（不留在系统临时目录）
    tmp_parent = os.path.join(root, ".tmp")
    os.makedirs(tmp_parent, exist_ok=True)
    work = tempfile.mkdtemp(prefix="setup-build-", dir=tmp_parent)
    try:
        payload = os.path.join(work, "payload.zip")
        payload_bytes = build_payload(root, items, payload)
        write_version(work, version)

        pictures = {}
        for name in STEPS:
            src = os.path.join(setup_dir, name)
            shutil.copyfile(src, os.path.join(work, name))
            with open(src, "rb") as f:
                pictures[name] = f.read()
        logo_src = os.path.join(root, LOGO_SOURCE)
        with open(logo_src, "rb") as f:
            pictures["logo.png"] = f.read()
        shutil.copyfile(logo_src, os.path.join(work, "logo.png"))

        has_icon = make_ico(logo_src, os.path.join(work, "setup.ico"))
        shutil.copyfile(source, os.path.join(work, "Program.cs"))

        exe = os.path.join(work, "setup.exe")
        run_compiler(csc, work, exe, has_icon)

        verify_embedded(exe, payload_bytes, pictures, version)

        out_path = os.path.join(out_dir, EXE_NAME % version)
        if os.path.exists(out_path):
            os.remove(out_path)
        shutil.move(exe, out_path)
    finally:
        shutil.rmtree(work, ignore_errors=True)

    return out_path, version, len(items), os.path.getsize(out_path)


def build_payload(root, items, payload):
    """把插件文件打成一个 zip；条目名一律用 / 分隔，manifest.json 原样在内。"""
    if os.path.exists(payload):
        os.remove(payload)
    with zipfile.ZipFile(payload, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for ap, rel in sorted(items, key=lambda x: x[1]):
            with open(ap, "rb") as f:
                z.writestr(rel.replace(os.sep, "/"), f.read())
    with zipfile.ZipFile(payload) as z:
        bad = z.testzip()
        if bad:
            fail("内置文件包损坏：%s" % bad)
        names = set(z.namelist())
    missing = sorted(rel for _ap, rel in items if rel.replace(os.sep, "/") not in names)
    if missing:
        fail("内置文件包漏了文件：\n" + "\n".join("        - " + m for m in missing))
    with open(payload, "rb") as f:
        return f.read()


def write_version(work, version):
    """向导里「这次要装的版本」写死在编译期，装完再拿它和目标里的清单对一次。"""
    text = (
        "// 由 scripts/make-setup.py 生成，不要手改。\n"
        "using System.Reflection;\n"
        "[assembly: AssemblyVersion(\"1.0.0.0\")]\n"
        "[assembly: AssemblyFileVersion(\"1.0.0.0\")]\n"
        "namespace CocoSetup\n"
        "{\n"
        "    static class VersionInfo\n"
        "    {\n"
        "        public const string PayloadVersion = \"%s\";\n"
        "    }\n"
        "}\n" % version
    )
    with open(os.path.join(work, "VersionInfo.cs"), "w", encoding="utf-8") as f:
        f.write(text)


def run_compiler(csc, work, exe, has_icon):
    """在临时目录里编译：所有参数都用相对的 ASCII 文件名，避开空格与中文路径。"""
    cmd = [csc, "/nologo", "/target:winexe", "/optimize+", "/codepage:65001",
           "/warn:0", "/out:setup.exe"]
    for ref in CSC_REFERENCES:
        cmd.append("/r:" + ref)
        if has_icon:
            # 只做 exe 文件本身的图标（资源管理器里显示的那个）。
            # 标题栏图标不走这里：/win32icon 和 /resource 的标识符在 csc 里会撞车（CS1508，
            # 换名字也躲不开），窗口标题栏的图标由 Program.cs 从 logo.png 现场生成。
            cmd.append("/win32icon:setup.ico")
    cmd.append("/resource:payload.zip,payload.zip")
    for name in RESOURCES:
        cmd.append("/resource:%s,%s" % (name, name))
    cmd += ["Program.cs", "VersionInfo.cs"]
    try:
        proc = subprocess.run(cmd, cwd=work, capture_output=True, timeout=180)
    except subprocess.TimeoutExpired:
        fail("编译超时（180 秒），向导没有生成。")
    if proc.returncode != 0:
        # 编译器按本地代码页（936）输出中文，按 UTF-8 解会成乱码
        text = (proc.stdout + proc.stderr).decode("gbk", "replace")
        fail("编译失败（退出码 %d）：\n%s" % (proc.returncode, text))
    if not os.path.isfile(exe) or os.path.getsize(exe) == 0:
        fail("编译器说成功了，但没找到生成的 exe。")


def verify_embedded(exe, payload_bytes, pictures, version):
    """回读校验：exe 里必须原样带着文件包、三张步骤图、Logo。"""
    with open(exe, "rb") as f:
        data = f.read()
    if payload_bytes not in data:
        fail("生成的 exe 里找不到完整的插件文件包，不能发布。")
    for name, blob in pictures.items():
        if blob not in data:
            fail("生成的 exe 里找不到 %s，第二屏会没有图可照。" % name)
    # .NET 把字符串常量按 UTF-16 小端存进程序集，所以按这个编码找
    if version.encode("utf-16-le") not in data:
        fail("生成的 exe 里找不到版本号 %s。" % version)
    with zipfile.ZipFile(io.BytesIO(payload_bytes)) as z:
        inner = json.loads(z.read("manifest.json").decode("utf-8"))
    if inner.get("version") != version:
        fail("文件包里的清单版本 %s 与预期 %s 不一致" % (inner.get("version"), version))


def main():
    ap = argparse.ArgumentParser(description="生成单文件安装向导")
    ap.add_argument("--root", default=DEFAULT_ROOT, help="仓库根目录")
    ap.add_argument(
        "--out",
        default=os.path.join(DEFAULT_ROOT, "dist"),
        help="输出目录（默认仓库根下的 dist/，已被 gitignore）",
    )
    args = ap.parse_args()

    root = os.path.abspath(args.root)
    out_dir = os.path.abspath(args.out)

    out_path, version, count, size = build(root, out_dir)

    print("安装向导已生成")
    print("  插件版本：%s" % version)
    print("  内嵌文件：%d 个" % count)
    print("  大小    ：%.0f KB" % (size / 1024.0))
    print("  输出    ：%s" % out_path)
    print("")
    print("  发给商家前可改名为「可可助手安装.exe」，这个名字比带版本号的好认。")
    print("")

    return 0


if __name__ == "__main__":
    sys.exit(main())
