-- The CRM worker's lease lives in the same settings blob as everything else (orgs.crm). Taking it used to
-- rewrite the whole blob from a copy read a moment earlier, which could undo a goal or a name match saved
-- by the app in between. This takes or renews the lease in one statement, touching only its two keys.
-- p_now / p_until are zero-padded epoch milliseconds, compared as text (the format the worker already writes).
create or replace function crm_lease(p_org uuid, p_by text, p_now text, p_until text)
returns boolean
language sql
set search_path = public
as $$
  with taken as (
    update orgs
       set crm = coalesce(crm, '{}'::jsonb) || jsonb_build_object('lease_until', p_until, 'lease_by', p_by)
     where id = p_org
       and (crm->>'lease_until' is null or crm->>'lease_until' < p_now or crm->>'lease_by' = p_by)
    returning 1
  )
  select exists (select 1 from taken);
$$;

revoke all on function crm_lease(uuid, text, text, text) from public;
revoke all on function crm_lease(uuid, text, text, text) from anon, authenticated;
grant execute on function crm_lease(uuid, text, text, text) to service_role;
