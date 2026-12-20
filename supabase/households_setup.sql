-- One-off: the Cunningham household (Daniel + Mervi), Daniel as admin, existing rows moved in.
do $$
declare h uuid; dan uuid;
begin
  select id into dan from auth.users where lower(email) = 'danielscunningham@gmail.com';
  if dan is null then raise exception 'Daniel''s account not found'; end if;
  select household_id into h from public.household_members where user_id = dan;
  if h is null then
    insert into public.households (name) values ('Cunningham') returning id into h;
  end if;
  -- Everyone who has an account today (Daniel and Mervi) joins it.
  insert into public.household_members (household_id, user_id)
    select h, u.id from auth.users u on conflict do nothing;
  insert into public.app_admins (user_id) values (dan) on conflict do nothing;
  update public.clips     set household_id = h where not coalesce(is_stock,false) and household_id is null;
  update public.exercises set household_id = h where not coalesce(is_stock,false) and household_id is null;
  update public.workouts  set household_id = h where not coalesce(is_stock,false) and household_id is null;
end $$;

select u.email, hh.name as household, exists (select 1 from public.app_admins a where a.user_id = u.id) as admin
from auth.users u
left join public.household_members m on m.user_id = u.id
left join public.households hh on hh.id = m.household_id;
