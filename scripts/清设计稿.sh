#!/bin/bash
# ============================================================
# 清设计稿 —— 报出「定稿满 7 天」的设计评审稿候选
# ============================================================
# 用法:bash scripts/清设计稿.sh          报候选(默认 7 天)
#      bash scripts/清设计稿.sh 30       自定义天数
#
# 为什么需要(用户 2026-12-07 定):
#   设计稿、评审稿是给用户拍板用的中间物。功能定稿上线后它就没用了,
#   留在 docs/design/ 只会越堆越多,和正式文档混在一起还容易被误当成
#   现行口径。原来口径是「入库长期保留」,现在改成「定稿满 7 天即可回收」。
#
# 判据(机械可查,不靠记性):
#   定稿时间 = 该文件在 git 里的**最后一次提交时间**;从未提交过的本地
#   草稿按文件修改时间算。超过 N 天(默认 7)即进候选。
#
# 为什么本脚本只报不删:
#   删除是写工程目录的操作,得按并行开发纪律走工作树(git rm → 提交 → 回收),
#   不能在主干上直接动。本脚本负责「谁该删」这件会腐化的事,删除动作照旧走流程。
# ============================================================

HERE="$(dirname "$0")"
. "$HERE/中文工具.sh"

DAYS="${1:-7}"
case "$DAYS" in
  ''|*[!0-9]*) die "天数只能写正整数,例如:bash scripts/清设计稿.sh 30" ;;
esac

DIR="$REPO/docs/design"

if [ ! -d "$DIR" ]; then
  echo "  ✓ 没有 docs/design 目录,没有需要清理的设计稿"
  exit 0
fi

NOW=$(date +%s)
LIMIT=$((DAYS * 86400))
TOTAL=0
COUNT=0
STALE=0
LIST=""

while IFS= read -r f; do
  [ -n "$f" ] || continue
  TOTAL=$((TOTAL + 1))

  # 最后一次提交时间;没有提交记录 ⇒ 本地草稿,退回文件修改时间
  CT=$("$GIT" -C "$REPO" log -1 --format=%ct -- "$f" 2>/dev/null)
  if [ -z "$CT" ]; then
    CT=$(stat -c %Y "$f" 2>/dev/null || echo 0)
    SRC="未提交"
  else
    SRC="提交"
  fi
  [ "$CT" -eq 0 ] 2>/dev/null && continue

  AGE=$((NOW - CT))
  [ "$AGE" -ge "$LIMIT" ] || continue

  STALE=$((STALE + 1))
  D=$((AGE / 86400))
  REL="${f#"$REPO"/}"
  SIZE=$(stat -c %s "$f" 2>/dev/null || echo 0)
  COUNT=$((COUNT + SIZE))
  LIST="$LIST
    $REL  ($SRC于 $D 天前,$([ "$SIZE" -ge 1024 ] && echo "$((SIZE / 1024)) KB" || echo "$SIZE B"))"
done < <(find "$DIR" -type f 2>/dev/null | sort)

if [ "$STALE" -eq 0 ]; then
  echo "  ✓ docs/design 共 $TOTAL 个文件,没有满 $DAYS 天的(都在保留期内)"
  exit 0
fi

echo ""
echo "  定稿满 $DAYS 天的设计稿:$STALE 个,共 $((COUNT / 1024)) KB"
printf '%s\n' "$LIST"
echo ""
echo "  (只报候选,没有删任何东西)"
echo "  要删就走并行开发纪律:"
echo "    bash scripts/开工.sh 清设计稿 \"删除定稿满 $DAYS 天的设计稿\""
echo "    在工作树里 git rm 上述文件 → 提交 → bash scripts/回收.sh 清设计稿"
echo ""
