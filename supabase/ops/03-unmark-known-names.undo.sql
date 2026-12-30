begin;
update public.brands b set name = s.name from public.ops_brand_name_backup s where s.id = b.id;
commit;
select public.refresh_brand_wall();
