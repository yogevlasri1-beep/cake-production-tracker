# מעקב יצור — cake-production-tracker

אפליקציית PWA לניהול ייצור במפעל עוגות וקונדיטוריה של יוגב. משתמש יחיד-מפעל (מטבח `yitzur`),
כמה עובדים עם הרשאות. הדאטה אמיתית ויקרת ערך — **הגנה על הדאטה קודמת לכל דבר אחר.**

יוגב מדבר עברית. ענה בעברית, פשוט וברור, בלי ז'רגון מיותר. שאל כשלא ברור מה הוא מתכוון.

## מה האפליקציה עושה (במילים של יוגב)

- **מסך הבית** — ייצור יומי/חודשי.
- **תיעוד יצור** — תזרים ייצור (באיזה שלב כל אצווה), כמויות, כמה כסף ייצרתי, כמה עלו חומרי הגלם.
- **מוצרים** — רשימת מוצרים עם מחיר ללקוח.
- **ספקים** — חומרי גלם ומחירים.
- **מתכונים** — מסונכרנים עם הספקים → עלות לכל מתכון → עלות הייצור בתיעוד.
- **מטרה:** לדעת אם הייצור רווחי, ולתעד עקיבות — איזה חומר גלם נכנס לאיזו אצווה, כדי שאם יש בעיה
  בחומר גלם אפשר לאתר את המוצרים והאצוות (lots).
- עמדות נוספות: מנהל, HACCP, חשבונות (משתמשים), מעקב אצוות, מלאי, קטלוג מוצרים, כספים, מפעל (plant),
  סריקת חשבוניות ב-AI (`api/parse-invoice.js`).

## ארכיטקטורה

- **JavaScript טהור, בלי build.** ES modules, `index.html` → `js/app.js`. אין React/TS/bundler.
- כל import נושא `?v=<גרסה>` לשבירת cache. הגרסה ב-`js/version.js`; `scripts/bump-version.sh` מעדכן את כולם.
- **אחסון מקומי:** Dexie/IndexedDB (`js/db.js`, ~88 גרסאות סכמה — **לעולם לא לשנות/למחוק גרסה קיימת,
  רק להוסיף חדשה**).
- **סנכרון ענן:** Supabase, פרויקט `ravhjceukjsjfigcqgob` (תוכנית חינמית — אין גיבוי אוטומטי!).
  - טבלת `sync_<name>` לכל אוסף Dexie (`js/sync/collections.js`), עמודת `payload` jsonb.
  - last-write-wins לפי `updated_at`; מחיקה רכה דרך `deleted_at`.
  - `js/supabase-sync.js` — תור, push, pull, middleware. `js/sync/restore-lock.js` — נעילה בזמן שחזור.
  - RLS: רק `authenticated` עם `profiles.status='active'`. גישת `anon` בוטלה בכוונה.
  - גיבויים בענן: טבלת `app_backups` (נקודות `kind=good` / `safety-*`).
- **Auth:** Supabase Auth, `js/auth.js`, הרשאות לפי תפקיד ב-`js/permissions.js` + `profiles.workspace_access`.
- **מסכים:** `js/screens/*.js`, נטענים lazy מ-`js/app.js`. עמדות מוגדרות ב-`js/workspaces.js`.
- **קבצים בשורש** (`app.js`, `db.js` וכו' בשורש הריפו) הם עותקים ישנים — הקוד החי נמצא ב-`js/`.

## פריסה

- push ל-`main` → GitHub Pages → Vercel (proxy) = **פרודקשן מיד** (`https://yogevcakee.vercel.app`).
- לכן: **Claude לעולם לא דוחף ל-main ולא מריץ `publish-to-vercel.sh`** (חסום ב-hook).
  עובדים ב-branch → PR → יוגב בודק ומאשר → מיזוג. גם זה מוצג ליוגב לאישור.
- כלל ה-Cursor "פרסום אוטומטי" (`.cursor/rules/auto-publish-vercel.mdc`) **לא חל על Claude**.
- לפני מיזוג: `./scripts/bump-version.sh` (פעם אחת לכל PR).

## בדיקות

- `npm test` — יחידה + אינטגרציה בכרום headless, שרת מקומי בלבד (לא נוגע בפרודקשן).
- להריץ לפני כל PR. לבדיקה ויזואלית: `python3 scripts/http-server.py` ודפדפן.

## 🛡 כללי הגנה על הדאטה — חובה

1. **Supabase בקריאה בלבד.** ה-MCP מוגדר `read_only=true`. אסור לכתוב לענן ישירות.
2. **שינוי מבנה = קובץ migration** חדש ב-`supabase/migrations/` (שם עם חותמת זמן). יוגב מחיל אותו בעצמו,
   **אחרי** גיבוי. לעולם לא לערוך migration קיים.
3. **לפני כל שינוי שנוגע בדאטה/סנכרון/שחזור** — לבקש מיוגב: "שמור נקודה טובה" במסך הגיבוי
   + `./scripts/backup-db.sh`.
4. **אסור:** למחוק שורות מ-`sync_*` / `app_backups` / `profiles` / `audit_log`; `DROP`/`TRUNCATE`;
   `DELETE`/`UPDATE` בלי `WHERE`; כיבוי RLS; הרשאות ל-`anon`; לגעת ב-`CLOUD_RESTORE_PULL_VERSION`
   או לעקוף `restoreLock` בלי נקודה טובה. (ראו גם `.cursor/rules/data-safety.mdc`.)
5. **מיגרציות של Dexie** — רק מוסיפות. לא מוחקות שדות/טבלאות מקומיות שעלולות להכיל דאטה לא מסונכרנת.
6. **שינוי ב-`js/supabase-sync.js` / `js/sync/`** — סיכון גבוה. להסביר ליוגב, לבדוק בטסטים, ולפרסם רק
   כשאין מכשיר מטבח פתוח.
7. **מזהים:** בשחזור שומרים UUID קיים לפי שם. לא מנפיקים מזהה חדש לאותו פריט.
8. **סודות:** אל תקרא `.env`, אל תכתוב מפתחות לקוד. `anon key` בקוד הוא ציבורי ובסדר;
   `service_role` לעולם לא בצד לקוח.
9. **Preview של Vercel מחובר לאותו Supabase של הפרודקשן** — בדיקה ב-preview = דאטה אמיתית.

ה-hook ב-`.claude/hooks/guard-data.mjs` חוסם את רוב הנ"ל אוטומטית. אם הוא חוסם — לא לעקוף; להסביר ליוגב.

## הערות

- ב-`backup/local-main-2026-12-11` (מקומי בלבד) שמורים 2 commits ישנים שלא הגיעו ל-GitHub, כולל
  migration `restore_anon_sync_access` שפותח מחדש גישת anon — **לא להחיל** בלי לדבר עם יוגב.
- `cake-production-tracker-vercel.zip`, `dist-vercel/` — ארטיפקטים ישנים, ב-gitignore.
