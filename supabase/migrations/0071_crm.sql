-- CRM: Sponsorprint as the house team's deal desk.
-- Deals are the existing `projects` rows (the creator portal and the sheet sync already
-- write them); this adds the money, credit and automation columns, plus the tables the
-- worker fills: an event log that doubles as the approval queue, calls, nudges, the
-- conversations it has seen, and the aliases it learns (payer -> brand, address -> creator).
-- Everything here is read and written with the service role only (RLS on, no policies).

-- ── settings ────────────────────────────────────────────────────────────────
-- orgs.crm: { ledger_sheet_id, ledger_tab, bookings_sheet_id, commission_rate, tz,
--             goals: { "2026-12": 20 }, mailbox_user_id, mail_cursor, mail_backfill_days }
alter table orgs add column if not exists crm jsonb not null default '{}'::jsonb;
alter table profiles add column if not exists ntfy_topic text;                      -- phone push channel for nudges
alter table profiles add column if not exists crm_push boolean not null default true;

-- ── roster: the org owner's rows are the canonical roster for the CRM ────────
alter table roster_creators add column if not exists manager_id uuid references profiles(id) on delete set null;
alter table roster_creators add column if not exists crm_status text not null default 'active';   -- active | alumni
alter table roster_creators add column if not exists aliases text[] not null default '{}';        -- other names the sheets and inbox use
alter table roster_creators add column if not exists emails text[] not null default '{}';         -- addresses that are this creator

-- ── deals ────────────────────────────────────────────────────────────────────
-- status gains two values: negotiating (never shown to the creator) and lost.
-- paid_at keeps its meaning (the creator was paid); brand_paid_at is the brand's money landing.
alter table projects add column if not exists org_id uuid references orgs(id) on delete set null;
alter table projects add column if not exists owner_id uuid references profiles(id) on delete set null;   -- who gets credit and the nudges
alter table projects add column if not exists booked_at timestamptz;          -- when it became a booked deal (weekly leaderboard)
alter table projects add column if not exists booked_month date;              -- bookings month from the Brand Deal Tracker
alter table projects add column if not exists project_month date;             -- month the work happens
alter table projects add column if not exists net_terms integer;              -- days
alter table projects add column if not exists payment_due_at date;            -- expected payment from the brand
alter table projects add column if not exists brand_paid_at date;             -- brand's payment received
alter table projects add column if not exists commission numeric;             -- house earnings on the deal
alter table projects add column if not exists live_at date;                   -- the post the scanner found
alter table projects add column if not exists live_url text;
alter table projects add column if not exists usage text;                     -- usage / exclusivity terms as offered
alter table projects add column if not exists contact_name text;
alter table projects add column if not exists contact_email text;
alter table projects add column if not exists thread_id text;                 -- Gmail thread the deal came from
alter table projects add column if not exists last_activity_at timestamptz;
alter table projects add column if not exists tracker_ref text;               -- row key in the creator's own project tracker
alter table projects add column if not exists bookings_ref text;              -- row key in the Brand Deal Tracker
alter table projects add column if not exists ledger_ref text;                -- row key in the Invoice + Payment Tracker
alter table projects add column if not exists ledger_status text;             -- that tracker's status, as written
alter table projects add column if not exists snaps jsonb not null default '{}'::jsonb;   -- last values read per sheet source (three-way merge)
alter table projects add column if not exists lost_reason text;

create index if not exists projects_org_status on projects (org_id, status);
create index if not exists projects_booked_at on projects (org_id, booked_at desc) where booked_at is not null;
update projects set tracker_ref = source_ref where source = 'sheet' and tracker_ref is null and source_ref is not null;
create index if not exists projects_tracker_ref on projects (roster_creator_id, tracker_ref) where tracker_ref is not null;
create unique index if not exists projects_bookings_ref on projects (org_id, bookings_ref) where bookings_ref is not null;
create unique index if not exists projects_ledger_ref on projects (org_id, ledger_ref) where ledger_ref is not null;

-- ── event log + approval queue ───────────────────────────────────────────────
create table if not exists crm_events (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  source text not null,                       -- gmail | wise | calendar | sheet | scan | manual | system
  source_ref text,                            -- dedupe key within the org
  kind text not null,                         -- offer | accepted | booked | dates | content | live | invoice | payment_in | payout | lost | stage | edit | created
  status text not null default 'applied',     -- applied | pending | dismissed
  project_id uuid references projects(id) on delete cascade,
  roster_creator_id uuid references roster_creators(id) on delete set null,
  owner_id uuid references profiles(id) on delete set null,
  brand text,
  summary text,
  payload jsonb not null default '{}'::jsonb,
  evidence_url text,
  occurred_at timestamptz not null default now(),
  decided_by uuid references profiles(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);
create unique index if not exists crm_events_ref on crm_events (org_id, source_ref) where source_ref is not null;
create index if not exists crm_events_project on crm_events (project_id, occurred_at desc);
create index if not exists crm_events_queue on crm_events (org_id, status, occurred_at desc);
alter table crm_events enable row level security;

-- every Gmail message is looked at once
create table if not exists crm_mail_seen (
  org_id uuid not null references orgs(id) on delete cascade,
  message_id text not null,
  thread_id text,
  verdict text,                               -- wise_in | wise_out | calendar | notes | offer | accept | model | touch | skip
  seen_at timestamptz not null default now(),
  primary key (org_id, message_id)
);
create index if not exists crm_mail_seen_at on crm_mail_seen (seen_at);
alter table crm_mail_seen enable row level security;

-- conversations with a brand about a creator: last touch each way, and whose it is
create table if not exists crm_threads (
  org_id uuid not null references orgs(id) on delete cascade,
  thread_id text not null,
  roster_creator_id uuid references roster_creators(id) on delete set null,
  project_id uuid references projects(id) on delete set null,
  owner_id uuid references profiles(id) on delete set null,
  brand text,
  brand_key text,
  counterpart text,                           -- the other side's domain
  subject text,
  messages integer not null default 0,
  last_inbound_at timestamptz,
  last_outbound_at timestamptz,
  first_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (org_id, thread_id)
);
create index if not exists crm_threads_creator on crm_threads (org_id, roster_creator_id, updated_at desc);
create index if not exists crm_threads_brand on crm_threads (org_id, brand_key);
alter table crm_threads enable row level security;

-- calls, from calendar invitations (one row per event or series)
create table if not exists crm_calls (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  uid text not null,                          -- the invitation's UID
  title text not null,
  starts_at timestamptz not null,
  ends_at timestamptz,
  rrule text,                                 -- set for a repeating series
  attendees jsonb not null default '[]'::jsonb,
  organizer text,
  location text,
  status text not null default 'confirmed',   -- confirmed | cancelled
  roster_creator_id uuid references roster_creators(id) on delete set null,
  project_id uuid references projects(id) on delete set null,
  owner_id uuid references profiles(id) on delete set null,
  brand text,
  notes text,
  notes_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (org_id, uid)
);
create index if not exists crm_calls_when on crm_calls (org_id, starts_at desc);
alter table crm_calls enable row level security;

-- nudges: one open row per person per thing that needs them
create table if not exists crm_nudges (
  id uuid primary key default gen_random_uuid(),
  org_id uuid not null references orgs(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  kind text not null,                         -- payment_late | invoice_missing | content_overdue | content_due | payout_due | no_deal | stalled | approve
  dedupe_key text not null,
  project_id uuid references projects(id) on delete cascade,
  roster_creator_id uuid references roster_creators(id) on delete cascade,
  title text not null,
  detail text,
  severity integer not null default 1,        -- 1 heads-up, 2 act this week, 3 act now
  status text not null default 'open',        -- open | done | dismissed
  snoozed_until timestamptz,
  pushed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz,
  unique (org_id, user_id, dedupe_key)
);
create index if not exists crm_nudges_open on crm_nudges (user_id, status, severity desc);
alter table crm_nudges enable row level security;

-- what the automation learns: Wise payer -> brand, payee/address -> creator
create table if not exists crm_aliases (
  org_id uuid not null references orgs(id) on delete cascade,
  kind text not null,                         -- payer | email
  key text not null,
  roster_creator_id uuid references roster_creators(id) on delete cascade,
  brand text,
  created_at timestamptz not null default now(),
  primary key (org_id, kind, key)
);
alter table crm_aliases enable row level security;
