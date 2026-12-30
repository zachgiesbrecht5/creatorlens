-- The brand index left out every brand whose website could not be found, and a site that turns our server away counts as not found.
-- Many large companies do that. Two paying creators are proof enough of a company.
-- Same view as in 0063 with one condition widened. Rollback: supabase/rollbacks/0083_brand_index_without_website.sql
create or replace view public.brand_leaderboard_v as
select b.id, b.name, b.key, b.category, b.verticals, b.website, b.domain, b.site_status, b.classified_at,
       b.is_mass_sponsor, b.is_affiliate, b.platform_counts, b.deal_count, b.creator_count, b.last_seen,
       coalesce(s.bookings, 0) as bookings, coalesce(s.bookings_90d, 0) as bookings_90d, coalesce(s.bookings_prev_90d, 0) as bookings_prev_90d,
       coalesce(s.bookings_12m, 0) as bookings_12m, coalesce(s.creators, 0) as paid_creators, coalesce(s.creators_90d, 0) as creators_90d,
       coalesce(s.rebook_creators, 0) as rebook_creators,
       case when coalesce(s.creators, 0) >= 3 then round(s.rebook_creators::numeric / s.creators, 3) end as rebook_rate,
       s.median_followers, s.last_at as last_booked_at, s.by_month,
       coalesce(s.bookings_90d, 0) - coalesce(s.bookings_prev_90d, 0) as pace_delta,
       -- creator verticals it has booked at least twice (2+ distinct creators), for the "Books" filter
       array(select k from jsonb_each_text(coalesce(b.verticals, '{}'::jsonb)) as v(k, n) where k <> 'Other' and n ~ '^\d+$' and n::int >= 2) as books
from brands b
left join brand_stats_mv s on s.brand_id = b.id
where not b.is_junk and not b.is_self_brand and (b.site_status is distinct from 'dead' or b.creator_count >= 2) and b.name not like '%(?)';

revoke all on public.brand_leaderboard_v from anon, authenticated;
grant select on public.brand_leaderboard_v to service_role;
