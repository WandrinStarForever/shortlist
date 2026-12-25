-- Video files: each household's uploads live in a folder named after the household,
-- and only that household (or anyone, for Snipset examples) can open them.
-- Before this, any signed-in account could list, open and delete every video file.

-- Read: built-in animations, your household's folder, or any file used by a video you can see
-- (covers older uploads saved before folders, and Snipset example videos).
drop policy if exists videos_read on storage.objects;
create policy videos_read on storage.objects for select to authenticated using (
  bucket_id = 'videos' and (
    name like 'movekit/%'
    or (storage.foldername(name))[1] = public.my_household()::text
    or exists (select 1 from public.clips c where c.storage_path = storage.objects.name
               and (coalesce(c.is_stock, false) or c.household_id = public.my_household()))
  ));

-- Upload: into your household's folder (the admin can upload anywhere).
drop policy if exists videos_insert on storage.objects;
create policy videos_insert on storage.objects for insert to authenticated with check (
  bucket_id = 'videos' and (
    (storage.foldername(name))[1] = public.my_household()::text
    or public.is_admin()
  ));

-- Delete: files in your household's folder, older loose files no video uses any more, or anything for the admin.
drop policy if exists videos_delete on storage.objects;
create policy videos_delete on storage.objects for delete to authenticated using (
  bucket_id = 'videos' and (
    (storage.foldername(name))[1] = public.my_household()::text
    or public.is_admin()
    or (name not like '%/%' and not exists (select 1 from public.clips c where c.storage_path = storage.objects.name))
  ));

select policyname, cmd from pg_policies where schemaname = 'storage' and tablename = 'objects' order by policyname;
