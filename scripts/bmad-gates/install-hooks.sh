#!/bin/sh
# Ставит pre-push в общий hooks-каталог: у worktree свой .git, хуки живут в git-common-dir.
# Старый pre-push, если он отличается, сохраняется как pre-push.bak.<время>.
ROOT=$(git rev-parse --show-toplevel)
COMMON=$(git -C "$ROOT" rev-parse --path-format=absolute --git-common-dir)
HP=$(git -C "$ROOT" config --get core.hooksPath)
[ -n "$HP" ] && echo "install-hooks: ВНИМАНИЕ core.hooksPath=$HP — хук в $COMMON/hooks не сработает" >&2
DST="$COMMON/hooks/pre-push"
mkdir -p "$COMMON/hooks"
if [ -f "$DST" ] && ! cmp -s "$ROOT/scripts/bmad-gates/pre-push" "$DST"; then
  BAK="$DST.bak.$(date +%Y%m%d%H%M%S)"; cp "$DST" "$BAK" && echo "install-hooks: старый хук сохранён в $BAK"
fi
cp "$ROOT/scripts/bmad-gates/pre-push" "$DST" && chmod +x "$DST"
echo "install-hooks: pre-push -> $DST"
