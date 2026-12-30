-- Un-hide 109 real sponsors: 104 the classifier marked "not a company", and five it marked as a creator's own brand.
-- NOT a migration: it changes data, so it is run once, by hand, after migrations 0079 and 0082 and the new worker are live (the old
-- worker would hide them again).
--
-- Reviewed by hand on 28 Dec 2026 from their evidence: each has disclosed deals from two or more creators. Left out on
-- purpose: ordinary words ("Nothing", "Everyone"), publishers and marketplaces that were only linked to, ad-network
-- domains (sjv, pxf), and names whose evidence was mixed (Prime, David, Edge, Level).
--
-- The five (Coach, Chase, Ashley, Gemini, Welch's) were hidden on every print because one creator's name happens to contain the word: a
-- fitness coach, somebody called Ashley. The old reader had also filed posts under them for a word that only contains the name
-- ("giftwithpurchase", "dm COACH"). Those come off the print, and come back if a later scan finds the brand in them.
--
-- Their guessed websites are cleared too (fellow.com belongs to a domain seller, bear.com to a bank) so the new check can redo them.
-- Undo: 01-restore-real-sponsors.undo.sql
begin;

create table if not exists public.ops_brand_restore_backup (
  id uuid primary key, key text, is_junk boolean, website text, domain text, site_status text, site_title text, site_description text,
  site_checked_at timestamptz, category text, category_confidence numeric, classified_at timestamptz, saved_at timestamptz not null default now(), is_self_brand boolean
);
alter table public.ops_brand_restore_backup enable row level security;

create temp table restore_keys on commit drop as select unnest(array[
    'walmart', 'ninja', 'shark', 'factor', 'lovable', 'monarch', 'brunt', 'fellow', 'bloom', 'gamma',
    'larocheposay', 'xgimi', 'adobephotoshop', 'bootdev', 'esr', 'bear', 'msccruises', 'whatnot', 'yahoo', 'sams',
    'granola', 'spacexai', 'anthro', 'sonypics', 'linkedin', 'suri', 'quest', 'openart', 'ozlo', 'laifen',
    'ebay', 'tello', 'havn', 'mando', 'merit', 'vernal', 'trainwell', 'universal', 'toogood', 'americanredcross',
    'tempo', 'owala', 'ourplace', 'llano', 'whatsapp', 'emergent', 'vipscdkey', 'jawa', 'strangerthanheaven', 'promix',
    'pbs', 'dreamshot', 'lume', 'thingsbook', 'aveenobaby', 'memoket', 'sbx', 'viaim', 'slate', 'awol',
    'californianaturals', 'teleport', 'eqx', 'particleformen', 'speedy', 'level8', 'freepik', 'klassy', 'tecbears', 'tripo',
    'facebook', 'autonomous', 'lusa', 'mlb', 'porkbun', 'flair', 'novium', 'dynamite', 'fsp', 'arenaclub',
    'twopages', 'candadry', 'revopoint', 'evanyc', 'metaraybandisplay', 'embrace', 'framework', 'upalee', 'mintlily', 'billie',
    'tiktok', 'thesis', 'hears', 'colamy', 'projectaqua', 'thecitizenry', 'mockingbird', 'nhl', 'eufymake', 'comulytic',
    'toki', 'wonderproject', 'flrt', 'gnog'
]) as key;

insert into public.ops_brand_restore_backup (id, key, is_junk, website, domain, site_status, site_title, site_description, site_checked_at, category, category_confidence, classified_at)
select b.id, b.key, b.is_junk, b.website, b.domain, b.site_status, b.site_title, b.site_description, b.site_checked_at, b.category, b.category_confidence, b.classified_at
from public.brands b join restore_keys k using (key) where b.is_junk
on conflict (id) do nothing;

update public.brands b set
  is_junk = false,
  classified_at = null,
  website          = case when b.website_locked then b.website          end,
  domain           = case when b.website_locked then b.domain           end,
  site_title       = case when b.website_locked then b.site_title       end,
  site_description = case when b.website_locked then b.site_description end,
  site_status      = case when b.website_locked then b.site_status      else 'unknown' end,
  site_checked_at  = case when b.website_locked then b.site_checked_at  end
from restore_keys k where b.key = k.key and b.is_junk;

create temp table marked_keys on commit drop as select unnest(array['coach', 'chase', 'ashley', 'gemini', 'welchs']) as key;
insert into public.ops_brand_restore_backup (id, key, is_junk, website, domain, site_status, site_title, site_description, site_checked_at, category, category_confidence, classified_at, is_self_brand)
select b.id, b.key, b.is_junk, b.website, b.domain, b.site_status, b.site_title, b.site_description, b.site_checked_at, b.category, b.category_confidence, b.classified_at, b.is_self_brand
from public.brands b join marked_keys k using (key) where b.is_self_brand
on conflict (id) do nothing;
update public.brands b set is_self_brand = false from marked_keys k where b.key = k.key and b.is_self_brand;
update public.partnerships p set status = 'rejected', status_reason = 'superseded:ops-01'
from public.brands b join marked_keys k using (key)
where p.brand_id = b.id and p.status = 'auto' and p.confidence_label in ('High', 'Medium')
  and (p.signal_type = 'Affiliate / code' or p.evidence !~* ('(^|[^a-z0-9])' || b.key || '(partner|ny|fragrances?|official|homelending|luxe|xcollective|zero|cards?|creditcard)?([^a-z0-9]|$)'));
select public.recount_brands(array(select b.id from public.brands b join marked_keys k using (key)));

-- expect 109 and 0
select (select count(*) from public.ops_brand_restore_backup) as saved,
  (select count(*) from public.brands b join restore_keys k using (key) where b.is_junk) + (select count(*) from public.brands b join marked_keys k using (key) where b.is_self_brand) as still_hidden;
commit;
select public.refresh_brand_wall();
