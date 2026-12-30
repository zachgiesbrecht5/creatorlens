begin;
update public.creators c set category = s.category, classified_at = s.classified_at from public.ops_lane_backup s where s.id = c.id;
commit;
