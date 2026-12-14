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
- **בשורש** נשארו רק `index.html`, `sw.js`, `manifest.json`, `vercel.json` וקבצי הגדרה. כל הקוד ב-`js/`,
  עיצוב ב-`css/`, אייקונים ב-`icons/`, סקריפטים ב-`scripts/`. (העותקים הישנים בשורש נמחקו ב-11.12.)

## פריסה

- push ל-`main` → GitHub Pages → Vercel (proxy) = **פרודקשן מיד** (`https://yogevcakee.vercel.app`).
- לכן: **Claude לעולם לא דוחף ל-main ולא מריץ `publish-to-vercel.sh`** (חסום ב-hook).
  עובדים ב-branch → PR → מיזוג דרך `gh pr merge`.

## אישור קבוע מיוגב (ניתן 2026-12-11)

יוגב ביקש: "תעשה אישור להכל ולא תחכה לאישור ממני". לכן **בלי לשאול** ובלי לעצור באמצע:
קריאה, עריכת קוד, הרצת בדיקות, commit, push ל-branch, פתיחת PR, `bump-version`, ומיזוג PR שהבדיקות
שלו עברו (כולל עלייה לאוויר) — ואז לדווח מה נעשה ולוודא שהאפליקציה החיה עובדת.

**עדיין עוצרים ושואלים** (האישור הקבוע לא חל על אלה):
- כל שינוי בדאטה או במבנה המסד, ושינוי ב-`js/supabase-sync.js` / `js/sync/` / שחזור / Dexie schema
  (לפי `safe-db-change`; יוגב מחיל מיגרציות ומוודא שאין מכשיר מטבח פתוח).
- מחיקה של משהו שלא ניתן לשחזר (פרויקטים, branches של אחרים, קבצים שלא Claude יצר).
- סיסמאות, התחברויות, קודי אימות, תשלום או כסף.
- כשלא ברור מה יוגב רוצה — שאלה אחת קצרה, לא אישור לכל צעד.
- כלל ה-Cursor "פרסום אוטומטי" (`.cursor/rules/auto-publish-vercel.mdc`) **לא חל על Claude**.
- לפני מיזוג: `./scripts/bump-version.sh` (פעם אחת לכל PR).

## בדיקות

- `npm test` — יחידה + אינטגרציה בכרום headless, שרת מקומי בלבד (לא נוגע בפרודקשן).
- להריץ לפני כל PR. לבדיקה ויזואלית: `python3 scripts/http-server.py` ודפדפן.

## מה חשוב ליוגב בעיצוב ובפיצ'רים

- **תצוגה צפופה, בלי לשבור מילים**, מעט גלילה ומעט לחיצות. בעבודה אין לו זמן להתעסק.
- כל פיצ'ר נבדק גם לפי **כמה לחיצות הוא חוסך לעובדים**. לדווח על זה בסוף.
- **כלל נגד כפילויות:** לכל נתון יש **מקום אחד** לרשום אותו. לא בונים מסך/כפתור שני שכותב את
  אותו דבר; אם צריך כניסה נוספת — היא כותבת לאותו רישום בדיוק, ומונעת רישום כפול (נעילה, אזהרה,
  הגנה מלחיצה כפולה, ומחיקה שמחזירה את הכמות).

## תזרים חומרים (חומרים בתהליך) — מפה קצרה

- `js/process-materials.js` (לוגיקה), `js/screens/process-materials-ui.js` (מסך), `js/screens/process-flow-workspace.js` (בנייה ועריכה).
- תזרים חומר (`flowKind: 'process'`, למשל «בצק שטרודל») משויך לתזרימי מוצר דרך «מופיע בתזרימי מוצר»
  (`linkedProductFlowIds`).
- **משקל אוטומטי** (מגרסה 650): בסוף התהליך, אם לא נרשם משקל — המתכון × כמה פעמים (`outputAuto`,
  `outputAutoKg`). משקל שנרשם ביד לא נדרס.
- **השיוך למוצר** נעשה רק בתוך «🍽 מנות» של תזרים המוצר, בחלק הכתום «🥣 מתזרים חומרים».
  הרישום: `processAllocations` על אצוות החומר + `processUseCopies` על אצוות המוצר, **עם אותו id**,
  תמיד ביחד ובאותה טרנזקציה. מנה רגילה של אותו מתכון נעולה.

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

## כמה שיחות במקביל

- יכולות לעבוד כמה שיחות של Claude על הפרויקט בו-זמנית. בתחילת עבודה: `git status`, `git branch --show-current`, `git worktree list`.
- **כל שיחה בענף משלה** (עדיף worktree משלה). לא להחליף ענף בתיקייה הראשית כשיש בה שינויים
  שלא נשמרו, ולא לגעת ב-worktree של שיחה אחרת.
- **לא לעשות commit לקבצים ש-Claude לא יצר בשיחה הזו**: למשל `דוגמה-מדבקה-GoLabel.ezpx`,
  `tests/home-design-preview.html`. רק `git add` לקבצים ספציפיים / `git add -u`.

## העלאה לאוויר — פקודות מדויקות

```bash
git switch -c <branch> origin/main          # עבודה
npm test                                    # חובה לפני PR
LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 ./scripts/bump-version.sh          # בלי LANG נכשל על עברית
LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8 ruby scripts/verify-offline-assets.rb
git -c credential.helper= -c 'credential.helper=!gh auth git-credential' push -u origin <branch>
gh pr create ...   ;  gh pr checks --watch --interval 15   ;  gh pr merge <N> --squash
```

- אחרי מיזוג: לבדוק ש-`https://yogevcakee.vercel.app/js/version.js` מחזיר את הגרסה החדשה (כל 10 שניות),
  ואז לפתוח `/?force-update=1` ולוודא שהמסך החדש עובד.
- commit ו-PR בעברית.

## מיגרציה — איך מעבירים ליוגב

1. כותבים קובץ חדש ב-`supabase/migrations/` (לא עורכים קיים) ומבקשים «שמור נקודה טובה».
2. Claude מעתיק את ה-SQL ללוח (`pbcopy < file`) ופותח את
   `https://supabase.com/dashboard/project/ravhjceukjsjfigcqgob/sql/new`.
3. **יוגב** מדביק ומריץ, וכותב «החלתי». Claude לא מריץ בעצמו.
4. Claude מוודא **בקריאה בלבד** (למשל REST עם המשתמש המחובר; ש-anon מקבל 401), ורק אז ממזג את ה-PR.

## בדיקה ויזואלית בלי לגעת בדאטה אמיתית

- `python3 scripts/http-server.py 8765` ← `http://localhost:8765/tests/index.html?norun=1`.
- לפני כל כתיבה בדפדפן: לוודא `location.hostname === 'localhost'`. בסוף — למחוק את נתוני הניסיון
  ולעצור את השרת.
- לשונית האתר החי (`yogevcakee.vercel.app`) מחוברת עם המשתמש של יוגב: **קריאה בלבד**, לא ללחוץ
  על כפתורים ששומרים, לא להתנתק, לא להקליד סיסמאות.

## הערות

- ב-`backup/local-main-2026-12-11` (מקומי בלבד) שמורים 2 commits ישנים שלא הגיעו ל-GitHub, כולל
  migration `restore_anon_sync_access` שפותח מחדש גישת anon — **לא להחיל** בלי לדבר עם יוגב.
- `dist-vercel/` — ארטיפקט ישן, ב-gitignore.
