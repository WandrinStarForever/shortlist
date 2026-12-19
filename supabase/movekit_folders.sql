-- Match MoveKit's muscle groups: Shoulders, Chest, Biceps, Triceps, Core, Back,
-- Lower Back, Glutes, Quadriceps, Hamstrings, Calves. Full body, Cardio and
-- Stretching stay as extras (MoveKit has no muscle group for them).

-- "Lower body" becomes Quadriceps (keeps its id, so its videos follow)
update public.folders set name = 'Quadriceps' where category = 'Workout' and name = 'Lower body'
  and not exists (select 1 from public.folders where category = 'Workout' and name = 'Quadriceps');
insert into public.folders (category, name, position) values
  ('Workout','Lower Back',0), ('Workout','Glutes',0), ('Workout','Hamstrings',0), ('Workout','Calves',0)
on conflict (category, name) do nothing;
update public.folders f set position = o.pos
from (values ('Shoulders',0),('Chest',1),('Biceps',2),('Triceps',3),('Core',4),('Back',5),('Lower Back',6),
             ('Glutes',7),('Quadriceps',8),('Hamstrings',9),('Calves',10),('Full body',11),('Cardio',12),('Stretching',13)) as o(name,pos)
where f.category = 'Workout' and f.name = o.name;

-- Move exercises into their MoveKit muscle group
with moves(name, folder) as (values
  ('Glute Bridge','Glutes'), ('Hip Thrust','Glutes'), ('Banded Glute Kickback','Glutes'), ('Kettlebell Swing','Glutes'),
  ('Romanian Deadlift','Hamstrings'), ('Lying Leg Curl Machine','Hamstrings'), ('Hamstring - Band kickback','Hamstrings'),
  ('Standing Calf Raise','Calves'),
  ('Deadlift','Lower Back'), ('Good Morning','Lower Back'), ('Superman','Lower Back'),
  ('Banded side twist','Core'))
update public.exercises e set folder_id = f.id
from moves m join public.folders f on f.category = 'Workout' and f.name = m.folder
where e.name = m.name;

-- Videos follow: the hamstring reel, and the side-twist reel that had no folder
update public.clips c set folder_id = f.id from public.folders f
where f.category = 'Workout' and f.name = 'Hamstrings' and c.title = 'Hamstring - Band kickback';
update public.clips c set folder_id = f.id from public.folders f
where f.category = 'Workout' and f.name = 'Core' and c.title = 'Banded side twist' and c.folder_id is null;

-- Equipment, using MoveKit's list
alter table public.exercises add column if not exists equipment text;
update public.exercises set equipment = case
  when name ~* '(band|banded)' then 'Resistance band'
  when name ~* 'kettlebell' then 'Kettlebell'
  when name ~* '(dumbbell|goblet)' then 'Dumbbell'
  when name ~* '(barbell|ez-bar|deadlift|good morning|hip thrust|bench press|^overhead press$)' then 'Barbell'
  when name ~* '(cable|rope push|face pull)' then 'Cable Machine'
  when name ~* '(machine|leg press|lat pulldown|seated cable)' then 'Machine'
  when folder_id in (select id from public.folders where name = 'Cardio') then null
  else 'Bodyweight' end
where is_stock and equipment is null;
