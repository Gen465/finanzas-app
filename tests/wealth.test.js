// Unit tests for the Wealth view logic (<wealth-pure>), synthetic numbers only.
// Usage: node tests/wealth.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const get = n => { const m = html.match(new RegExp(`// <${n}>([\\s\\S]*?)// </${n}>`)); if (!m) { console.error(n + ' block not found'); process.exit(1); } return m[1]; };
const W = new Function(get('inc-pure') + get('wealth-pure') + '; return { whEntries, whFlows, whPutIn, whValues, whAccount, whYearTable, whMarketYear, whSeries, whBars, whCombined, whCounts, whNextYm, whRange, whEom };')();
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual, near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

// Account X: history flows + value rows in 2024 and 2025 (one estimate), app entries from Mar 2026, balance 12 000 on 2026-12-05.
const X = { id: 'x', name: 'Broker', type: 'investment', currency: 'EUR', balance: 12000, in_net_worth: true };
const H = (kind, date, amount, note) => ({ account_id: 'x', kind, date, amount, note: note || null });
const hist = [H('flow', '2024-03-10', 5000), H('flow', '2024-09-15', 1000), H('flow', '2025-02-01', -500), H('flow', '2025-06-01', 2000),
  H('value', '2024-03-31', 5000), H('value', '2024-12-31', 6300, '≈ estimate'), H('value', '2025-12-31', 9000), H('value', '2025-12-15', 8800)];
const tx = (date, type, extra) => ({ id: date + type + JSON.stringify(extra).length, date, type, account_id: 'x', to_account_id: null, amount: 0, amount2: null, currency2: null, category: 'Otros', sub_category: null, ...extra });
const txs = [
  tx('2026-03-05', 'Transfer', { to_account_id: 'x', account_id: 'deb', amount: 1000 }),   // money in
  tx('2026-03-31', 'Income', { amount: 100, category: 'Valuacion' }),                      // market +100
  tx('2026-06-30', 'Expense', { amount: 40, category: 'Valuacion' }),                      // market −40
  tx('2026-08-01', 'Transfer', { amount: 300, to_account_id: 'deb' }),                     // money out
  tx('2026-10-20', 'Income', { amount: 25, category: 'Intereses' }),                       // interest
  tx('2026-10-21', 'Expense', { amount: 5, category: 'Intereses' }),                       // negative interest
  tx('2026-11-02', 'Income', { amount: 60, category: 'Salario' }),                         // plain cash entry: not market, not interest
];
const NOW = '2026-12-05';
const b = W.whAccount(X, hist, txs, NOW);

t('money put in = history flows + transfers (in +, out −), cumulative by date', () => {
  eq(W.whPutIn(b.flows, '2024-12-31'), 6000); eq(W.whPutIn(b.flows, '2025-12-31'), 7500);
  eq(W.whPutIn(b.flows, '2026-03-05'), 8500); eq(b.putInNow, 8200);
});
t('a transfer between currencies credits the destination with amount2', () => {
  const e = W.whEntries('x', [tx('2026-01-01', 'Transfer', { account_id: 'pesos', to_account_id: 'x', amount: 20000, amount2: 1000, currency2: 'EUR' })]);
  eq(e[0].flow, 1000); eq(e[0].change, 1000);
});
t('entries of other accounts are ignored', () => eq(W.whEntries('x', [tx('2026-01-01', 'Income', { account_id: 'other', amount: 9 })]).length, 0));
t('market = Valuacion income − Valuacion expense; interest = Intereses income − expense; cash is neither', () => {
  eq(b.market['2026-03'], 100); eq(b.market['2026-06'], -40); eq(b.interest['2026-10'], 20); eq(b.market['2026-11'], undefined); eq(b.interest['2026-11'], undefined);
});
t('interest this year and since the start', () => { eq(b.interestYear, 20); eq(b.interestAll, 20); });
t('month end walk back: today is the balance, earlier months remove the later entries', () => {
  // changes: Mar +1100 (transfer in 1000 + market 100), Jun −40, Aug −300 (transfer out), Oct +20, Nov +60
  eq(b.values['2026-12'].value, 12000); eq(b.values['2026-11'].value, 12000); eq(b.values['2026-10'].value, 12000 - 60);
  eq(b.values['2026-09'].value, 12000 - 60 - 20); eq(b.values['2026-08'].value, 12000 - 60 - 20);
  eq(b.values['2026-07'].value, 12000 - 60 - 20 + 300); eq(b.values['2026-05'].value, 12000 - 60 - 20 + 300 + 40);
  eq(b.values['2026-03'].value, 12000 - 60 - 20 + 300 + 40); eq(b.values['2026-03'].src, 'entries');
});
t('before the first app entry: the history value row, else unknown (never guessed)', () => {
  eq(b.values['2026-02'].value, null); eq(b.values['2026-02'].src, null);
  eq(b.values['2024-03'].value, 5000); eq(b.values['2024-03'].src, 'history'); eq(b.values['2024-05'].value, null);
});
t('a value row wins over the walk back in its month; the latest row of the month is used; ≈ marks an estimate', () => {
  eq(b.values['2025-12'].value, 9000); eq(b.values['2024-12'].value, 6300); eq(b.values['2024-12'].est, true); eq(b.values['2025-12'].est, false);
});
t('year-end table: one row per year from the first history year to now', () => eq(b.table.map(r => r.year).join(), '2024,2025,2026'));
t('year-end table: value 31 Dec, money put in, growth; the current year is "so far" with today\'s value', () => {
  const [r24, r25, r26] = b.table;
  eq(r24.value, 6300); eq(r24.est, true); eq(r24.putIn, 6000); eq(r24.growth, 300);
  eq(r25.value, 9000); eq(r25.putIn, 7500); eq(r25.growth, 1500);
  eq(r26.value, 12000); eq(r26.soFar, true); eq(r26.putIn, 8200); eq(r26.growth, 3800);
});
t('return that year: (end − previous end − money in/out) ÷ previous end; the first year divides by the money put in', () => {
  const [r24, r25, r26] = b.table;
  near(r24.ret, (6300 - 6000) / 6000);                       // first year: no previous value, divide by money put in during the year
  near(r25.ret, (9000 - 6300 - 1500) / 6300);
  near(r26.ret, (12000 - 9000 - 700) / 9000);
});
t('missing values show as null ("—"): no value, no growth, no return', () => {
  const b2 = W.whAccount(X, [H('flow', '2022-05-01', 100), H('value', '2023-12-31', 120)], [], NOW);
  const r = b2.table;
  eq(r.map(x => x.year).join(), '2022,2023,2024,2025,2026');
  eq(r[0].value, null); eq(r[0].growth, null); eq(r[0].ret, null);
  eq(r[1].value, 120); eq(r[1].ret, null);                    // 2022 end unknown → no return for 2023
  eq(r[2].ret, null);                                         // 2024 end unknown
  eq(r[4].value, 12000); eq(r[4].ret, null);                  // previous year end unknown
});
t('an account with no history and no entries: empty table, value only for today', () => {
  const b3 = W.whAccount({ ...X, id: 'z', balance: 50 }, hist, txs, NOW);
  eq(b3.table.length, 0); eq(b3.putInNow, null); eq(b3.values['2026-12'].value, 50);
  eq(W.whAccount(X, [], [], NOW).table.length, 0);
});
t('market per year: app entries from the first entry year; earlier years from value rows when both year ends are known', () => {
  eq(W.whMarketYear(b, 2026), 60);
  near(W.whMarketYear(b, 2025), 9000 - 6300 - 1500);   // 1 200
  eq(W.whMarketYear(b, 2024), null);                          // no value at the end of 2023
});
t('series This year: month by month, future months empty, the current month is today\'s value', () => {
  const s = W.whSeries(b, 'year', 2026);
  eq(s.length, 12); eq(s[11].value, 12000); eq(s[11].putIn, 8200); eq(s[0].value, null); eq(s[0].putIn, 7500);
});
t('series All time: one point per quarter end from the first month, plus the latest month; gaps stay null', () => {
  const s = W.whSeries(b, 'all', 2026);
  eq(s[0].ym, '2024-03'); eq(s.map(p => p.ym).slice(0, 4).join(), '2024-03,2024-06,2024-09,2024-12');
  eq(s[s.length - 1].ym, '2026-12'); eq(s.find(p => p.ym === '2024-06').value, null); eq(s.find(p => p.ym === '2024-12').est, true);
  eq(s.find(p => p.ym === '2026-03').value, 12000 - 60 - 20 + 300 + 40);
});
t('bars: interest per month / per year; market per month / per year', () => {
  const m = W.whBars([b], 'interest', 'year', 2026);
  eq(m.length, 12); eq(m[9].value, 20); eq(m[0].value, 0);
  eq(W.whBars([b], 'interest', 'all').find(p => p.label === '2026').value, 20);
  const k = W.whBars([b], 'market', 'all');
  eq(k.find(p => p.label === '2026').value, 60); eq(k.find(p => p.label === '2024').value, null);
  eq(W.whBars([b], 'market', 'year', 2026)[5].value, -40);
});
t('combined card: investment + savings that count; a managed account is never in it, even if passed in', () => {
  const sav = W.whAccount({ id: 's', name: 'Pot', type: 'savings', currency: 'EUR', balance: 800, in_net_worth: true }, [], [], NOW);
  const mg = W.whAccount({ id: 'm', name: 'Managed', type: 'investment', currency: 'EUR', balance: 7777, in_net_worth: false }, [H('flow', '2020-01-01', 1)].map(h => ({ ...h, account_id: 'm' })), [], NOW);
  const c = W.whCombined([b, sav, mg]);
  eq(c.value, 12800); eq(c.putIn, 8200); eq(c.growth, 3800); eq(c.interestYear, 20);
  eq(W.whCounts(mg.acct), false); eq(W.whCounts({ in_net_worth: true }), true); eq(W.whCounts({}), true);
});
t('month helpers: next month across a year, end of month (leap year)', () => {
  eq(W.whNextYm('2026-12'), '2027-01'); eq(W.whRange('2026-11', '2027-02').join(), '2026-11,2026-12,2027-01,2027-02'); eq(W.whEom('2028-02'), '2028-02-29');
});
t('2027 simply continues: the next year adds a row and the old year end becomes the start', () => {
  const b27 = W.whAccount({ ...X, balance: 13000 }, hist, txs, '2027-03-10');
  eq(b27.table.map(r => r.year).join(), '2024,2025,2026,2027');
  eq(b27.table[2].value, 13000); eq(b27.table[2].soFar, false); eq(b27.table[3].soFar, true);   // no 2027 entries yet: Dec 2026 = today's value
});
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
