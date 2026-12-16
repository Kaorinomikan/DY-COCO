#!/bin/bash
# ============================================================
# 清临时 —— 回收自测/发布跑出来的临时目录
# ============================================================
# 用法:bash scripts/清临时.sh            清掉 3 小时前的临时目录(默认)
#       bash scripts/清临时.sh 看         只报数,不删
#       bash scripts/清临时.sh 全清       不看时间窗,全清(确认没人跑自测时用)
#       bash scripts/清临时.sh --quiet    静默,只出一行(被「回收.sh」自动调用)
#
# 为什么需要:
#   自测每次用 tempfile.mkdtemp 在 .tmp/ 下新建一个 flow-selftest-* 目录,
#   发布指纹校验新建 release-fingerprint-* 目录,跑完都没人删。
#   2026-11-17 一次性清出 4145 个这类目录,单 .tmp 就占 174MB,
#   工程目录从 220MB 缩到 46MB。不自动回收的话一个月又长回来。
#   2026-12-07 补三类:各脚本各自用 mkdtemp 建的目录前缀不同,原先只认两类,
#   其余三类(syntax-gate-* / 自测-回收预检-* / setup-selftest-*)一直没人清,
#   各自堆了一百多个、安装向导那类每个 11MB。
#   新增自测若在 .tmp/ 下建目录,前缀必须登记到 TMP_PREFIXES。
#
# 只动 .tmp/ 下这几类自测/发布临时目录(见下面的 TMP_PREFIXES)。以下**永不删除**:
#   selftest-durations.json   自测耗时缓存,run-selftests.py 读它排调度
#   coco-test-source          测试档同步来源标记,看板.sh 读它
#   coco-test-synced.sha256   测试档同步基线快照,sync-coco-test.sh 漂移闸门读它
#   *.log                     并发会话正在写的日志,删了对方拿不到输出
#
# 为什么留 3 小时时间窗:
#   两个会话可能同时跑自测。删掉对方正在用的目录会让那一次自测莫名失败,
#   排查起来极难(报错指向被测功能,不是清理)。窗口只用来兜住这种情况,
#   正常一次全量自测远不到 3 小时。
# ============================================================

HERE="$(dirname "$0")"
. "$HERE/中文工具.sh"

MODE="${1:-}"
AGE_MIN=180

case "$MODE" in
  "")            DRY="" ; ALL="" ; QUIET="" ;;
  看|预检|试)    DRY="--dry" ; ALL="" ; QUIET="" ;;
  全清|全部)     DRY="" ; ALL="--all" ; QUIET="" ;;
  --quiet|静默)  DRY="" ; ALL="" ; QUIET="--quiet" ;;
  *) die "第二个参数只能不写(默认清 3 小时前的)、「看」、「全清」或 --quiet" ;;
esac

# 自测用 DYC_TMP_DIR 指向沙盒;日常不设,固定清本工程的 .tmp。
TMP_DIR="${DYC_TMP_DIR:-$REPO/.tmp}"

# ---------- 安全闸:路径不对就一个都不删 ----------
# 这个脚本带 -exec rm -rf,写错路径的代价不可逆,所以宁可多一道校验。
case "$TMP_DIR" in
  */.tmp) : ;;
  *) die "临时目录路径异常:$TMP_DIR —— 为安全起见中止,一个文件都没删" ;;
esac
[ -d "$TMP_DIR" ] || {
  [ -n "$QUIET" ] || echo "  ✓ 没有 .tmp 目录,不需要清理"
  exit 0
}

# ---------- 找目标 ----------
# 会建临时目录的脚本:run-selftests.py / 发布指纹校验 / 自测-语法闸门.py /
# 自测-回收预检.py / 自测-安装向导.py
TMP_PREFIXES=(
  'flow-selftest-*'
  'release-fingerprint-*'
  'syntax-gate-*'
  '自测-回收预检-*'
  'setup-selftest-*'
)

NAME_ARGS=()
for p in "${TMP_PREFIXES[@]}"; do
  [ ${#NAME_ARGS[@]} -eq 0 ] || NAME_ARGS+=(-o)
  NAME_ARGS+=(-name "$p")
done

# ---------- 安全闸:目录名必须是「已登记前缀 + 8 位小写字母数字下划线」 ----------
# 这个脚本带 rm -rf。目录名来自 find 的输出,若混入换行、路径分隔符或别的字符,
# 后面的 xargs 就可能删错东西。所以删之前逐个再核一遍名字,不在白名单的一个都不删。
# (mkdtemp 生成的后缀固定是 8 位 [a-z0-9_])
is_safe_tmp_name() {
  local n="$1" p rest
  [ -n "$n" ] || return 1
  case "$n" in */*|.*|"") return 1 ;; esac
  for p in "${TMP_PREFIXES[@]}"; do
    p="${p%\*}"
    case "$n" in
      "$p"*)
        rest="${n#"$p"}"
        [ ${#rest} -eq 8 ] || return 1
        case "$rest" in *[!a-z0-9_]*) return 1 ;; esac
        return 0 ;;
    esac
  done
  return 1
}

targets() {
  find "$TMP_DIR" -maxdepth 1 -mindepth 1 -type d \
    \( "${NAME_ARGS[@]}" \) \
    "${AGE_ARGS[@]}" -print 2>/dev/null | while IFS= read -r n; do
      is_safe_tmp_name "${n##*/}" && printf '%s\n' "$n"
  done
}

if [ -n "$ALL" ]; then
  AGE_ARGS=()
else
  AGE_ARGS=(-mmin "+$AGE_MIN")
fi

# 目标清单一次取好(逐个删/逐个量,不走 xargs:
# 本机的 rm 是带安全检查的包装命令,经 xargs 批量调用会整批失败,而旧写法把报错丢弃了,
# 结果是每次都显示「已回收 0 个」却没人发现 —— 2026-12-07 实测)。
mapfile -t LIST < <(targets)
COUNT=${#LIST[@]}

if [ "$COUNT" -eq 0 ]; then
  [ -n "$QUIET" ] || echo "  ✓ 没有需要清理的临时目录(当前 0 个)"
  exit 0
fi

# 目录体积(KB)
size_kb() {
  du -sk "$1" 2>/dev/null | awk '{print $1}'
}

# ---------- 只报数 ----------
if [ -n "$DRY" ]; then
  SIZE_KB=0
  for d in "${LIST[@]}"; do
    n=$(size_kb "$d")
    SIZE_KB=$(( ${SIZE_KB:-0} + ${n:-0} ))
  done
  echo "  可清理:$COUNT 个临时目录,约 $(( SIZE_KB / 1024 )) MB"
  echo "  (只是报数,没有删任何东西。确认后执行:bash scripts/清临时.sh)"
  exit 0
fi

# ---------- 清 ----------
BEFORE=$(size_kb "$TMP_DIR")

FAILED=0
for d in "${LIST[@]}"; do
  if ! rm -rf "$d"; then
    FAILED=$((FAILED + 1))
    echo "  [!] 删除失败:$d" >&2
  fi
done

AFTER=$(size_kb "$TMP_DIR")
FREED=$(( (${BEFORE:-0} - ${AFTER:-0}) / 1024 ))
LEFT=$(targets | wc -l | tr -d ' ')

if [ -n "$QUIET" ]; then
  echo "  ✓ 已回收 $((COUNT - LEFT)) 个自测临时目录,释放约 ${FREED} MB"
else
  echo ""
  echo "  已回收 $((COUNT - LEFT)) 个自测临时目录,释放约 ${FREED} MB"
  [ "$LEFT" -gt 0 ] && echo "  仍有 $LEFT 个在 3 小时时间窗内(可能正在被别的会话使用),下次再清"
  echo "  当前 .tmp 体积:$(( ${AFTER:-0} / 1024 )) MB"
fi
# 删失败必须以非零状态退出 —— 回收脚本和调用方才看得到。
[ "$FAILED" -eq 0 ]
