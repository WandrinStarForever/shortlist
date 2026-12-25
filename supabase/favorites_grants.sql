-- Let signed-in users use the favorites tables (row-level security still limits each person to their own rows).
grant select, insert, delete on public.favorites to authenticated;
grant select, insert, delete on public.favorite_clips to authenticated;
select table_name, string_agg(privilege_type, ', ') as allowed
from information_schema.role_table_grants
where grantee = 'authenticated' and table_name in ('favorites', 'favorite_clips')
group by table_name;
