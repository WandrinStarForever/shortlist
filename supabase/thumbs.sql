-- Public bucket for video thumbnails (Facebook/Instagram image links expire).
insert into storage.buckets (id, name, public)
values ('thumbs', 'thumbs', true)
on conflict (id) do nothing;

drop policy if exists thumbs_insert on storage.objects;
create policy thumbs_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'thumbs');
