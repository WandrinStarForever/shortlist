-- Dec 19, 2026: Overhead Press was tagged Bodyweight by the name rules; it's the standing barbell press.
update public.exercises set equipment = 'Barbell'
where is_stock and name = 'Overhead Press' and equipment = 'Bodyweight';
