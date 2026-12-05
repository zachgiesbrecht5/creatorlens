-- A deal is booked the day its contract is signed, not the day the creator says yes.
-- booked_at keeps meaning "booked", and from here on is only ever the contract's signing time
-- (an e-signature completing, the signed copy going back to the brand, or a date typed in by hand).
-- The creator's yes gets its own column so a deal can show as agreed while the contract is still out.
alter table projects add column if not exists accepted_at timestamptz;
