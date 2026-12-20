-- Each person gets their own weekly plan. Videos, exercises and routines stay shared.
alter table public.schedule add column if not exists user_id uuid references auth.users on delete cascade;

-- Existing plan entries go to whoever created the routine.
update public.schedule s set user_id = w.created_by
from public.workouts w
where s.workout_id = w.id and s.user_id is null and w.created_by is not null;

-- Any entry with no known creator: give each person a copy.
insert into public.schedule (day_of_week, workout_id, position, user_id)
select s.day_of_week, s.workout_id, s.position, u.id
from public.schedule s cross join auth.users u
where s.user_id is null;
delete from public.schedule where user_id is null;

alter table public.schedule alter column user_id set default auth.uid();
alter table public.schedule alter column user_id set not null;
create index if not exists schedule_user_idx on public.schedule(user_id, day_of_week);

drop policy if exists household_all on public.schedule;
drop policy if exists own_plan on public.schedule;
create policy own_plan on public.schedule for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- Check: who has what planned.
select u.email, s.day_of_week as day_0_is_monday, w.name as routine
from public.schedule s
join public.workouts w on w.id = s.workout_id
join auth.users u on u.id = s.user_id
order by u.email, s.day_of_week, s.position;
