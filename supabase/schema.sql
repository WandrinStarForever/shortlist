-- Shortlist schema: one shared library for everyone who is signed in.
-- Sign-ups get switched off once Daniel and Mervi have accounts.

create table if not exists public.categories (
  name text primary key,
  position int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.clips (
  id uuid primary key default gen_random_uuid(),
  created_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  url text not null,
  platform text not null default 'other',
  video_id text,
  title text,
  thumbnail_url text,
  category text not null default 'Workout' references public.categories(name) on update cascade,
  notes text
);

create table if not exists public.exercises (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  clip_id uuid not null references public.clips on delete cascade,
  name text not null,
  start_sec numeric,
  end_sec numeric,
  reps int,
  seconds int,
  each_side boolean not null default false,
  notes text
);

create table if not exists public.workouts (
  id uuid primary key default gen_random_uuid(),
  created_by uuid default auth.uid() references auth.users on delete set null,
  created_at timestamptz not null default now(),
  name text not null,
  notes text
);

create table if not exists public.workout_items (
  id uuid primary key default gen_random_uuid(),
  workout_id uuid not null references public.workouts on delete cascade,
  exercise_id uuid not null references public.exercises on delete cascade,
  position int not null default 0,
  sets int not null default 1,
  reps int,
  seconds int,
  rest_seconds int not null default 30
);

create table if not exists public.schedule (
  id uuid primary key default gen_random_uuid(),
  day_of_week int not null check (day_of_week between 0 and 6), -- 0 = Monday
  workout_id uuid not null references public.workouts on delete cascade,
  position int not null default 0
);

create index if not exists exercises_clip_idx on public.exercises(clip_id);
create index if not exists workout_items_workout_idx on public.workout_items(workout_id);
create index if not exists schedule_day_idx on public.schedule(day_of_week);

insert into public.categories (name, position) values
  ('Workout', 0), ('Recipes', 1), ('Other', 2)
on conflict (name) do nothing;

-- Row level security: signed-in household members share everything.
do $$
declare t text;
begin
  foreach t in array array['categories','clips','exercises','workouts','workout_items','schedule'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists household_all on public.%I', t);
    execute format('create policy household_all on public.%I for all to authenticated using (true) with check (true)', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('revoke all on public.%I from anon', t);
  end loop;
end $$;
