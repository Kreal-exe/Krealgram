#!/bin/sh
# Ключи Google из backend/.env -> секреты Worker krealgram-media (через stdin, значения не печатаются).
# Worker берёт видео с Drive от имени владельца: Google не режет доступ к популярным файлам.
set -eu
cd "$(dirname "$0")/../worker"
python3 - <<'EOF'
import re, subprocess
env = {}
for line in open("../backend/.env"):
    m = re.match(r'\s*([A-Z0-9_]+)\s*=\s*(.*)$', line)
    if m:
        env[m.group(1)] = m.group(2).strip().strip('"').strip("'")
folders = ",".join(v for k, v in env.items() if k.startswith("GOOGLE_DRIVE_") and k.endswith("FOLDER_ID") and v)
out = {
    "GOOGLE_CLIENT_ID": env.get("GOOGLE_CLIENT_ID", ""),
    "GOOGLE_CLIENT_SECRET": env.get("GOOGLE_CLIENT_SECRET", ""),
    "GOOGLE_REFRESH_TOKEN": env.get("GOOGLE_DRIVE_REFRESH_TOKEN") or env.get("GOOGLE_REFRESH_TOKEN", ""),
    "ALLOWED_FOLDERS": folders,
}
for k, v in out.items():
    if not v:
        print("ПУСТО " + k); continue
    r = subprocess.run(["npx", "-y", "wrangler@latest", "secret", "put", k], input=v, text=True, capture_output=True)
    print(("OK   " if r.returncode == 0 else "FAIL ") + k)
EOF
