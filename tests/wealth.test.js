// Unit tests for the Wealth view logic (<wealth-pure>), synthetic numbers only.
// Usage: node tests/wealth.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const get = n => { const m = html.match(new RegExp(`// <${n}>([\\s\\S]*?)// </${n}>`)); if (!m) { console.error(n + ' block not found'); process.exit(1); } return m[1]; };
const W = new Function(get('inc-pure') + get('wealth-pure') + '; return { whEntries, whFlows, whPutIn, whValues, whAccount, whYearTable, whMarketYear, whSeries, whBars, whCombined, whCounts, whNextYm, whRange, whEom, whPeriodReturn, whAnnualised, whReturns, whBack, whUpdatePreview, whStale, whValueAt, whAsOf };')();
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
// 2026 chained over its known month-ends (Jan / Feb unknown → skipped): 9.000 → Mar 12.260 (1.000 in) → … → Dec 5 12.000
const CH26 = (1 + (12260 - 9000 - 1000) / (9000 + 500)) * (1 - 40 / 12260) * (1 + 20 / 11920) * (1 + 60 / 11940) - 1;
const CH6 = (1 - 40 / 12260) * (1 + 20 / 11920) * (1 + 60 / 11940) - 1;   // 31 May → Dec 5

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
t('return that year = the chained period return; the first year starts from 0 when nothing came before', () => {
  const [r24, r25, r26] = b.table;
  near(r24.ret, 300 / 5500);                                  // 0 → 5.000 (5.000 in, month-end 31 Mar known) then 5.000 → 6.300 with 1.000 in: (1.300 − 1.000) ÷ (5.000 + 500)
  near(r25.ret, (9000 - 6300 - 1500) / (6300 + 1500 / 2));    // no month-end known in 2025 → one step
  near(r26.ret, CH26);
  [2024, 2025].forEach((y, i) => near(b.table[i].ret, W.whPeriodReturn(b, (y - 1) + '-12-31', y + '-12-31', true)));   // table and cards share one function
  near(r26.ret, W.whPeriodReturn(b, '2025-12-31', b.asOf, true));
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
// ── period returns (item 17) ──
const asOfB = (extra, histX, txX, now) => W.whAccount({ ...X, ...extra }, histX || hist, txX || txs, now || NOW);
t('first month from zero: deposit 100, end value 102 → +2%, not +4%', () => {
  const bb = asOfB({ balance: 102, last_updated: '2026-02-28' }, [H('flow', '2026-01-10', 100), H('value', '2026-01-31', 102)], [], '2026-02-28');
  near(W.whPeriodReturn(bb, '2025-12-31', '2026-02-28', true), 0.02);
});
t('a big withdrawal mid-year with monthly values is chained, not one distorted step', () => {
  const rows = [H('value', '2025-12-31', 1000), H('value', '2026-01-31', 1100), H('value', '2026-02-28', 1210), H('flow', '2026-03-15', -1000)];
  const bb = asOfB({ balance: 231, last_updated: '2026-03-31' }, rows, [], '2026-03-31');
  near(W.whPeriodReturn(bb, '2025-12-31', '2026-03-31'), 1.1 * 1.1 * (1 + 21 / 710) - 1);
  assert.ok(Math.abs(W.whPeriodReturn(bb, '2025-12-31', '2026-03-31') - (231 - 1000 + 1000) / (1000 - 500)) > 0.1, 'a single step over the whole period would give a very different number');
});
t('quarterly values only: the quarters are chained, unknown months are skipped', () => {
  const rows = [H('value', '2025-12-31', 1000), H('value', '2026-03-31', 1050), H('value', '2026-06-30', 1102.5), H('value', '2026-09-30', 1157.625)];
  const bb = asOfB({ balance: 1215.50625, last_updated: '2026-12-31' }, rows, [], '2026-12-31');
  near(W.whPeriodReturn(bb, '2025-12-31', '2026-12-31'), 1.05 ** 4 - 1);
});
t('an unknown point inside the period is skipped; an unknown start or end is null', () => {
  const rows = [H('value', '2025-12-31', 1000), H('value', '2026-06-30', 1100)];
  const bb = asOfB({ balance: 1200, last_updated: '2026-12-31' }, rows, [], '2026-12-31');
  near(W.whPeriodReturn(bb, '2025-12-31', '2026-12-31'), (1100 / 1000) * (1200 / 1100) - 1);
  eq(W.whPeriodReturn(bb, '2026-03-31', '2026-12-31'), null);   // start unknown
  eq(W.whPeriodReturn(bb, '2025-12-31', '2026-11-30'), null);   // end unknown
});
t('period return: a deposit in the middle of the period counts for half', () => {
  const bb = asOfB({ balance: 1200, last_updated: '2026-12-05' }, [H('flow', '2025-12-01', 1000), H('value', '2025-12-31', 1000), H('flow', '2026-06-15', 100)], []);
  near(W.whPeriodReturn(bb, '2025-12-31', '2026-12-05'), (1200 - 1000 - 100) / (1000 + 50));
});
t('period return: a withdrawal lowers the base and the market change adds it back', () => {
  const bb = asOfB({ balance: 800 }, [H('flow', '2025-12-01', 1000), H('value', '2025-12-31', 1000), H('flow', '2026-06-15', -400)], []);
  near(W.whPeriodReturn(bb, '2025-12-31', '2026-12-05'), (800 - 1000 + 400) / (1000 - 200));
});
t('period return: a loss is negative', () => {
  const bb = asOfB({ balance: 900 }, [H('flow', '2025-12-01', 1000), H('value', '2025-12-31', 1000)], []);
  near(W.whPeriodReturn(bb, '2025-12-31', '2026-12-05'), -0.1);
});
t('period return: an unknown start is null, never guessed; so is a start after the end', () => {
  const bb = asOfB({ balance: 1200 }, [H('flow', '2024-01-01', 1000), H('value', '2024-12-31', 1000)], []);
  eq(W.whPeriodReturn(bb, '2025-12-31', '2026-12-05'), null); eq(W.whPeriodReturn(bb, '2026-12-05', '2026-12-05'), null);
  eq(W.whPeriodReturn(asOfB({ balance: 1200 }, [H('flow', '2026-03-01', 1000)], []), '2025-11-30', '2026-12-05'), null);   // a fixed-length period before the account existed is not a return
});
t('transfers count as money moved, like history flows', () => {
  const bb = asOfB({ balance: 2000 }, [H('flow', '2025-12-01', 1000), H('value', '2025-12-31', 1000)],
    [tx('2026-07-01', 'Transfer', { account_id: 'deb', to_account_id: 'x', amount: 500 })]);
  near(W.whPeriodReturn(bb, '2025-12-31', '2026-12-05'), (2000 - 1000 - 500) / (1000 + 250));
});
t('period starts: the month-end on or before the as-of date minus n months', () => {
  eq(W.whBack('2026-12-05', 12), '2025-11-30'); eq(W.whBack('2026-12-31', 12), '2025-12-31'); eq(W.whBack('2026-12-05', 6), '2026-05-31');
  eq(W.whBack('2026-03-31', 1), '2026-02-28'); eq(W.whBack('2026-12-05', 36), '2023-11-30');
});
t('whReturns: this year, last 12 months, 6 months, 3 years; a period whose start is unknown is null', () => {
  const r = W.whReturns(b);
  near(r.ytd, CH26); eq(r.asOf, '2026-12-05');
  eq(r.l12, null); eq(r.y3, null);                          // no value for 30 Nov 2025 / 30 Nov 2023
  near(r.m6, CH6);                                          // 31 May 2026 is known from the entries (walk back); the August withdrawal is in the chain (no market change that month)
});
t('whReturns with month-end history: last 12 months and 6 months use the month-end before', () => {
  const rows = [H('flow', '2025-06-01', 1000), H('value', '2025-11-30', 1000), H('value', '2025-12-31', 1100), H('value', '2026-05-31', 1200)];
  const bb = asOfB({ balance: 1500 }, rows, []);
  near(bb && W.whReturns(bb).l12, (1500 - 1000) / 1000); near(W.whReturns(bb).m6, (1500 - 1200) / 1200); near(W.whReturns(bb).ytd, (1500 - 1100) / 1100);
});
t('whReturns: an unknown start falls back to the latest known month-end up to 3 months earlier, and says which', () => {
  const rows = [H('value', '2025-09-30', 1000), H('value', '2025-12-31', 1050), H('value', '2026-03-31', 1100), H('value', '2026-06-30', 1150), H('value', '2026-09-30', 1200)];
  const bb = asOfB({ balance: 1260, last_updated: '2026-12-31' }, rows, [], '2026-12-31');
  const r = W.whReturns(bb);
  eq(r.planned.l12, '2025-12-31'); eq(r.since.l12, '2025-12-31'); near(r.l12, 1260 / 1050 - 1);            // exact start known: nothing changes
  const b2 = asOfB({ balance: 1260, last_updated: '2026-11-30' }, rows, [], '2026-11-30');
  const r2 = W.whReturns(b2);
  eq(r2.planned.l12, '2025-11-30'); eq(r2.since.l12, '2025-09-30'); near(r2.l12, 1260 / 1000 - 1);          // 30 Nov 2025 unknown → 30 Sep 2025 (2 months earlier)
  eq(r2.planned.m6, '2026-04-30'); eq(r2.since.m6, '2026-03-31'); near(r2.m6, 1260 / 1100 - 1);
  eq(r2.y3, null); eq(r2.since.y3, null);                                                                     // nothing known within 3 months of Nov 2023
  near(r2.ytd, 1260 / 1050 - 1);                                                                              // this year is unchanged: its own start (31 Dec) is known
});
t('whReturns: a start with nothing known within 3 months stays null', () => {
  const bb = asOfB({ balance: 1260, last_updated: '2026-12-31' }, [H('value', '2025-06-30', 1000), H('value', '2026-06-30', 1150)], [], '2026-12-31');
  const r = W.whReturns(bb); eq(r.l12, null); eq(r.since.l12, null);
});
t('annualised since the start: the yearly returns chained, then ^(1/years)', () => {
  const rows = [H('flow', '2024-01-01', 1000), H('value', '2024-12-31', 1100), H('value', '2025-12-31', 1210)];
  const bb = asOfB({ balance: 1331, last_updated: '2026-12-31' }, rows, [], '2026-12-31');
  const a = W.whAnnualised(bb);
  near(a.total, 1.1 ** 3 - 1);                            // first year: start 0, 1.000 in → (1.100 − 1.000) ÷ 1.000 (an empty account uses the money in as the base)
  near(a.ret, Math.pow(1.331, 1 / a.years) - 1); assert.ok(a.years > 2.99 && a.years < 3.01, 'years ' + a.years);
  near(W.whReturns(bb).ann.ret, a.ret);
});
t('annualised: null when a year in between is unknown, or when under a year has passed', () => {
  const gap = asOfB({ balance: 1331, last_updated: '2026-12-31' }, [H('flow', '2024-01-01', 1000), H('value', '2024-12-31', 1100)], [], '2026-12-31');
  eq(W.whAnnualised(gap), null);                          // 2025 end unknown
  const young = asOfB({ balance: 1100, last_updated: '2026-12-05' }, [H('flow', '2026-06-01', 1000)], [], '2026-12-05');
  eq(W.whAnnualised(young), null); assert.ok(W.whPeriodReturn(young, '2025-12-31', '2026-12-05', true) !== null, 'but this year has a return');
  eq(W.whAnnualised(asOfB({}, [], [])), null);            // nothing known
});
// ── "Update value" preview and the 6-week reminder ──
const upd = (extra, histX, txX) => W.whAccount({ ...X, balance: 10000, last_updated: '2026-10-01', ...extra }, histX || [], txX || [], NOW);
t('update preview: a gain since the last value', () => {
  const p = W.whUpdatePreview(upd(), 10450, '2026-12-05');
  eq(p.x, 450); eq(p.prevValue, 10000); eq(p.prevDate, '2026-10-01'); eq(p.flows, 0);
});
t('update preview: a loss is negative', () => eq(W.whUpdatePreview(upd(), 9700, '2026-12-05').x, -300));
t('update preview: money moved in between is not market change (transfer in and out)', () => {
  const inb = upd({}, [], [tx('2026-11-01', 'Transfer', { account_id: 'deb', to_account_id: 'x', amount: 500 })]);
  eq(W.whUpdatePreview(inb, 10450, '2026-12-05').x, -50); eq(W.whUpdatePreview(inb, 10450, '2026-12-05').flows, 500);
  const out = upd({}, [], [tx('2026-11-01', 'Transfer', { amount: 200, to_account_id: 'deb' })]);
  eq(W.whUpdatePreview(out, 10100, '2026-12-05').x, 300);
  eq(W.whUpdatePreview(inb, 10450, '2026-10-01').x, 450);   // same day as the last value: nothing in between
});
t('update preview: a transfer on or before the last value date is already in that value', () => {
  const o = upd({}, [], [tx('2026-10-01', 'Transfer', { account_id: 'deb', to_account_id: 'x', amount: 500 }), tx('2026-09-01', 'Transfer', { account_id: 'deb', to_account_id: 'x', amount: 700 })]);
  eq(W.whUpdatePreview(o, 10200, '2026-12-05').x, 200);
});
t('update preview: same day twice → compares with the balance of that day; a value row later than last_updated is the previous value', () => {
  eq(W.whUpdatePreview(upd({ last_updated: '2026-12-05' }), 10010, '2026-12-05').x, 10);
  const p = W.whUpdatePreview(upd({ last_updated: '2026-06-01' }, [H('value', '2026-09-30', 9000)]), 9400, '2026-12-05');
  eq(p.prevValue, 9000); eq(p.prevDate, '2026-09-30'); eq(p.x, 400);
});
t('update preview: before the last value date is refused; no previous value gives no change', () => {
  eq(W.whUpdatePreview(upd(), 10000, '2026-09-01').error, 'older');
  eq(W.whUpdatePreview(upd({ balance: null, last_updated: null }), 500, '2026-12-05').x, null);
});
t('reminder: more than 6 weeks old; managed only when shown; weeks of the oldest; archived and non-investments never', () => {
  const A = (id, d, extra) => ({ id, type: 'investment', last_updated: d, in_net_worth: true, archived: false, ...extra });
  eq(W.whStale([A('a', '2026-10-24')], '2026-12-05', false).ids.length, 0);   // 42 days exactly is not more than 6 weeks
  eq(W.whStale([A('a', '2026-10-25')], '2026-12-05', false).ids.length, 0);
  eq(W.whStale([A('a', '2026-10-23')], '2026-12-05', false).ids.length, 1);
  const s = W.whStale([A('a', '2026-09-20'), A('b', '2026-11-20'), A('m', '2026-08-01', { in_net_worth: false })], '2026-12-05', false);
  eq(s.ids.join(), 'a'); eq(s.weeks, 10);
  eq(W.whStale([A('m', '2026-08-01', { in_net_worth: false })], '2026-12-05', true).ids.join(), 'm');
  eq(W.whStale([A('s', '2026-01-01', { type: 'savings' }), A('r', '2026-01-01', { archived: true }), A('n', null)], '2026-12-05', true).ids.length, 0);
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
t('"This year" is empty until there is a value dated this year (L1)', () => {
  const b = d => W.whAccount({ ...X, last_updated: d }, hist, txs, '2027-01-10');
  eq(W.whReturns(b('2026-12-20')).ytd, null); eq(W.whReturns(b('2026-12-31')).ytd, null);
  assert.ok(W.whReturns(b('2027-01-05')).ytd !== null);
});
t('net worth "as of" = the oldest account that holds money, not the newest; house and mortgage left out (L4)', () => {
  const A = (type, last_updated, extra) => ({ type, last_updated, in_net_worth: true, balance: 10, ...extra });
  eq(W.whAsOf([A('debit', '2027-01-10'), A('investment', '2026-11-30'), A('property', '2026-06-01'), A('mortgage', '2026-01-01'), A('investment', '2025-01-01', { archived: true }), A('investment', '2025-02-01', { in_net_worth: false }), A('savings', '2025-03-01', { balance: 0 })]), '2026-11-30');
  eq(W.whAsOf([A('debit', '2027-01-10'), A('savings', '2026-12-01')]), '2026-12-01');
  eq(W.whAsOf([A('property', '2026-06-01'), A('mortgage', '2027-01-01')]), '2027-01-01');
  eq(W.whAsOf([]), null);
});
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
