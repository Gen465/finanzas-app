-- Finax (robo-advisor) holdings and prices, docs/finax-plan.md. Owner-only RLS. No data in this file.
create table if not exists public.inv_securities (
  ticker       text primary key check (ticker ~ '^[A-Z0-9.]{1,12}$'),
  isin         text,
  name         text,
  price_symbol text,
  currency     text not null default 'EUR',
  price_check  text
);

create table if not exists public.inv_imports (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references public.accounts(id) on delete cascade,
  at          timestamptz not null default now(),
  kind        text not null check (kind in ('trades','cash','both')),
  rows_new    int,
  rows_dup    int,
  summary_ok  boolean
);

create table if not exists public.inv_trades (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references public.accounts(id) on delete cascade,
  date        date not null,
  ticker      text not null references public.inv_securities(ticker),
  side        text not null check (side in ('BUY','SELL')),
  shares      numeric(18,6) not null check (shares > 0),
  price       numeric(14,4) not null,
  amount      numeric(14,2) not null,
  import_id   uuid references public.inv_imports(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists inv_trades_acct_date on public.inv_trades (account_id, date);

create table if not exists public.inv_cash (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references public.accounts(id) on delete cascade,
  date        date not null,
  kind        text not null check (kind in ('dividend','fee','withdrawal','deposit')),
  comment     text,
  amount      numeric(14,2) not null,
  import_id   uuid references public.inv_imports(id) on delete set null,
  created_at  timestamptz not null default now()
);
create index if not exists inv_cash_acct_date on public.inv_cash (account_id, date);

create table if not exists public.inv_prices (
  ticker      text not null references public.inv_securities(ticker) on delete cascade,
  date        date not null,
  close       numeric(14,4) not null check (close > 0),
  source      text not null check (source in ('market','trade')),
  fetched_at  timestamptz not null default now(),
  primary key (ticker, date)
);

-- RLS: owner only, same pattern as P0 / P2
do $$ declare t text; begin
  foreach t in array array['inv_securities','inv_imports','inv_trades','inv_cash','inv_prices'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, public', t);
    execute format('revoke truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format('create policy owner_all on public.%I for all to authenticated using ((select private.is_owner())) with check ((select private.is_owner()))', t);
  end loop;
end $$;
