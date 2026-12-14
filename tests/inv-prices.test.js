// Unit tests for the pure helpers of the inv-prices Edge Function (synthetic numbers, no network).
// Usage: node tests/inv-prices.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const src = fs.readFileSync(path.resolve(__dirname, '..', 'supabase', 'functions', 'inv-prices', 'lib.js'), 'utf8');
const eq = assert.strictEqual;
let failed = 0, passed = 0;
const tests = [];
const t = (name, fn) => tests.push([name, fn]);

t('localDate applies gmtoffset; near midnight crosses the day', () => {
  const ts = Date.UTC(2025, 0, 10, 23, 30) / 1000; // 23:30 UTC
  eq(L.localDate(ts, 0), '2025-01-10');
  eq(L.localDate(ts, 3600), '2025-01-11');          // +01:00 exchange: already the 11th
  eq(L.localDate(Date.UTC(2025, 0, 10, 0, 30) / 1000, -18000), '2025-01-09'); // -05:00: still the 9th
  eq(L.localDate(Date.UTC(2025, 6, 1, 7, 0) / 1000, 7200), '2025-07-01');     // typical 09:00 local open
});
t('addDays / toUnix', () => {
  eq(L.addDays('2025-02-28', 1), '2025-03-01'); eq(L.addDays('2024-02-28', 1), '2024-02-29'); eq(L.addDays('2025-01-01', -1), '2024-12-31');
  eq(L.toUnix('1970-01-02'), 86400);
});
t('fromDate: 3 days before last market close, else first trade, else 30 days ago', () => {
  eq(L.fromDate('2025-03-31', '2024-01-01', '2025-04-10'), '2025-03-28');
  eq(L.fromDate(null, '2024-01-01', '2025-04-10'), '2024-01-01');
  eq(L.fromDate(null, null, '2025-04-10'), '2025-03-11');
});
const chart = (cur, off, rows, extra) => ({ chart: { result: [{ meta: { currency: cur, symbol: 'T.X', gmtoffset: off }, timestamp: rows.map(r => r[0]), indicators: { quote: [{ close: rows.map(r => r[1]) }] } }], error: null, ...extra } });
t('parseChart: skips null closes, converts dates, rounds to 4 dp, sorts', () => {
  const d = h => Date.UTC(2025, 0, 13, h) / 1000;
  const p = L.parseChart(chart('EUR', 3600, [[d(8), 10.123456], [Date.UTC(2025, 0, 10, 8) / 1000, null], [Date.UTC(2025, 0, 9, 23, 30) / 1000, 9.5]]));
  eq(p.currency, 'EUR');
  assert.deepStrictEqual(p.closes, [{ date: '2025-01-10', close: 9.5 }, { date: '2025-01-13', close: 10.1235 }]);
});
t('parseChart: error and empty responses throw', () => {
  assert.throws(() => L.parseChart({ chart: { result: null, error: { code: 'Not Found', description: 'No data' } } }), /No data/);
  assert.throws(() => L.parseChart({}), /unexpected/);
  assert.throws(() => L.parseChart({ chart: { result: [], error: null } }), /no result/);
});
t('parseSearch: unique symbols only', () => {
  assert.deepStrictEqual(L.parseSearch({ quotes: [{ symbol: 'AAA.DE' }, { symbol: 'AAA.MI' }, { symbol: 'AAA.DE' }, {}] }), ['AAA.DE', 'AAA.MI']);
  assert.deepStrictEqual(L.parseSearch({}), []);
});
const trades = [{ date: '2025-01-02', price: 100 }, { date: '2025-01-03', price: 100 }, { date: '2025-01-06', price: 100 }, { date: '2025-01-07', price: 100 }];
const cl = v => v.map((c, i) => ({ date: trades[i].date, close: c }));
t('medianGap: median of relative gaps; odd and even counts; missing days skipped', () => {
  const g = L.medianGap(cl([100, 101, 103, 110]), trades);
  eq(g.n, 4); assert.ok(Math.abs(g.median - 0.02) < 1e-12); // gaps 0, .01, .03, .10 -> (0.01+0.03)/2
  const g3 = L.medianGap(cl([100, 101, 103]), trades.slice(0, 3)); assert.ok(Math.abs(g3.median - 0.01) < 1e-12);
  const gs = L.medianGap([{ date: '2025-01-02', close: 99 }], trades); eq(gs.n, 1); assert.ok(Math.abs(gs.median - 0.01) < 1e-12);
  eq(L.medianGap([], trades).median, null);
});
t('chooseListing: lowest median among EUR candidates; non-EUR ignored', () => {
  const sel = L.chooseListing([
    { symbol: 'USD.L', currency: 'USD', closes: cl([100, 100, 100, 100]) },
    { symbol: 'B.MI', currency: 'EUR', closes: cl([101, 101, 101, 101]) },
    { symbol: 'A.DE', currency: 'EUR', closes: cl([100.4, 100.4, 100.4, 100.4]) },
  ], trades);
  eq(sel.best.symbol, 'A.DE'); eq(sel.best.n, 4);
  eq(L.checkText(sel), 'A.DE median gap 0.4% over 4 trades');
});
t('chooseListing: nothing within 2% -> no best, text names the nearest', () => {
  const sel = L.chooseListing([{ symbol: 'C.PA', currency: 'EUR', closes: cl([105, 105, 105, 105]) }], trades);
  eq(sel.best, null);
  eq(L.checkText(sel), 'no listing within 2%: C.PA 5.0%');
});
t('chooseListing: candidate with no matching trade days is not chosen', () => {
  const sel = L.chooseListing([{ symbol: 'D.DE', currency: 'EUR', closes: [{ date: '2020-01-01', close: 100 }] }], trades);
  eq(sel.best, null); eq(sel.nearest, null);
  assert.ok(/no listing within 2%/.test(L.checkText(sel)));
});

t('candidateSymbols: search results first, then ticker and the suffixes, de-duplicated', () => {
  assert.deepStrictEqual(L.candidateSymbols('AAA', ['AAA.DE', 'XYZ.MI']), ['AAA.DE', 'XYZ.MI', 'AAA', 'AAA.AS', 'AAA.MI', 'AAA.PA', 'AAA.F', 'AAA.SG', 'AAA.MU', 'AAA.BE', 'AAA.DU', 'AAA.HM']);
  assert.deepStrictEqual(L.candidateSymbols('AAA', ['AAA.MI', 'AAA.MI', 'AAA']), ['AAA.MI', 'AAA', 'AAA.AS', 'AAA.DE', 'AAA.PA', 'AAA.F', 'AAA.SG', 'AAA.MU', 'AAA.BE', 'AAA.DU', 'AAA.HM']);
});
t('candidateSymbols: no search results still gives the ticker and every suffix', () => {
  assert.deepStrictEqual(L.candidateSymbols('BBB', []), ['BBB', 'BBB.AS', 'BBB.DE', 'BBB.MI', 'BBB.PA', 'BBB.F', 'BBB.SG', 'BBB.MU', 'BBB.BE', 'BBB.DU', 'BBB.HM']);
  assert.deepStrictEqual(L.candidateSymbols('BBB', undefined).length, 11);
});

(async () => {
  global.L = await import('data:text/javascript;base64,' + Buffer.from(src).toString('base64'));
  for (const [name, fn] of tests) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
