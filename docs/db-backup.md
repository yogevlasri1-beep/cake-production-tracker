# גיבוי שבועי אוטומטי של המסד

כל יום ראשון בלילה GitHub מגבה את כל מסד ה-Supabase: מבנה, דאטה, משתמשים, HACCP ויומן פעולות.
הגיבוי **מוצפן** לפני שהוא נשמר (הריפו ציבורי), ונשמר 90 יום. לא צריך טרמינל.

## הגדרה חד-פעמית (כ-5 דקות, באתר בלבד)

### שלב 1: סיסמת הצפנה לגיבוי
1. באייפון או ב-Mac פתח את אפליקציית **סיסמאות**, לחץ **+** וצור רשומה חדשה בשם `גיבוי מעקב יצור`.
2. תן לאפליקציה להציע סיסמה חזקה ושמור.
3. ⚠️ **בלי הסיסמה הזו אי אפשר לפתוח את הגיבויים.** אל תאבד אותה.

### שלב 2: כתובת החיבור למסד מ-Supabase
1. היכנס ל-[supabase.com/dashboard](https://supabase.com/dashboard) ופתח את הפרויקט.
2. לחץ על הכפתור **Connect** למעלה.
3. בחר **Session pooler** (לא "Direct connection", כי GitHub לא מצליח להתחבר אליו).
4. העתק את הכתובת. היא נראית בערך כך:
   `postgresql://postgres.ravhjceukjsjfigcqgob:[YOUR-PASSWORD]@aws-0-....pooler.supabase.com:5432/postgres`
5. החלף את `[YOUR-PASSWORD]` (כולל הסוגריים) בסיסמת המסד.
   - שכחת אותה? היכנס ל-**Project Settings**, אחר כך **Database**, ולחץ **Reset database password**.
     זה לא מוחק דאטה, והאפליקציה לא משתמשת בסיסמה הזו.

### שלב 3: הדבקה ב-GitHub
1. פתח את
   [github.com/yogevlasri1-beep/cake-production-tracker/settings/secrets/actions](https://github.com/yogevlasri1-beep/cake-production-tracker/settings/secrets/actions)
2. לחץ **New repository secret**. בשדה Name כתוב `SUPABASE_DB_URL`, בשדה Secret הדבק את הכתובת משלב 2, ולחץ **Add secret**.
3. לחץ שוב **New repository secret**. בשדה Name כתוב `BACKUP_PASSPHRASE`, בשדה Secret הדבק את הסיסמה משלב 1, ולחץ **Add secret**.

GitHub לא מציג secrets אחרי השמירה, גם לא לך וגם לא ל-Claude.

### שלב 4: הרצה ראשונה לבדיקה
1. פתח את [Actions → Weekly DB backup](https://github.com/yogevlasri1-beep/cake-production-tracker/actions/workflows/db-backup.yml).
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
