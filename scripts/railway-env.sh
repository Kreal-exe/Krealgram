#!/bin/sh
# Собирает переменные для Railway из backend/.env и кладёт в буфер обмена (значения не печатаются).
# Дальше: Railway → сервис → Variables → Raw Editor → вставить (⌘V) → Update Variables.
set -eu
cd "$(dirname "$0")/.."
python3 - <<'EOF' | pbcopy
import re
env = {}
for line in open("backend/.env"):
    m = re.match(r'\s*([A-Z0-9_]+)\s*=\s*(.*)$', line)
    if m:
        env[m.group(1)] = m.group(2).strip()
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
for k, v in out.items():
    print(f"{k}={v}")
import sys
print("в буфере переменные: " + ", ".join(out), file=sys.stderr)
EOF
echo "готово: вставь в Railway → Variables → Raw Editor"
