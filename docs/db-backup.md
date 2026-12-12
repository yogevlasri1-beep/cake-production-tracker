# גיבוי לילי אוטומטי של המסד

כל לילה (03:00–04:00) GitHub מגבה את כל מסד ה-Supabase: מבנה, דאטה, משתמשים, HACCP ויומן פעולות.
הגיבוי **מוצפן** לפני שהוא נשמר (הריפו ציבורי), גיבוי של יום ראשון נשמר 90 יום, ושל שאר הימים 30 יום. לא צריך טרמינל.

## הגדרה חד-פעמית (כ-5 דקות, באתר בלבד)

### שלב 1: סיסמת הצפנה לגיבוי
1. באייפון או ב-Mac פתח את אפליקציית **סיסמאות**, לחץ **+** וצור רשומה חדשה בשם `גיבוי מעקב יצור`.
2. תן לאפליקציה להציע סיסמה חזקה ושמור.
3. ⚠️ **בלי הסיסמה הזו אי אפשר לפתוח את הגיבויים.** אל תאבד אותה.

### שלב 2: סיסמת המסד
1. באפליקציית **סיסמאות** צור רשומה `סיסמת מסד Supabase` עם **"סיסמה חזקה"**, והעתק אותה.
2. ב-Supabase: **Project Settings** ← **Database** ← **Reset password** ← הדבק ← אישור.
   (זה לא מוחק דאטה, והאפליקציה לא משתמשת בסיסמה הזו.)

### שלב 3: הדבקה ב-GitHub
1. פתח את
   [github.com/yogevlasri1-beep/cake-production-tracker/settings/secrets/actions](https://github.com/yogevlasri1-beep/cake-production-tracker/settings/secrets/actions)
2. **New repository secret** ← Name: `SUPABASE_DB_PASSWORD` ← Secret: סיסמת המסד משלב 2 ← **Add secret**.
3. **New repository secret** ← Name: `BACKUP_PASSPHRASE` ← Secret: הסיסמה משלב 1 ← **Add secret**.

GitHub לא מציג secrets אחרי השמירה — גם לא לך וגם לא ל-Claude.

### שלב 4: הרצה ראשונה לבדיקה
1. פתח את [Actions → Nightly DB backup](https://github.com/yogevlasri1-beep/cake-production-tracker/actions/workflows/db-backup.yml).
2. לחץ **Run workflow** ואז **Run workflow** הירוק.
3. אחרי 1–3 דקות אמור להופיע ✓ ירוק. אם מופיע ✗ אדום, תגיד ל-Claude והוא יבדוק.

## איך יודעים שזה עובד
- כל שבוע אמורה להופיע ריצה ירוקה בעמוד ה-Actions.
- אם ריצה נכשלת, GitHub שולח לך מייל.
- בריפו ציבורי GitHub משבית ריצות מתוזמנות אחרי 60 יום בלי שינויים בקוד. אם קיבלת מייל על השבתה,
  לחץ **Enable workflow**.

## שחזור (רק אם משהו נשבר)
1. היכנס לעמוד ה-Actions, פתח ריצה ירוקה, ובתחתית העמוד תחת **Artifacts** הורד את `db-backup-<תאריך>`.
2. תגיד ל-Claude: "תפתח את הגיבוי מתאריך X". הוא יריץ את `scripts/decrypt-backup.sh` ואתה תקליד את סיסמת הגיבוי.
3. השחזור עצמו למסד נעשה **ידנית ובזהירות**, לפי `.claude/skills/safe-db-change`. לא נעשה שום שחזור אוטומטי.
