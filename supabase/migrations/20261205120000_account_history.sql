-- Account history before the app's own records (Wealth view, docs/dashboard-plan.md items 7–10).
-- One row = money moved in/out of an account on a date ('flow', signed: + in, − out), or what the
-- account was worth at the end of a date ('value'). Used for the time before an account's entries
-- exist in `transactions` (and later for month-end values, item 13). No data in this file.
create table if not exists public.account_history (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references public.accounts(id) on delete cascade,
  date        date not null,
  kind        text not null check (kind in ('flow','value')),
  amount      numeric(14,2) not null,
  note        text,
  created_at  timestamptz not null default now(),
  constraint account_history_value_positive check (kind <> 'value' or amount >= 0)
);
create index if not exists account_history_acct_date on public.account_history (account_id, date);
create unique index if not exists account_history_one_value_per_day on public.account_history (account_id, date) where kind = 'value';

-- RLS: owner only, same pattern as P0 / P2
alter table public.account_history enable row level security;
revoke all on public.account_history from anon, public;
revoke truncate, references, trigger on public.account_history from authenticated;
grant select, insert, update, delete on public.account_history to authenticated;
drop policy if exists owner_all on public.account_history;
create policy owner_all on public.account_history for all to authenticated
  using ((select private.is_owner())) with check ((select private.is_owner()));
