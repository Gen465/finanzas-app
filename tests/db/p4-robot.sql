\set ON_ERROR_STOP 1
-- P4 milestone 1 (synthetic, local only): the desktop robot can handle Inbox records and files, and nothing else.
-- Runs after p2-recon-apply.sql / p2-inbox-lines.sql: owner = user ...0a, other signed-in user = ...0b, robot = ...0c.
insert into auth.users values ('00000000-0000-0000-0000-00000000000c');
insert into private.robot (user_id) values ('00000000-0000-0000-0000-00000000000c');

-- an owner file in the waiting room, a bank file with a statement, and storage objects (as the owner / superuser)
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into inbox_files (id, storage_path, sha256, kind) values
 ('51000000-0000-0000-0000-000000000001','2026/p4a.jpg', repeat('d',64), 'other'),
 ('51000000-0000-0000-0000-000000000002','2026/p4b.csv', repeat('e',64), 'bank_csv_current');
reset role;
insert into storage.objects (bucket_id, name) values ('inbox','2026/p4a.jpg'), ('inbox','2026/p4b.csv');

-- helper: run a statement as a user, expect an error code (or 'ok')
create function pg_temp.try(uid text, stmt text) returns text language plpgsql as $$
begin
  execute format('set role %s', case when uid = 'anon' then 'anon' else 'authenticated' end);
  perform set_config('request.jwt.claim.sub', case when uid = 'anon' then '' else uid end, false);
  begin execute stmt; reset role; return 'ok';
  exception when others then reset role; return sqlstate; end;
end $$;
create function pg_temp.count_as(uid text, tbl text) returns bigint language plpgsql as $$
declare n bigint; begin
  execute format('set role %s', case when uid = 'anon' then 'anon' else 'authenticated' end);
  perform set_config('request.jwt.claim.sub', case when uid = 'anon' then '' else uid end, false);
  begin execute format('select count(*) from %s', tbl) into n; exception when insufficient_privilege then n := 0; end;
  reset role; return n; end $$;
grant execute on function pg_temp.try(text, text), pg_temp.count_as(text, text) to public;

do $$
declare ROB constant text := '00000000-0000-0000-0000-00000000000c'; OWN constant text := '00000000-0000-0000-0000-00000000000a';
        OTH constant text := '00000000-0000-0000-0000-00000000000b'; r text; n bigint; t text;
begin
  -- R1 the robot reads the Inbox rows and the storage objects
  if pg_temp.count_as(ROB, 'public.inbox_files') < 2 or pg_temp.count_as(ROB, 'storage.objects') < 2 then raise exception 'R1 FAIL'; end if;
  raise notice 'R1 ok: robot reads inbox_files and storage objects';
  -- R2 robot inserts a desktop row (non-bank kind, null storage_path with onedrive_path) and a bank drop under desktop/
  r := pg_temp.try(ROB, $q$insert into public.inbox_files (id, storage_path, onedrive_path, sha256, kind, origin, status) values ('51000000-0000-0000-0000-000000000003', null, 'Receipts/2026/12/test.jpg', repeat('f',64), 'receipt', 'desktop', 'uploaded')$q$);
  if r <> 'ok' then raise exception 'R2a FAIL %', r; end if;
  r := pg_temp.try(ROB, $q$insert into public.inbox_files (id, storage_path, sha256, kind, origin, status) values ('51000000-0000-0000-0000-000000000004', 'desktop/p4d.csv', repeat('1',64), 'other', 'desktop', 'uploaded')$q$);
  if r <> 'ok' then raise exception 'R2b FAIL %', r; end if;
  raise notice 'R2 ok: robot inserts desktop rows';
  -- R3 inserts the policy forbids: bank kind, origin app, status parsed, storage_path outside desktop/
  for t in select unnest(array[
    $q$insert into public.inbox_files (storage_path, sha256, kind, origin, status) values ('desktop/x1.csv', repeat('2',64), 'bank_csv_current', 'desktop', 'uploaded')$q$,
    $q$insert into public.inbox_files (storage_path, sha256, kind, origin, status) values ('desktop/x2.jpg', repeat('3',64), 'receipt', 'app', 'uploaded')$q$,
    $q$insert into public.inbox_files (storage_path, sha256, kind, origin, status) values ('desktop/x3.jpg', repeat('4',64), 'receipt', 'desktop', 'parsed')$q$,
    $q$insert into public.inbox_files (storage_path, sha256, kind, origin, status) values ('2026/x4.jpg', repeat('5',64), 'receipt', 'desktop', 'uploaded')$q$]) loop
    r := pg_temp.try(ROB, t);
    if r = 'ok' then raise exception 'R3 FAIL: allowed %', t; end if;
  end loop;
  raise notice 'R3 ok: robot inserts outside the rules are refused';
  -- R4 the robot files a row: onedrive_path, filed_at, doc_date, clear storage_path, classify a non-bank file
  r := pg_temp.try(ROB, $q$update public.inbox_files set onedrive_path = 'Receipts/2026/12/p4a.jpg', filed_at = now(), doc_date = '2026-12-01', kind = 'receipt', storage_path = null where id = '51000000-0000-0000-0000-000000000001'$q$);
  if r <> 'ok' then raise exception 'R4 FAIL %', r; end if;
  select count(*) into n from public.inbox_files where id = '51000000-0000-0000-0000-000000000001' and onedrive_path is not null and storage_path is null and kind = 'receipt';
  if n <> 1 then raise exception 'R4 FAIL: row not filed'; end if;
  raise notice 'R4 ok: robot files a row and clears storage_path';
  -- R5 the guard
  for t in select unnest(array[
    $q$update public.inbox_files set sha256 = repeat('9',64) where id = '51000000-0000-0000-0000-000000000002'$q$,
    $q$update public.inbox_files set status = 'parsed' where id = '51000000-0000-0000-0000-000000000002'$q$,
    $q$update public.inbox_files set uploaded_at = now() - interval '1 day' where id = '51000000-0000-0000-0000-000000000002'$q$,
    $q$update public.inbox_files set storage_path = 'desktop/new.csv' where id = '51000000-0000-0000-0000-000000000002'$q$,
    $q$update public.inbox_files set kind = 'receipt' where id = '51000000-0000-0000-0000-000000000002'$q$]) loop
    r := pg_temp.try(ROB, t);
    if r <> '42501' then raise exception 'R5 FAIL (%): %', r, t; end if;
  end loop;
  r := pg_temp.try(ROB, $q$update public.inbox_files set error = 'x' where id = '51000000-0000-0000-0000-000000000002'$q$);
  if r <> 'ok' then raise exception 'R5 FAIL: error update refused %', r; end if;
  raise notice 'R5 ok: guard refuses sha256 / status / uploaded_at / new storage_path / re-kinding a bank file; error allowed';
  -- R6 robot delete affects 0 rows
  perform pg_temp.try(ROB, $q$delete from public.inbox_files$q$);
  select count(*) into n from public.inbox_files;
  if n < 4 then raise exception 'R6 FAIL: rows deleted'; end if;
  raise notice 'R6 ok: robot delete removes nothing';
  -- R7 robot sees nothing of the finance tables and cannot write a transaction
  foreach t in array array['public.transactions','public.accounts','public.bank_lines','public.recon_proposals','public.bank_statements'] loop
    if pg_temp.count_as(ROB, t) <> 0 then raise exception 'R7 FAIL: robot sees %', t; end if;
  end loop;
  r := pg_temp.try(ROB, $q$insert into public.transactions (date, type, amount, status, source) values ('2026-12-01','expense',1,'confirmed','manual')$q$);
  if r = 'ok' then raise exception 'R7 FAIL: robot inserted a transaction'; end if;
  raise notice 'R7 ok: robot sees 0 rows in transactions / accounts / bank_lines / recon_proposals and cannot insert a transaction';
  -- R8 storage delete: refused while onedrive_path is null, allowed after filing
  r := pg_temp.try(ROB, $q$delete from storage.objects where name = '2026/p4b.csv'$q$);
  select count(*) into n from storage.objects where name = '2026/p4b.csv';
  if n <> 1 then raise exception 'R8 FAIL: unfiled object removed'; end if;
  perform set_config('request.jwt.claim.sub', OWN, false);
  update public.inbox_files set storage_path = '2026/p4a.jpg' where id = '51000000-0000-0000-0000-000000000001';   -- (superuser, as the owner) put it back, filed
  perform pg_temp.try(ROB, $q$delete from storage.objects where name = '2026/p4a.jpg'$q$);
  select count(*) into n from storage.objects where name = '2026/p4a.jpg';
  if n <> 0 then raise exception 'R8 FAIL: filed object not removable'; end if;
  raise notice 'R8 ok: robot removes a storage object only once its row has an onedrive_path';
  -- R9 storage upload only under desktop/
  r := pg_temp.try(ROB, $q$insert into storage.objects (bucket_id, name) values ('inbox','2026/evil.csv')$q$);
  if r = 'ok' then raise exception 'R9 FAIL: upload outside desktop/'; end if;
  r := pg_temp.try(ROB, $q$insert into storage.objects (bucket_id, name) values ('inbox','desktop/p4d.csv')$q$);
  if r <> 'ok' then raise exception 'R9 FAIL: upload under desktop/ refused %', r; end if;
  raise notice 'R9 ok: robot uploads only under desktop/';
  -- R10 p4_file_accounts: answers for owner and robot, null for another signed-in user
  if pg_temp.count_as(ROB, 'public.inbox_files') = 0 then raise exception 'R10 FAIL'; end if;
  execute 'set role authenticated'; perform set_config('request.jwt.claim.sub', ROB, false);
  if public.p4_file_accounts('51000000-0000-0000-0000-000000000002') is null then raise exception 'R10 FAIL: robot'; end if;
  perform set_config('request.jwt.claim.sub', OWN, false);
  if public.p4_file_accounts('51000000-0000-0000-0000-000000000002') is null then raise exception 'R10 FAIL: owner'; end if;
  perform set_config('request.jwt.claim.sub', OTH, false);
  if public.p4_file_accounts('51000000-0000-0000-0000-000000000002') is not null then raise exception 'R10 FAIL: third user got an answer'; end if;
  reset role;
  raise notice 'R10 ok: p4_file_accounts answers owner and robot, null for another user';
  -- R11 the owner is unaffected: updates every column, deletes, reads transactions' table
  r := pg_temp.try(OWN, $q$update public.inbox_files set sha256 = repeat('7',64), status = 'parsed', storage_path = 'owner/new.csv', kind = 'receipt', uploaded_at = now() where id = '51000000-0000-0000-0000-000000000002'$q$);
  if r <> 'ok' then raise exception 'R11 FAIL: owner update %', r; end if;
  if pg_temp.count_as(OWN, 'public.accounts') = 0 then raise exception 'R11 FAIL: owner sees no accounts'; end if;
  perform pg_temp.try(OWN, $q$delete from public.inbox_files where id = '51000000-0000-0000-0000-000000000004'$q$);
  select count(*) into n from public.inbox_files where id = '51000000-0000-0000-0000-000000000004';
  if n <> 0 then raise exception 'R11 FAIL: owner cannot delete'; end if;
  raise notice 'R11 ok: owner updates every column, deletes, and still reads accounts';
  -- R12 anon gets nothing
  foreach t in array array['public.inbox_files','storage.objects','public.accounts'] loop
    if pg_temp.count_as('anon', t) <> 0 then raise exception 'R12 FAIL: anon sees %', t; end if;
  end loop;
  r := pg_temp.try('anon', $q$insert into public.inbox_files (storage_path, sha256, kind, origin, status) values ('desktop/a.csv', repeat('8',64), 'other', 'desktop', 'uploaded')$q$);
  if r = 'ok' then raise exception 'R12 FAIL: anon insert'; end if;
  raise notice 'R12 ok: anon sees and writes nothing';
end $$;

-- Batch 8 (S6, migration 20261207150000_p4_robot_guard.sql): the guard allows only the rows p4-file.ps1 files.
set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-00000000000a';
insert into inbox_files (id, storage_path, sha256, kind, status) values
 ('52000000-0000-0000-0000-000000000001','2026/q1.jpg', repeat('a1',32), 'other',            'uploaded'),   -- app upload
 ('52000000-0000-0000-0000-000000000002','2026/q2.csv', repeat('a2',32), 'bank_csv_current', 'processed'),  -- owner's imported bank file
 ('52000000-0000-0000-0000-000000000003','2026/q3.csv', repeat('a3',32), 'bank_csv_savings', 'parsed'),
 ('52000000-0000-0000-0000-000000000004','2026/q4.csv', repeat('a4',32), 'other',            'failed'),
 ('52000000-0000-0000-0000-000000000005','2026/q5.csv', repeat('a5',32), 'onemoney_csv',     'uploaded'),
 ('52000000-0000-0000-0000-000000000006','2026/q6.jpg', repeat('a6',32), 'other',            'archived');
reset role;

do $$
declare ROB constant text := '00000000-0000-0000-0000-00000000000c'; OWN constant text := '00000000-0000-0000-0000-00000000000a'; r text; t text;
begin
  -- R13 filing an app upload is allowed (onedrive_path, doc_date, filed_at, kind, then clearing storage_path)
  r := pg_temp.try(ROB, $q$update public.inbox_files set onedrive_path = 'Receipts/2026/11/q1.jpg', doc_date = '2026-11-02', filed_at = now(), kind = 'receipt' where id = '52000000-0000-0000-0000-000000000001'$q$);
  if r <> 'ok' then raise exception 'R13 FAIL %', r; end if;
  r := pg_temp.try(ROB, $q$update public.inbox_files set storage_path = null where id = '52000000-0000-0000-0000-000000000001'$q$);
  if r <> 'ok' then raise exception 'R13 FAIL: clear after filing %', r; end if;
  raise notice 'R13 ok: robot files an app upload and then clears its storage copy';
  -- R14 filing a parsed bank row and a failed bank row is allowed
  r := pg_temp.try(ROB, $q$update public.inbox_files set onedrive_path = 'Bank/Savings/2026/q3.csv', doc_date = '2026-11-30', filed_at = now() where id = '52000000-0000-0000-0000-000000000003'$q$);
  if r <> 'ok' then raise exception 'R14 FAIL: parsed %', r; end if;
  r := pg_temp.try(ROB, $q$update public.inbox_files set onedrive_path = '_Inbox/_Unsorted/q4.csv', filed_at = now(), storage_path = null where id = '52000000-0000-0000-0000-000000000004'$q$);
  if r <> 'ok' then raise exception 'R14 FAIL: failed %', r; end if;
  raise notice 'R14 ok: robot files a parsed bank row and a failed bank row (and clears storage in the same update)';
  -- R15 filing a processed or uploaded bank row, or an archived row, is refused
  foreach t in array array[
    $q$update public.inbox_files set onedrive_path = 'Bank/x/q2.csv' where id = '52000000-0000-0000-0000-000000000002'$q$,
    $q$update public.inbox_files set onedrive_path = 'Bank/x/q5.csv' where id = '52000000-0000-0000-0000-000000000005'$q$,
    $q$update public.inbox_files set onedrive_path = 'Other/q6.jpg' where id = '52000000-0000-0000-0000-000000000006'$q$] loop
    r := pg_temp.try(ROB, t);
    if r <> '42501' then raise exception 'R15 FAIL (%): %', r, t; end if;
  end loop;
  raise notice 'R15 ok: robot cannot file a processed / uploaded bank row or an archived row';
  -- R16 re-pointing or clearing a filed row is refused (bank row; app row with no storage copy left; clearing)
  foreach t in array array[
    $q$update public.inbox_files set onedrive_path = 'Other/elsewhere.csv' where id = '52000000-0000-0000-0000-000000000003'$q$,
    $q$update public.inbox_files set onedrive_path = 'Other/elsewhere.jpg' where id = '52000000-0000-0000-0000-000000000001'$q$,
    $q$update public.inbox_files set onedrive_path = null where id = '52000000-0000-0000-0000-000000000004'$q$] loop
    r := pg_temp.try(ROB, t);
    if r <> '42501' then raise exception 'R16 FAIL (%): %', r, t; end if;
  end loop;
  -- the one re-file p4-file.ps1 does (existing_id): a non-bank desktop row with no storage copy whose filed copy went missing.
  -- Row ...03 from R2a is a desktop receipt with storage_path null.
  r := pg_temp.try(ROB, $q$update public.inbox_files set onedrive_path = 'Receipts/2026/12/test (2).jpg' where id = '51000000-0000-0000-0000-000000000003'$q$);
  if r <> 'ok' then raise exception 'R16 FAIL: re-file of a lost non-bank copy refused %', r; end if;
  -- ...but not while it still has a storage copy (bank row ...03 above is filed and still holds one: refused above)
  raise notice 'R16 ok: robot cannot re-point or clear onedrive_path (except re-filing a lost non-bank desktop copy without storage)';
  -- R17 clearing storage_path without onedrive_path is refused
  foreach t in array array[
    $q$update public.inbox_files set storage_path = null where id = '52000000-0000-0000-0000-000000000005'$q$,
    $q$update public.inbox_files set storage_path = null where id = '52000000-0000-0000-0000-000000000002'$q$] loop
    r := pg_temp.try(ROB, t);
    if r <> '42501' then raise exception 'R17 FAIL (%): %', r, t; end if;
  end loop;
  raise notice 'R17 ok: robot clears storage_path only on a filed row';
  -- R18 the owner is unaffected: re-points, clears onedrive_path, files a processed row, clears storage
  foreach t in array array[
    $q$update public.inbox_files set onedrive_path = 'Bank/Savings/2026/q3 moved.csv' where id = '52000000-0000-0000-0000-000000000003'$q$,
    $q$update public.inbox_files set onedrive_path = null where id = '52000000-0000-0000-0000-000000000003'$q$,
    $q$update public.inbox_files set onedrive_path = 'Bank/Current/2026/q2.csv', storage_path = null where id = '52000000-0000-0000-0000-000000000002'$q$,
    $q$update public.inbox_files set storage_path = null, onedrive_path = 'Other/q6.jpg' where id = '52000000-0000-0000-0000-000000000006'$q$] loop
    r := pg_temp.try(OWN, t);
    if r <> 'ok' then raise exception 'R18 FAIL (%): %', r, t; end if;
  end loop;
  raise notice 'R18 ok: owner updates onedrive_path / storage_path freely';
end $$;
