-- P1: every account has a type once the owner has set them (data written
-- directly to the database, not in this repo).
alter table public.accounts alter column type set not null;
