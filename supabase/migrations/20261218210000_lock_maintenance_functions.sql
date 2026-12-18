-- נעילת 3 פונקציות תחזוקה במסד: רק מ-SQL Editor, לא מהאפליקציה.
--
-- מה:
--   create_kitchen_sync_table, sync_soft_dedupe_by_name, sync_remap_payload_fk
--   1. search_path קבוע ל-public (אזהרת אבטחה של Supabase).
--   2. מסיר הרשאת הרצה מ-anon / authenticated / PUBLIC.
-- למה: אלה כלי תחזוקה שרצים רק במיגרציות (כבעלים, ב-SQL Editor). האפליקציה לא קוראת להם.
--   היום כל משתמש פעיל יכול היה להריץ sync_soft_dedupe_by_name (מחיקה רכה בבת אחת לפי שם)
--   או sync_remap_payload_fk (שכתוב שדות בכל הטבלה) — עכשיו כשעובדים מצטרפים, סוגרים.
-- לא משנה ולא מוחק אף שורת דאטה. רק הרשאות והגדרה.
--
-- בדיקה אחרי (בעמודה acl לא אמורים להופיע anon / authenticated / «=X»;
--            בעמודה cfg אמור להופיע search_path=public):
--   select proname, proconfig::text as cfg, proacl::text as acl from pg_proc
--   where proname in ('create_kitchen_sync_table', 'sync_soft_dedupe_by_name', 'sync_remap_payload_fk');

begin;

alter function public.create_kitchen_sync_table(text) set search_path = public;
alter function public.sync_soft_dedupe_by_name(text) set search_path = public;
alter function public.sync_remap_payload_fk(text, text, uuid, uuid) set search_path = public;

revoke execute on function public.create_kitchen_sync_table(text) from public, anon, authenticated;
revoke execute on function public.sync_soft_dedupe_by_name(text) from public, anon, authenticated;
revoke execute on function public.sync_remap_payload_fk(text, text, uuid, uuid) from public, anon, authenticated;

commit;
