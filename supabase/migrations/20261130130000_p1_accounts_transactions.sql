-- P1: accounts get type/currency/institution/sort/short_name; transactions get
-- account ids, transfer destination, source, bank_ref, status, recurring link;
-- new recurring_rules table. Owner-only RLS (same private.is_owner() as P0).
--
-- Nothing is dropped. The legacy name columns stay and are kept in sync by a
-- trigger, so the 1Money import (which writes names) and any old query keep
-- working:  transactions.from_account   <-> account_id
--           transactions.category (Transfer rows only) <-> to_account_id
-- This file contains no account names: backfills read them from the database.

-- ── accounts ────────────────────────────────────────────────────────────────
alter table public.accounts
  add column if not exists type        text,           -- set per account by the owner (data, not in this file)
  add column if not exists institution text,
  add column if not exists sort        integer not null default 0,
  add column if not exists short_name  text,
  add column if not exists archived    boolean not null default false;

update public.accounts set currency = 'EUR' where currency is null;
alter table public.accounts
  alter column currency set not null,
  add constraint accounts_currency_iso check (currency ~ '^[A-Z]{3}$'),
  add constraint accounts_type_check check (type in
    ('debit','savings','investment','credit_card','mortgage','property'));

-- sort + short_name from app_settings.account_config (group order, then position)
with cfg as (select value::jsonb j from public.app_settings where key = 'account_config'),
pos as (
  select a.name, (g.gi * 100 + n.ni * 10)::int as sort
  from cfg,
       jsonb_array_elements(cfg.j->'groups') with ordinality g(grp, gi),
       jsonb_array_elements_text(g.grp->'accounts') with ordinality n(name, ni)
       join public.accounts a on a.name = n.name
)
update public.accounts a set sort = pos.sort from pos where pos.name = a.name;

with cfg as (select value::jsonb j from public.app_settings where key = 'account_config')
update public.accounts a set short_name = s.value
from cfg, jsonb_each_text(cfg.j->'short') s
where s.key = a.name and a.short_name is null;

create index if not exists accounts_sort_idx on public.accounts (sort);

-- ── recurring_rules ─────────────────────────────────────────────────────────
create table if not exists public.recurring_rules (
  id             uuid primary key default gen_random_uuid(),
  type           text not null check (type in ('Expense','Income','Transfer')),
  account_id     uuid not null references public.accounts(id) on delete restrict,
  to_account_id  uuid references public.accounts(id) on delete restrict,
  category       text,
  sub_category   text,
  amount         numeric(14,2) not null check (amount > 0),
  notes          text,
  freq           text not null default 'monthly' check (freq in ('weekly','monthly','yearly')),
  interval_n     smallint not null default 1 check (interval_n between 1 and 24),
  day_of_month   smallint check (day_of_month between 1 and 31),   -- monthly/yearly; null = start_date's day; clamped to month end
  start_date     date not null,
  end_date       date,
  active         boolean not null default true,                      -- pause = false
  generated_until date,                                              -- expected entries exist up to this date
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint recurring_transfer_dest check ((type = 'Transfer') = (to_account_id is not null)),
  constraint recurring_transfer_distinct check (to_account_id is null or to_account_id <> account_id),
  constraint recurring_category_required check (type = 'Transfer' or category is not null),
  constraint recurring_dates check (end_date is null or end_date >= start_date)
);
create index if not exists recurring_rules_account_idx    on public.recurring_rules (account_id);
create index if not exists recurring_rules_to_account_idx on public.recurring_rules (to_account_id) where to_account_id is not null;

-- ── transactions: new columns ───────────────────────────────────────────────
alter table public.transactions
  add column if not exists account_id    uuid references public.accounts(id) on delete restrict,
  add column if not exists to_account_id uuid references public.accounts(id) on delete restrict,
  -- every existing row came from a 1Money import (the only write path so far)
  add column if not exists source        text not null default '1money',
  add column if not exists bank_ref      text,
  add column if not exists status        text not null default 'confirmed',
  add column if not exists recurring_id  uuid references public.recurring_rules(id) on delete set null,
  add column if not exists recurring_due date;     -- the scheduled date this expected entry stands for
alter table public.transactions alter column source set default 'manual';

-- backfill ids from names (verified before applying: every from_account and
-- every Transfer category matches exactly one account)
update public.transactions t set account_id = a.id
  from public.accounts a where a.name = t.from_account and t.account_id is null;
update public.transactions t set to_account_id = a.id
  from public.accounts a where t.type = 'Transfer' and a.name = t.category and t.to_account_id is null;

-- fails (and rolls the whole migration back) if any row could not be mapped
alter table public.transactions alter column account_id set not null;

alter table public.transactions
  add constraint transactions_type_check   check (type in ('Expense','Income','Transfer')),
  add constraint transactions_source_check check (source in ('manual','1money','bank_csv','pdf','screenshot','recurring')),
  add constraint transactions_status_check check (status in ('confirmed','expected','proposed')),
  add constraint transactions_transfer_dest check ((type = 'Transfer') = (to_account_id is not null)),
  add constraint transactions_transfer_distinct check (to_account_id is null or to_account_id <> account_id),
  add constraint transactions_recurring_due check (recurring_id is null or recurring_due is not null);

create index if not exists transactions_account_date_idx on public.transactions (account_id, date);
create index if not exists transactions_to_account_idx   on public.transactions (to_account_id, date) where to_account_id is not null;
create index if not exists transactions_month_year_idx   on public.transactions (month_year);
create index if not exists transactions_date_idx         on public.transactions (date);
create index if not exists transactions_open_status_idx  on public.transactions (status) where status <> 'confirmed';
create index if not exists transactions_recurring_idx    on public.transactions (recurring_id) where recurring_id is not null;
create unique index if not exists transactions_bank_ref_uniq  on public.transactions (account_id, bank_ref) where bank_ref is not null;
create unique index if not exists transactions_recurring_uniq on public.transactions (recurring_id, recurring_due) where recurring_id is not null;

-- ── sync trigger: ids <-> legacy names, currency, month_year ────────────────
create or replace function private.tx_sync()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  src record;
  dst record;
begin
  if tg_op = 'UPDATE' then
    -- a legacy writer changed the name only: re-resolve the id from it
    if new.account_id is not distinct from old.account_id and new.from_account is distinct from old.from_account then
      new.account_id := null;
    end if;
    if new.to_account_id is not distinct from old.to_account_id and new.category is distinct from old.category then
      new.to_account_id := null;
    end if;
  end if;

  -- source account
  if new.account_id is null then
    select id into new.account_id from public.accounts where name = new.from_account;
    if new.account_id is null then
      raise exception 'Unknown account: %', coalesce(new.from_account, '(none)') using errcode = '23503';
    end if;
  end if;
  select name, currency into src from public.accounts where id = new.account_id;
  new.from_account := src.name;
  new.currency     := src.currency;           -- amount is always in the source account's currency

  -- transfer destination (legacy: the destination name lives in category)
  if new.type = 'Transfer' then
    if new.to_account_id is null then
      select id into new.to_account_id from public.accounts where name = new.category;
      if new.to_account_id is null then
        raise exception 'Unknown transfer destination: %', coalesce(new.category, '(none)') using errcode = '23503';
      end if;
    end if;
    select name, currency into dst from public.accounts where id = new.to_account_id;
    new.category := dst.name;
    if dst.currency = src.currency then        -- amount2/currency2 only for cross-currency transfers
      new.amount2 := null; new.currency2 := null;
    else
      new.currency2 := dst.currency;           -- amount2 stays as given (null = not yet known)
    end if;
  else
    new.to_account_id := null;
  end if;

  -- month key (Ene-26 style) always follows the date
  new.month_year := (array['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'])
                      [extract(month from new.date)::int] || '-' || to_char(new.date, 'YY');
  return new;
end $$;
revoke all on function private.tx_sync() from public, anon;

drop trigger if exists tx_sync on public.transactions;
create trigger tx_sync before insert or update on public.transactions
  for each row execute function private.tx_sync();

-- renaming an account rewrites the legacy names; changing its currency is
-- done explicitly (see P1 step 4), not silently here
create or replace function private.accounts_rename_sync()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  update public.transactions set from_account = new.name where account_id = new.id;
  update public.transactions set category     = new.name where to_account_id = new.id;
  return new;
end $$;
revoke all on function private.accounts_rename_sync() from public, anon;

drop trigger if exists accounts_rename_sync on public.accounts;
create trigger accounts_rename_sync after update of name on public.accounts
  for each row when (old.name is distinct from new.name)
  execute function private.accounts_rename_sync();

-- ── RLS: owner only (same pattern as P0) ────────────────────────────────────
alter table public.recurring_rules enable row level security;
revoke all on public.recurring_rules from anon, public;
revoke truncate, references, trigger on public.recurring_rules from authenticated;
grant select, insert, update, delete on public.recurring_rules to authenticated;
create policy owner_all on public.recurring_rules for all to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));
