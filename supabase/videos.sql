-- Private storage for video files you bring in yourself (screen recordings,
-- saved videos). Only signed-in household members can read or add them.
insert into storage.buckets (id, name, public, file_size_limit)
values ('videos', 'videos', false, 52428800)
on conflict (id) do nothing;

drop policy if exists videos_read on storage.objects;
create policy videos_read on storage.objects for select to authenticated using (bucket_id = 'videos');
drop policy if exists videos_insert on storage.objects;
create policy videos_insert on storage.objects for insert to authenticated with check (bucket_id = 'videos');
drop policy if exists videos_delete on storage.objects;
create policy videos_delete on storage.objects for delete to authenticated using (bucket_id = 'videos');

alter table public.clips add column if not exists storage_path text;
alter table public.clips alter column url drop not null;
