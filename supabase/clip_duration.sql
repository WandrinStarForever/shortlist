-- A video's length in seconds, filled in when a file is saved or a YouTube video is first played.
alter table public.clips add column if not exists duration_sec numeric;
