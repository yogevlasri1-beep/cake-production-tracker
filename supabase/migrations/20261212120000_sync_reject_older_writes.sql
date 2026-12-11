-- הגנה בענן: כתיבה ישנה לא דורסת שורה חדשה יותר (סעיף 4 בבדיקת הסנכרון, 11.12.2026).
--
-- למה: דחיפה מהאפליקציה היא upsert עם merge-duplicates — בלי תנאי. מוצר/מחיר/מתכון נחתמים
-- ב-updated_at = זמן העריכה במכשיר. טלפון שהיה בלי רשת ושולח עריכה ישנה דורס בענן עריכה
-- חדשה יותר ממכשיר אחר. המכשירים הפתוחים לא מושפעים (הם משווים חותמות), אבל הענן נשאר
-- עם הערך הישן — ומכשיר חדש / שחזור מהענן מקבל אותו.
--
-- מה: טריגר BEFORE UPDATE על כל טבלאות sync_*: אם updated_at החדש ישן מהקיים — העדכון
-- מדולג בשקט (השורה בענן נשארת כמו שהיא). INSERT לא מושפע. DELETE לא מושפע.
--   * חותמת שווה — עובר (שליחה חוזרת של אותה עריכה).
--   * חותמת קיימת בעתיד (יותר מ-10 דקות קדימה — שעון שבור) — לא סומכים עליה, העדכון עובר.
--   * שורה בלי חותמת — העדכון עובר.
-- שחזור גיבוי לענן (replaceCloudFromLocalBackup) מוחק את השורות ומכניס מחדש (INSERT) — לא נחסם.
-- רישומי ייצור נחתמים בזמן השרת בשליחה — תמיד החדשים ביותר, לא נחסמים.
-- בלי שינוי בדאטה קיים. בלי שינוי בהרשאות / RLS.
--
-- לפני ההרצה:
--   1. «שמור נקודה טובה» באפליקציה + הורדת קובץ גיבוי.
--   2. בדיקה (נבדק 11.12.2026 — 0 שורות בכל 78 הטבלאות): אין חותמות בעתיד, למשל:
--        select count(*) from public.sync_products where updated_at > now() + interval '10 minutes';
--
-- אחרי ההרצה — אימות (צריך להחזיר את מספר טבלאות sync_*, וכל אחת עם הטריגר):
--   select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
--   where t.tgname = 'sync_reject_older_write' and not t.tgisinternal;
--   select count(*) from information_schema.columns
--   where table_schema = 'public' and table_name like 'sync\_%' and column_name = 'updated_at';
--
-- ביטול (אם משהו בסנכרון לא עובד) — מסיר רק את ההגנה, לא נוגע בדאטה:
--   DO $$ DECLARE r record; BEGIN
--     FOR r IN SELECT c.relname FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
--              WHERE t.tgname = 'sync_reject_older_write' LOOP
--       EXECUTE format('DROP TRIGGER sync_reject_older_write ON public.%I', r.relname);
--     END LOOP; END $$;
--
-- הערה: טבלת sync_* חדשה בעתיד לא תקבל את הטריגר אוטומטית — להריץ עליה את ה-CREATE TRIGGER.

BEGIN;

CREATE OR REPLACE FUNCTION public.sync_reject_older_write()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
BEGIN
  IF OLD.updated_at IS NOT NULL
     AND NEW.updated_at IS NOT NULL
     AND NEW.updated_at < OLD.updated_at
     AND OLD.updated_at <= now() + interval '10 minutes' THEN
    RETURN NULL; -- כתיבה ישנה: משאירים את השורה החדשה יותר
  END IF;
  RETURN NEW;
END;
$$;

DO $$
DECLARE
  r record;
  n int := 0;
BEGIN
  FOR r IN
    SELECT c.table_name
    FROM information_schema.columns c
    JOIN information_schema.tables t
      ON t.table_schema = c.table_schema AND t.table_name = c.table_name
    WHERE c.table_schema = 'public'
      AND c.table_name LIKE 'sync\_%'
      AND c.column_name = 'updated_at'
      AND t.table_type = 'BASE TABLE'
  LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS sync_reject_older_write ON public.%I', r.table_name);
    EXECUTE format(
      'CREATE TRIGGER sync_reject_older_write BEFORE UPDATE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.sync_reject_older_write()',
      r.table_name
    );
    n := n + 1;
  END LOOP;
  IF n = 0 THEN
    RAISE EXCEPTION 'לא נמצאו טבלאות sync_* — המיגרציה בוטלה';
  END IF;
  RAISE NOTICE 'הגנה נוספה ל-% טבלאות', n;
END $$;

COMMIT;
