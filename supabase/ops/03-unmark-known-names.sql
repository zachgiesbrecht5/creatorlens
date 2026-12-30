-- Take the "(?)" off 67 brand names that were renamed by one unsure caption ("LEGO (?)", "Dyson (?)").
-- The new worker no longer does this, and names heal as creators are re-scanned; this just does it today, so the brands
-- return to the leaderboard. Reviewed by hand on 28 Dec 2026: each has a High-confidence post that names the brand.
-- Left out: ordinary words (All, You, Magic), and names whose evidence was a bare link or another sponsor's sentence.
-- Run after the new worker is live. Undo: 03-unmark-known-names.undo.sql
begin;
create table if not exists public.ops_brand_name_backup (id uuid primary key, name text not null, saved_at timestamptz not null default now());
alter table public.ops_brand_name_backup enable row level security;
insert into public.ops_brand_name_backup (id, name)
select id, name from public.brands where name like '%(?)' and key = any (array[
    'lego', 'dyson', 'snapdragon', 'medicube', 'drop', 'clorox', 'montech', 'jackery', 'klook', 'antec',
    'wacaco', 'songmont', 'moft', 'linkind', 'gmc', 'att', 'conair', 'puma', 'cinnabon', 'costco',
    'womierkeyboard', 'elevate', 'kinder', 'altra', 'hgtv', 'cuisinart', 'needed', 'takis', 'sphere', 'redragon',
    'going', 'tonies', 'valentino', 'allianz', 'pictime', 'safelite', 'lufthansa', 'alo', 'earthshoes', 'fifa',
    'mattel', 'experian', 'aventon', 'leaseend', 'primark', 'dior', 'morningblues', 'holzkern', 'intuit', 'flonase',
    'tossware', 'popmart', 'meshyai', 'firstlightfarm', 'quaker', 'a24', 'cricut', 'bagsmart', 'wagner', 'marvel',
    'rejuall', 'ring', 'vagabondshoemakers', 'chevron', 'suunto', 'patron', 'self'
]) on conflict (id) do nothing;
update public.brands b set name = trim(regexp_replace(b.name, '\s*\(\?\)\s*$', '')) from public.ops_brand_name_backup s where s.id = b.id and b.name like '%(?)';
select count(*) as renamed from public.ops_brand_name_backup;
commit;
select public.refresh_brand_wall();
