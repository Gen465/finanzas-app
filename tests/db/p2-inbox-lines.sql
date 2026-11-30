\set ON_ERROR_STOP 1
-- Inbox upload path (synthetic, local only): what PostgREST sends for `on_conflict=account_id,bank_ref` + ignore-duplicates,
-- including lines with no account (account_id null), and the cascades the Inbox delete relies on.
-- runs after p2-recon-apply.sql in the same database: reuses its owner (user ...0a); counts below are scoped to this file's ids
insert into accounts (id, name, balance, currency, type) values ('11000000-0000-0000-0000-000000000001','TEST CUR2',0,'EUR','debit');
set role authenticated;
set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';

insert into inbox_files (id, storage_path, sha256, kind) values
 ('21000000-0000-0000-0000-000000000001','2026/a.csv', repeat('b',64), 'bank_csv_current'),
 ('21000000-0000-0000-0000-000000000002','2026/b.csv', repeat('c',64), 'bank_csv_current');
insert into bank_statements (id, file_id, account_id, period_from, period_to) values
 ('31000000-0000-0000-0000-000000000001','21000000-0000-0000-0000-000000000001','11000000-0000-0000-0000-000000000001','2026-01-01','2026-01-05');

-- file A: one line with an account, one without
insert into bank_lines (file_id, statement_id, line_no, account_id, date, amount, currency, bank_ref) values
 ('21000000-0000-0000-0000-000000000001','31000000-0000-0000-0000-000000000001',1,'11000000-0000-0000-0000-000000000001','2026-01-05',-5,'EUR','b1:aaa'),
 ('21000000-0000-0000-0000-000000000001',null,2,null,'2026-01-04',-7,'EUR','b1:nnn');

-- file B overlaps both: ON CONFLICT (account_id, bank_ref) DO NOTHING must skip them (also the null-account one) and add the new line
do $$ declare n int; begin
  with ins as (
    insert into bank_lines (file_id, line_no, account_id, date, amount, currency, bank_ref) values
      ('21000000-0000-0000-0000-000000000002',1,'11000000-0000-0000-0000-000000000001','2026-01-05',-5,'EUR','b1:aaa'),
      ('21000000-0000-0000-0000-000000000002',2,null,'2026-01-04',-7,'EUR','b1:nnn'),
      ('21000000-0000-0000-0000-000000000002',3,'11000000-0000-0000-0000-000000000001','2026-01-06',-9,'EUR','b1:new')
    on conflict (account_id, bank_ref) do nothing returning id)
  select count(*) into n from ins;
  if n <> 1 then raise exception 'I1 FAIL: % rows inserted, expected 1', n; end if;
  raise notice 'I1 ok: overlapping export adds only the new line (also with a null account)';
end $$;

-- Re-parse: deleting a file's lines and inserting again works; lines owned by the other file are untouched
do $$ declare n int; begin
  delete from bank_lines where file_id = '21000000-0000-0000-0000-000000000002';
  select count(*) into n from bank_lines where file_id::text like '21%';
  if n <> 2 then raise exception 'I2 FAIL: % lines left', n; end if;
  raise notice 'I2 ok: re-parse deletes only the lines the file owns';
end $$;

-- Deleting the file removes its statements and lines
do $$ declare n int; begin
  delete from inbox_files where id = '21000000-0000-0000-0000-000000000001';
  select count(*) into n from bank_lines where file_id::text like '21%';
  if n <> 0 then raise exception 'I3 FAIL: % lines left', n; end if;
  select count(*) into n from bank_statements where file_id::text like '21%';
  if n <> 0 then raise exception 'I3 FAIL: % statements left', n; end if;
  raise notice 'I3 ok: deleting a file cascades to its statements and lines';
end $$;

-- the same file bytes twice are refused by the unique sha256
do $$ begin
  begin
    insert into inbox_files (storage_path, sha256, kind) values ('2026/c.csv', repeat('c',64), 'bank_csv_current');
    raise exception 'I4 FAIL';
  exception when unique_violation then raise notice 'I4 ok: same sha256 refused';
  end;
end $$;
