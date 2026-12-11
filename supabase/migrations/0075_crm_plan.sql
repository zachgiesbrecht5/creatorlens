-- The 2027 plan inside the CRM: each person's daily scorecard, and a 90-day review per creator.
-- Plan targets (the year's goal, which five creators get extra attention) live in orgs.crm.plan, so no table for those.
-- Service role only, like the rest of the CRM (RLS on, no policies).

-- one row per person per day: how far they got on each scorecard line, e.g. { "pitch": 7, "followup": 10, "pipeline": 1 }
create table if not exists crm_daily (
  org_id uuid not null references orgs(id) on delete cascade,
  user_id uuid not null references profiles(id) on delete cascade,
  day date not null,
  counts jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  primary key (user_id, day)
);
create index if not exists crm_daily_org_day on crm_daily (org_id, day);
alter table crm_daily enable row level security;

-- the creator's 90-day review: { brands, points, rates, outreach, quarter_usd, keep, reviewed_at, reviewed_by }
alter table roster_creators add column if not exists crm_review jsonb not null default '{}'::jsonb;
