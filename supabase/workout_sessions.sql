-- Finished workouts: saved when someone reaches the end of a routine (even if they skipped steps),
-- so Home and Plan can mark the day's routine done. Each person sees only their own.
create table if not exists public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  workout_id uuid references public.workouts on delete set null,
  started_at timestamptz,
  ended_at timestamptz not null default now(),
  sets int not null default 0
);
alter table public.workout_sessions enable row level security;
drop policy if exists workout_sessions_own on public.workout_sessions;
create policy workout_sessions_own on public.workout_sessions for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, delete on public.workout_sessions to authenticated;
select count(*) as finished_workouts from public.workout_sessions;
