#!/bin/sh
# bmad-team: ворота выкатки. Прод только с зелёных e2e на этом же коммите.
# Отметку пишет: sh scripts/bmad-gates/e2e-mark.sh (прогон npm run test:e2e; при 0 падений пишет хэш HEAD).
ROOT=$(git rev-parse --show-toplevel); H=$(git -C "$ROOT" rev-parse HEAD)
[ -n "$(git -C "$ROOT" status --porcelain -- app components lib messages content public styles 2>/dev/null)" ] && { echo "gate-deploy: незакоммиченные правки кода"; exit 1; }
[ "$(cat "$ROOT/.e2e-pass" 2>/dev/null)" = "$H" ] || { echo "gate-deploy: e2e не прогнаны зелёными на $H (sh scripts/bmad-gates/e2e-mark.sh)"; exit 1; }
echo "gate-deploy: ок ($H)"
