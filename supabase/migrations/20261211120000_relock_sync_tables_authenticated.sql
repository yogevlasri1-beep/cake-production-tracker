-- סגירה מחדש של טבלאות הסנכרון: רק משתמש מחובר ופעיל (profiles.status = 'active').
--
-- למה: ב-27.10.2026 הוחלה ישירות על המסד המיגרציה restore_anon_sync_access (לא נמצאת ב-main),
-- שנתנה ל-anon (כל אחד באינטרנט עם המפתח הציבורי שבקוד) SELECT/INSERT/UPDATE/DELETE על כל
-- טבלאות sync_*. נבדק ב-11.12.2026: קריאה אנונימית של sync_products / sync_recipes /
-- sync_raw_materials / sync_production_entries מחזירה שורות.
-- הגרסה הנוכחית של האפליקציה (571) דורשת התחברות ושולחת את ה-JWT של המשתמש בסנכרון,
-- כך שמשתמשים פעילים ממשיכים לסנכרן כרגיל.
--
-- לפני ההרצה:
--   1. «שמור נקודה טובה» באפליקציה + גיבוי (Actions → Weekly DB backup → Run workflow).
--   2. לבדוק שכל מי שעובד במטבח מופיע כפעיל:
--        select email, role, status from public.profiles order by status, email;
--   3. לוודא שהמכשירים במטבח מחוברים עם משתמש (לא רק פתוחים).
--
-- אחרי ההרצה — אימות (חייב להחזיר אפס שורות):
--   select c.relname, pol.polname, pol.polroles::regrole[]
--   from pg_policy pol join pg_class c on c.oid = pol.polrelid
--   where c.relname like 'sync_%' and 'anon'::regrole = any(pol.polroles);
--   select table_name, privilege_type from information_schema.role_table_grants
--   where grantee = 'anon' and table_schema = 'public' and table_name like 'sync_%';
--
-- ביטול (רק אם הסנכרון נשבר ואין ברירה): להריץ שוב את restore_anon_sync_access — פותח מחדש את הפרצה.

BEGIN;

-- הגנה: אם אין אף משתמש פעיל, כולם יינעלו בחוץ — עוצרים בלי לשנות כלום.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE status = 'active') THEN
    RAISE EXCEPTION 'אין משתמש פעיל ב-profiles — המיגרציה בוטלה כדי לא לנעול את כולם';
  END IF;
END $$;

-- helper: נשאר כמו ב-20260806140000 (משתמש פעיל)
CREATE OR REPLACE FUNCTION public.is_active_kitchen_user()
RETURNS boolean
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
STABLE
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND status = 'active'
  );
$$;
REVOKE ALL ON FUNCTION public.is_active_kitchen_user() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.is_active_kitchen_user() TO authenticated;

-- טבלאות עתידיות שנוצרות דרך ה-helper יקבלו את המדיניות הנעולה (ולא את גרסת anon)
CREATE OR REPLACE FUNCTION public.create_kitchen_sync_table(table_name text)
RETURNS void
LANGUAGE plpgsql
AS $$
BEGIN
  EXECUTE format('
    CREATE TABLE IF NOT EXISTS public.%I (
      id uuid PRIMARY KEY,
      kitchen_id text NOT NULL DEFAULT %L,
      payload jsonb NOT NULL DEFAULT %L::jsonb,
      updated_at timestamptz NOT NULL DEFAULT now(),
      deleted_at timestamptz,
      device_id text
    )', table_name, 'yitzur', '{}');

  EXECUTE format(
    'CREATE INDEX IF NOT EXISTS %I ON public.%I (kitchen_id, updated_at DESC)',
    table_name || '_kitchen_updated_idx',
    table_name
  );
  EXECUTE format(
    'CREATE INDEX IF NOT EXISTS %I ON public.%I (kitchen_id) WHERE deleted_at IS NULL',
    table_name || '_kitchen_live_idx',
    table_name
  );

  EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', table_name);
  EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', table_name || '_kitchen_all', table_name);
  EXECUTE format(
    'CREATE POLICY %I ON public.%I FOR ALL TO authenticated
       USING (kitchen_id = %L AND public.is_active_kitchen_user())
       WITH CHECK (kitchen_id = %L AND public.is_active_kitchen_user())',
    table_name || '_kitchen_all',
    table_name,
    'yitzur',
    'yitzur'
  );
  EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', table_name);
  EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', table_name);

  BEGIN
    EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', table_name);
  EXCEPTION
    WHEN duplicate_object THEN NULL;
    WHEN undefined_object THEN NULL;
  END;
END;
$$;

-- כל טבלאות sync_* הקיימות (חוץ מ-sync_kitchen_meta ו-sync_audit_log, שמטופלות בנפרד)
DO $$
DECLARE
  r record;
BEGIN
  FOR r IN
    SELECT c.relname AS tablename
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public'
      AND c.relkind = 'r'
      AND c.relname LIKE 'sync_%'
      AND c.relname NOT IN ('sync_audit_log', 'sync_kitchen_meta')
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', r.tablename);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', r.tablename || '_kitchen_all', r.tablename);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated
         USING (kitchen_id = %L AND public.is_active_kitchen_user())
         WITH CHECK (kitchen_id = %L AND public.is_active_kitchen_user())',
      r.tablename || '_kitchen_all',
      r.tablename,
      'yitzur',
      'yitzur'
    );
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', r.tablename);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON public.%I TO authenticated', r.tablename);
  END LOOP;
END $$;

-- sync_kitchen_meta
DROP POLICY IF EXISTS sync_kitchen_meta_all ON public.sync_kitchen_meta;
DROP POLICY IF EXISTS sync_kitchen_meta_kitchen_all ON public.sync_kitchen_meta;
CREATE POLICY sync_kitchen_meta_all ON public.sync_kitchen_meta
  FOR ALL TO authenticated
  USING (kitchen_id = 'yitzur' AND public.is_active_kitchen_user())
  WITH CHECK (kitchen_id = 'yitzur' AND public.is_active_kitchen_user());
REVOKE ALL ON TABLE public.sync_kitchen_meta FROM anon;
GRANT SELECT, INSERT, UPDATE ON public.sync_kitchen_meta TO authenticated;

COMMIT;
