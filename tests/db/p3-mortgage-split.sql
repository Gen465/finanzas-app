\set ON_ERROR_STOP 1
-- P3: the mortgage_split proposal kind. Synthetic data only. Runs after the P2 checks on the same throwaway database.
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

insert into inbox_files (id, storage_path, sha256, kind) values ('20000000-0000-0000-0000-0000000000a1','2026/m.csv', repeat('b',64), 'bank_csv_current');
insert into bank_statements (id, file_id, account_id, period_from, period_to) values ('30000000-0000-0000-0000-0000000000a1','20000000-0000-0000-0000-0000000000a1','10000000-0000-0000-0000-000000000001','2026-10-01','2026-10-31');
insert into bank_lines (id, file_id, statement_id, line_no, account_id, date, amount, currency, bank_ref, description) values
 ('40000000-0000-0000-0000-0000000000a1','20000000-0000-0000-0000-0000000000a1','30000000-0000-0000-0000-0000000000a1',1,'10000000-0000-0000-0000-000000000001','2026-10-02',-1000.00,'EUR','mtg1','LENDER DEMO');

-- P3-1 the kind is accepted, an unknown kind is still refused
do $$ begin
  insert into recon_proposals (id, kind, dedupe_key, month, matcher_version, fix) values
   ('60000000-0000-0000-0000-0000000000a1','mortgage_split','mortgage_split||40000000-0000-0000-0000-0000000000a1||','2026-10-01','t+m1',
    '[{"op":"insert_tx","values":{"date":"2026-10-02","type":"Expense","account_id":"10000000-0000-0000-0000-000000000001","category":"Mortgage Principal","amount":700.00,"source":"bank_csv","bank_ref":"mtg1"}},
      {"op":"insert_tx","values":{"date":"2026-10-02","type":"Expense","account_id":"10000000-0000-0000-0000-000000000001","category":"Mortgage Interest","amount":300.00,"source":"bank_csv","bank_ref":"mtg1#int"}},
      {"op":"link","line_id":"40000000-0000-0000-0000-0000000000a1","tx_id":"$0","leg":"from"}]');
  begin
    insert into recon_proposals (kind, dedupe_key, month, matcher_version) values ('nonsense','x','2026-10-01','t');
    raise exception 'P3-1 FAIL: unknown kind accepted';
  exception when check_violation then raise notice 'P3-1 ok: mortgage_split accepted, unknown kind still refused';
  end;
end $$;

-- P3-2 Accept makes both entries (they add up to the payment) and links the line to the principal; Undo removes everything
select recon_apply('60000000-0000-0000-0000-0000000000a1') is not null as a \gset
do $$ begin
  assert (select sum(amount) from transactions where bank_ref in ('mtg1','mtg1#int')) = 1000.00, 'P3-2 parts add up';
  assert (select count(*) from transactions where bank_ref in ('mtg1','mtg1#int') and category like 'Mortgage%' and status='confirmed') = 2, 'P3-2 two entries';
  assert (select t.category from bank_lines l join transactions t on t.id = l.tx_id where l.id='40000000-0000-0000-0000-0000000000a1') = 'Mortgage Principal', 'P3-2 linked to principal';
  assert (select status from recon_proposals where id='60000000-0000-0000-0000-0000000000a1') = 'accepted', 'P3-2 accepted';
end $$;
select recon_undo('60000000-0000-0000-0000-0000000000a1') is not null as u \gset
do $$ begin
  assert not exists (select 1 from transactions where bank_ref in ('mtg1','mtg1#int')), 'P3-2u entries removed';
  assert (select tx_id from bank_lines where id='40000000-0000-0000-0000-0000000000a1') is null, 'P3-2u unlinked';
  assert (select status from recon_proposals where id='60000000-0000-0000-0000-0000000000a1') = 'open', 'P3-2u reopened';
  raise notice 'P3-2 ok: split applied (two entries, one link); undo removes both';
end $$;
