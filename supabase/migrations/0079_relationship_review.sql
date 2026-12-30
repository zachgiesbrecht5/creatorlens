-- What kind of relationship a row shows, whether a person should look at it, and why a row was retired.
-- Additive. Rows already stored keep null here; the app works their relationship out from signal and evidence.
-- Rollback: supabase/rollbacks/0079_relationship_review.sql
alter table public.partnerships add column if not exists relationship  text;
alter table public.partnerships add column if not exists needs_review  boolean not null default false;
alter table public.partnerships add column if not exists sources       text[];
alter table public.partnerships add column if not exists detector      text;
alter table public.partnerships add column if not exists status_reason text;   -- 'superseded:v2:2026-12-29', 'reviewed', …
alter table public.partnerships add column if not exists reviewed_by   uuid references public.profiles(id) on delete set null;
alter table public.partnerships add column if not exists reviewed_at   timestamptz;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'partnerships_relationship_check') then
    alter table public.partnerships add constraint partnerships_relationship_check check (relationship is null or relationship in
      ('confirmed_paid', 'disclosed_partnership', 'affiliate', 'gifted', 'ambassador', 'commercial_production', 'organic_mention', 'unverified')) not valid;
  end if;
end $$;
create index if not exists partnerships_review_idx on public.partnerships (scanned_at desc) where needs_review and status = 'auto';
create index if not exists partnerships_superseded_idx on public.partnerships (creator_id) where status_reason is not null;

-- Brands: hiding one is global, so record why, and keep the doubtful ones visible until a person decides.
alter table public.brands add column if not exists review_reason text;
alter table public.brands add column if not exists junk_reason   text;
create index if not exists brands_review_idx on public.brands (deal_count desc) where review_reason is not null;
