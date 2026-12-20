-- Who made each routine, so a household can see "by Mervi" / "by you".
alter table public.household_members add column if not exists display_name text;
alter table public.workouts add column if not exists created_by uuid default auth.uid()
  references auth.users on delete set null;

update public.household_members m set display_name = 'Daniel'
  from auth.users u where u.id = m.user_id and lower(u.email) = 'danielscunningham@gmail.com' and m.display_name is null;
update public.household_members m set display_name = 'Mervi'
  from auth.users u where u.id = m.user_id and lower(u.email) = 'mervicunningham@gmail.com' and m.display_name is null;

-- Existing routines: Mervi made "Mervi Core test" and "Sunday afternoon"; Daniel the rest.
update public.workouts w set created_by = u.id from auth.users u
  where w.created_by is null and lower(u.email) = 'mervicunningham@gmail.com'
    and w.name in ('Mervi Core test', 'Sunday afternoon');
update public.workouts w set created_by = u.id from auth.users u
  where w.created_by is null and lower(u.email) = 'danielscunningham@gmail.com';

select w.name, w.is_stock, m.display_name as made_by
from public.workouts w left join public.household_members m on m.user_id = w.created_by
order by w.created_at;
