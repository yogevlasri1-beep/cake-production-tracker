-- כספים: רק מי שמורשה לעמדת «כספים» רואה וכותב את טבלאות הכספים בענן.
--
-- מה: מחליף את המדיניות הכללית (כל משתמש פעיל) בשלוש טבלאות הכספים
--     sync_finance_account_map / sync_finance_imports / sync_finance_lines
--     במדיניות שמאפשרת רק למי שיש לו גישה לעמדת הכספים — בדיוק כמו באפליקציה (js/permissions.js):
--       • אם ל-profiles.workspace_access יש רשימה — רק אם היא כוללת 'finance'
--       • אחרת לפי תפקיד: manager / admin
--       • admin תמיד מורשה (הגנה מנעילה עצמית)
--     + מוודא שההגנה מכתיבה ישנה (sync_reject_older_write) קיימת על שלוש הטבלאות.
-- למה: באוגוסט הטבלאות נוצרו עם המדיניות הכללית — כל עובד מחובר היה יכול לקרוא אותן דרך ה-API.
--      בגרסה הבאה האפליקציה מתחילה לסנכרן את נתוני הכספים לענן, אז סוגרים קודם.
-- לא משנה ולא מוחק שום שורה. הטבלאות ריקות היום (נבדק 13.12.2026).
--
-- לפני ההרצה: «שמור נקודה טובה» באפליקציה. בדיקה:
--   select email, role, status, workspace_access from public.profiles order by role, email;
--   (לוודא שאתה admin או manager ופעיל)
--
-- אחרי ההרצה — אימות (צריך להחזיר 3 שורות, policy = *_finance_users, ו-3 שורות טריגר):
--   select c.relname, pol.polname from pg_policy pol join pg_class c on c.oid = pol.polrelid
--   where c.relname like 'sync_finance_%' order by 1;
--   select c.relname, t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
--   where c.relname like 'sync_finance_%' and t.tgname = 'sync_reject_older_write';

BEGIN;

CREATE OR REPLACE FUNCTION public.is_finance_user()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.status = 'active'
      AND (
        p.role = 'admin'
        OR (
          CASE
            WHEN jsonb_typeof(p.workspace_access) = 'array' AND jsonb_array_length(p.workspace_access) > 0
              THEN p.workspace_access ? 'finance'
            ELSE p.role IN ('manager', 'admin')
          END
        )
      )
  );
$$;
REVOKE ALL ON FUNCTION public.is_finance_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_finance_user() TO authenticated;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sync_finance_account_map', 'sync_finance_imports', 'sync_finance_lines'] LOOP
    PERFORM public.create_kitchen_sync_table(t); -- לא עושה כלום אם קיימת
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_kitchen_all', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_finance_users', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated
         USING (kitchen_id = %L AND public.is_finance_user())
         WITH CHECK (kitchen_id = %L AND public.is_finance_user())',
      t || '_finance_users', t, 'yitzur', 'yitzur'
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', t);
    EXECUTE format('DROP TRIGGER IF EXISTS sync_reject_older_write ON public.%I', t);
    EXECUTE format(
      'CREATE TRIGGER sync_reject_older_write BEFORE UPDATE ON public.%I
         FOR EACH ROW EXECUTE FUNCTION public.sync_reject_older_write()', t
    );
  END LOOP;
END $$;

COMMIT;

NOTIFY pgrst, 'reload schema';
