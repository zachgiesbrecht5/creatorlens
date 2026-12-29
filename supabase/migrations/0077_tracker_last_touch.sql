-- The outreach log keeps follow-ups in their own columns, so "date sent" alone understates when a brand last heard from us.
-- last_touch is the latest of the first email and its follow-ups; anything asking "have we written to them lately" reads this.
alter table tracker_rows add column if not exists last_touch date;
