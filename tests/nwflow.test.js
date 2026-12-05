// Unit tests for the Year view cash flow / net worth tables and the walk back (synthetic numbers only).
// Usage: node tests/nwflow.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const get = n => { const m = html.match(new RegExp(`// <${n}>([\\s\\S]*?)// </${n}>`)); if (!m) { console.error(n + ' block not found'); process.exit(1); } return m[1]; };
const MONTHS_ES = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const { nwMonthFlow, houseChanges, nwChange, nwWalkBack } = new Function('MONTHS_ES', get('inc-pure') + get('nwflow-pure') + '; return { nwMonthFlow, houseChanges, nwChange, nwWalkBack };')(MONTHS_ES);
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual;
const inc = [{ category: 'Salario', amount: 3000 }, { category: 'Otros', amount: 100 }, { category: 'Intereses', amount: 20 }, { category: 'Valuacion', amount: 150 }];
const exp = [{ category: 'Super', amount: 400 }, { category: 'Ocio', amount: 100 }, { category: 'Mortgage Principal', amount: 700 }, { category: 'Mortgage Interest', amount: 300 },
  { category: 'Valuacion', amount: 50 }, { category: 'Intereses', amount: 5 }];

t('table 2 adds up: cash − spending − mortgage = net', () => {
  const f = nwMonthFlow(inc, exp);
  eq(f.cash, 3100); eq(f.spend, 500); eq(f.mortgage, 1000); eq(f.net, 1600);
});
t('Valuacion / Intereses expense rows are negative market / interest, not spending', () => {
  const f = nwMonthFlow(inc, exp);
  eq(f.market, 100); eq(f.interest, 15); eq(f.spend, 500);
});
t('table 3 identity: change = all income − all expenses + principal + house', () => {
  const f = nwMonthFlow(inc, exp), house = 2000;
  const all = inc.reduce((s, r) => s + r.amount, 0) - exp.reduce((s, r) => s + r.amount, 0);
  eq(nwChange(f, house), all + 700 + house);
});
t('an empty month is all zeros', () => { const f = nwMonthFlow(undefined, undefined); eq(nwChange(f, 0), 0); eq(f.net, 0); });
t('house: the first event is the starting value (change 0), later ones the difference', () => {
  const h = houseChanges([{ type: 'house_value', value: 330000, effective_from: '2026-03-01', id: 2 }, { type: 'house_value', value: 300000, effective_from: '2024-01-01', id: 1 }, { type: 'rate', value: 3, effective_from: '2025-01-01', id: 3 }]);
  eq(h['Ene-24'], 0); eq(h['Mar-26'], 30000); eq(Object.keys(h).length, 2);
});
t('house: two events in one month add their changes', () => {
  const h = houseChanges([{ type: 'house_value', value: 100, effective_from: '2026-05-02', id: 2 }, { type: 'house_value', value: 90, effective_from: '2026-05-20', id: 3 }, { type: 'house_value', value: 80, effective_from: '2026-01-01', id: 1 }]);
  eq(h['Ene-26'], 0); eq(h['May-26'], 10);
});
t('walk back: the current month is today; each earlier month removes the next month\'s change', () => {
  const w = nwWalkBack(1000, ['Ene-26', 'Feb-26', 'Mar-26'], { 'Ene-26': 50, 'Feb-26': 100, 'Mar-26': 200 });
  eq(w['Mar-26'], 1000); eq(w['Feb-26'], 800); eq(w['Ene-26'], 700);
});
t('a month with no entries carries the same value', () => {
  const w = nwWalkBack(500, ['Ene-26', 'Feb-26', 'Mar-26'], { 'Ene-26': 10, 'Mar-26': 30 });
  eq(w['Feb-26'], 470); eq(w['Ene-26'], 470);
});
t('a past year is anchored through the later months', () => {
  const keys = ['Oct-25', 'Nov-25', 'Dic-25', 'Ene-26', 'Feb-26'];
  const w = nwWalkBack(10000, keys, { 'Oct-25': 1, 'Nov-25': 2, 'Dic-25': 3, 'Ene-26': 400, 'Feb-26': 600 });
  eq(w['Dic-25'], 10000 - 600 - 400); eq(w['Nov-25'], 10000 - 600 - 400 - 3);
});
t('principal is not a loss: it raises the change', () => {
  const f = nwMonthFlow([{ category: 'Salario', amount: 2000 }], [{ category: 'Mortgage Principal', amount: 500 }, { category: 'Mortgage Interest', amount: 200 }]);
  eq(f.net, 1300); eq(nwChange(f, 0), 1800);
});
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
