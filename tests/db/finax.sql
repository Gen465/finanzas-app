\set ON_ERROR_STOP 1
-- Finax tables: owner access, non-owner sees nothing, anon refused, constraints (synthetic data, local only).
-- Runs after the other db tests in the same database; owner user ...0a, other user ...0b.
insert into private.owner (user_id) select '00000000-0000-0000-0000-00000000000a' where not exists (select 1 from private.owner);
insert into public.accounts (id, name, balance, currency, type) values ('71000000-0000-0000-0000-000000000001','TEST FINAX',0,'EUR','debit');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ declare n int; begin
  if not (select private.is_owner()) then raise exception 'test owner is not the owner'; end if;
  insert into inv_securities (ticker, isin, name) values ('ETFA', 'XX0000000001', 'Test fund A'), ('ETF.B', 'XX0000000002', 'Test fund B');
  insert into inv_imports (id, account_id, kind, rows_new, rows_dup, summary_ok) values ('72000000-0000-0000-0000-000000000001','71000000-0000-0000-0000-000000000001','both',3,0,true);
  insert into inv_trades (account_id, date, ticker, side, shares, price, amount, import_id) values
    ('71000000-0000-0000-0000-000000000001','2024-01-10','ETFA','BUY',1.5,100,-150,'72000000-0000-0000-0000-000000000001'),
    ('71000000-0000-0000-0000-000000000001','2024-02-10','ETFA','SELL',0.5,110,55,'72000000-0000-0000-0000-000000000001');
  insert into inv_cash (account_id, date, kind, comment, amount, import_id) values ('71000000-0000-0000-0000-000000000001','2024-01-09','deposit','test',150,'72000000-0000-0000-0000-000000000001');
  insert into inv_prices (ticker, date, close, source) values ('ETFA','2024-01-10',100,'trade'),('ETFA','2024-02-10',110,'market');
  select count(*) into n from inv_trades; if n <> 2 then raise exception 'owner sees % trades', n; end if;
  select count(*) into n from inv_prices; if n <> 2 then raise exception 'owner sees % prices', n; end if;
  raise notice 'finax: owner can insert and select';
end $$;

-- constraints
do $$ begin
  begin insert into inv_trades (account_id, date, ticker, side, shares, price, amount) values ('71000000-0000-0000-0000-000000000001','2024-03-01','ETFA','HOLD',1,1,-1); raise exception 'bad side accepted';
  exception when check_violation then null; end;
  begin insert into inv_trades (account_id, date, ticker, side, shares, price, amount) values ('71000000-0000-0000-0000-000000000001','2024-03-01','ETFA','BUY',0,1,-1); raise exception 'zero shares accepted';
  exception when check_violation then null; end;
  begin insert into inv_trades (account_id, date, ticker, side, shares, price, amount) values ('71000000-0000-0000-0000-000000000001','2024-03-01','NOPE','BUY',1,1,-1); raise exception 'unknown ticker accepted';
  exception when foreign_key_violation then null; end;
  begin insert into inv_securities (ticker) values ('etf'); raise exception 'lowercase ticker accepted';
  exception when check_violation then null; end;
  begin insert into inv_securities (ticker) values ('TOOLONGTICKER1'); raise exception 'long ticker accepted';
  exception when check_violation then null; end;
  begin insert into inv_securities (ticker) values ('A B'); raise exception 'ticker with space accepted';
  exception when check_violation then null; end;
  begin insert into inv_cash (account_id, date, kind, amount) values ('71000000-0000-0000-0000-000000000001','2024-03-01','tip',1); raise exception 'bad cash kind accepted';
  exception when check_violation then null; end;
  begin insert into inv_prices (ticker, date, close, source) values ('ETFA','2024-03-01',0,'market'); raise exception 'zero close accepted';
  exception when check_violation then null; end;
  begin insert into inv_prices (ticker, date, close, source) values ('ETFA','2024-03-01',5,'guess'); raise exception 'bad source accepted';
  exception when check_violation then null; end;
  begin insert into inv_prices (ticker, date, close, source) values ('ETFA','2024-02-10',5,'market'); raise exception 'duplicate price accepted';
  exception when unique_violation then null; end;
  begin insert into inv_imports (account_id, kind) values ('71000000-0000-0000-0000-000000000001','other'); raise exception 'bad import kind accepted';
  exception when check_violation then null; end;
  raise notice 'finax: constraints reject bad side, shares, ticker, kinds, close, source';
end $$;

-- another signed-in user sees nothing and cannot write
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ declare t text; n int; begin
  foreach t in array array['inv_securities','inv_imports','inv_trades','inv_cash','inv_prices'] loop
    execute format('select count(*) from public.%I', t) into n;
    if n <> 0 then raise exception 'non-owner sees % rows in %', n, t; end if;
  end loop;
  begin insert into inv_securities (ticker) values ('EVIL'); raise exception 'non-owner insert accepted';
  exception when insufficient_privilege then null; end;
  raise notice 'finax: non-owner sees 0 rows and cannot insert';
end $$;

-- anon: no access
reset role; set role anon;
do $$ declare t text; begin
  foreach t in array array['inv_securities','inv_imports','inv_trades','inv_cash','inv_prices'] loop
    begin execute format('select 1 from public.%I limit 1', t); raise exception 'anon can read %', t;
    exception when insufficient_privilege then null; end;
  end loop;
  raise notice 'finax: anon refused on 5 tables';
end $$;
reset role;
do $$ declare t text; begin
  foreach t in array array['inv_securities','inv_imports','inv_trades','inv_cash','inv_prices'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'RLS off on %', t; end if;
  end loop;
  raise notice 'finax: RLS on for 5 tables';
end $$;
