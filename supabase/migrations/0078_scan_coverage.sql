-- What each scan read, so a print can say how complete it is.
-- Additive: nothing existing changes, and the app works the same with or without it.
-- Rollback: supabase/rollbacks/0078_scan_coverage.sql
--
-- coverage: { platform, detector, read, total, oldest, newest, stopped, window_days, sources, at }
--   stopped: end | window | post_limit | quick | unknown
alter table public.scan_jobs add column if not exists coverage jsonb;
alter table public.creators  add column if not exists coverage jsonb;

-- Fill in what the last successful scan of each creator already tells us: how many posts it read, and whether
-- that was the limit. Dates of the oldest post read were never kept, so they stay empty until the next scan.
with last_done as (
  select distinct on (j.creator_id) j.creator_id, j.platform::text as platform, j.items_checked, j.source, j.finished_at
  from public.scan_jobs j
  where j.creator_id is not null and j.status = 'done' and j.items_checked is not null
  order by j.creator_id, j.finished_at desc nulls last
), read as (
  select *, coalesce(source in ('neighborhood', 'discover'), false) or (platform = 'youtube' and coalesce(source = 'scout', false)) as quick from last_done
)
update public.creators c
set coverage = jsonb_build_object(
  'platform', r.platform, 'detector', 'v1', 'read', r.items_checked, 'total', null, 'oldest', null, 'newest', null,
  'stopped', case
    when r.platform = 'instagram' and r.quick     and r.items_checked >= 120 then 'quick'
    when r.platform = 'instagram' and not r.quick and r.items_checked >= 250 then 'post_limit'
    when r.platform = 'instagram' then 'unknown'   -- limits were lower once (100 in September), so fewer than 250 does not mean all
    when r.quick then 'quick'
    when r.items_checked >= 5000 then 'post_limit'
    else 'window' end,
  'window_days', case when r.platform = 'instagram' then null when r.quick then 365 else 730 end,
  'sources', jsonb_build_array('text'), 'at', r.finished_at)
from read r
where r.creator_id = c.id and c.coverage is null;
