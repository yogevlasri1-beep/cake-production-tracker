-- סריקות חשבוניות לענן: שתי טבלאות סנכרון חדשות.
--
-- מה: יוצר sync_invoice_scans (סריקה = חשבונית) ו-sync_invoice_scan_lines (שורות החשבונית),
--     באותו מבנה של כל טבלאות sync_* (create_kitchen_sync_table), עם:
--       • מדיניות: רק משתמש מחובר ופעיל (is_active_kitchen_user) — כמו חומרי הגלם והספקים
--       • בלי שום גישה ל-anon
--       • ההגנה מכתיבה ישנה (sync_reject_older_write)
-- למה: היום הסריקות נשמרות רק במכשיר שסרק. כדי לראות ולתקן סריקות ישנות מכל מכשיר
--      (ושלא ילכו לאיבוד אם המכשיר מתאפס) — מעלים אותן לענן.
-- לא משנה ולא מוחק שום שורה קיימת. רק יוצר טבלאות חדשות וריקות.
--
-- חובה לפני פרסום הגרסה שמסנכרנת סריקות: משיכה מטבלה חסרה מפילה את כל הסנכרון.
--
-- לפני ההרצה: «שמור נקודה טובה» באפליקציה.
--
-- אחרי ההרצה — אימות (צריך להחזיר 2 שורות policy = *_kitchen_all ו-2 שורות טריגר):
--   select c.relname, pol.polname from pg_policy pol join pg_class c on c.oid = pol.polrelid
--   where c.relname like 'sync_invoice_scan%' order by 1;
--   select c.relname, t.tgname from pg_trigger t join pg_class c on c.oid = t.tgrelid
--   where c.relname like 'sync_invoice_scan%' and t.tgname = 'sync_reject_older_write';

BEGIN;

DO $$
DECLARE
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sync_invoice_scans', 'sync_invoice_scan_lines'] LOOP
    PERFORM public.create_kitchen_sync_table(t); -- לא עושה כלום אם קיימת
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS %I ON public.%I', t || '_kitchen_all', t);
    EXECUTE format(
      'CREATE POLICY %I ON public.%I FOR ALL TO authenticated
         USING (kitchen_id = %L AND public.is_active_kitchen_user())
         WITH CHECK (kitchen_id = %L AND public.is_active_kitchen_user())',
      t || '_kitchen_all', t, 'yitzur', 'yitzur'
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
