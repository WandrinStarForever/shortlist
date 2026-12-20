-- Built-in exercise animations (MoveKit) are stored as clips so they can play,
-- but they belong to the exercise list, not to each person's Videos library.
alter table public.clips add column if not exists is_stock boolean not null default false;

-- Mark the video files already attached to built-in exercises.
update public.clips c set is_stock = true
where c.storage_path is not null
  and exists (select 1 from public.exercises e where e.clip_id = c.id and e.is_stock);

select c.title, c.is_stock from public.clips c where c.is_stock;
