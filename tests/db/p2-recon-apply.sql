\set ON_ERROR_STOP 1
-- synthetic owner + accounts (local only)
insert into auth.users values ('00000000-0000-0000-0000-00000000000a'), ('00000000-0000-0000-0000-00000000000b');
insert into private.owner (user_id) values ('00000000-0000-0000-0000-00000000000a');
insert into accounts (id, name, balance, currency, type) values
 ('10000000-0000-0000-0000-000000000001','TEST CUR',0,'EUR','debit'),
 ('10000000-0000-0000-0000-000000000002','TEST SAV',0,'EUR','savings'),
 ('10000000-0000-0000-0000-000000000003','TEST MXS',0,'MXN','savings');

set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

insert into account_identifiers (account_id, kind, value) values ('10000000-0000-0000-0000-000000000001','iban_suffix','TEST01');
insert into inbox_files (id, storage_path, sha256, kind) values ('20000000-0000-0000-0000-000000000001','2026/x.csv', repeat('a',64), 'bank_csv_current');
insert into bank_statements (id, file_id, account_id, period_from, period_to) values ('30000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','10000000-0000-0000-0000-000000000001','2026-10-01','2026-10-31');
insert into bank_lines (id, file_id, statement_id, line_no, account_id, date, amount, currency, bank_ref, description) values
 ('40000000-0000-0000-0000-000000000001','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',1,'10000000-0000-0000-0000-000000000001','2026-10-15',-62.40,'EUR','r1','SUPER DEMO'),
 ('40000000-0000-0000-0000-000000000002','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',2,'10000000-0000-0000-0000-000000000001','2026-10-12',-18.00,'EUR','r2','PARKING CITY'),
 ('40000000-0000-0000-0000-000000000003','20000000-0000-0000-0000-000000000001','30000000-0000-0000-0000-000000000001',3,'10000000-0000-0000-0000-000000000001','2026-10-22',-9.90,'EUR','r3','COFFEE');

-- T1 currency guard
do $$ begin
  begin
    insert into bank_lines (file_id, line_no, account_id, date, amount, currency, bank_ref) values ('20000000-0000-0000-0000-000000000001',9,'10000000-0000-0000-0000-000000000001','2026-10-01',-1,'MXN','rx');
    raise exception 'T1 FAIL';
  exception when check_violation then raise notice 'T1 ok: currency guard';
  end;
end $$;
-- T1b duplicate bank_ref refused
do $$ begin
  begin
    insert into bank_lines (file_id, line_no, account_id, date, amount, currency, bank_ref) values ('20000000-0000-0000-0000-000000000001',10,'10000000-0000-0000-0000-000000000001','2026-10-15',-62.40,'EUR','r1');
    raise exception 'T1b FAIL';
  exception when unique_violation then raise notice 'T1b ok: same bank_ref refused';
  end;
end $$;

-- T2 mismatch(amount): apply, then undo
insert into transactions (id, date, type, account_id, category, amount, source, status) values
 ('50000000-0000-0000-0000-000000000001','2026-10-15','Expense','10000000-0000-0000-0000-000000000001','Super',62.04,'manual','confirmed');
insert into recon_proposals (id, kind, dedupe_key, month, matcher_version, fix) values
 ('60000000-0000-0000-0000-000000000001','mismatch','k1','2026-10-01','t',
  '[{"op":"patch_tx","id":"50000000-0000-0000-0000-000000000001","expect":{"amount":62.04},"set":{"amount":62.40}},
    {"op":"link","line_id":"40000000-0000-0000-0000-000000000001","tx_id":"50000000-0000-0000-0000-000000000001","leg":"from"}]');
select recon_apply('60000000-0000-0000-0000-000000000001') is not null as applied \gset
do $$ begin
  assert (select amount from transactions where id='50000000-0000-0000-0000-000000000001') = 62.40, 'T2 amount';
  assert (select tx_id from bank_lines where id='40000000-0000-0000-0000-000000000001') = '50000000-0000-0000-0000-000000000001', 'T2 link';
  assert (select status from recon_proposals where id='60000000-0000-0000-0000-000000000001') = 'accepted', 'T2 status';
  raise notice 'T2 ok: mismatch applied';
end $$;
select recon_undo('60000000-0000-0000-0000-000000000001') is not null as undone \gset
do $$ begin
  assert (select amount from transactions where id='50000000-0000-0000-0000-000000000001') = 62.04, 'T2u amount';
  assert (select tx_id from bank_lines where id='40000000-0000-0000-0000-000000000001') is null, 'T2u unlink';
  assert (select status from recon_proposals where id='60000000-0000-0000-0000-000000000001') = 'open', 'T2u status';
  raise notice 'T2u ok: undo restored amount, link and status';
end $$;

-- T3 stale: the owner edits the entry, the proposal is refused and stays open
update transactions set amount = 63 where id='50000000-0000-0000-0000-000000000001';
do $$ begin
  begin
    perform recon_apply('60000000-0000-0000-0000-000000000001');
    raise exception 'T3 FAIL';
  exception when serialization_failure then raise notice 'T3 ok: stale refused (%)', sqlerrm;
  end;
  assert (select status from recon_proposals where id='60000000-0000-0000-0000-000000000001') = 'open', 'T3 open';
  assert (select amount from transactions where id='50000000-0000-0000-0000-000000000001') = 63, 'T3 untouched';
end $$;

-- T4 missing_in_app with an owner edit (category), insert + link $0 + learn_rule; trigger fills names
insert into recon_proposals (id, kind, dedupe_key, month, matcher_version, fix) values
 ('60000000-0000-0000-0000-000000000002','missing_in_app','k2','2026-10-01','t',
  '[{"op":"insert_tx","values":{"date":"2026-10-12","type":"Expense","account_id":"10000000-0000-0000-0000-000000000001","category":"Otros","amount":18.00,"notes":"PARKING CITY","source":"bank_csv","bank_ref":"r2"}},
    {"op":"link","line_id":"40000000-0000-0000-0000-000000000002","tx_id":"$0","leg":"from"},
    {"op":"learn_rule","key":"NAME:PARKING CITY","type":"Expense","category":"Otros"}]');
select recon_apply('60000000-0000-0000-0000-000000000002',
  '[{"op":"insert_tx","values":{"date":"2026-10-12","type":"Expense","account_id":"10000000-0000-0000-0000-000000000001","category":"Transporte","amount":18.00,"notes":"PARKING CITY","source":"bank_csv","bank_ref":"r2"}},
    {"op":"link","line_id":"40000000-0000-0000-0000-000000000002","tx_id":"$0","leg":"from"},
    {"op":"learn_rule","key":"NAME:PARKING CITY","type":"Expense","category":"Transporte"}]') is not null as a4 \gset
do $$ declare t record; begin
  select * into t from transactions where bank_ref='r2';
  assert t.category='Transporte' and t.status='confirmed' and t.from_account='TEST CUR' and t.month_year='Oct-26' and t.currency='EUR', 'T4 row';
  assert (select tx_id from bank_lines where id='40000000-0000-0000-0000-000000000002') = t.id, 'T4 link';
  assert (select hits from recon_rules where key='NAME:PARKING CITY' and category='Transporte') = 1, 'T4 rule';
  assert (select applied->>'edited' from recon_proposals where id='60000000-0000-0000-0000-000000000002') = 'true', 'T4 edited';
  raise notice 'T4 ok: insert + link $0 + learn_rule, names/month/currency from the trigger (month %)', t.month_year;
end $$;
select recon_undo('60000000-0000-0000-0000-000000000002') is not null as u4 \gset
do $$ begin
  assert not exists (select 1 from transactions where bank_ref='r2'), 'T4u row gone';
  assert not exists (select 1 from recon_rules where key='NAME:PARKING CITY'), 'T4u rule gone';
  raise notice 'T4u ok: undo removed the row and the rule';
end $$;

-- T5 duplicate: delete a linked twin, undo restores it with its link
insert into transactions (id, date, type, account_id, category, amount, source, status) values
 ('50000000-0000-0000-0000-000000000005','2026-10-22','Expense','10000000-0000-0000-0000-000000000001','Cafe / Antojos',9.90,'1money','confirmed');
update bank_lines set tx_id='50000000-0000-0000-0000-000000000005', tx_leg='from', link_kind='matched' where id='40000000-0000-0000-0000-000000000003';
insert into recon_proposals (id, kind, dedupe_key, month, matcher_version, fix) values
 ('60000000-0000-0000-0000-000000000005','duplicate','k5','2026-10-01','t',
  '[{"op":"delete_tx","id":"50000000-0000-0000-0000-000000000005","expect":{"amount":9.90,"status":"confirmed"}}]');
select recon_apply('60000000-0000-0000-0000-000000000005') is not null as a5 \gset
do $$ begin
  assert not exists (select 1 from transactions where id='50000000-0000-0000-0000-000000000005'), 'T5 deleted';
  assert (select tx_id from bank_lines where id='40000000-0000-0000-0000-000000000003') is null, 'T5 line unlinked by FK';
  assert (select tx_leg || '/' || link_kind from bank_lines where id='40000000-0000-0000-0000-000000000003') = 'from/matched', 'T5 FK set null keeps leg and kind';
end $$;
select recon_undo('60000000-0000-0000-0000-000000000005') is not null as u5 \gset
do $$ begin
  assert (select status from transactions where id='50000000-0000-0000-0000-000000000005') = 'confirmed', 'T5u restored';
  assert (select link_kind from bank_lines where id='40000000-0000-0000-0000-000000000003') = 'matched', 'T5u relinked as matched';
  raise notice 'T5 ok: delete + undo restores the row and its matched link';
end $$;

-- T6 recurring_match: expected -> confirmed with the bank date, recurring_due kept
insert into recurring_rules (id, type, account_id, category, amount, start_date) values ('70000000-0000-0000-0000-000000000001','Expense','10000000-0000-0000-0000-000000000001','Suscripciones',12.99,'2026-01-06');
insert into transactions (id, date, type, account_id, category, amount, source, status, recurring_id, recurring_due) values
 ('50000000-0000-0000-0000-000000000006','2026-10-06','Expense','10000000-0000-0000-0000-000000000001','Suscripciones',12.99,'recurring','expected','70000000-0000-0000-0000-000000000001','2026-10-06');
insert into recon_proposals (id, kind, dedupe_key, month, matcher_version, fix) values
 ('60000000-0000-0000-0000-000000000006','recurring_match','k6','2026-10-01','t',
  '[{"op":"patch_tx","id":"50000000-0000-0000-0000-000000000006","expect":{"status":"expected"},"set":{"status":"confirmed","date":"2026-10-04","amount":13.49}}]');
select recon_apply('60000000-0000-0000-0000-000000000006') is not null as a6 \gset
do $$ declare t record; begin
  select * into t from transactions where id='50000000-0000-0000-0000-000000000006';
  assert t.status='confirmed' and t.date='2026-10-04' and t.amount=13.49 and t.recurring_due='2026-10-06', 'T6';
  raise notice 'T6 ok: recurring confirmed, recurring_due kept';
end $$;
select recon_undo('60000000-0000-0000-0000-000000000006') is not null as u6 \gset
do $$ begin
  assert (select status from transactions where id='50000000-0000-0000-0000-000000000006') = 'expected', 'T6u back to expected';
  raise notice 'T6u ok: undo puts it back to expected';
end $$;

-- T11 transfer_pair: one inserted transfer, both bank lines linked (from / to); Undo removes it and frees both lines
insert into bank_lines (id, file_id, line_no, account_id, date, amount, currency, bank_ref) values
 ('40000000-0000-0000-0000-000000000011','20000000-0000-0000-0000-000000000001',20,'10000000-0000-0000-0000-000000000001','2026-10-20',-250,'EUR','r20'),
 ('40000000-0000-0000-0000-000000000012','20000000-0000-0000-0000-000000000001',21,'10000000-0000-0000-0000-000000000002','2026-10-20',250,'EUR','r21');
insert into recon_proposals (id, kind, dedupe_key, month, matcher_version, fix) values
 ('60000000-0000-0000-0000-000000000011','transfer_pair','k11','2026-10-01','t',
  '[{"op":"insert_tx","values":{"date":"2026-10-20","type":"Transfer","account_id":"10000000-0000-0000-0000-000000000001","to_account_id":"10000000-0000-0000-0000-000000000002","amount":250,"source":"bank_csv"}},
    {"op":"link","line_id":"40000000-0000-0000-0000-000000000011","tx_id":"$0","leg":"from"},
    {"op":"link","line_id":"40000000-0000-0000-0000-000000000012","tx_id":"$0","leg":"to"}]');
select recon_apply('60000000-0000-0000-0000-000000000011') is not null as a11 \gset
do $$ declare t record; begin
  select * into t from transactions where type='Transfer' and amount=250 and account_id='10000000-0000-0000-0000-000000000001';
  assert t.id is not null and t.to_account_id='10000000-0000-0000-0000-000000000002' and t.status='confirmed' and t.category='TEST SAV', 'T11 transfer';
  assert (select tx_id||'/'||tx_leg||'/'||link_kind from bank_lines where id='40000000-0000-0000-0000-000000000011') = t.id||'/from/accepted', 'T11 from link';
  assert (select tx_id||'/'||tx_leg||'/'||link_kind from bank_lines where id='40000000-0000-0000-0000-000000000012') = t.id||'/to/accepted', 'T11 to link';
end $$;
select recon_undo('60000000-0000-0000-0000-000000000011') is not null as u11 \gset
do $$ begin
  assert not exists (select 1 from transactions where type='Transfer' and amount=250), 'T11u transfer removed';
  assert (select count(*) from bank_lines where id in ('40000000-0000-0000-0000-000000000011','40000000-0000-0000-0000-000000000012') and tx_id is null) = 2, 'T11u lines free';
  raise notice 'T11 ok: transfer pair inserted with two links; undo frees both lines';
end $$;

-- T11b needs_amount: the stored fix has no amount and is refused; the owner's typed amount (p_fix) applies, amount2 comes from the pesos line
insert into bank_lines (id, file_id, line_no, account_id, date, amount, currency, bank_ref) values
 ('40000000-0000-0000-0000-000000000013','20000000-0000-0000-0000-000000000001',22,'10000000-0000-0000-0000-000000000003','2026-10-19',500,'MXN','r22');
insert into recon_proposals (id, kind, dedupe_key, month, matcher_version, fix) values
 ('60000000-0000-0000-0000-000000000012','transfer_pair','k12','2026-10-01','t',
  '[{"op":"insert_tx","values":{"date":"2026-10-19","type":"Transfer","account_id":"10000000-0000-0000-0000-000000000001","to_account_id":"10000000-0000-0000-0000-000000000003","amount":null,"amount2":500,"source":"bank_csv"}},
    {"op":"link","line_id":"40000000-0000-0000-0000-000000000013","tx_id":"$0","leg":"to"}]');
do $$ begin
  begin perform recon_apply('60000000-0000-0000-0000-000000000012'); raise exception 'T11b FAIL';
  exception when not_null_violation or check_violation then null; end;
  assert (select status from recon_proposals where id='60000000-0000-0000-0000-000000000012') = 'open', 'T11b stays open';
end $$;
select recon_apply('60000000-0000-0000-0000-000000000012',
  '[{"op":"insert_tx","values":{"date":"2026-10-19","type":"Transfer","account_id":"10000000-0000-0000-0000-000000000001","to_account_id":"10000000-0000-0000-0000-000000000003","amount":24.50,"amount2":500,"source":"bank_csv"}},
    {"op":"link","line_id":"40000000-0000-0000-0000-000000000013","tx_id":"$0","leg":"to"}]') is not null as a12 \gset
do $$ declare t record; begin
  select * into t from transactions where type='Transfer' and to_account_id='10000000-0000-0000-0000-000000000003';
  assert t.amount=24.50 and t.amount2=500 and t.currency='EUR', 'T11b amounts (euros typed, pesos from the bank, nothing converted)';
  assert (select tx_leg from bank_lines where id='40000000-0000-0000-0000-000000000013') = 'to', 'T11b to leg';
  assert (select (applied->>'edited')::boolean from recon_proposals where id='60000000-0000-0000-0000-000000000012'), 'T11b edited flag';
  raise notice 'T11b ok: amount typed by the owner applies; the stored fix without an amount is refused';
end $$;

-- T12 mismatch(account): patch the account, then link on the new account; the trigger refreshes the legacy name; undo restores
insert into transactions (id, date, type, account_id, category, amount, source, status, notes) values
 ('50000000-0000-0000-0000-000000000012','2026-10-05','Expense','10000000-0000-0000-0000-000000000002','Gym',15.00,'manual','confirmed','gym vida');
insert into bank_lines (id, file_id, line_no, account_id, date, amount, currency, bank_ref) values
 ('40000000-0000-0000-0000-000000000014','20000000-0000-0000-0000-000000000001',23,'10000000-0000-0000-0000-000000000001','2026-10-05',-15,'EUR','r23');
insert into recon_proposals (id, kind, dedupe_key, month, matcher_version, fix) values
 ('60000000-0000-0000-0000-000000000013','mismatch','k13','2026-10-01','t',
  '[{"op":"patch_tx","id":"50000000-0000-0000-0000-000000000012","expect":{"status":"confirmed","account_id":"10000000-0000-0000-0000-000000000002"},"set":{"account_id":"10000000-0000-0000-0000-000000000001"}},
    {"op":"link","line_id":"40000000-0000-0000-0000-000000000014","tx_id":"50000000-0000-0000-0000-000000000012","leg":"from"}]');
select recon_apply('60000000-0000-0000-0000-000000000013') is not null as a13 \gset
do $$ begin
  assert (select account_id||'/'||from_account from transactions where id='50000000-0000-0000-0000-000000000012') = '10000000-0000-0000-0000-000000000001/TEST CUR', 'T12 moved';
  assert (select tx_id from bank_lines where id='40000000-0000-0000-0000-000000000014') = '50000000-0000-0000-0000-000000000012', 'T12 linked';
end $$;
select recon_undo('60000000-0000-0000-0000-000000000013') is not null as u13 \gset
do $$ begin
  assert (select account_id from transactions where id='50000000-0000-0000-0000-000000000012') = '10000000-0000-0000-0000-000000000002', 'T12u back';
  assert (select tx_id from bank_lines where id='40000000-0000-0000-0000-000000000014') is null, 'T12u unlinked';
  raise notice 'T12 ok: account fixed and linked; undo restores both';
end $$;

-- T13 opening_anchor: add_anchor, and Undo deletes it
insert into recon_proposals (id, kind, dedupe_key, month, matcher_version, fix) values
 ('60000000-0000-0000-0000-000000000014','opening_anchor','k14','2026-10-01','t',
  '[{"op":"add_anchor","account_id":"10000000-0000-0000-0000-000000000001","as_of":"2026-09-30","balance":1000,"kind":"opening"}]');
select recon_apply('60000000-0000-0000-0000-000000000014') is not null as a14 \gset
do $$ begin
  assert (select balance from balance_anchors where account_id='10000000-0000-0000-0000-000000000001' and kind='opening') = 1000, 'T13 anchor';
end $$;
select recon_undo('60000000-0000-0000-0000-000000000014') is not null as u14 \gset
do $$ begin
  assert not exists (select 1 from balance_anchors where account_id='10000000-0000-0000-0000-000000000001'), 'T13u anchor removed';
  raise notice 'T13 ok: opening balance anchor added; undo removes it';
end $$;

-- T7 forbidden operations
do $$ declare f text; begin
  foreach f in array array[
    '[{"op":"insert_tx","values":{"date":"2026-10-01","type":"Expense","account_id":"10000000-0000-0000-0000-000000000001","category":"X","amount":1,"from_account":"TEST CUR"}}]',
    '[{"op":"insert_tx","values":{"date":"2026-10-01","type":"Expense","account_id":"10000000-0000-0000-0000-000000000001","category":"X","amount":1,"currency":"MXN"}}]',
    '[{"op":"patch_tx","id":"50000000-0000-0000-0000-000000000001","set":{"status":"expected"}}]',
    '[{"op":"patch_tx","id":"50000000-0000-0000-0000-000000000001","set":{"month_year":"Ene-26"}}]',
    '[{"op":"restore_tx","row":{}}]',
    '[{"op":"unlink","line_id":"40000000-0000-0000-0000-000000000003"}]',
    '[{"op":"sql","q":"drop table transactions"}]',
    '[{"op":"link","line_id":"40000000-0000-0000-0000-000000000002","tx_id":"50000000-0000-0000-0000-000000000001","leg":"to"}]'] loop
    begin
      perform recon_apply('60000000-0000-0000-0000-000000000001', f::jsonb);
      raise exception 'T7 FAIL: %', f;
    exception when invalid_parameter_value or check_violation then null;
    end;
  end loop;
  assert (select status from recon_proposals where id='60000000-0000-0000-0000-000000000001') = 'open', 'T7 still open';
  raise notice 'T7 ok: 8 forbidden fixes refused, nothing applied';
end $$;

-- T8 another signed-in user sees nothing and cannot apply
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000b';
do $$ begin
  assert (select count(*) from bank_lines) = 0 and (select count(*) from recon_proposals) = 0
     and (select count(*) from account_identifiers) = 0 and (select count(*) from balance_anchors) = 0, 'T8 rows visible';
  begin
    perform recon_apply('60000000-0000-0000-0000-000000000001');
    raise exception 'T8 FAIL';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into recon_rules (key, type, category) values ('NAME:X','Expense','Otros');
    raise exception 'T8 FAIL insert';
  exception when insufficient_privilege then null;
  end;
  raise notice 'T8 ok: non-owner sees 0 rows, cannot apply or insert';
end $$;

-- T9 anon: no table access, no function
reset role; set role anon;
do $$ declare t text; begin
  foreach t in array array['account_identifiers','inbox_files','bank_statements','bank_lines','recon_rules','recon_proposals','balance_anchors','balance_checks'] loop
    begin execute format('select 1 from public.%I limit 1', t); raise exception 'T9 FAIL %', t;
    exception when insufficient_privilege then null; end;
  end loop;
  begin perform public.recon_apply('60000000-0000-0000-0000-000000000001'); raise exception 'T9 FAIL fn';
  exception when insufficient_privilege then null; end;
  raise notice 'T9 ok: anon refused on 8 tables and on recon_apply';
end $$;
reset role;
-- T10 truncate revoked for authenticated
select has_table_privilege('authenticated','public.bank_lines','TRUNCATE') as trunc_bank_lines,
       has_table_privilege('authenticated','public.recon_proposals','TRUNCATE') as trunc_props,
       has_function_privilege('anon','public.recon_undo(uuid)','EXECUTE') as anon_undo;
