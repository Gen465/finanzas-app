#!/usr/bin/env node
'use strict';
// CLI: node tools/finax/import.js <accountId> <file...>
// Reads pasted Finax text files, prints one SQL script to stdout and a stats line to stderr.
// Comments and IBANs are never printed (cash comments are masked by parse.js and not shown here).

const fs = require('fs');
const { parseTrades, parseCash } = require('./parse');
const { toSql } = require('./to-sql');

const CASH_KEYS = ['dividend', 'fee', 'withdrawal', 'deposit'];

function range(items) {
  if (!items.length) return 'none';
  const dates = items.map((x) => x.date).sort();
  return `${dates[0]}..${dates[dates.length - 1]}`;
}

function cents(list) {
  return list.reduce((s, r) => s + Math.round(r.amount * 100), 0);
}

function f2(c) {
  return (c / 100).toFixed(2);
}

function main(argv) {
  const [accountId, ...files] = argv;
  if (!accountId || !files.length) {
    process.stderr.write('usage: node tools/finax/import.js <accountId> <file...>\n');
    return 2;
  }
  const trades = [];
  const cashRows = [];
  const summaries = [];
  for (const file of files) {
    const text = fs.readFileSync(file, 'utf8');
    trades.push(...parseTrades(text));
    const parsed = parseCash(text);
    cashRows.push(...parsed.rows);
    if (parsed.summary) summaries.push(parsed.summary);
  }
  if (summaries.length > 1) {
    process.stderr.write('more than one account-transactions summary in the input; import one export per run\n');
    return 2;
  }
  const summary = summaries[0] || null;

  let sql;
  try {
    sql = toSql({ accountId, trades, cash: { rows: cashRows, summary } });
  } catch (e) {
    process.stderr.write(`error: ${e.message}\n`);
    return 1;
  }
  process.stdout.write(sql);

  const parts = [`trades ${trades.length} (${range(trades)})`, `cash ${cashRows.length} (${range(cashRows)})`];
  if (cashRows.length) {
    if (!summary) {
      parts.push('summary none');
    } else if (summary.total === null) {
      parts.push('summary total none');
    } else {
      const rowCents = cents(cashRows);
      const sumCents = Math.round(summary.total * 100);
      parts.push(`summary total ${f2(sumCents)} vs rows ${f2(rowCents)} ${rowCents === sumCents ? 'MATCH' : 'MISMATCH'}`);
      for (const k of CASH_KEYS) {
        const sv = summary[k];
        if (sv === null || sv === undefined) continue;
        const rc = cents(cashRows.filter((r) => r.kind === k));
        const ok = rc === Math.round(sv * 100);
        parts.push(`${k} ${f2(rc)} vs ${f2(Math.round(sv * 100))} ${ok ? 'MATCH' : 'MISMATCH'}`);
      }
    }
  }
  process.stderr.write(parts.join('; ') + '\n');
  return 0;
}

if (require.main === module) {
  process.exitCode = main(process.argv.slice(2));
}

module.exports = { main };
