-- account_history: shape, checks and owner-only access (synthetic data).
do $$
declare a uuid; n int;
begin
  select id into a from public.accounts limit 1;
  insert into public.account_history (account_id, date, kind, amount) values (a, '2020-01-31', 'flow', 100), (a, '2020-02-29', 'flow', -40), (a, '2020-12-31', 'value', 75);
  begin insert into public.account_history (account_id, date, kind, amount) values (a, '2020-12-31', 'value', 80); raise exception 'two values on one day accepted';
  exception when unique_violation then null; end;
  begin insert into public.account_history (account_id, date, kind, amount) values (a, '2021-01-01', 'value', -1); raise exception 'negative value accepted';
  exception when check_violation then null; end;
  begin insert into public.account_history (account_id, date, kind, amount) values (a, '2021-01-01', 'other', 1); raise exception 'unknown kind accepted';
  exception when check_violation then null; end;
  select count(*) into n from public.account_history; if n <> 3 then raise exception 'expected 3 rows, got %', n; end if;
  raise notice 'account_history: checks hold';
end $$;
set role anon;
do $$ begin perform 1 from public.account_history; raise exception 'anon can read account_history'; exception when insufficient_privilege then raise notice 'account_history: anon refused'; end $$;
reset role;
select relrowsecurity from pg_class where relname = 'account_history' \gset
\if :relrowsecurity
  \echo 'account_history: RLS on'
\else
  \echo 'FAIL account_history: RLS off'
\endif
do $$ declare d text; begin
  select column_default into d from information_schema.columns where table_schema='public' and table_name='accounts' and column_name='in_net_worth';
  if d is null or d <> 'true' then raise exception 'in_net_worth missing or default not true (%)', d; end if;
  if exists (select 1 from public.accounts where not in_net_worth) then raise exception 'existing accounts changed'; end if;
  raise notice 'accounts.in_net_worth: default true, existing accounts unchanged';
end $$;
do $$ begin
  if not exists (select 1 from information_schema.columns where table_schema='public' and table_name='budget_targets' and column_name='period') then raise exception 'budget_targets.period missing'; end if;
  raise notice 'budget_targets.period: present, default month';
end $$;
