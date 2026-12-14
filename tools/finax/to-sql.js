'use strict';
// Builds ONE idempotent SQL script (a single transaction) that stores parsed Finax rows.
// Re-running the same paste inserts nothing; duplicates are counted per key, so two identical rows
// in one paste are both kept. No npm packages. Input comes from parse.js.

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TICKER_SQL_RE = /^[A-Z0-9.]{1,12}$/;
const CASH_KINDS = ['dividend', 'fee', 'withdrawal', 'deposit'];

// String literal with single quotes doubled. Refuses NUL bytes.
function lit(s) {
  const v = String(s);
  if (v.includes('\0')) throw new Error('NUL character in a value');
  return "'" + v.replace(/'/g, "''") + "'";
}

// Numeric literal. Only finite numbers; the value itself is never echoed in errors.
function num(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error('value is not a finite number');
  return String(n);
}

function money(n) {
  if (typeof n !== 'number' || !Number.isFinite(n)) throw new Error('value is not a finite number');
  return n.toFixed(2);
}

function tradeRow(t) {
  if (!DATE_RE.test(t.date)) throw new Error('trade date must be YYYY-MM-DD');
  if (!TICKER_SQL_RE.test(t.ticker)) throw new Error('ticker must match /^[A-Z0-9.]{1,12}$/');
  if (t.side !== 'BUY' && t.side !== 'SELL') throw new Error('trade side must be BUY or SELL');
  return `(${lit(t.date)}::date, ${lit(t.ticker)}, ${lit(t.side)}, ${num(t.shares)}, ${num(t.price)}, ${num(t.amount)})`;
}

function cashRow(c) {
  if (!DATE_RE.test(c.date)) throw new Error('cash date must be YYYY-MM-DD');
  if (!CASH_KINDS.includes(c.kind)) throw new Error('cash kind must be dividend, fee, withdrawal or deposit');
  return `(${lit(c.date)}::date, ${lit(c.kind)}, ${lit(c.comment || '')}, ${num(c.amount)})`;
}

// toSql({accountId, trades, cash})
//   trades: array from parseTrades()
//   cash:   either the parseCash() result {rows, summary}, or a plain array of cash rows (no summary check)
function toSql(input) {
  const { accountId, trades = [], cash = [] } = input || {};
  if (!UUID_RE.test(String(accountId))) throw new Error('accountId must be a uuid');
  const isArr = Array.isArray(cash);
  const cashRows = isArr ? cash : ((cash && cash.rows) || []);
  const summary = !isArr && cash && cash.summary ? cash.summary : null;

  const T = trades.map(tradeRow);
  const C = cashRows.map(cashRow);
  if (!T.length && !C.length) throw new Error('nothing to import');
  const kind = T.length && C.length ? 'both' : (T.length ? 'trades' : 'cash');

  // summary_ok: the account's stored cash must add up to the broker's own total (null when no summary).
  const hasTotal = summary && summary.total !== null && summary.total !== undefined;
  const okExpr = hasTotal
    ? `(select round(coalesce(sum(c.amount), 0), 2) from inv_cash c where c.account_id = v_acc) = ${money(summary.total)}`
    : 'null';

  const out = [];
  out.push('begin;');
  out.push('do $finax$');
  out.push('declare');
  out.push(`  v_acc uuid := ${lit(accountId)};`);
  out.push('  v_imp uuid;');
  out.push('  v_new_t int := 0;');
  out.push('  v_new_c int := 0;');
  out.push('begin');
  out.push('  create temp table finax_t (d date, ticker text, side text, shares numeric, price numeric, amount numeric) on commit drop;');
  out.push('  create temp table finax_c (d date, kind text, comment text, amount numeric) on commit drop;');
  if (T.length) {
    out.push('  insert into finax_t (d, ticker, side, shares, price, amount) values');
    out.push('    ' + T.join(',\n    ') + ';');
  }
  if (C.length) {
    out.push('  insert into finax_c (d, kind, comment, amount) values');
    out.push('    ' + C.join(',\n    ') + ';');
  }
  out.push(`  insert into inv_imports (account_id, kind) values (v_acc, ${lit(kind)}) returning id into v_imp;`);

  // Dedup by count: for each key, insert (rows in paste) - (rows already stored), never fewer than 0.
  if (T.length) {
    out.push(`  with numbered as (
    select d, ticker, side, shares, price, amount,
           row_number() over (partition by d, ticker, side, shares, amount) as n
    from finax_t
  ), ins as (
    insert into inv_trades (account_id, date, ticker, side, shares, price, amount, import_id)
    select v_acc, x.d, x.ticker, x.side, x.shares, x.price, x.amount, v_imp
    from numbered x
    where x.n > (
      select count(*) from inv_trades t
      where t.account_id = v_acc and t.date = x.d and t.ticker = x.ticker and t.side = x.side
        and t.shares = x.shares and t.amount = x.amount
    )
    returning 1
  )
  select count(*) into v_new_t from ins;`);
    out.push(`  insert into inv_prices (ticker, date, close, source)
  select distinct on (ticker, d) ticker, d, price, 'trade'
  from finax_t
  order by ticker, d, price
  on conflict (ticker, date) do nothing;`);
  }
  if (C.length) {
    out.push(`  with numbered as (
    select d, kind, comment, amount,
           row_number() over (partition by d, kind, amount, comment) as n
    from finax_c
  ), ins as (
    insert into inv_cash (account_id, date, kind, comment, amount, import_id)
    select v_acc, x.d, x.kind, x.comment, x.amount, v_imp
    from numbered x
    where x.n > (
      select count(*) from inv_cash c
      where c.account_id = v_acc and c.date = x.d and c.kind = x.kind and c.amount = x.amount
        and c.comment is not distinct from x.comment
    )
    returning 1
  )
  select count(*) into v_new_c from ins;`);
  }
  out.push(`  update inv_imports set rows_new = v_new_t + v_new_c,
    rows_dup = ${T.length + C.length} - (v_new_t + v_new_c),
    summary_ok = ${okExpr}
  where id = v_imp;`);
  out.push('end');
  out.push('$finax$;');
  out.push('commit;');
  return out.join('\n') + '\n';
}

module.exports = { toSql };
