-- «צפייה בלבד» — למנכ״ל: רואה את הנתונים האמיתיים, לא יכול לשנות כלום.
--
-- מה:
--   1. עמודה חדשה profiles.read_only (ברירת מחדל false) — לכל המשתמשים הקיימים לא משתנה כלום.
--   2. פונקציה is_kitchen_writer(): משתמש פעיל שאינו read_only.
--   3. בכל טבלת sync_* (חוץ מ-sync_audit_log) ובטבלת app_backups — 3 מדיניות RESTRICTIVE
--      (insert / update / delete) שדורשות is_kitchen_writer(). מדיניות restrictive מצטרפת ב-AND
--      למדיניות הקיימות: קריאה — כמו היום; כתיבה — רק למי שאינו «צפייה בלבד».
--   4. חשבון הבעלים לא יכול להפוך ל«צפייה בלבד» (guard_owner_profile).
--   לא משנה אף שורת דאטה. client_errors / audit_log לא נוגעים (צופה עדיין יכול לדווח תקלה).
--
-- בדיקה אחרי:
--   select count(*) from pg_policies where policyname like '%\_writers\_only\_%';   -- 258 (86 טבלאות × 3)
--   select id, role, read_only from profiles;

begin;

alter table public.profiles add column if not exists read_only boolean not null default false;

create or replace function public.is_kitchen_writer()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and status = 'active' and read_only = false
  );
$$;
revoke execute on function public.is_kitchen_writer() from public, anon;
grant execute on function public.is_kitchen_writer() to authenticated;

create or replace function public.guard_owner_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  owner_email constant text := 'yogev.lasri1@gmail.com';
  target_id uuid := coalesce(old.id, new.id);
  is_owner boolean;
begin
  select exists (
    select 1 from auth.users u
    where u.id = target_id
      and lower(coalesce(u.email, '')) = owner_email
  ) or lower(coalesce(old.email, '')) = owner_email
  into is_owner;

  if not is_owner then
    if tg_op = 'DELETE' then
      return old;
    end if;
    return new;
  end if;

  if tg_op = 'DELETE' then
    raise exception 'לא ניתן לחסום את חשבון הבעלים (מחיקת פרופיל)';
  end if;

  if new.status is distinct from 'active'
     or new.role not in ('manager', 'admin')
     or new.workspace_access is not null
     or new.read_only then
    raise exception 'לא ניתן לחסום את חשבון הבעלים (תפקיד / סטטוס / עמדות / צפייה בלבד)';
  end if;

  return new;
end;
$function$;
revoke execute on function public.guard_owner_profile() from public, anon, authenticated;

do $$
declare
  t text;
begin
  for t in
    select tablename from pg_tables
    where schemaname = 'public'
      and (tablename like 'sync\_%' or tablename = 'app_backups')
      and tablename <> 'sync_audit_log'
  loop
    if not exists (select 1 from pg_policies where schemaname = 'public' and tablename = t and policyname = t || '_writers_only_ins') then
      execute format('create policy %I on public.%I as restrictive for insert to authenticated with check (public.is_kitchen_writer())', t || '_writers_only_ins', t);
      execute format('create policy %I on public.%I as restrictive for update to authenticated using (public.is_kitchen_writer()) with check (public.is_kitchen_writer())', t || '_writers_only_upd', t);
      execute format('create policy %I on public.%I as restrictive for delete to authenticated using (public.is_kitchen_writer())', t || '_writers_only_del', t);
    end if;
  end loop;
end $$;

commit;
