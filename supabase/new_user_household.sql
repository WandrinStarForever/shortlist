-- Every new account gets its own household straight away (until someone adds them to another).
create or replace function public.give_new_user_a_household() returns trigger
language plpgsql security definer set search_path = public as $$
declare h uuid;
begin
  if exists (select 1 from public.household_members where user_id = new.id) then return new; end if;
  insert into public.households (name) values (split_part(coalesce(new.email, 'New'), '@', 1)) returning id into h;
  insert into public.household_members (household_id, user_id) values (h, new.id);
  return new;
end $$;

drop trigger if exists new_user_household on auth.users;
create trigger new_user_household after insert on auth.users
  for each row execute function public.give_new_user_a_household();

-- Accounts that already exist without a household (the test account) get one now.
do $$
declare u record; h uuid;
begin
  for u in select id, email from auth.users au
           where not exists (select 1 from public.household_members m where m.user_id = au.id) loop
    insert into public.households (name) values (case when lower(u.email) = 'danielscunningham@outlook.com' then 'Snipset Test' else split_part(u.email, '@', 1) end) returning id into h;
    insert into public.household_members (household_id, user_id, display_name)
      values (h, u.id, case when lower(u.email) = 'danielscunningham@outlook.com' then 'Tester' else null end);
  end loop;
end $$;

select u.email, hh.name as household, m.display_name,
  (select count(*) from public.clips where household_id is null and not coalesce(is_stock,false)) as orphan_clips,
  (select count(*) from public.exercises where household_id is null and not coalesce(is_stock,false)) as orphan_exercises,
  (select count(*) from public.workouts where household_id is null and not coalesce(is_stock,false)) as orphan_routines
from auth.users u left join public.household_members m on m.user_id = u.id left join public.households hh on hh.id = m.household_id
order by u.created_at;
