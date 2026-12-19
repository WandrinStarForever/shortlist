-- Exercises no longer need a video. They sit in a folder (muscle group)
-- and can get a video attached later. A starter list is seeded below.

alter table public.exercises alter column clip_id drop not null;
alter table public.exercises drop constraint if exists exercises_clip_id_fkey;
alter table public.exercises
  add constraint exercises_clip_id_fkey foreign key (clip_id) references public.clips(id) on delete set null;
alter table public.exercises add column if not exists folder_id uuid references public.folders on delete set null;
alter table public.exercises add column if not exists is_stock boolean not null default false;
create index if not exists exercises_folder_idx on public.exercises(folder_id);

-- Muscle-group folders for Workout. "Upper body" was empty and is split up.
update public.folders set name = 'Chest' where category = 'Workout' and name = 'Upper body'
  and not exists (select 1 from public.folders where category = 'Workout' and name = 'Chest');
insert into public.folders (category, name, position) values
  ('Workout', 'Back', 0), ('Workout', 'Shoulders', 0), ('Workout', 'Biceps', 0),
  ('Workout', 'Triceps', 0), ('Workout', 'Cardio', 0)
on conflict (category, name) do nothing;
update public.folders f set position = o.pos
from (values ('Core',0),('Chest',1),('Back',2),('Shoulders',3),('Biceps',4),('Triceps',5),
             ('Lower body',6),('Full body',7),('Cardio',8),('Stretching',9)) as o(name, pos)
where f.category = 'Workout' and f.name = o.name;

-- Starter exercises (name, folder, reps, seconds, each side)
insert into public.exercises (name, folder_id, reps, seconds, each_side, is_stock)
select s.name, f.id, s.reps, s.secs, s.side, true
from (values
  ('Crunch','Core',15,null,false), ('Bicycle Crunch','Core',20,null,false), ('Dead Bug','Core',10,null,true),
  ('Bird Dog','Core',10,null,true), ('Plank','Core',null,30,false), ('Side Plank','Core',null,30,true),
  ('Hanging Knee Raise','Core',12,null,false), ('Hanging Leg Raise','Core',10,null,false),
  ('Cable Crunch','Core',15,null,false), ('Ab-Wheel Rollout','Core',10,null,false),
  ('Banded Side Twist','Core',15,null,true), ('Dragon Flag','Core',6,null,false),

  ('Push Up','Chest',12,null,false), ('Flat Barbell Bench Press','Chest',8,null,false),
  ('Flat Dumbbell Bench Press','Chest',10,null,false), ('Incline Dumbbell Bench Press','Chest',10,null,false),
  ('Flat Dumbbell Fly','Chest',12,null,false), ('Cable Crossover','Chest',12,null,false),
  ('Seated Machine Fly','Chest',12,null,false), ('Banded Chest Press','Chest',15,null,false),

  ('Pull Up','Back',8,null,false), ('Chin Up','Back',8,null,false), ('Lat Pulldown','Back',10,null,false),
  ('Seated Cable Row','Back',12,null,false), ('Dumbbell Row','Back',10,null,true),
  ('Barbell Row','Back',8,null,false), ('Deadlift','Back',5,null,false),
  ('Good Morning','Back',10,null,false), ('Band Pull-Apart','Back',15,null,false),
  ('Superman','Back',12,null,false),

  ('Overhead Press','Shoulders',8,null,false), ('Seated Dumbbell Press','Shoulders',10,null,false),
  ('Arnold Dumbbell Press','Shoulders',10,null,false), ('Lateral Dumbbell Raise','Shoulders',12,null,false),
  ('Front Dumbbell Raise','Shoulders',12,null,false), ('Rear Delt Dumbbell Raise','Shoulders',12,null,false),
  ('Cable Face Pull','Shoulders',15,null,false), ('Banded Lateral Raise','Shoulders',15,null,false),

  ('Dumbbell Curl','Biceps',10,null,false), ('Dumbbell Hammer Curl','Biceps',10,null,false),
  ('Barbell Curl','Biceps',10,null,false), ('EZ-Bar Curl','Biceps',10,null,false),
  ('Cable Curl','Biceps',12,null,false), ('Dumbbell Concentration Curl','Biceps',10,null,true),
  ('Banded Bicep Curl','Biceps',15,null,false),

  ('Bench Dip','Triceps',12,null,false), ('Rope Push Down','Triceps',12,null,false),
  ('Dumbbell Overhead Triceps Extension','Triceps',10,null,false), ('EZ-Bar Skullcrusher','Triceps',10,null,false),
  ('Close Grip Barbell Bench Press','Triceps',8,null,false), ('Banded Triceps Kickback','Triceps',15,null,true),

  ('Bodyweight Squat','Lower body',15,null,false), ('Barbell Squat','Lower body',8,null,false),
  ('Goblet Squat','Lower body',10,null,false), ('Reverse Lunge','Lower body',10,null,true),
  ('Romanian Deadlift','Lower body',10,null,false), ('Glute Bridge','Lower body',15,null,false),
  ('Hip Thrust','Lower body',10,null,false), ('Leg Press','Lower body',10,null,false),
  ('Lying Leg Curl Machine','Lower body',12,null,false), ('Leg Extension Machine','Lower body',12,null,false),
  ('Standing Calf Raise','Lower body',15,null,false), ('Banded Glute Kickback','Lower body',15,null,true),
  ('Step Up','Lower body',10,null,true),

  ('Burpee','Full body',10,null,false), ('Kettlebell Swing','Full body',15,null,false),
  ('Mountain Climber','Full body',null,30,false), ('Jumping Jack','Full body',null,45,false),

  ('Walking','Cardio',null,1200,false), ('Running (Outdoor)','Cardio',null,1200,false),
  ('Running (Treadmill)','Cardio',null,1200,false), ('Cycling','Cardio',null,1800,false),
  ('Stationary Bike','Cardio',null,1200,false), ('Elliptical Trainer','Cardio',null,1200,false),
  ('Rowing Machine','Cardio',null,600,false), ('Swimming','Cardio',null,1200,false),
  ('Jump Rope','Cardio',null,60,false),

  ('Hamstring Stretch','Stretching',null,30,true), ('Hip Flexor Stretch','Stretching',null,30,true),
  ('Quad Stretch','Stretching',null,30,true), ('Doorway Chest Stretch','Stretching',null,30,false),
  ('Cat-Cow','Stretching',10,null,false), ('Child''s Pose','Stretching',null,45,false),
  ('Figure-Four Glute Stretch','Stretching',null,30,true), ('Cross-Body Shoulder Stretch','Stretching',null,30,true)
) as s(name, folder, reps, secs, side)
join public.folders f on f.category = 'Workout' and f.name = s.folder
where not exists (select 1 from public.exercises e where e.is_stock and e.name = s.name);

-- Exercises cut from your videos take the video's folder.
update public.exercises e set folder_id = c.folder_id
from public.clips c where e.clip_id = c.id and e.folder_id is null;
