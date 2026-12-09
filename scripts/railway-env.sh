#!/bin/sh
# Переменные для Railway из backend/.env, значения не печатаются.
#   scripts/railway-env.sh          — отправить в Railway через CLI (сервис krealgram-backend, без лишних деплоев)
#   scripts/railway-env.sh --copy   — положить в буфер обмена для Raw Editor
set -eu
cd "$(dirname "$0")/.."
MODE="${1:-apply}"
python3 - "$MODE" <<'EOF'
import re, subprocess, sys
mode = sys.argv[1]
env = {}
for line in open("backend/.env"):
    m = re.match(r'\s*([A-Z0-9_]+)\s*=\s*(.*)$', line)
    if m:
        env[m.group(1)] = m.group(2).strip().strip('"').strip("'")
keep = [
    "MONGO_URI", "MONGODB_URI", "JWT_SECRET",
    "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_DRIVE_REFRESH_TOKEN", "GOOGLE_REFRESH_TOKEN",
    "GOOGLE_DRIVE_ACCESS_TOKEN", "GOOGLE_DRIVE_CREDENTIALS", "USE_GOOGLE_DRIVE",
    "GOOGLE_DRIVE_FOLDER_ID", "GOOGLE_DRIVE_POSTS_FOLDER_ID", "GOOGLE_DRIVE_VIDEOS_FOLDER_ID",
    "GOOGLE_DRIVE_AVATARS_FOLDER_ID", "GOOGLE_DRIVE_PREVIEWS_FOLDER_ID", "GOOGLE_DRIVE_GIFS_FOLDER_ID",
    "GOOGLE_DRIVE_MESSAGES_FOLDER_ID",
    "EMAIL_USER", "EMAIL_PASSWORD", "ADMIN_USER_IDS", "MEDIA_URL", "CORS_ORIGINS",
]
out = {k: env[k] for k in keep if env.get(k)}
out["NODE_ENV"] = "production"
out["FRONTEND_URL"] = "https://krealgram.com"
if mode == "--copy":
    subprocess.run(["pbcopy"], input="".join(f"{k}={v}\n" for k, v in out.items()), text=True, check=True)
    print("в буфере: " + ", ".join(out))
else:
    for k, v in out.items():
        r = subprocess.run(["railway", "variable", "set", k, "--stdin", "--skip-deploys", "--service", "krealgram-backend"],
                           input=v, text=True, capture_output=True, cwd="backend")
        print(("OK   " if r.returncode == 0 else "FAIL ") + k)
    r = subprocess.run(["railway", "redeploy", "--service", "krealgram-backend", "--yes"], capture_output=True, text=True, cwd="backend")
    print("перезапуск бэкенда: " + ("OK" if r.returncode == 0 else "FAIL"))
EOF
