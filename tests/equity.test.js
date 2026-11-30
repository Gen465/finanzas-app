// Unit tests for home equity (synthetic numbers only).
// Usage: node tests/equity.test.js
// Evaluates the block between <equity-pure> markers in index.html, so the test runs the shipped code.
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <equity-pure>([\s\S]*?)\/\/ <\/equity-pure>/);
if (!m) { console.error('equity-pure block not found in index.html'); process.exit(1); }
const { homeEquity } = new Function(m[1] + '; return { homeEquity };')();
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual;
const A = (type, balance, currency = 'EUR', extra = {}) => ({ type, balance, currency, archived: false, ...extra });

t('house minus debt, debt stored negative', () => { const r = homeEquity([A('property', 300000), A('mortgage', -200000)]); eq(r.equity, 100000); eq(r.value, 300000); eq(r.debt, 200000); });
t('same result when the debt is stored positive', () => eq(homeEquity([A('property', 300000), A('mortgage', 200000)]).equity, 100000));
t('balances can arrive as strings (PostgREST numerics)', () => eq(homeEquity([A('property', '300000.50'), A('mortgage', '-200000.25')]).equity, 100000.25));
t('debt larger than the house gives negative equity', () => eq(homeEquity([A('property', 100), A('mortgage', -150)]).equity, -50));
t('no mortgage: equity is the house; no house: equity is minus the debt', () => { eq(homeEquity([A('property', 500)]).equity, 500); eq(homeEquity([A('mortgage', -70)]).equity, -70); });
t('ltv is debt / value, null without a value', () => { eq(homeEquity([A('property', 400), A('mortgage', -100)]).ltv, 0.25); eq(homeEquity([A('mortgage', -100)]).ltv, null); });
t('pesos property and mortgage never enter EUR equity', () => { const r = homeEquity([A('property', 300000), A('mortgage', -200000), A('property', 9e6, 'MXN'), A('mortgage', -1e6, 'MXN')]); eq(r.equity, 100000); eq(r.house.length, 1); });
t('the pesos group is computed on its own, in its own currency', () => eq(homeEquity([A('property', 9e6, 'MXN'), A('mortgage', -1e6, 'MXN'), A('property', 5, 'EUR')], 'MXN').equity, 8e6));
t('archived accounts are ignored', () => eq(homeEquity([A('property', 300000), A('mortgage', -200000), A('mortgage', -50000, 'EUR', { archived: true })]).equity, 100000));
t('other account types are ignored; nothing at all is "has: false"', () => { eq(homeEquity([A('debit', 999), A('savings', 5)]).has, false); eq(homeEquity([]).equity, 0); eq(homeEquity(null).equity, 0); });
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
