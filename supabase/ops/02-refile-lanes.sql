-- Ask the model to file some creators again.
-- While the model gave no answer in December 2026, every re-scan by the old worker replaced the creator's lane with a
-- keyword guess from their bio. Run once, after the new worker is live AND the account has credit.
-- Undo: 02-refile-lanes.undo.sql
begin;
create table if not exists public.ops_lane_backup (id uuid primary key, category text, classified_at timestamptz, saved_at timestamptz not null default now());
alter table public.ops_lane_backup enable row level security;
insert into public.ops_lane_backup (id, category, classified_at)
select id, category, classified_at from public.creators
where classified_at >= '2026-12-17 02:34:20+00'
  -- up to the first answer after the credit came back; creators filed since then were filed by the model
  and classified_at < coalesce((select min(created_at) from public.model_spend where created_at > '2026-12-17 02:34:20+00'), 'infinity')
on conflict (id) do nothing;
update public.creators c set classified_at = null from public.ops_lane_backup s where s.id = c.id;
select count(*) as creators_to_refile from public.ops_lane_backup;
commit;
