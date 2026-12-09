#!/bin/sh
# Вписывает секрет из буфера обмена в .env и backend/.env, ничего не печатая.
# Скопируй новое значение на сайте, затем:
#   scripts/set-secret.sh mongo-password        — новый пароль Atlas подставится в MONGO_URI (между : и @)
#   scripts/set-secret.sh GOOGLE_CLIENT_SECRET  — заменит строку KEY=... (любой другой ключ так же)
#   scripts/set-secret.sh EMAIL_PASSWORD        — пробелы из пароля приложения Gmail убираются
set -eu
cd "$(dirname "$0")/.."
KEY="${1:-}"
[ -n "$KEY" ] || { echo "укажи ключ: mongo-password | GOOGLE_CLIENT_SECRET | EMAIL_PASSWORD | <ИМЯ>"; exit 1; }
VALUE="$(pbpaste)"
[ -n "$VALUE" ] || { echo "буфер обмена пуст — скопируй значение на сайте"; exit 1; }
KEY="$KEY" VALUE="$VALUE" python3 - <<'EOF'
import os, re, urllib.parse
key, val = os.environ["KEY"], os.environ["VALUE"].strip()
if key == "EMAIL_PASSWORD":
    val = val.replace(" ", "")
done = []
for f in (".env", "backend/.env"):
    if not os.path.exists(f):
        continue
    s = open(f).read()
    if key == "mongo-password":
        pw = urllib.parse.quote(val, safe="")
        s2, n = re.subn(r'^(MONGO(?:DB)?_URI=mongodb(?:\+srv)?://[^:/\s]+:)[^@\s]*(@)', lambda m: m.group(1) + pw + m.group(2), s, flags=re.M)
    else:
        line = f"{key}={val}"
        s2, n = re.subn(rf'^{re.escape(key)}=.*$', lambda m: line, s, flags=re.M)
        if n == 0:
            s2, n = s.rstrip("\n") + "\n" + line + "\n", 1
    if n:
        open(f, "w").write(s2)
        os.chmod(f, 0o600)
        done.append(f)
print(("записано в: " + ", ".join(done)) if done else "ключ не найден ни в одном .env")
EOF
printf '' | pbcopy
echo "буфер обмена очищен"
