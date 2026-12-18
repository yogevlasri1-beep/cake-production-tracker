-- הגנה על החשבון של יוגב (yogev.lasri1@gmail.com) — שלא ייחסם לעולם.
--
-- מה: טריגר על public.profiles שמונע:
--   • להוריד את יוגב מתפקיד מנהל (role חייב להישאר manager או admin)
--   • לשנות לו סטטוס ל-pending / rejected (חייב להישאר active)
--   • להגביל לו עמדות (workspace_access חייב להישאר NULL = הכל)
--   • למחוק את שורת הפרופיל שלו
-- למה: לקראת התחברות עם Google — כל אחד יוכל להירשם, ויוגב הוא המנהל הפעיל היחיד.
--       טעות אחת בעמדת «חשבונות» לא תנעל אותו בחוץ.
-- לא משנה אף שורה קיימת. רק מוסיף פונקציה וטריגר.
--
-- בדיקה לפני ואחרי (צריך להחזיר שורה אחת: manager | active | null):
--   select role, status, workspace_access from public.profiles
--   where lower(email) = 'yogev.lasri1@gmail.com';
--
-- בדיקה שההגנה עובדת (אמור להיכשל עם «לא ניתן לחסום את חשבון הבעלים»; לא משנה כלום):
--   begin;
--   update public.profiles set status = 'rejected'
--   where lower(email) = 'yogev.lasri1@gmail.com';
--   rollback;

begin;

create or replace function public.guard_owner_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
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
     or new.workspace_access is not null then
    raise exception 'לא ניתן לחסום את חשבון הבעלים (תפקיד / סטטוס / עמדות)';
  end if;

  return new;
end;
$$;

revoke all on function public.guard_owner_profile() from public;

drop trigger if exists guard_owner_profile on public.profiles;
create trigger guard_owner_profile
  before update or delete on public.profiles
  for each row
  execute function public.guard_owner_profile();

commit;
