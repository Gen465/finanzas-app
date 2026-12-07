// Unit tests for the coverage-gap check (synthetic data only). Usage: node tests/balance-gaps.test.js
// Evaluates the block between <recon-pure> markers in index.html. Spec: docs/batch4-balance-gaps.md.
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <recon-pure>([\s\S]*?)\/\/ <\/recon-pure>/);
if (!m) { console.error('recon-pure block not found in index.html'); process.exit(1); }
const { reconGaps, reconBalance } = new Function(m[1] + '; return { reconGaps, reconBalance };')();
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message.split('\n').join('\n      ')); } }
const eq = (a, b) => assert.deepStrictEqual(a, b);
const S = (from, to, o = {}) => ({ account_id: 'A', period_from: from, period_to: to, ...o });
const G = (sts, o = {}, from = '2026-01-01', to = '2026-12-31') => reconGaps(sts, 'A', from, to, o);
const reasons = g => g.map(x => [x.from, x.to, x.reason].join(' '));

t('no statements: no gaps, and reconBalance stays no_bank', () => {
  eq(G([]), []);
  const r = reconBalance({ account_id: 'A', monthEnd: '2026-02-28', anchor: { as_of: '2026-01-01', balance: 10 }, accounts: [{ id: 'A', type: 'debit', currency: 'EUR' }], txs: [], lines: [], statements: [] });
  eq(r.status, 'no_bank');
});
t('contiguous files: none', () => eq(G([S('2026-01-02', '2026-01-31'), S('2026-02-01', '2026-02-28')]), []));
t('overlapping statements merge: none', () => eq(G([S('2026-01-02', '2026-02-10'), S('2026-02-01', '2026-02-28')], {}, '2026-01-01', '2026-02-28'), []));
t('a 3-day hole without balances: none', () => eq(G([S('2026-01-02', '2026-01-20'), S('2026-01-24', '2026-02-28')], {}, '2026-01-01', '2026-02-28'), []));
t('a 10-day hole without balances: no_file', () => eq(reasons(G([S('2026-01-02', '2026-01-20'), S('2026-01-31', '2026-02-28')], {}, '2026-01-01', '2026-02-28')), ['2026-01-21 2026-01-30 no_file']));
t('a 30-day hole whose balances join: none', () => eq(G([S('2026-01-02', '2026-01-10', { closing_balance: 50 }), S('2026-02-10', '2026-02-28', { opening_balance: 50 })], {}, '2026-01-01', '2026-02-28'), []));
t('a 2-day hole whose balances differ: balances_break', () => {
  const g = G([S('2026-01-02', '2026-01-30', { closing_balance: 50 }), S('2026-02-02', '2026-02-28', { opening_balance: 80 })], {}, '2026-01-01', '2026-02-28');
  eq(reasons(g), ['2026-01-31 2026-02-01 balances_break']); eq([g[0].from_balance, g[0].to_balance, g[0].prev_end, g[0].next_start], [50, 80, '2026-01-30', '2026-02-02']);
});
t('between the anchor and the first statement: with balances (join / differ) and without', () => {
  const st = (o) => [S('2026-02-15', '2026-02-28', o)];
  eq(G(st({ opening_balance: 100 }), { anchorBalance: 100 }, '2026-01-01', '2026-02-28'), []);
  eq(reasons(G(st({ opening_balance: 90 }), { anchorBalance: 100 }, '2026-01-01', '2026-02-28')), ['2026-01-02 2026-02-14 balances_break']);
  eq(reasons(G(st({}), { anchorBalance: 100 }, '2026-01-01', '2026-02-28')), ['2026-01-02 2026-02-14 no_file']);
  eq(G([S('2026-01-05', '2026-02-28')], {}, '2026-01-01', '2026-02-28'), []);
});
t('quiet span drops a no_file gap but never a balances_break gap', () => {
  const q = [{ account_id: 'A', from: '2026-01-01', to: '2026-12-31' }];
  eq(G([S('2026-01-02', '2026-01-20'), S('2026-01-31', '2026-02-28')], { quiet: q }, '2026-01-01', '2026-02-28'), []);
  eq(G([S('2026-01-02', '2026-01-20', { closing_balance: 1 }), S('2026-01-31', '2026-02-28', { opening_balance: 2 })], { quiet: q }, '2026-01-01', '2026-02-28').length, 1);
  eq(G([S('2026-01-02', '2026-01-20'), S('2026-01-31', '2026-02-28')], { quiet: [{ account_id: 'B', from: '2026-01-01', to: '2026-12-31' }] }, '2026-01-01', '2026-02-28').length, 1);
});
t('a hole after the last statement is not a gap', () => eq(G([S('2026-01-02', '2026-01-20')], {}, '2026-01-01', '2026-03-31'), []));

// ── the review's probe: card account, anchor, January + March–April, none for February, an app entry of 500 in February
const ACC = [{ id: 'A', type: 'credit_card', currency: 'EUR' }];
const anchor = { as_of: '2025-12-31', balance: 0 };
const ln = (id, date, amount) => ({ id, account_id: 'A', date, amount, balance_after: null, line_no: 1 });
const probe = (month, withFeb) => {
  const sts = [S('2026-01-01', '2026-01-31'), S('2026-03-01', '2026-04-30')].concat(withFeb ? [S('2026-02-01', '2026-02-28')] : []);
  const lines = [ln('l1', '2026-01-10', -20), ln('l2', '2026-03-10', -30), ln('l3', '2026-04-10', -40)].concat(withFeb ? [ln('l4', '2026-02-10', -500)] : []);
  const txs = [{ id: 't1', date: '2026-02-12', type: 'Expense', status: 'confirmed', account_id: 'A', amount: 500 }];
  return reconBalance({ account_id: 'A', monthEnd: month, anchor, accounts: ACC, txs, lines, proposals: [], statements: sts });
};
t('probe: February and April are gap, unexplained null, never closable', () => {
  for (const mo of ['2026-02-28', '2026-04-30']) { const r = probe(mo, false); eq(r.status, 'gap'); eq(r.unexplained, null); assert(r.gaps.length === 1); eq(r.gaps[0].from, '2026-02-01'); eq(r.gaps[0].to, '2026-02-28'); }
  eq(probe('2026-01-31', false).status, 'unexplained');           // January is complete and checked as before
});
t('probe: with the February file, April is back to a number', () => {
  const r = probe('2026-04-30', true);
  assert(['ok', 'explained', 'unexplained'].includes(r.status) && r.unexplained != null && !r.gaps);
  eq(r.app_balance, -500 + 0 * 1);                                 // anchor 0 + the one confirmed 500 expense
});
t('a month inside a quiet span is not a gap', () => {
  const r = reconBalance({ account_id: 'A', monthEnd: '2026-02-28', anchor, accounts: ACC, txs: [], lines: [ln('l1', '2026-01-10', -20)], proposals: [],
    statements: [S('2026-01-01', '2026-01-31'), S('2026-03-01', '2026-04-30')], quiet: [{ account_id: 'A', from: '2026-02-01', to: '2026-02-28' }] });
  assert(r.status !== 'gap', r.status);
});
t('a hole longer than the month checked: to is cut at the month end, hole_to keeps the whole hole', () => {
  const g = G([S('2026-01-01', '2026-01-31'), S('2026-04-01', '2026-04-30')], {}, '2025-12-31', '2026-02-28');
  eq([g[0].from, g[0].to, g[0].hole_to, g[0].reason], ['2026-02-01', '2026-02-28', '2026-03-31', 'no_file']);
  eq(G([S('2026-01-01', '2026-01-31'), S('2026-04-01', '2026-04-30')], { quiet: [{ account_id: 'A', from: '2026-02-01', to: '2026-03-31' }] }, '2025-12-31', '2026-04-30'), []);
});
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
