// Unit tests for the Finax holdings / cash / value block (synthetic data only).
// Usage: node tests/finax.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const get = n => { const m = html.match(new RegExp(`// <${n}>([\\s\\S]*?)// </${n}>`)); if (!m) { console.error(n + ' block not found'); process.exit(1); } return m[1]; };
const { finaxHoldings, finaxCash, finaxPriceAt, finaxValue, finaxMonthEnds } = new Function(get('finax-pure') + '; return { finaxHoldings, finaxCash, finaxPriceAt, finaxValue, finaxMonthEnds };')();
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual, near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, a + ' != ' + b);

const trades = [
  { date: '2026-01-10', ticker: 'AAA', side: 'BUY', shares: '10', price: '100', amount: '-1000' },
  { date: '2026-01-10', ticker: 'BBB', side: 'BUY', shares: 2.5, price: 40, amount: -100 },
  { date: '2026-02-15', ticker: 'AAA', side: 'SELL', shares: 4, price: 110, amount: 440 },
  { date: '2026-03-05', ticker: 'BBB', side: 'SELL', shares: 2.5, price: 42, amount: 105 },
  { date: '2026-03-20', ticker: 'AAA', side: 'BUY', shares: 0.333, price: 120, amount: -39.96 },
];
const cash = [
  { date: '2026-01-05', kind: 'deposit', amount: '1200' },
  { date: '2026-02-20', kind: 'dividend', amount: 3.1 },
  { date: '2026-02-28', kind: 'fee', amount: -1.25 },
  { date: '2026-03-10', kind: 'withdrawal', amount: -200 },
];
const prices = [
  { ticker: 'AAA', date: '2026-01-10', close: '100', source: 'trade' },
  { ticker: 'AAA', date: '2026-01-31', close: 104, source: 'market' },
  { ticker: 'AAA', date: '2026-02-28', close: 108, source: 'market' },
  { ticker: 'AAA', date: '2026-03-20', close: 120, source: 'trade' },
  { ticker: 'AAA', date: '2026-03-20', close: 119, source: 'market' },
  { ticker: 'BBB', date: '2026-01-10', close: 40, source: 'trade' },
  { ticker: 'BBB', date: '2026-01-31', close: 41, source: 'market' },
];

t('holdings: buys minus sells, string numbers, fractional', () => {
  const h = finaxHoldings(trades, '2026-03-31');
  near(h.AAA, 6.333); eq(h.BBB, undefined);
});
t('holdings: date cut-off and fully sold fund dropped', () => {
  const h = finaxHoldings(trades, '2026-02-01');
  eq(h.AAA, 10); eq(h.BBB, 2.5);
  eq(Object.keys(finaxHoldings(trades, '2026-01-01')).length, 0);
});
t('holdings: float dust under 1e-6 is dropped', () => {
  const h = finaxHoldings([{ date: '2026-01-01', ticker: 'AAA', side: 'BUY', shares: 0.1 + 0.2 }, { date: '2026-01-02', ticker: 'AAA', side: 'SELL', shares: 0.3 }], '2026-02-01');
  eq(Object.keys(h).length, 0);
});
t('cash: deposits, fees, dividends, withdrawals and trade amounts', () => {
  eq(finaxCash(trades, cash, '2026-01-10'), 100);               // 1200 - 1000 - 100
  eq(finaxCash(trades, cash, '2026-02-28'), 100 + 440 + 3.1 - 1.25);
  eq(finaxCash(trades, cash, '2026-03-31'), 406.89);
  eq(finaxCash([], [], '2026-03-31'), 0);
});
t('priceAt: last on or before the date', () => {
  eq(finaxPriceAt(prices, 'AAA', '2026-02-15').close, 104);
  eq(finaxPriceAt(prices, 'AAA', '2026-02-15').date, '2026-01-31');
  eq(finaxPriceAt(prices, 'AAA', '2026-12-31').date, '2026-03-20');
});
t('priceAt: market beats trade on the same date, either order', () => {
  eq(finaxPriceAt(prices, 'AAA', '2026-03-31').source, 'market');
  eq(finaxPriceAt(prices, 'AAA', '2026-03-31').close, 119);
  eq(finaxPriceAt([...prices].reverse(), 'AAA', '2026-03-31').close, 119);
});
t('priceAt: trade price is the fallback; none gives null', () => {
  eq(finaxPriceAt(prices, 'AAA', '2026-01-15').source, 'trade');
  eq(finaxPriceAt(prices, 'AAA', '2026-01-01'), null);
  eq(finaxPriceAt(prices, 'ZZZ', '2026-03-31'), null);
});
t('value: total = shares x price + cash, weights add to 1', () => {
  const v = finaxValue(trades, cash, prices, '2026-02-28');
  eq(v.rows.length, 2);
  const a = v.rows.find(r => r.ticker === 'AAA');
  eq(a.shares, 6); eq(a.price, 108); eq(a.value, 648); eq(a.priceDate, '2026-02-28');
  eq(v.cash, 541.85);
  eq(v.total, 648 + 2.5 * 41 + 541.85);
  near(v.rows.reduce((s, r) => s + r.weight, 0) + v.cash / v.total, 1);
  eq(v.pricesAsOf, '2026-01-31'); eq(v.missing.length, 0);        // BBB's close is the oldest
});
t('value: a held fund without a price is listed as missing and left out of the total', () => {
  const v = finaxValue(trades, cash, prices.filter(p => p.ticker !== 'BBB'), '2026-02-28');
  assert.deepStrictEqual(v.missing, ['BBB']);
  eq(v.total, 648 + 541.85);
  const b = v.rows.find(r => r.ticker === 'BBB'); eq(b.price, null); eq(b.value, null);
  eq(v.pricesAsOf, '2026-02-28');
});
t('value: no holdings gives cash only and no prices-as-of', () => {
  const v = finaxValue(trades, cash, prices, '2026-01-06');
  eq(v.total, 1200); eq(v.rows.length, 0); eq(v.pricesAsOf, null);
});
t('month ends: each month in range, leap-year February, totals match value()', () => {
  const m = finaxMonthEnds(trades, cash, prices, '2026-01', '2026-03');
  assert.deepStrictEqual(m.map(x => x.date), ['2026-01-31', '2026-02-28', '2026-03-31']);
  assert.deepStrictEqual(m.map(x => x.ym), ['2026-01', '2026-02', '2026-03']);
  m.forEach(x => eq(x.total, finaxValue(trades, cash, prices, x.date).total));
  eq(finaxMonthEnds([], [], [], '2028-02', '2028-02')[0].date, '2028-02-29');
  const y = finaxMonthEnds([], [], [], '2025-11', '2026-02'); eq(y.length, 4); eq(y[1].ym, '2025-12');
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
