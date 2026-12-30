-- Let each person set their own display name, and rename their household, from Settings.
-- Runs with owner rights but only ever touches the caller's own row / own household.
create or replace function public.set_my_display_name(new_name text) returns void
language sql security definer set search_path = public as $$
  update public.household_members set display_name = nullif(left(trim(new_name), 40), '') where user_id = auth.uid();
$$;

create or replace function public.set_my_household_name(new_name text) returns void
language plpgsql security definer set search_path = public as $$
begin
  if coalesce(trim(new_name), '') = '' then raise exception 'The name can''t be empty'; end if;
  update public.households set name = left(trim(new_name), 40) where id = public.my_household();
end $$;

revoke all on function public.set_my_display_name(text) from public, anon;
revoke all on function public.set_my_household_name(text) from public, anon;
grant execute on function public.set_my_display_name(text) to authenticated;
grant execute on function public.set_my_household_name(text) to authenticated;

-- Check: names and households now.
select u.email, m.display_name, h.name as household
from auth.users u left join public.household_members m on m.user_id = u.id left join public.households h on h.id = m.household_id
order by u.created_at;
