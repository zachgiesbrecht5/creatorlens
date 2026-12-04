-- CRM settings live in one jsonb blob on the house org (orgs.crm). Two writers touch it: the worker
-- (mail cursor, notes, the lease) and the app (monthly goals, tracker-name matches, the push switch).
-- Read-then-write from either side could drop the other's change, so both now merge in one statement.
create or replace function crm_settings_merge(p_org uuid, p_patch jsonb)
returns jsonb
language sql
set search_path = public
as $$
  update orgs set crm = coalesce(crm, '{}'::jsonb) || coalesce(p_patch, '{}'::jsonb)
  where id = p_org
  returning crm;
$$;

-- service role only: nobody signed in through the browser can call it
revoke all on function crm_settings_merge(uuid, jsonb) from public;
revoke all on function crm_settings_merge(uuid, jsonb) from anon, authenticated;
grant execute on function crm_settings_merge(uuid, jsonb) to service_role;
