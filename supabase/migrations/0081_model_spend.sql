-- model_spend was made by hand in production, so a database built from this repository had no table for what the model
-- costs, and every cost was dropped without a word. Same columns as production, where this changes nothing.
create table if not exists public.model_spend (
  id            bigint generated always as identity primary key,
  created_at    timestamptz not null default now(),
  job           text not null,
  model         text not null,
  cost_usd      numeric not null default 0,
  input_tokens  integer not null default 0,
  output_tokens integer not null default 0,
  searches      integer not null default 0,
  ref           text
);
create index if not exists model_spend_day on public.model_spend (created_at desc);
alter table public.model_spend enable row level security;
grant select, insert, update, delete on public.model_spend to service_role;
-- Already on in production; off in a fresh build.
alter table public.house_quota enable row level security;
