-- Two new tables, both empty until a switch is turned on. Service role only (row level security on, no policies).
-- Rollback: supabase/rollbacks/0080_scan_evidence.sql

-- Instagram captions a scan read (STORE_CAPTIONS=on), so detection can be run again without fetching.
-- YouTube text is not kept: its API terms limit stored data to 30 days unless it is refreshed.
create table if not exists public.content_items (
  creator_id   uuid not null references public.creators(id) on delete cascade,
  content_id   text not null,
  platform     text not null check (platform in ('instagram', 'youtube')),
  url          text,
  published_at timestamptz,
  body         text,
  kind         text,
  metric       bigint,
  read_at      timestamptz not null default now(),
  primary key (creator_id, content_id)
);
alter table public.content_items enable row level security;

-- Where the two detectors disagree on a real scan (IG_DETECTOR or YT_DETECTOR = shadow).
create table if not exists public.detector_shadow (
  id            bigint generated always as identity primary key,
  creator_id    uuid not null references public.creators(id) on delete cascade,
  job_id        uuid,
  platform      text not null,
  content_id    text not null,
  content_url   text,
  content_title text,
  v1            text[] not null default '{}',
  v2            text[] not null default '{}',
  verdict       text check (verdict is null or verdict in ('v1', 'v2', 'both', 'neither')),
  created_at    timestamptz not null default now(),
  unique (creator_id, content_id)
);
alter table public.detector_shadow enable row level security;
create index if not exists detector_shadow_recent on public.detector_shadow (created_at desc);

-- Supabase stopped opening new tables to the server by itself on 30 Oct 2026, so say it here.
grant select, insert, update, delete on public.content_items, public.detector_shadow to service_role;
