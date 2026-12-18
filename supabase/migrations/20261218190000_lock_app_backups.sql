-- סגירת הגישה לגיבויים בענן (app_backups) — רק משתמש פעיל.
--
-- מה:
--   1. מוחק את המדיניות app_backups_anon_all (נוצרה ידנית, לא מופיעה באף מיגרציה).
--      היא נתנה לכל משתמש מחובר — גם «ממתין לאישור», «נדחה» או מי שנרשם עכשיו עם Google —
--      לקרוא, לשנות ולמחוק את כל הגיבויים. נשארת רק app_backups_active_users (status='active').
--   2. מסיר הרשאות מיותרות של anon על public.profiles (RLS כבר חוסם; זה סוגר גם את השכבה השנייה).
--   3. מסיר מ-anon (ומ-PUBLIC) הרשאת הרצה ל-8 פונקציות SECURITY DEFINER. משתמש מחובר ממשיך להריץ
--      את מה שהאפליקציה צריכה. פונקציות טריגר לא צריכות הרשאת הרצה כדי לפעול.
-- למה: לפני פרסום הכניסה עם Google לכולם — כל אחד יוכל להיות «מחובר».
-- לא משנה ולא מוחק אף שורת דאטה. רק הרשאות.
--
-- בדיקה לפני (צריך להופיע app_backups_anon_all) ואחרי (צריכה להישאר רק app_backups_active_users):
--   select policyname, roles::text, cmd from pg_policies
--   where schemaname = 'public' and tablename = 'app_backups';
--
-- בדיקה שאחרי: anon בלי הרשאות על profiles (צריך להחזיר 0):
--   select count(*) from information_schema.role_table_grants
--   where table_schema = 'public' and table_name = 'profiles' and grantee = 'anon';

begin;

-- 1. גיבויים: רק משתמש פעיל
drop policy if exists app_backups_anon_all on public.app_backups;
revoke all on table public.app_backups from anon;

-- 2. profiles: בלי anon
revoke all on table public.profiles from anon;

-- 3. פונקציות SECURITY DEFINER: בלי anon / PUBLIC
revoke execute on function public.approve_account_user(uuid, text, jsonb) from public, anon;
revoke execute on function public.confirm_account_email(uuid) from public, anon;
revoke execute on function public.is_account_manager() from public, anon;
revoke execute on function public.is_active_kitchen_user() from public, anon;
revoke execute on function public.is_finance_user() from public, anon;
revoke execute on function public.is_kitchen_manager() from public, anon;
revoke execute on function public.guard_owner_profile() from public, anon, authenticated;
revoke execute on function public.handle_new_user_profile() from public, anon, authenticated;

grant execute on function public.approve_account_user(uuid, text, jsonb) to authenticated;
grant execute on function public.confirm_account_email(uuid) to authenticated;
grant execute on function public.is_account_manager() to authenticated;
grant execute on function public.is_active_kitchen_user() to authenticated;
grant execute on function public.is_finance_user() to authenticated;
grant execute on function public.is_kitchen_manager() to authenticated;

commit;
