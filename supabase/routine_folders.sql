-- Routine folders: a name that groups routines on the Routines page.
alter table public.workouts add column if not exists folder text;
select count(*) as routines, count(folder) as in_folders from public.workouts;
