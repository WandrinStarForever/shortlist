-- Plain names for four built-in stretches (from the MoveKit data's own alternative names,
-- checked against the animations), and a separate folder for movement tests.
update public.exercises set name = 'Cobra Stretch'                       where is_stock and name = 'Abdominals Stretch Variation One';
update public.exercises set name = 'Standing Overhead Abdominal Stretch' where is_stock and name = 'Abdominals Stretch Variation Two';
update public.exercises set name = 'Standing Oblique Stretch'            where is_stock and name = 'Abdominals Stretch Variation Three';
update public.exercises set name = 'Stability Ball Ab Stretch'           where is_stock and name = 'Abdominals Stretch Variation Four';
update public.clips set title = 'Cobra Stretch'                       where is_stock and title = 'Abdominals Stretch Variation One';
update public.clips set title = 'Standing Overhead Abdominal Stretch' where is_stock and title = 'Abdominals Stretch Variation Two';
update public.clips set title = 'Standing Oblique Stretch'            where is_stock and title = 'Abdominals Stretch Variation Three';
update public.clips set title = 'Stability Ball Ab Stretch'           where is_stock and title = 'Abdominals Stretch Variation Four';

insert into public.folders (category, name, position) values ('Workout', 'Movement tests', 99)
on conflict (category, name) do nothing;
update public.exercises set folder_id = (select id from public.folders where category = 'Workout' and name = 'Movement tests')
where is_stock and name in ('Rotator Cuff Endurance Test (internal rotation, resistance band)', 'Knee-to-Wall Test (weight-bearing ankle dorsiflexion lunge)',
  'Plyometric Push-Up Test (hands off the floor)', 'Hip Extension Test (Thomas Test)', 'Timed Side Hop Test');

select (select count(*) from public.exercises where name like 'Abdominals Stretch Variation%') as old_names_left,
       (select count(*) from public.exercises e join public.folders f on f.id = e.folder_id where f.name = 'Movement tests') as in_movement_tests;
