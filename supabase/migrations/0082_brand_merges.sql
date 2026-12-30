-- Two records, one company: "Demcoproducts" is Demco.
--
--   select merge_brands('demcoproducts', 'demco');     files everything the second record holds under the main one, for good:
--                                                      the worker follows brand_merges, so later scans go there too
--   select unmerge_brands('demcoproducts');            puts it back
--
-- Keys are the name in lower case, letters and digits only. Nothing is deleted: a row that says the same deal twice is taken off
-- the print with the reason 'second-record', and brand_merge_log remembers where every moved row came from.
-- Deals, contacts, learned names and a missing website move. Pitches, CRM deals and Sales Navigator records do not: on 29 Dec 2026
-- none of them belonged to a second record.
create table if not exists public.brand_merges (
  second_key text primary key,
  main_key text not null,
  source text not null default 'person',
  created_at timestamptz not null default clock_timestamp(),
  check (second_key <> main_key)
);
create table if not exists public.brand_merge_log (
  second_key text not null,
  kind text not null check (kind in ('deal', 'contact', 'alias', 'site')),
  row_id text not null,
  was jsonb not null,
  at timestamptz not null default clock_timestamp(),
  primary key (second_key, kind, row_id)
);
alter table public.brand_merges enable row level security;
alter table public.brand_merge_log enable row level security;
grant select, insert, update, delete on public.brand_merges, public.brand_merge_log to service_role;

/* Totals, counted the way the worker counts them. */
create or replace function public.recount_brands(p_ids uuid[]) returns void language sql security definer set search_path = public, pg_temp as $$
  update brands b set deal_count = t.deals, creator_count = t.creators, last_seen = t.last
  from (
    select w.id, count(p.id)::int as deals, count(distinct p.creator_id)::int as creators, max(p.published_at)::date as last
    from unnest(p_ids) as w(id)
    left join partnerships p on p.brand_id = w.id and p.status <> 'rejected'
      and (p.confidence_label = 'High' or (p.confidence_label = 'Medium' and coalesce(p.signal_type, '') <> '' and p.signal_type !~* '^\s*affiliate\s*$'))
    group by w.id
  ) t where t.id = b.id;
$$;

create or replace function public.merge_brands(p_second text, p_main text, p_source text default 'person') returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s brands; m brands; better uuid[]; worse uuid[]; moved int; same int; home text := p_main; further text; elsewhere text;
begin
  -- the main record may itself be filed under another
  for i in 1..5 loop select main_key into further from brand_merges where second_key = home; exit when further is null; home := further; end loop;
  select * into s from brands where key = p_second; select * into m from brands where key = home;
  if s.id is null or m.id is null or s.id = m.id then return jsonb_build_object('second', p_second, 'skipped', 'one of the two records is not there'); end if;
  select main_key into elsewhere from brand_merges where second_key = p_second;
  if elsewhere not in (p_main, home) then return jsonb_build_object('second', p_second, 'skipped', 'already filed under ' || elsewhere || ': unmerge_brands first'); end if;
  if m.is_junk or m.is_self_brand then return jsonb_build_object('second', p_second, 'skipped', 'the main record is hidden'); end if;

  -- Both records on one post. The better reading stays under the main name: one a person confirmed, else one that is still on
  -- the print, else the stronger one. Where a person has already answered on the main row, that answer stands.
  select array_agg(p.id), array_agg(q.id) into better, worse
  from partnerships p join partnerships q on q.brand_id = m.id and q.creator_id = p.creator_id and q.content_id = p.content_id
  where p.brand_id = s.id and p.status <> 'rejected' and q.status <> 'confirmed' and (
    (p.status = 'confirmed' and q.status = 'auto')
    or (q.status = 'rejected' and (coalesce(q.status_reason, '') like 'superseded%' or q.status_reason = 'second-record'))      -- 'second-record': taken off by an undo
    or (q.status = 'auto' and array_position(array['Low', 'Medium', 'High'], p.confidence_label) > array_position(array['Low', 'Medium', 'High'], q.confidence_label)));

  insert into brand_merge_log (second_key, kind, row_id, was)
  select p_second, 'deal', p.id::text, jsonb_build_object('brand_id', p.brand_id, 'status', p.status, 'status_reason', p.status_reason)
  from partnerships p where p.brand_id = s.id or p.id = any (worse) on conflict do nothing;

  -- the two rows change places; the content id is parked for a moment because a brand can be on a post only once
  update partnerships set content_id = content_id || '#merging' where id = any (worse);
  update partnerships set brand_id = m.id where id = any (better);
  update partnerships set brand_id = s.id, content_id = left(content_id, -8), status = 'rejected', status_reason = case when status = 'auto' then 'second-record' else status_reason end where id = any (worse);

  update partnerships p set brand_id = m.id where p.brand_id = s.id
    and not exists (select 1 from partnerships q where q.brand_id = m.id and q.creator_id = p.creator_id and q.content_id = p.content_id);
  get diagnostics moved = row_count;
  update partnerships set status = 'rejected', status_reason = 'second-record' where brand_id = s.id and status <> 'rejected';
  get diagnostics same = row_count;

  with c as (select c.id from contacts c where c.brand_id = s.id and not (coalesce(c.email, '') <> '' and exists (select 1 from contacts d where d.brand_id = m.id and lower(d.email) = lower(c.email)))),
       kept as (insert into brand_merge_log (second_key, kind, row_id, was) select p_second, 'contact', c.id::text, jsonb_build_object('brand_id', s.id) from c on conflict do nothing)
  update contacts set brand_id = m.id where id in (select id from c);
  -- a name the nightly job learned from the second record would bring it back
  insert into brand_merge_log (second_key, kind, row_id, was) select p_second, 'alias', l.key, to_jsonb(l) from learned_aliases l where l.key = p_second on conflict do nothing;
  delete from learned_aliases where key = p_second;
  -- somebody watching a creator has seen this company already, under its other name
  update watchlist set known_brands = known_brands || to_jsonb(m.name) where known_brands ? s.name and not known_brands ? m.name;
  -- the team print hides a brand without a working website: take the second record's when none was found for the main one and the address
  -- carries the main name ("rayconglobal.com" for Raycon; "midi.com", guessed for "Midi Health Personalized", is somebody else). A main
  -- record whose website is still to be looked up is left to the worker.
  if s.site_status = 'ok' and m.site_status <> 'ok' and m.site_checked_at is not null and not m.website_locked and position(m.key in regexp_replace(lower(s.website), '[^a-z0-9]', '', 'g')) > 0 then
    insert into brand_merge_log (second_key, kind, row_id, was) values (p_second, 'site', m.id::text, jsonb_build_object('website', m.website, 'domain', m.domain, 'site_status', m.site_status, 'site_title', m.site_title, 'site_description', m.site_description, 'site_checked_at', m.site_checked_at)) on conflict do nothing;
    update brands set website = s.website, domain = s.domain, site_status = s.site_status, site_title = s.site_title, site_description = s.site_description, site_checked_at = s.site_checked_at where id = m.id;
  end if;

  insert into brand_merges (second_key, main_key, source) values (p_second, home, p_source) on conflict (second_key) do nothing;
  perform recount_brands(array[s.id, m.id]);
  return jsonb_build_object('second', p_second, 'main', home, 'moved', moved + coalesce(cardinality(better), 0), 'same_post', same + coalesce(cardinality(worse), 0));
end $$;

create or replace function public.unmerge_brands(p_second text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare s brands; m brands; back uuid[]; stuck int;
begin
  select * into s from brands where key = p_second; select b.* into m from brands b join brand_merges x on x.main_key = b.key where x.second_key = p_second;
  if s.id is null or m.id is null then return jsonb_build_object('second', p_second, 'skipped', 'not merged'); end if;

  -- A row a person has given another name since then keeps it. One whose old place a newer scan has filled cannot go back: it comes off the print.
  select array_agg(x.id) into back from (
    select distinct on (l.was->>'brand_id', p.creator_id, p.content_id) p.id, l.was->>'brand_id' as goes, p.creator_id, p.content_id
    from brand_merge_log l join partnerships p on p.id = l.row_id::uuid
    where l.second_key = p_second and l.kind = 'deal' and p.brand_id in (s.id, m.id)
    order by l.was->>'brand_id', p.creator_id, p.content_id, (p.brand_id::text = l.was->>'brand_id') desc, l.at
  ) x where not exists (select 1 from partnerships q where q.brand_id = x.goes::uuid and q.creator_id = x.creator_id and q.content_id = x.content_id and q.id <> x.id
    and not exists (select 1 from brand_merge_log o where o.second_key = p_second and o.kind = 'deal' and o.row_id = q.id::text));
  update partnerships set content_id = content_id || '#merging' where id = any (back);
  update partnerships p set brand_id = (l.was->>'brand_id')::uuid, content_id = left(p.content_id, -8),
    status = case when p.status_reason = 'second-record' then l.was->>'status' else p.status end,                 -- what a person decided since then stands
    status_reason = case when p.status_reason = 'second-record' then l.was->>'status_reason' else p.status_reason end
  from brand_merge_log l where l.second_key = p_second and l.kind = 'deal' and l.row_id = p.id::text and p.id = any (back);
  update partnerships p set status = 'rejected', status_reason = 'second-record' from brand_merge_log l
  where l.second_key = p_second and l.kind = 'deal' and l.row_id = p.id::text and not (p.id = any (coalesce(back, '{}'))) and p.brand_id = m.id and p.status = 'auto' and (l.was->>'brand_id')::uuid = s.id;
  get diagnostics stuck = row_count;

  update contacts c set brand_id = (l.was->>'brand_id')::uuid from brand_merge_log l where l.second_key = p_second and l.kind = 'contact' and l.row_id = c.id::text;
  insert into learned_aliases select (jsonb_populate_record(null::learned_aliases, l.was)).* from brand_merge_log l where l.second_key = p_second and l.kind = 'alias' on conflict (key) do nothing;
  update brands b set website = l.was->>'website', domain = l.was->>'domain', site_status = l.was->>'site_status', site_title = l.was->>'site_title', site_description = l.was->>'site_description', site_checked_at = (l.was->>'site_checked_at')::timestamptz
  from brand_merge_log l where l.second_key = p_second and l.kind = 'site' and l.row_id = b.id::text and b.website is not distinct from s.website and not b.website_locked;      -- not one that was found or set since
  delete from brand_merge_log where second_key = p_second; delete from brand_merges where second_key = p_second;
  perform recount_brands(array[s.id, m.id]);
  return jsonb_build_object('second', p_second, 'returned', coalesce(cardinality(back), 0), 'taken_off', stuck);
end $$;

revoke all on function public.recount_brands(uuid[]) from public, anon, authenticated;
revoke all on function public.merge_brands(text, text, text) from public, anon, authenticated;
revoke all on function public.unmerge_brands(text) from public, anon, authenticated;
grant execute on function public.recount_brands(uuid[]), public.merge_brands(text, text, text), public.unmerge_brands(text) to service_role;
