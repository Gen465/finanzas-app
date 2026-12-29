// Tests for tools/finax/ (paste parser, SQL generator, CLI). Synthetic fixtures only (invented tickers, amounts, IBAN).
// The Postgres check runs only when psql and initdb are found (PGBIN or /usr/lib/postgresql/*/bin).
// Usage: node tests/finax-tools.test.js
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert');
const { spawnSync } = require('child_process');
const { parseTrades, parseCash, maskIban } = require('../tools/finax/parse');
const { toSql } = require('../tools/finax/to-sql');
const { main: importMain } = require('../tools/finax/import');

let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual;
const deq = assert.deepStrictEqual;

const ACC = '11111111-2222-4333-8444-555555555555';
const NBSP = ' ', NNBSP = ' ';
const HEADER = ['Date', 'Ticker symbol', 'Type of trade', 'Shares', 'For the price per share', 'Trade volume'];
const TRADE_LINES = [
  '01.02.2026', 'AAA', 'BUY', '10.0000', '12,34 €', '-123,40 €',
  '15.03.2026', 'BBB', 'BUY', '2.0000', `1${NBSP}234,50 €`, `-2${NBSP}469,00 €`,
  '20.03.2026', 'AAA', 'SELL', '3.0000', '13,00 €', '39,00 €',
  '02.04.2026', 'CCC', 'BUY', '1.5000', `2${NNBSP}000,00 €`, `-3${NNBSP}000,00 €`,
];
const TRADES_TEXT = [...HEADER, ...TRADE_LINES].join('\n');
const TRADES_EXPECTED = [
  { date: '2026-02-01', ticker: 'AAA', side: 'BUY', shares: 10, price: 12.34, amount: -123.4 },
  { date: '2026-03-15', ticker: 'BBB', side: 'BUY', shares: 2, price: 1234.5, amount: -2469 },
  { date: '2026-03-20', ticker: 'AAA', side: 'SELL', shares: 3, price: 13, amount: 39 },
  { date: '2026-04-02', ticker: 'CCC', side: 'BUY', shares: 1.5, price: 2000, amount: -3000 },
];

const CASH_LINES = [
  '05.01.2026', 'Dividends', 'AAA dividend', '1,23 €',
  '10.01.2026', 'Fee', 'Custody fee', '-0,50 €',
  '12.02.2026', 'Deposit', 'Transfer from XX00TEST0123456789', `1${NBSP}000,00 €`,
  '20.02.2026', 'Withdrawal', 'To XX00 TEST 0123 4567 89 ref 9', '-300,00 €',
];
const SUMMARY_LINES = [
  'Summarized account transactions info',
  'Dividends', '1,23 €', 'Fee', '-0,50 €', 'Withdrawal', '-300,00 €', 'Deposit', `1${NBSP}000,00 €`,
  'Total', '700,73 €',
];
const CASH_TEXT = [...CASH_LINES, ...SUMMARY_LINES].join('\n');

t('trades: thousands with space, U+00A0 and U+202F, negative volume, dot shares', () => {
  deq(parseTrades(TRADES_TEXT), TRADES_EXPECTED);
});
t('trades: repeated header blocks are skipped', () => {
  const text = [...HEADER, ...TRADE_LINES.slice(0, 12), ...HEADER, ...TRADE_LINES.slice(12)].join('\n');
  deq(parseTrades(text), TRADES_EXPECTED);
});
t('trades: CRLF line endings and a BOM give the same rows', () => {
  deq(parseTrades('﻿' + TRADES_TEXT.replace(/\n/g, '\r\n')), TRADES_EXPECTED);
});
t('trades: a U+2212 minus sign is read as a negative volume', () => {
  const r = parseTrades(['01.02.2026', 'AAA', 'BUY', '1.0000', '10,00 €', '−10,00 €'].join('\n'));
  eq(r.length, 1); eq(r[0].amount, -10);
});
t('trades: a cash-only paste gives no trades', () => {
  deq(parseTrades(CASH_TEXT), []);
});
t('cash: rows with kind, masked comment and signed amount', () => {
  const { rows } = parseCash(CASH_TEXT);
  deq(rows.map((r) => r.kind), ['dividend', 'fee', 'deposit', 'withdrawal']);
  deq(rows.map((r) => r.amount), [1.23, -0.5, 1000, -300]);
  eq(rows[2].comment, 'Transfer from IBAN');
  eq(rows[3].comment, 'To IBAN ref 9');
  assert.ok(!JSON.stringify(rows).includes('XX00'), 'IBAN leaked into parsed rows');
});
t('cash: summary totals per type and total', () => {
  deq(parseCash(CASH_TEXT).summary, { dividend: 1.23, fee: -0.5, withdrawal: -300, deposit: 1000, total: 700.73 });
});
t('cash: summary is null when the paste has no summary block', () => {
  const r = parseCash([...CASH_LINES].join('\n'));
  eq(r.summary, null); eq(r.rows.length, 4);
});
t('cash: a trades-only paste gives no rows and no summary', () => {
  const r = parseCash(TRADES_TEXT);
  deq(r, { rows: [], summary: null });
});
t('maskIban: unbroken and spaced IBAN-like tokens become IBAN', () => {
  eq(maskIban('XX00TEST0123456789'), 'IBAN');
  eq(maskIban('To XX00 TEST 0123 4567 89 ref 9'), 'To IBAN ref 9');
  eq(maskIban('Fee 12.34 ref AB1'), 'Fee 12.34 ref AB1');
});
t('to-sql: a comment with a quote is escaped (doubled)', () => {
  const sql = toSql({ accountId: ACC, trades: [], cash: [{ date: '2026-02-01', kind: 'fee', comment: "O'Neil ref", amount: -1 }] });
  assert.ok(sql.includes("'O''Neil ref'"), 'escaped literal missing');
  assert.ok(!sql.includes("'O'Neil"), 'unescaped quote present');
});
t('to-sql: one transaction, dedup by count, import row, price upsert, summary check', () => {
  const sql = toSql({ accountId: ACC, trades: parseTrades(TRADES_TEXT), cash: parseCash(CASH_TEXT) });
  eq(sql.match(/^begin;$/gm).length, 1); eq(sql.match(/^commit;$/gm).length, 1);
  assert.ok(sql.includes('row_number() over (partition by d, ticker, side, shares, amount)'), 'trade dedup window missing');
  assert.ok(sql.includes('row_number() over (partition by d, kind, amount, comment)'), 'cash dedup window missing');
  assert.ok(sql.includes('x.n > ('), 'count comparison missing');
  assert.ok(sql.includes('c.comment is not distinct from x.comment'), 'null-safe comment compare missing');
  assert.ok(sql.includes('on conflict (ticker, date) do nothing'), 'price upsert missing');
  assert.ok(sql.includes('= 700.73'), 'summary total missing');
  assert.ok(sql.includes("'trade'"), 'trade price source missing');
});
t('to-sql: the summary check is null when no summary was parsed', () => {
  const sql = toSql({ accountId: ACC, trades: parseTrades(TRADES_TEXT), cash: [] });
  assert.ok(sql.includes('summary_ok = null'));
  assert.ok(!sql.includes('inv_cash'), 'cash block present for a trades-only import');
});
t('to-sql: rejects a bad ticker, a bad account id and an empty import', () => {
  const bad = (tk) => toSql({ accountId: ACC, trades: [{ date: '2026-01-02', ticker: tk, side: 'BUY', shares: 1, price: 1, amount: -1 }] });
  for (const tk of ['aaa', "A'B", 'A B', 'TOOLONGTICKER1']) assert.throws(() => bad(tk), /ticker/);
  assert.throws(() => toSql({ accountId: 'not-a-uuid', trades: [], cash: [{ date: '2026-01-02', kind: 'fee', comment: '', amount: -1 }] }), /uuid/);
  assert.throws(() => toSql({ accountId: ACC, trades: [], cash: [] }), /nothing to import/);
});
t('cli: prints SQL to stdout and stats without comments or IBAN to stderr', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finax-cli-'));
  const f1 = path.join(dir, 'trades.txt'), f2p = path.join(dir, 'cash.txt');
  fs.writeFileSync(f1, TRADES_TEXT); fs.writeFileSync(f2p, CASH_TEXT);
  const outW = [], errW = [];
  const origOut = process.stdout.write.bind(process.stdout), origErr = process.stderr.write.bind(process.stderr);
  process.stdout.write = (s) => { outW.push(String(s)); return true; };
  process.stderr.write = (s) => { errW.push(String(s)); return true; };
  let code;
  try { code = importMain([ACC, f1, f2p]); } finally { process.stdout.write = origOut; process.stderr.write = origErr; fs.rmSync(dir, { recursive: true, force: true }); }
  eq(code, 0);
  const sql = outW.join(''), err = errW.join('');
  assert.ok(sql.startsWith('begin;'), 'SQL does not start with begin');
  assert.ok(err.includes('trades 4') && err.includes('cash 4'), 'counts missing: ' + err);
  assert.ok(err.includes('MATCH'), 'summary check missing: ' + err);
  assert.ok(!err.includes('XX00') && !err.includes('AAA dividend'), 'stderr leaked data');
});

// ---- Postgres check: runs the generated SQL twice on a throwaway cluster ----
function findPgBin() {
  if (process.env.PGBIN) return process.env.PGBIN;
  const base = '/usr/lib/postgresql';
  if (!fs.existsSync(base)) return null;
  const v = fs.readdirSync(base).sort((a, b) => Number(b) - Number(a))
    .find((x) => fs.existsSync(path.join(base, x, 'bin', 'initdb')) && fs.existsSync(path.join(base, x, 'bin', 'psql')));
  return v ? path.join(base, v, 'bin') : null;
}

const SCHEMA_SQL = `
create table inv_securities (ticker text primary key, isin text, name text, price_symbol text, currency text default 'EUR', price_check text);
create table inv_imports (id uuid primary key default gen_random_uuid(), account_id uuid not null, at timestamptz default now(),
  kind text check (kind in ('trades','cash','both')), rows_new int, rows_dup int, summary_ok boolean);
create table inv_trades (id uuid primary key default gen_random_uuid(), account_id uuid not null, date date not null,
  ticker text not null references inv_securities, side text not null check (side in ('BUY','SELL')),
  shares numeric(18,6) not null check (shares > 0), price numeric(14,4), amount numeric(14,2), import_id uuid references inv_imports,
  created_at timestamptz default now());
create table inv_cash (id uuid primary key default gen_random_uuid(), account_id uuid not null, date date not null,
  kind text not null check (kind in ('dividend','fee','withdrawal','deposit')), comment text, amount numeric(14,2) not null,
  import_id uuid references inv_imports, created_at timestamptz default now());
create table inv_prices (ticker text references inv_securities, date date, close numeric(14,4),
  source text check (source in ('market','trade')), primary key (ticker, date));
insert into inv_securities (ticker, name) values ('AAA', 'Synthetic A'), ('BBB', 'Synthetic B'), ('CCC', 'Synthetic C');
`;

function startPg(BIN) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'finax-pg-'));
  const port = 54341;
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  const sh = (cmd) => {
    const r = isRoot
      ? spawnSync('su', ['postgres', '-c', cmd], { encoding: 'utf8' })
      : spawnSync('sh', ['-c', cmd], { encoding: 'utf8' });
    if (r.status !== 0) throw new Error('postgres setup failed: ' + ((r.stderr || r.stdout || '').trim().slice(0, 300)));
  };
  const stop = () => {
    const cmd = `${BIN}/pg_ctl -D ${root}/data -m fast stop >/dev/null 2>&1 || true`;
    if (isRoot) spawnSync('su', ['postgres', '-c', cmd]); else spawnSync('sh', ['-c', cmd]);
    fs.rmSync(root, { recursive: true, force: true });
  };
  try {
    if (isRoot) spawnSync('chown', ['postgres', root]);
    sh(`${BIN}/initdb -D ${root}/data -U postgres -A trust >/dev/null && ${BIN}/pg_ctl -D ${root}/data -o "-p ${port} -k ${root}" -l ${root}/log -w start >/dev/null`);
  } catch (e) { stop(); throw e; }
  const psql = (args) => spawnSync(path.join(BIN, 'psql'),
    ['-X', '-q', '-h', root, '-p', String(port), '-U', 'postgres', '-d', 'postgres', '-v', 'ON_ERROR_STOP=1', ...args],
    { encoding: 'utf8' });
  return { root, psql, stop };
}

const BIN = findPgBin();
const hasPsql = BIN && fs.existsSync(path.join(BIN, 'psql')) && fs.existsSync(path.join(BIN, 'initdb'));
if (!hasPsql) {
  console.log('SKIP  Postgres dedup check: psql and initdb not found (set PGBIN to the PostgreSQL bin directory)');
} else {
  let pg = null;
  try {
    pg = startPg(BIN);
    fs.writeFileSync(path.join(pg.root, 'schema.sql'), SCHEMA_SQL);
    const schemaRun = pg.psql(['-f', path.join(pg.root, 'schema.sql')]);
    if (schemaRun.status !== 0) throw new Error('schema failed: ' + (schemaRun.stderr || '').trim().slice(0, 300));
    const run = (label, sql) => {
      const f = path.join(pg.root, label + '.sql');
      fs.writeFileSync(f, sql);
      const r = pg.psql(['-f', f]);
      if (r.status !== 0) throw new Error('import failed: ' + (r.stderr || '').trim().slice(0, 300));
    };
    const q = (sql) => {
      const r = pg.psql(['-At', '-c', sql]);
      if (r.status !== 0) throw new Error('query failed: ' + (r.stderr || '').trim().slice(0, 300));
      return r.stdout.trim();
    };
    const dupTrades = parseTrades([...HEADER, ...TRADE_LINES, ...TRADE_LINES.slice(0, 6)].join('\n')); // AAA BUY row twice
    const cash = parseCash(CASH_TEXT);

    t('postgres: first import keeps both identical trades in one paste', () => {
      eq(dupTrades.length, 5);
      run('run1', toSql({ accountId: ACC, trades: dupTrades, cash }));
      eq(q('select count(*) from inv_trades'), '5');
      eq(q('select count(*) from inv_cash'), '4');
      eq(q('select count(*) from inv_prices'), '4');
      eq(q('select rows_new || \',\' || rows_dup || \',\' || summary_ok from inv_imports order by at, id'), '9,0,true');
    });
    t('postgres: re-running the same paste inserts nothing', () => {
      run('run2', toSql({ accountId: ACC, trades: dupTrades, cash }));
      eq(q('select count(*) from inv_trades'), '5');
      eq(q('select count(*) from inv_cash'), '4');
      eq(q('select rows_new || \',\' || rows_dup from inv_imports order by at desc limit 1'), '0,9');
    });
    t('postgres: a third copy of a trade that is stored twice adds one row', () => {
      const aaaBuy = dupTrades[0];
      run('run3', toSql({ accountId: ACC, trades: [aaaBuy, aaaBuy, aaaBuy], cash: [] }));
      eq(q('select count(*) from inv_trades'), '6');
    });
    t('postgres: a summary that does not match stores rows and sets summary_ok false', () => {
      run('run4', toSql({ accountId: ACC, trades: [], cash: { rows: cash.rows, summary: { total: 1 } } }));
      eq(q('select count(*) from inv_cash'), '4');
      eq(q('select summary_ok from inv_imports order by at desc limit 1'), 'f');
    });
  } catch (e) {
    failed++;
    console.log('FAIL  Postgres dedup check\n      ' + e.message);
  } finally {
    if (pg) pg.stop();
  }
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
