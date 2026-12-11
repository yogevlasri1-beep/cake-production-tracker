-- =====================================================================
-- מעקב שגיאות מהאפליקציה (client_errors)
-- ---------------------------------------------------------------------
-- מה: טבלה חדשה ונפרדת. האפליקציה רושמת אליה שגיאות JavaScript שקרו
--     במכשיר (אייפון / מחשב), ומסך המנהל מציג אותן.
-- למה: לדעת שמשהו נשבר במטבח עוד לפני שמישהו מתלונן.
-- סיכון: אפסי לדאטה הקיימת. לא נוגע בשום טבלה קיימת, לא בסנכרון ולא בגיבויים.
-- הרשאות: רק משתמש מחובר ופעיל (is_active_kitchen_user) יכול לרשום ולקרוא.
--         אין עדכון ואין מחיקה מהאפליקציה. anon חסום לגמרי.
--
-- בדיקה לפני (אמור להחזיר null):
--   select to_regclass('public.client_errors');
-- בדיקה אחרי:
--   select to_regclass('public.client_errors');            -- client_errors
--   select polname, polcmd from pg_policy where polrelid = 'public.client_errors'::regclass;
--   select grantee, privilege_type from information_schema.role_table_grants
--     where table_name = 'client_errors' and grantee in ('anon','authenticated');
--     -- רק authenticated: INSERT, SELECT
-- =====================================================================

begin;

create table if not exists public.client_errors (
  id           bigint generated always as identity primary key,
  created_at   timestamptz not null default now(),
  user_id      uuid default auth.uid(),
  user_email   text check (char_length(user_email) <= 200),
  app_version  text check (char_length(app_version) <= 40),
  screen       text check (char_length(screen) <= 200),
  kind         text check (char_length(kind) <= 40),
  message      text not null check (char_length(message) <= 2000),
  stack        text check (char_length(stack) <= 8000),
  url          text check (char_length(url) <= 1000),
  user_agent   text check (char_length(user_agent) <= 500),
  device_id    text check (char_length(device_id) <= 100),
  occurred_at  timestamptz,
  repeat_count integer not null default 1 check (repeat_count between 1 and 10000)
);

create index if not exists client_errors_created_idx on public.client_errors (created_at desc);

alter table public.client_errors enable row level security;

create policy client_errors_insert_active on public.client_errors
  for insert to authenticated
  with check (public.is_active_kitchen_user() and user_id = auth.uid());

create policy client_errors_select_active on public.client_errors
  for select to authenticated
  using (public.is_active_kitchen_user());

revoke all on table public.client_errors from anon;
revoke all on table public.client_errors from authenticated;
grant select, insert on table public.client_errors to authenticated;

commit;
