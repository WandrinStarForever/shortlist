-- Households and a built-in (admin) library.
-- Built-in rows (is_stock = true, household_id null): everyone can view, only admins change them.
-- Household rows: members of that household view and change them.
-- Weekly plans (schedule) and set logs stay private to each person.

create table if not exists public.households (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  created_at timestamptz not null default now()
);
create table if not exists public.household_members (
  household_id uuid not null references public.households on delete cascade,
  user_id uuid not null references auth.users on delete cascade,
  primary key (household_id, user_id)
);
create unique index if not exists household_members_one_per_user on public.household_members(user_id);
create table if not exists public.app_admins (
  user_id uuid primary key references auth.users on delete cascade
);

create or replace function public.my_household() returns uuid
language sql stable security definer set search_path = public as $$
  select household_id from public.household_members where user_id = auth.uid() limit 1
$$;
create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.app_admins where user_id = auth.uid())
$$;
grant execute on function public.my_household() to authenticated;
grant execute on function public.is_admin() to authenticated;

alter table public.households enable row level security;
alter table public.household_members enable row level security;
alter table public.app_admins enable row level security;
drop policy if exists own_household on public.households;
create policy own_household on public.households for select to authenticated using (id = public.my_household());
drop policy if exists own_membership on public.household_members;
create policy own_membership on public.household_members for select to authenticated using (household_id = public.my_household());
drop policy if exists self_admin on public.app_admins;
create policy self_admin on public.app_admins for select to authenticated using (user_id = auth.uid());
grant select on public.households, public.household_members, public.app_admins to authenticated;

-- Ownership columns.
alter table public.workouts add column if not exists is_stock boolean not null default false;
alter table public.clips     add column if not exists household_id uuid references public.households on delete cascade;
alter table public.exercises add column if not exists household_id uuid references public.households on delete cascade;
alter table public.workouts  add column if not exists household_id uuid references public.households on delete cascade;
alter table public.clips     alter column household_id set default public.my_household();
alter table public.exercises alter column household_id set default public.my_household();
alter table public.workouts  alter column household_id set default public.my_household();

-- A household's own video for a built-in exercise (built-in rows stay untouched).
create table if not exists public.exercise_clips (
  household_id uuid not null default public.my_household() references public.households on delete cascade,
  exercise_id uuid not null references public.exercises on delete cascade,
  clip_id uuid not null references public.clips on delete cascade,
  start_sec numeric,
  primary key (household_id, exercise_id)
);
alter table public.exercise_clips enable row level security;
drop policy if exists household_rows on public.exercise_clips;
create policy household_rows on public.exercise_clips for all to authenticated
  using (household_id = public.my_household()) with check (household_id = public.my_household());
grant select, insert, update, delete on public.exercise_clips to authenticated;

-- Policies: view built-in or own household; change own household (admins can change built-in).
do $$
declare t text;
begin
  foreach t in array array['clips','exercises','workouts'] loop
    execute format('drop policy if exists household_all on public.%I', t);
    execute format('drop policy if exists view_rows on public.%I', t);
    execute format('drop policy if exists change_rows on public.%I', t);
    execute format($p$create policy view_rows on public.%I for select to authenticated
      using (coalesce(is_stock,false) or household_id = public.my_household())$p$, t);
    execute format($p$create policy change_rows on public.%I for all to authenticated
      using ((not coalesce(is_stock,false) and household_id = public.my_household()) or (coalesce(is_stock,false) and public.is_admin()))
      with check ((not coalesce(is_stock,false) and household_id = public.my_household()) or (coalesce(is_stock,false) and public.is_admin()))$p$, t);
  end loop;
end $$;

drop policy if exists household_all on public.workout_items;
drop policy if exists view_rows on public.workout_items;
drop policy if exists change_rows on public.workout_items;
create policy view_rows on public.workout_items for select to authenticated using (
  exists (select 1 from public.workouts w where w.id = workout_id and (coalesce(w.is_stock,false) or w.household_id = public.my_household())));
create policy change_rows on public.workout_items for all to authenticated
  using (exists (select 1 from public.workouts w where w.id = workout_id and
    ((not coalesce(w.is_stock,false) and w.household_id = public.my_household()) or (coalesce(w.is_stock,false) and public.is_admin()))))
  with check (exists (select 1 from public.workouts w where w.id = workout_id and
    ((not coalesce(w.is_stock,false) and w.household_id = public.my_household()) or (coalesce(w.is_stock,false) and public.is_admin()))));
