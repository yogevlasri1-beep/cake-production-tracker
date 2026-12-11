#!/usr/bin/env bash
# גיבוי מלא של מסד הנתונים ב-Supabase למחשב (מבנה + דאטה + משתמשים/הרשאות).
# בתוכנית החינמית אין גיבוי אוטומטי — הריצו את זה לפני כל שינוי במסד, ופעם בשבוע.
#
# הגדרה חד-פעמית (יוגב מריץ בעצמו בטרמינל):
#   npx supabase login
#   npx supabase link --project-ref ravhjceukjsjfigcqgob     # יבקש את סיסמת המסד
#
# שימוש:  ./scripts/backup-db.sh
# הקבצים נשמרים ב-backups/<תאריך>/ — התיקייה לא עולה ל-GitHub (.gitignore).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

STAMP="$(date +%Y-%m-%d_%H%M%S)"
OUT="backups/$STAMP"
mkdir -p "$OUT"

echo "→ מגבה מבנה (schema)..."
npx -y supabase@latest db dump --linked -f "$OUT/schema.sql"
echo "→ מגבה דאטה..."
npx -y supabase@latest db dump --linked --data-only --use-copy -f "$OUT/data.sql"
echo "→ מגבה תפקידים/הרשאות..."
npx -y supabase@latest db dump --linked --role-only -f "$OUT/roles.sql"

for f in "$OUT"/*.sql; do
  [[ -s "$f" ]] || { echo "✗ קובץ ריק: $f — הגיבוי נכשל"; exit 1; }
done

# משאיר 20 גיבויים אחרונים
ls -1d backups/*/ 2>/dev/null | sort -r | tail -n +21 | while read -r old; do rm -r -- "$old"; done || true

echo ""
echo "✓ גיבוי נשמר ב-$OUT"
du -sh "$OUT"
