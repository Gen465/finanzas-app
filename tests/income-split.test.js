// Unit tests for where income came from, the savings rate and the money's return (synthetic numbers only).
// Usage: node tests/income-split.test.js
// Evaluates the block between <inc-pure> markers in index.html, so the test runs the shipped code.
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <inc-pure>([\s\S]*?)\/\/ <\/inc-pure>/);
if (!m) { console.error('inc-pure block not found in index.html'); process.exit(1); }
const api = new Function('BASE_CCY', m[1] + '; return { incKind, incSplit, savingsRate, monthsElapsed, moneyReturn, isCapitalAcct };')('EUR');
const { incKind, incSplit, savingsRate, monthsElapsed, moneyReturn, isCapitalAcct } = api;
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual;
const close = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} ≠ ${b}`);

t('interest is the category Intereses (as stored in the data)', () => eq(incKind({ category: 'Intereses', sub_category: null }), 'interest'));
t('the old sub-category form still counts as interest', () => eq(incKind({ category: 'Otros', sub_category: 'Intereses' }), 'interest'));
t('Valuacion is market', () => eq(incKind({ category: 'Valuacion' }), 'market'));
t('salary, Otros and refunds are cash', () => ['Salario', 'Otros', 'Refund X'].forEach(c => eq(incKind({ category: c }), 'cash')));
t('split adds up to the total; amounts as strings work', () => {
  const s = incSplit([{ category: 'Salario', amount: '2000' }, { category: 'Otros', amount: 50 }, { category: 'Intereses', amount: '7.5' }, { category: 'Valuacion', amount: 120 }]);
  eq(s.cash, 2050); eq(s.interest, 7.5); eq(s.market, 120);
});
t('split of nothing is zeros', () => { const s = incSplit(null); eq(s.cash + s.interest + s.market, 0); });
t('savings rate = (cash − all expenses) ÷ cash: the owner\'s example gives 12.5%', () => eq(savingsRate(4000, 3500), 0.125));
t('savings rate can be negative; no cash income gives none', () => { eq(savingsRate(1000, 1500), -0.5); eq(savingsRate(0, 10), null); });
t('months elapsed: past year 12, this year up to this month, future 0', () => {
  const now = new Date(2026, 10, 20);
  eq(monthsElapsed(2025, now), 12); eq(monthsElapsed(2026, now), 11); eq(monthsElapsed(2027, now), 0);
});
t('money return: per month, and × 12 over capital', () => { const r = moneyReturn(120, 12, 6000); eq(r.perMonth, 10); close(r.pctYear, 0.02); });
t('money return without months or capital', () => { eq(moneyReturn(10, 0, 100).perMonth, null); eq(moneyReturn(10, 2, 0).pctYear, null); });
t('capital is EUR savings + investment accounts, archived and pesos left out', () => {
  const A = (type, currency = 'EUR', archived = false) => ({ type, currency, archived });
  eq([A('savings'), A('investment'), A('debit'), A('savings', 'MXN'), A('investment', 'EUR', true), A('mortgage')].filter(isCapitalAcct).length, 2);
});
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
