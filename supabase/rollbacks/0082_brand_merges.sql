-- Run supabase/ops/04-merge-second-records.undo.sql first if that script was used: without these functions it cannot be undone.
drop function if exists public.unmerge_brands(text);
drop function if exists public.merge_brands(text, text, text);
drop function if exists public.recount_brands(uuid[]);
drop table if exists public.brand_merge_log;
drop table if exists public.brand_merges;
