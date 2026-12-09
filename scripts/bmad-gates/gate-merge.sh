#!/bin/sh
# bmad-team: ворота слияния. Ветку истории <ID> можно влить только при отчёте ревьюера с 0 high.
# usage: sh scripts/bmad-gates/gate-merge.sh <ID> [<корень>]
ID=$1; ROOT=${2:-$(git rev-parse --show-toplevel)}
R="$ROOT/_bmad-output/reviews/$ID.md"
[ -f "$R" ] || { echo "gate-merge: нет отчёта ревьюера $R (bmad-reviewer, независимо от Amelia)"; exit 1; }
# считается только ПЕРВАЯ строка HIGH (свежий раздел сверху): «HIGH: 0» из старого раздела ниже не открывает ворота
FIRST=$(grep -iE '^(HIGH|high)[^0-9]*: *[0-9]+' "$R" | head -1)
[ -n "$FIRST" ] || { echo "gate-merge: в $R нет строки «HIGH: N»"; exit 1; }
echo "$FIRST" | grep -qiE ': *0\b' || { echo "gate-merge: первая строка HIGH в $R — «$FIRST», сначала исправить high (свежий раздел — сверху)"; exit 1; }
grep -qE 'parity|паритет' "$R" || { echo "gate-merge: в $R нет проверки паритета 390/1440"; exit 1; }
echo "gate-merge: $ID ок"
