#!/usr/bin/env bash
# פותח גיבוי מוצפן שהורד מ-GitHub (db-backup-YYYY-MM-DD.tar.gz.enc) לתיקייה backups/.
# שימוש:  ./scripts/decrypt-backup.sh ~/Downloads/db-backup-2026-12-13.tar.gz.enc
# יבקש את סיסמת הגיבוי (BACKUP_PASSPHRASE). הקבצים לא עולים ל-GitHub.
# הפתיחה רק מחלצת קבצים — היא לא משנה שום דבר במסד.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
IN="${1:?תן נתיב לקובץ .enc}"
[[ -f "$IN" ]] || { echo "✗ לא נמצא: $IN"; exit 1; }

NAME="$(basename "$IN" .tar.gz.enc)"
OUT="$ROOT/backups/$NAME"
mkdir -p "$OUT"
chmod 700 "$ROOT/backups" "$OUT"

read -r -s -p "סיסמת הגיבוי: " BACKUP_PASSPHRASE; echo
export BACKUP_PASSPHRASE
openssl enc -d -aes-256-cbc -md sha256 -pbkdf2 -iter 200000 -in "$IN" -pass env:BACKUP_PASSPHRASE | tar -xzf - -C "$OUT"
unset BACKUP_PASSPHRASE

echo "✓ נפתח ל-$OUT"
ls -la "$OUT"
