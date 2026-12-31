\set ON_ERROR_STOP 1
-- owner_edited_at: nullable timestamptz, owner only, anon refused; a deleted entry re-inserted without the derived columns
-- is the same row (the app's Undo of Delete). Synthetic data, local only. Runs after the other db tests; owner ...0a, other ...0b.
insert into private.owner (user_id) select '00000000-0000-0000-0000-00000000000a' where not exists (select 1 from private.owner);
insert into public.accounts (id, name, balance, currency, type) values ('73000000-0000-0000-0000-000000000001','TEST R3',0,'EUR','debit');
do $$ declare c record; begin
  select data_type, is_nullable, column_default into c from information_schema.columns
   where table_schema = 'public' and table_name = 'transactions' and column_name = 'owner_edited_at';
  if not found then raise exception 'owner_edited_at is missing'; end if;
  if c.data_type <> 'timestamp with time zone' or c.is_nullable <> 'YES' or c.column_default is not null then raise exception 'owner_edited_at: % % %', c.data_type, c.is_nullable, c.column_default; end if;
  raise notice 'round3: owner_edited_at is a nullable timestamptz';
end $$;

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
do $$ declare before jsonb; after jsonb; n int; begin
  insert into transactions (id, date, type, account_id, category, amount, notes, tags, source)
    values ('73000000-0000-0000-0000-000000000002', '2026-03-10', 'Expense', '73000000-0000-0000-0000-000000000001', 'Super', 12.30, 'synthetic', 'x', 'manual');
  if (select owner_edited_at from transactions where id = '73000000-0000-0000-0000-000000000002') is not null then raise exception 'a new row is not null'; end if;
  update transactions set owner_edited_at = now() where id = '73000000-0000-0000-0000-000000000002';
  get diagnostics n = row_count; if n <> 1 then raise exception 'owner cannot set it'; end if;
  select to_jsonb(t) into before from transactions t where id = '73000000-0000-0000-0000-000000000002';
  delete from transactions where id = '73000000-0000-0000-0000-000000000002';
  insert into transactions select * from jsonb_populate_record(null::transactions, before - 'from_account' - 'currency' - 'month_year');
  select to_jsonb(t) into after from transactions t where id = '73000000-0000-0000-0000-000000000002';
  if after is distinct from before then raise exception 'delete + re-insert changed the row: % / %', before, after; end if;
  raise notice 'round3: owner can set owner_edited_at; a re-inserted row is identical';
end $$;

set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ declare n int; begin
  select count(*) into n from transactions where owner_edited_at is not null; if n <> 0 then raise exception 'non-owner reads % rows', n; end if;
  update transactions set owner_edited_at = null where id = '73000000-0000-0000-0000-000000000002';
  get diagnostics n = row_count; if n <> 0 then raise exception 'non-owner changed % rows', n; end if;
  raise notice 'round3: another signed-in user neither reads nor writes it';
end $$;
reset role;

set role anon;
do $$ begin
  begin perform owner_edited_at from transactions; raise exception 'anon can read owner_edited_at';
  exception when insufficient_privilege then null; end;
  begin update transactions set owner_edited_at = now(); raise exception 'anon can write owner_edited_at';
  exception when insufficient_privilege then null; end;
  raise notice 'round3: anon refused';
end $$;
reset role;
