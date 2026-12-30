-- Puts every brand and post touched by 01-restore-real-sponsors.sql back exactly as it was.
begin;
update public.partnerships set status = 'auto', status_reason = null where status = 'rejected' and status_reason = 'superseded:ops-01';
update public.brands b set
  is_junk = s.is_junk, is_self_brand = coalesce(s.is_self_brand, b.is_self_brand), website = s.website, domain = s.domain, site_status = s.site_status, site_title = s.site_title, site_description = s.site_description,
  site_checked_at = s.site_checked_at, category = s.category, category_confidence = s.category_confidence, classified_at = s.classified_at
from public.ops_brand_restore_backup s where s.id = b.id;
select public.recount_brands(array(select id from public.ops_brand_restore_backup where is_self_brand));
commit;
select public.refresh_brand_wall();
