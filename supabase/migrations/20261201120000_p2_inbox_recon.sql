-- P2: Inbox and reconciliation.
-- ⚠️ DRAFT — NOT APPLIED. Waits for the owner's approval (see docs/p2-data-model.md).
--
-- Adds tables and functions only; no column of an existing table changes, and
-- P1 behaviour (expected entries, Confirm, totals on confirmed rows) is untouched.
-- Owner-only RLS on every new table (private.is_owner(), as in P0), nothing for
-- anon, no TRUNCATE / REFERENCES / TRIGGER for authenticated.
-- This file contains no account names, IBANs or other identifiers: the owner
-- enters them as data in public.account_identifiers.
-- Amounts are numeric(14,2) in the account's own currency; nothing converts.

-- ── account_identifiers: how bank files identify the owner's accounts ───────
create table if not exists public.account_identifiers (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references public.accounts(id) on delete cascade,
  kind        text not null check (kind in ('iban','iban_suffix','card_suffix','settlement_text','file_label')),
  value       text not null,
  created_at  timestamptz not null default now(),
  constraint account_identifiers_value_norm check (value = upper(btrim(value)) and length(value) between 2 and 64),
  constraint account_identifiers_value_alnum check (kind not in ('iban','iban_suffix','card_suffix') or value ~ '^[A-Z0-9]+$'),
  constraint account_identifiers_uniq unique (kind, value)
);
create index if not exists account_identifiers_account_idx on public.account_identifiers (account_id);

-- ── inbox_files: every upload to the private 'inbox' bucket ─────────────────
create table if not exists public.inbox_files (
  id             uuid primary key default gen_random_uuid(),
  storage_path   text not null unique,          -- built from the id, never from the file name
  original_name  text,
  mime           text,
  size_bytes     integer check (size_bytes >= 0),
  sha256         text not null unique check (sha256 ~ '^[0-9a-f]{64}$'),
  kind           text not null default 'other' check (kind in
                   ('bank_csv_current','bank_csv_savings','card_pdf','onemoney_csv','receipt','screenshot','other')),
  status         text not null default 'uploaded' check (status in ('uploaded','parsed','failed','processed','archived')),
  parser         text,
  parser_version text,
  error          text,
  line_count     integer check (line_count >= 0),
  uploaded_at    timestamptz not null default now(),
  processed_at   timestamptz
);

-- ── bank_statements: what one file says about one account (coverage) ────────
create table if not exists public.bank_statements (
  id               uuid primary key default gen_random_uuid(),
  file_id          uuid not null references public.inbox_files(id) on delete cascade,
  account_id       uuid not null references public.accounts(id) on delete restrict,
  period_from      date not null,
  period_to        date not null,
  opening_balance  numeric(14,2),
  closing_balance  numeric(14,2),
  line_count       integer not null default 0 check (line_count >= 0),
  chain_ok         boolean,                      -- previous balance + amount = resulting balance on every line
  chain_breaks     integer not null default 0 check (chain_breaks >= 0),
  created_at       timestamptz not null default now(),
  constraint bank_statements_period check (period_to >= period_from),
  constraint bank_statements_uniq unique (file_id, account_id)
);
create index if not exists bank_statements_account_idx on public.bank_statements (account_id, period_from);

-- ── bank_lines: the bank's ledger (immutable once parsed, except the link) ──
create table if not exists public.bank_lines (
  id                  uuid primary key default gen_random_uuid(),
  file_id             uuid not null references public.inbox_files(id) on delete cascade,
  statement_id        uuid references public.bank_statements(id) on delete cascade,
  line_no             integer not null check (line_no >= 0),
  account_id          uuid references public.accounts(id) on delete restrict,   -- null = unknown account
  date                date not null,
  value_date          date,
  amount              numeric(14,2) not null check (amount <> 0),              -- signed: negative = balance goes down
  currency            text not null check (currency ~ '^[A-Z]{3}$'),
  balance_after       numeric(14,2),
  counterparty_name   text,
  counterparty_ident  text,
  description         text,
  code                text,
  tx_kind             text,
  notifications       text,
  tag                 text,
  bank_ref            text not null,
  tx_id               uuid references public.transactions(id) on delete set null,
  tx_leg              text check (tx_leg in ('from','to')),
  link_kind           text check (link_kind in ('matched','accepted')),
  ignored             boolean not null default false,
  created_at          timestamptz not null default now(),
  constraint bank_lines_link_complete check (tx_id is null or (tx_leg is not null and link_kind is not null)),
  constraint bank_lines_file_line_uniq unique (file_id, line_no)
);
-- the same line from an overlapping export is the same row
create unique index if not exists bank_lines_ref_uniq on public.bank_lines (account_id, bank_ref) nulls not distinct;
-- one bank line per transaction leg
create unique index if not exists bank_lines_leg_uniq on public.bank_lines (tx_id, tx_leg) where tx_id is not null;
create index if not exists bank_lines_account_date_idx on public.bank_lines (account_id, date);
create index if not exists bank_lines_statement_idx    on public.bank_lines (statement_id);
create index if not exists bank_lines_tx_idx           on public.bank_lines (tx_id);
create index if not exists bank_lines_open_idx         on public.bank_lines (account_id, date) where tx_id is null and not ignored;

-- a line's currency is its account's currency (never converted)
create or replace function private.bank_line_check()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  ccy text;
begin
  if new.account_id is not null then
    select currency into ccy from public.accounts where id = new.account_id;
    if ccy is distinct from new.currency then
      raise exception 'Line currency % differs from the account currency %', new.currency, coalesce(ccy, '(none)')
        using errcode = '23514';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.bank_line_check() from public, anon;

drop trigger if exists bank_line_check on public.bank_lines;
create trigger bank_line_check before insert or update of account_id, currency on public.bank_lines
  for each row execute function private.bank_line_check();

-- ── recon_rules: learned counterparty -> category / transfer target ─────────
create table if not exists public.recon_rules (
  id             uuid primary key default gen_random_uuid(),
  key            text not null check (key ~ '^(IBAN|NAME):.+'),
  account_id     uuid references public.accounts(id) on delete cascade,      -- null = any account
  type           text not null check (type in ('Expense','Income','Transfer')),
  category       text,
  sub_category   text,
  to_account_id  uuid references public.accounts(id) on delete cascade,
  hits           integer not null default 1 check (hits >= 0),
  pinned         boolean not null default false,
  last_seen      date,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),
  constraint recon_rules_transfer check ((type = 'Transfer') = (to_account_id is not null)),
  constraint recon_rules_category check (type = 'Transfer' or category is not null)
);
create unique index if not exists recon_rules_uniq
  on public.recon_rules (key, account_id, type, category, sub_category, to_account_id) nulls not distinct;
create index if not exists recon_rules_account_idx    on public.recon_rules (account_id);
create index if not exists recon_rules_to_account_idx on public.recon_rules (to_account_id);

-- ── recon_proposals: flags, with the recommended fix as data ────────────────
create table if not exists public.recon_proposals (
  id              uuid primary key default gen_random_uuid(),
  kind            text not null check (kind in ('recurring_match','confirm_proposed','mismatch','transfer_pair',
                    'card_settlement','duplicate','missing_in_app','missing_in_bank','unknown_account','opening_anchor')),
  status          text not null default 'open' check (status in ('open','accepted','dismissed','superseded')),
  dedupe_key      text not null unique,          -- every status: a dismissed flag does not come back for the same data
  month           date not null check (extract(day from month) = 1),
  account_ids     uuid[] not null default '{}',
  line_ids        uuid[] not null default '{}',
  tx_ids          uuid[] not null default '{}',
  fix             jsonb not null default '[]' check (jsonb_typeof(fix) = 'array'),
  alternatives    jsonb not null default '[]' check (jsonb_typeof(alternatives) = 'array'),
  effects         jsonb not null default '[]' check (jsonb_typeof(effects) = 'array'),
  reason          jsonb not null default '{}' check (jsonb_typeof(reason) = 'object'),
  confidence      text not null default 'medium' check (confidence in ('high','medium','low')),
  matcher_version text not null,
  applied         jsonb,
  created_at      timestamptz not null default now(),
  resolved_at     timestamptz
);
create index if not exists recon_proposals_open_idx on public.recon_proposals (month) where status = 'open';

-- ── balance_anchors: opening balances and other known points ────────────────
create table if not exists public.balance_anchors (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references public.accounts(id) on delete cascade,
  as_of       date not null,                     -- balance at the end of this day
  balance     numeric(14,2) not null,
  kind        text not null default 'owner' check (kind in ('opening','statement','owner')),
  note        text,
  created_at  timestamptz not null default now(),
  constraint balance_anchors_uniq unique (account_id, as_of)
);

-- ── balance_checks: month-end bank vs app, per account ──────────────────────
create table if not exists public.balance_checks (
  id            uuid primary key default gen_random_uuid(),
  account_id    uuid not null references public.accounts(id) on delete cascade,
  month         date not null check (extract(day from month) = 1),
  bank_balance  numeric(14,2),
  bank_source   text check (bank_source in ('statement','owner')),
  app_balance   numeric(14,2),
  flags_sum     numeric(14,2) not null default 0,
  timing_sum    numeric(14,2) not null default 0,
  pending_sum   numeric(14,2) not null default 0,
  ignored_sum   numeric(14,2) not null default 0,
  unexplained   numeric(14,2),
  status        text not null check (status in ('ok','explained','unexplained','no_anchor','no_bank')),
  computed_at   timestamptz not null default now(),
  closed_at     timestamptz,
  constraint balance_checks_uniq unique (account_id, month)
);

-- ── RLS: owner only, same pattern as P0 ─────────────────────────────────────
do $$
declare
  t text;
begin
  foreach t in array array['account_identifiers','inbox_files','bank_statements','bank_lines',
                           'recon_rules','recon_proposals','balance_anchors','balance_checks'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, public', t);
    execute format('revoke truncate, references, trigger on public.%I from authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('drop policy if exists owner_all on public.%I', t);
    execute format(
      'create policy owner_all on public.%I for all to authenticated
         using ((select private.is_owner())) with check ((select private.is_owner()))', t);
  end loop;
end $$;

-- ── Applying a proposal: one transaction, whitelisted operations ────────────
-- Executes a list of fix operations and returns {made, inverse}. security
-- invoker: every statement runs under the caller's RLS. p_undo = true only when
-- replaying an inverse recorded by recon_apply (allows restore_tx / any status).
create or replace function private.recon_exec(p_ops jsonb, p_undo boolean default false)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  op      jsonb;
  v       jsonb;
  s       jsonb;
  old     jsonb;
  newr    jsonb;
  made    jsonb := '{}';
  inv     jsonb := '[]';
  tid     uuid;
  lid     uuid;
  rid     uuid;
  k       text;
  bad     text;
  i       integer;
  line    record;
  ins_keys constant text[] := array['date','type','account_id','to_account_id','category','sub_category','amount',
                                    'amount2','notes','source','bank_ref','recurring_id','recurring_due'];
  set_keys constant text[] := array['date','type','account_id','to_account_id','category','sub_category','amount',
                                    'amount2','notes','status'];
begin
  if jsonb_typeof(p_ops) is distinct from 'array' then
    raise exception 'fix must be an array' using errcode = '22023';
  end if;

  for i in 0 .. jsonb_array_length(p_ops) - 1 loop
    op := p_ops -> i;

    case op ->> 'op'

    when 'insert_tx' then
      v := op -> 'values';
      select string_agg(x, ',') into bad from jsonb_object_keys(v) x where x <> all (ins_keys);
      if bad is not null then raise exception 'insert_tx: field(s) not allowed: %', bad using errcode = '22023'; end if;
      insert into public.transactions (date, type, account_id, to_account_id, category, sub_category, amount, amount2,
                                       notes, source, status, bank_ref, recurring_id, recurring_due)
      values ((v->>'date')::date, v->>'type', (v->>'account_id')::uuid, (v->>'to_account_id')::uuid,
              v->>'category', v->>'sub_category', (v->>'amount')::numeric, (v->>'amount2')::numeric,
              v->>'notes', coalesce(v->>'source', 'bank_csv'), 'confirmed', v->>'bank_ref',
              (v->>'recurring_id')::uuid, (v->>'recurring_due')::date)
      returning id into tid;
      made := made || jsonb_build_object(i::text, tid);
      inv := jsonb_build_array(jsonb_build_object('op','delete_tx','id',tid,'expect',jsonb_build_object('status','confirmed'))) || inv;

    when 'patch_tx', 'delete_tx' then
      tid := coalesce(made ->> ltrim(op->>'id', '$'), op->>'id')::uuid;
      select to_jsonb(t) into old from public.transactions t where t.id = tid for update;
      if old is null then raise exception '%: entry % not found', op->>'op', tid using errcode = 'P0002'; end if;
      for k in select jsonb_object_keys(coalesce(op->'expect', '{}')) loop
        if old -> k is distinct from op -> 'expect' -> k then
          raise exception 'Stale proposal: % changed since the matcher ran', k using errcode = '40001';
        end if;
      end loop;

      if op->>'op' = 'delete_tx' then
        -- remember the links, so Undo can restore them
        for line in select id, tx_leg, link_kind from public.bank_lines where tx_id = tid loop
          inv := jsonb_build_array(jsonb_build_object('op','link','line_id',line.id,'tx_id',tid,'leg',line.tx_leg,
                                                      'link_kind',line.link_kind)) || inv;
        end loop;
        delete from public.transactions where id = tid;
        inv := jsonb_build_array(jsonb_build_object('op','restore_tx','row',old)) || inv;
      else
        s := op -> 'set';
        select string_agg(x, ',') into bad from jsonb_object_keys(s) x where x <> all (set_keys);
        if bad is not null then raise exception 'patch_tx: field(s) not allowed: %', bad using errcode = '22023'; end if;
        if s ? 'status' and not p_undo and s->>'status' <> 'confirmed' then
          raise exception 'patch_tx: a fix can only confirm an entry' using errcode = '22023';
        end if;
        update public.transactions t set
          date          = case when s ? 'date'          then (s->>'date')::date          else t.date end,
          type          = case when s ? 'type'          then s->>'type'                  else t.type end,
          account_id    = case when s ? 'account_id'    then (s->>'account_id')::uuid    else t.account_id end,
          to_account_id = case when s ? 'to_account_id' then (s->>'to_account_id')::uuid else t.to_account_id end,
          category      = case when s ? 'category'      then s->>'category'              else t.category end,
          sub_category  = case when s ? 'sub_category'  then s->>'sub_category'          else t.sub_category end,
          amount        = case when s ? 'amount'        then (s->>'amount')::numeric     else t.amount end,
          amount2       = case when s ? 'amount2'       then (s->>'amount2')::numeric    else t.amount2 end,
          notes         = case when s ? 'notes'         then s->>'notes'                 else t.notes end,
          status        = case when s ? 'status'        then s->>'status'                else t.status end
        where t.id = tid
        returning to_jsonb(t) into newr;
        -- inverse: put back the old values of the fields this op set, guarded by the new ones
        inv := jsonb_build_array(jsonb_build_object('op','patch_tx','id',tid,
                 'expect', (select coalesce(jsonb_object_agg(x, newr -> x), '{}') from jsonb_object_keys(s) x),
                 'set',    (select coalesce(jsonb_object_agg(x, old  -> x), '{}') from jsonb_object_keys(s) x))) || inv;
      end if;

    when 'restore_tx' then
      if not p_undo then raise exception 'restore_tx is only used by Undo' using errcode = '22023'; end if;
      insert into public.transactions select * from jsonb_populate_record(null::public.transactions, op -> 'row');

    when 'link' then
      lid := (op->>'line_id')::uuid;
      tid := coalesce(made ->> ltrim(op->>'tx_id', '$'), op->>'tx_id')::uuid;
      select l.id, l.account_id, l.tx_id into line from public.bank_lines l where l.id = lid for update;
      if line.id is null then raise exception 'link: line % not found', lid using errcode = 'P0002'; end if;
      if line.tx_id is not null and line.tx_id <> tid then
        raise exception 'Stale proposal: the bank line is already linked' using errcode = '40001';
      end if;
      if not exists (select 1 from public.transactions t where t.id = tid and
                       ((op->>'leg' = 'from' and t.account_id = line.account_id) or
                        (op->>'leg' = 'to'   and t.to_account_id = line.account_id))) then
        raise exception 'link: the entry is not on the line''s account' using errcode = '23514';
      end if;
      update public.bank_lines set tx_id = tid, tx_leg = op->>'leg',
             link_kind = case when p_undo then coalesce(op->>'link_kind', 'accepted') else 'accepted' end
       where id = lid;
      inv := jsonb_build_array(jsonb_build_object('op','unlink','line_id',lid)) || inv;

    when 'unlink' then
      if not p_undo then raise exception 'unlink is only used by Undo' using errcode = '22023'; end if;
      lid := (op->>'line_id')::uuid;
      update public.bank_lines set tx_id = null, tx_leg = null, link_kind = null where id = lid;

    when 'ignore_line', 'unignore_line' then
      lid := (op->>'line_id')::uuid;
      update public.bank_lines set ignored = (op->>'op' = 'ignore_line') where id = lid;
      inv := jsonb_build_array(jsonb_build_object('op',
               case when op->>'op' = 'ignore_line' then 'unignore_line' else 'ignore_line' end, 'line_id', lid)) || inv;

    when 'learn_rule', 'unlearn_rule' then
      select r.id into rid from public.recon_rules r
       where r.key = op->>'key' and r.account_id is not distinct from (op->>'account_id')::uuid
         and r.type = op->>'type' and r.category is not distinct from op->>'category'
         and r.sub_category is not distinct from op->>'sub_category'
         and r.to_account_id is not distinct from (op->>'to_account_id')::uuid
       for update;
      if op->>'op' = 'learn_rule' then
        if rid is null then
          insert into public.recon_rules (key, account_id, type, category, sub_category, to_account_id, hits, last_seen)
          values (op->>'key', (op->>'account_id')::uuid, op->>'type', op->>'category', op->>'sub_category',
                  (op->>'to_account_id')::uuid, 1, current_date);
        else
          update public.recon_rules set hits = hits + 1, last_seen = current_date, updated_at = now() where id = rid;
        end if;
        inv := jsonb_build_array(op || jsonb_build_object('op','unlearn_rule')) || inv;
      elsif rid is not null then
        update public.recon_rules set hits = greatest(hits - 1, 0), updated_at = now() where id = rid;
        delete from public.recon_rules where id = rid and hits = 0 and not pinned;
      end if;

    when 'add_anchor' then
      insert into public.balance_anchors (account_id, as_of, balance, kind, note)
      values ((op->>'account_id')::uuid, (op->>'as_of')::date, (op->>'balance')::numeric,
              coalesce(op->>'kind', 'statement'), op->>'note')
      returning id into rid;
      inv := jsonb_build_array(jsonb_build_object('op','delete_anchor','id',rid)) || inv;

    when 'delete_anchor' then
      if not p_undo then raise exception 'delete_anchor is only used by Undo' using errcode = '22023'; end if;
      delete from public.balance_anchors where id = (op->>'id')::uuid;

    else
      raise exception 'Unknown fix operation: %', coalesce(op->>'op', '(none)') using errcode = '22023';
    end case;
  end loop;

  return jsonb_build_object('made', made, 'inverse', inv);
end $$;
revoke all on function private.recon_exec(jsonb, boolean) from public, anon;
grant execute on function private.recon_exec(jsonb, boolean) to authenticated;

-- Accept a proposal: the stored fix, or the owner's edited fix (p_fix).
create or replace function public.recon_apply(p_id uuid, p_fix jsonb default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  prop public.recon_proposals;
  ops  jsonb;
  res  jsonb;
begin
  if not (select private.is_owner()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into prop from public.recon_proposals where id = p_id for update;
  if prop.id is null then raise exception 'Proposal not found' using errcode = 'P0002'; end if;
  if prop.status <> 'open' then raise exception 'Proposal is %', prop.status using errcode = '55000'; end if;
  ops := coalesce(p_fix, prop.fix);
  res := private.recon_exec(ops, false);
  update public.recon_proposals
     set status = 'accepted', resolved_at = now(),
         applied = jsonb_build_object('fix', ops, 'edited', p_fix is not null) || res
   where id = p_id;
  return res;
end $$;
revoke all on function public.recon_apply(uuid, jsonb) from public, anon;
grant execute on function public.recon_apply(uuid, jsonb) to authenticated;

-- Undo an accepted proposal (replays the recorded inverse) and reopen it.
create or replace function public.recon_undo(p_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  prop public.recon_proposals;
  res  jsonb;
begin
  if not (select private.is_owner()) then
    raise exception 'Not allowed' using errcode = '42501';
  end if;
  select * into prop from public.recon_proposals where id = p_id for update;
  if prop.id is null then raise exception 'Proposal not found' using errcode = 'P0002'; end if;
  if prop.status <> 'accepted' or prop.applied is null then
    raise exception 'Only an accepted proposal can be undone' using errcode = '55000';
  end if;
  res := private.recon_exec(prop.applied -> 'inverse', true);
  update public.recon_proposals set status = 'open', resolved_at = null, applied = null where id = p_id;
  return res;
end $$;
revoke all on function public.recon_undo(uuid) from public, anon;
grant execute on function public.recon_undo(uuid) to authenticated;
