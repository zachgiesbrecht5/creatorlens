-- The revenue queue inside the CRM: one list of money moves with an owner, a date and the proof behind each one,
-- plus what it needs to stay safe: what agreements say, which addresses are dead, and which saved drafts shouldn't go out.
-- Service role only, like the rest of the CRM (RLS on, no policies). No deal facts live in this file: they are data.

-- ── the queue ───────────────────────────────────────────────────────────────
create table if not exists crm_plays (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  kind text not null check (kind in ('recover','renew','expand','acquire','grow')),
  origin text not null default 'auto' check (origin in ('auto','research','manual')),   -- worked out from the books | read and written up | added on the page
  dedupe_key text not null,
  owner_id uuid references profiles(id) on delete set null,
  roster_creator_id uuid references roster_creators(id) on delete cascade,
  project_id uuid references projects(id) on delete set null,
  thread_id text,
  brand text not null,
  title text not null,                                  -- what to do, as an instruction
  why text,                                             -- one line: why this, why now
  due_on date,
  amount numeric,                                       -- only ever a figure somebody wrote down; amount_basis says who
  currency text not null default 'USD',
  amount_basis text not null default 'none' check (amount_basis in ('signed','offered','contract_price','last_paid','asked','none')),
  contact_name text, contact_title text, contact_email text, contact_note text,
  creator_ok text not null default 'unknown' check (creator_ok in ('unknown','asked','yes','no','not_needed')),
  creator_ok_note text,
  facts jsonb not null default '[]'::jsonb,             -- [{ text, date, url }]: every claim with its source
  gaps jsonb not null default '[]'::jsonb,              -- ["what nobody has confirmed"]
  status text not null default 'open' check (status in ('open','waiting','won','lost','dropped','cleared')),
  status_at timestamptz not null default now(),
  follow_ups integer not null default 0,
  snoozed_until date,
  note text,
  won_project_id uuid references projects(id) on delete set null,
  closed_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, dedupe_key)
);
create index if not exists crm_plays_open on crm_plays (org_id, status, due_on);
create index if not exists crm_plays_creator on crm_plays (roster_creator_id, status);
create index if not exists crm_plays_won on crm_plays (won_project_id) where won_project_id is not null;
alter table crm_plays enable row level security;

-- ── what agreements say ─────────────────────────────────────────────────────
create table if not exists crm_terms (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  roster_creator_id uuid not null references roster_creators(id) on delete cascade,
  project_id uuid references projects(id) on delete set null,
  brand text not null,
  kind text not null check (kind in ('usage','exclusivity','contract','option')),        -- how long they may use it | who else is closed | when it all ends | a price agreed up front
  what text not null,
  rivals text[] not null default '{}',                  -- brands named in the agreement
  keywords text[] not null default '{}',                -- words that mark the closed category
  starts_on date, ends_on date, ends_note text,         -- ends_note when the date depends on something ("60 days from the first ad")
  price numeric, currency text not null default 'USD',
  basis text not null check (basis in ('signed','draft','email')),
  source_name text, source_url text, source_on date,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists crm_terms_creator on crm_terms (org_id, roster_creator_id);
alter table crm_terms enable row level security;

-- ── saved and scheduled emails ──────────────────────────────────────────────
-- the text itself is never stored: who it's to, the subject, and what's wrong with it
create table if not exists crm_drafts (
  user_id uuid not null references profiles(id) on delete cascade,
  draft_id text not null,
  org_id uuid not null references orgs(id) on delete cascade,
  message_id text not null,
  thread_id text,
  to_emails text[] not null default '{}',
  subject text,
  brand text,
  roster_creator_id uuid references roster_creators(id) on delete set null,
  written_at timestamptz not null,
  send_at timestamptz,                                  -- set when it will send itself
  in_text jsonb not null default '[]'::jsonb,           -- flags read out of the text when it was fetched
  flags jsonb not null default '[]'::jsonb,             -- all of them, refreshed as conversations move
  hidden boolean not null default false,                -- someone said it's fine
  updated_at timestamptz not null default now(),
  primary key (user_id, draft_id)
);
create index if not exists crm_drafts_org on crm_drafts (org_id);
alter table crm_drafts enable row level security;

create table if not exists crm_addresses (
  org_id uuid not null references orgs(id) on delete cascade,
  email text not null,
  state text not null check (state in ('bounced','left','away')),
  note text, source_url text,
  seen_at timestamptz not null default now(),
  primary key (org_id, email)
);
alter table crm_addresses enable row level security;

-- ── additions to what's there ───────────────────────────────────────────────
alter table crm_threads add column if not exists ask text;                  -- the question in the brand's last email, if it has one
alter table crm_threads add column if not exists ask_at timestamptz;        -- which of their emails that was read from
-- { quarter, line, goals[], dates[], audience[], works[], sell[], moves[], avoid[], ask[], comps[{platform,handle}], updated_at }
alter table roster_creators add column if not exists crm_strategy jsonb not null default '{}'::jsonb;

-- ── who pays creators like ours ─────────────────────────────────────────────
-- comparable creators: the watchlist, plus the ones named in the creator's plan
create or replace function crm_comps(p_org uuid) returns table (roster_creator_id uuid, creator_id uuid)
language sql stable set search_path = public as $$
  with r as (select rc.id, rc.crm_strategy from roster_creators rc join orgs o on o.owner_id = rc.user_id where o.id = p_org and rc.crm_status = 'active'),
  named as (
    select w.roster_creator_id as rid, w.platform, lower(w.handle) as handle from watchlist w join r on r.id = w.roster_creator_id
    union
    select r.id, x->>'platform', lower(x->>'handle') from r, lateral jsonb_array_elements(case when jsonb_typeof(r.crm_strategy->'comps') = 'array' then r.crm_strategy->'comps' else '[]'::jsonb end) x
  )
  select distinct n.rid, c.id from named n join creators c on c.platform::text = n.platform and lower(c.handle) = n.handle
$$;

-- paid work by those creators, brand by brand: disclosed deals only, no marketplaces, affiliate codes or the creator's own shop
create or replace function crm_spenders(p_org uuid, p_days integer default 120, p_brands uuid[] default null)
returns table (roster_creator_id uuid, brand_id uuid, brand text, website text, category text, creators integer, bookings integer, last_at timestamptz, proof jsonb)
language sql stable set search_path = public as $$
  with hits as (
    select k.roster_creator_id as rid, b.brand_id as bid, b.creator_id as cid, b.booked_at, b.content_url
    from crm_comps(p_org) k
    join brand_bookings_mv b on b.creator_id = k.creator_id and b.booked_at > now() - make_interval(days => p_days) and (p_brands is null or b.brand_id = any(p_brands))
    join brand_wall_mv w on w.creator_id = b.creator_id and w.brand_id = b.brand_id and coalesce(w.best_label, '') <> 'Low' and not coalesce(w.is_affiliate, false)
  ), latest as (
    select distinct on (rid, bid, cid) rid, bid, cid, booked_at, content_url from hits order by rid, bid, cid, booked_at desc
  )
  select h.rid, h.bid, br.name, br.website, br.category, count(distinct h.cid)::int, count(*)::int, max(h.booked_at),
    (select jsonb_agg(jsonb_build_object('handle', c.handle, 'followers', c.followers, 'url', l.content_url, 'at', l.booked_at) order by l.booked_at desc) from latest l join creators c on c.id = l.cid where l.rid = h.rid and l.bid = h.bid)
  from hits h join brands br on br.id = h.bid
  where not coalesce(br.is_junk, false) and not coalesce(br.is_self_brand, false) and not coalesce(br.is_affiliate, false) and (p_brands is not null or not coalesce(br.is_mass_sponsor, false)) and br.name !~ '\(\?\)|unknown'
  group by h.rid, h.bid, br.name, br.website, br.category
$$;
revoke all on function crm_comps(uuid) from public, anon, authenticated;
revoke all on function crm_spenders(uuid, integer, uuid[]) from public, anon, authenticated;
grant execute on function crm_comps(uuid) to service_role;
grant execute on function crm_spenders(uuid, integer, uuid[]) to service_role;
