-- Folders inside a category (e.g. Workout > Core, Legs, Stretching).
create table if not exists public.folders (
  id uuid primary key default gen_random_uuid(),
  category text not null references public.categories(name) on update cascade on delete cascade,
  name text not null,
  position int not null default 0,
  created_at timestamptz not null default now(),
  unique (category, name)
);

alter table public.clips add column if not exists folder_id uuid references public.folders on delete set null;
create index if not exists clips_folder_idx on public.clips(folder_id);

alter table public.folders enable row level security;
drop policy if exists household_all on public.folders;
create policy household_all on public.folders for all to authenticated using (true) with check (true);
grant select, insert, update, delete on public.folders to authenticated;
revoke all on public.folders from anon;

insert into public.folders (category, name, position) values
  ('Workout', 'Core', 0), ('Workout', 'Upper body', 1), ('Workout', 'Lower body', 2),
  ('Workout', 'Full body', 3), ('Workout', 'Stretching', 4)
on conflict (category, name) do nothing;
