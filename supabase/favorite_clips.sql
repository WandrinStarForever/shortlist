-- Favorite videos: each person's own list.
create table if not exists public.favorite_clips (
  user_id uuid not null default auth.uid() references auth.users on delete cascade,
  clip_id uuid not null references public.clips on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, clip_id)
);
alter table public.favorite_clips enable row level security;
drop policy if exists favorite_clips_own on public.favorite_clips;
create policy favorite_clips_own on public.favorite_clips for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
select count(*) as favorite_videos from public.favorite_clips;
grant select, insert, delete on public.favorite_clips to authenticated;
