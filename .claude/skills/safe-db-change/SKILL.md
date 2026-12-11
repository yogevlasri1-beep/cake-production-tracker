---
name: safe-db-change
description: Safe workflow for ANY change that touches Supabase data or schema, the sync layer (js/supabase-sync.js, js/sync/), Dexie schema versions in js/db.js, restore/backup logic, or RLS/permissions. Use before writing such a change, and when Yogev asks to fix/clean/dedupe/restore data.
---

# שינוי בטוח בדאטה

עקוב אחרי השלבים לפי הסדר. אל תדלג.

1. **הבן והסבר.** קרא את הקוד/המיגרציות הרלוונטיים. בדוק במסד (Supabase MCP, קריאה בלבד — `SELECT` בלבד)
   כמה שורות יושפעו. הסבר ליוגב בעברית פשוטה: מה ישתנה, כמה שורות, ומה הסיכון.
2. **גיבוי לפני הכל.** בקש מיוגב:
   - במסך הגיבוי באפליקציה: «שמור נקודה טובה»
   - בטרמינל: `./scripts/backup-db.sh`
   - לסגור את האפליקציה באייפון/טאבלט של המטבח אם השינוי בסנכרון.
   חכה לאישור שהגיבוי הצליח.
3. **כתוב את השינוי:**
   - מבנה/דאטה בענן → קובץ חדש `supabase/migrations/<YYYYMMDDHHMMSS>_<name>.sql`.
     עטוף ב-`begin; ... commit;`. כל `UPDATE`/`DELETE` עם `WHERE` מדויק. העדף מחיקה רכה (`deleted_at`).
     הוסף בראש הקובץ הערה: מה, למה, ושאילתת בדיקה לפני/אחרי.
   - Dexie → רק `db.version(N+1)` חדש. לא לשנות גרסאות קיימות.
4. **בדוק:** `npm test`. לשאילתות — הרץ קודם `SELECT` שמראה בדיוק אילו שורות יושפעו.
5. **מסירה:** PR ב-branch. כתוב ליוגב איך להחיל (Supabase → SQL Editor → הדבק את הקובץ), ושאילתת אימות.
   Claude לא מחיל מיגרציות בעצמו.
6. **אחרי:** בקש מיוגב לפתוח את האפליקציה עם `/?force-update=1` ולבדוק שהמספרים נראים נכון.
