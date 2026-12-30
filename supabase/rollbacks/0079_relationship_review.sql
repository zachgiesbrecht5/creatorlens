-- Bring back anything the second detector retired and the posts taken off a brand owner's own print, then remove the columns.
-- Undo supabase/ops/04 and 01 first if they were used: they keep their notes in status_reason.
update public.partnerships set status = 'auto' where status = 'rejected' and (status_reason like 'superseded%' or status_reason = 'own-brand');
drop index if exists public.partnerships_review_idx;
drop index if exists public.partnerships_superseded_idx;
drop index if exists public.brands_review_idx;
alter table public.partnerships drop constraint if exists partnerships_relationship_check;
alter table public.partnerships drop column if exists relationship, drop column if exists needs_review, drop column if exists sources,
  drop column if exists detector, drop column if exists status_reason, drop column if exists reviewed_by, drop column if exists reviewed_at;
alter table public.brands drop column if exists review_reason, drop column if exists junk_reason;
