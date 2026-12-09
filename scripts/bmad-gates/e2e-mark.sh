#!/bin/sh
# Прогон e2e; при 0 падений пишет заметку `git notes --ref=e2e` = «pass <время>» на HEAD, хэш HEAD в .e2e-pass
# и отправляет refs/notes/e2e на origin (хук pre-push заметки не пушит). .e2e-pass не в git.
# Дерево должно быть чистым (e2e бегут по рабочему дереву, отметка ставится на HEAD); HEAD за время прогона не меняется.
ROOT=$(git rev-parse --show-toplevel); cd "$ROOT" || exit 1
rm -f .e2e-pass
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo "e2e-mark: в дереве незакоммиченные правки — закоммить или отложи, потом отмечай (отметка ставится на HEAD)"; exit 1
fi
H=$(git rev-parse HEAD)
npm run -s test:e2e || { echo "e2e-mark: e2e красные, отметка не записана"; exit 1; }
if [ "$(git rev-parse HEAD)" != "$H" ] || ! git diff --quiet || ! git diff --cached --quiet; then
  echo "e2e-mark: за время прогона HEAD или дерево изменились, отметка не записана"; exit 1
fi
git notes --ref=e2e add -f -m "pass $(date -u +%Y-%m-%dT%H:%M:%SZ)" "$H" || exit 1
echo "$H" > .e2e-pass
echo "e2e-mark: зелёные на $H"
if git remote get-url origin >/dev/null 2>&1; then
  git push --no-verify origin +refs/notes/e2e:refs/notes/e2e >&2 || echo "e2e-mark: заметки не отправлены на origin (повтори: git push origin +refs/notes/e2e)" >&2
fi
