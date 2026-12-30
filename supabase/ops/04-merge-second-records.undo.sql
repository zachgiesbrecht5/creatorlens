-- Puts back everything 04-merge-second-records.sql moved, newest pair first. Pairs a person merged by hand stay.
-- What a person decided on a moved post since then stands. Website checks that were started again are left to finish.
begin;
do $$ declare k text; begin
  for k in select unnest(array(select second_key from public.brand_merges where source = 'ops-04' order by created_at desc, second_key)) loop perform public.unmerge_brands(k); end loop;
end $$;
commit;
select public.refresh_brand_wall();
