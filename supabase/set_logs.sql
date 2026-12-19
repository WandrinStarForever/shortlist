-- What you actually did, set by set. Private to each person.
create table if not exists public.set_logs (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  exercise_id uuid not null references public.exercises on delete cascade,
  workout_id uuid references public.workouts on delete set null,
  performed_at timestamptz not null default now(),
  set_number int not null default 1,
  weight numeric,
  unit text not null default 'lb' check (unit in ('lb', 'kg')),
  reps int,
  seconds int,
  notes text
);
create index if not exists set_logs_user_ex_idx on public.set_logs(user_id, exercise_id, performed_at desc);
create index if not exists set_logs_user_time_idx on public.set_logs(user_id, performed_at desc);

alter table public.set_logs enable row level security;
drop policy if exists own_logs on public.set_logs;
create policy own_logs on public.set_logs for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
grant select, insert, update, delete on public.set_logs to authenticated;
revoke all on public.set_logs from anon;
