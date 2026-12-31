// Unit tests for the one parser of typed money (synthetic amounts).
// Usage: node tests/typed-amounts.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <amount-pure>([\s\S]*?)\/\/ <\/amount-pure>/);
if (!m) { console.error('amount-pure block not found in index.html'); process.exit(1); }
const { bkParseAmount, bkParseNonNeg } = new Function(m[1] + '; return { bkParseAmount, bkParseNonNeg };')();
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }

const good = [['1200', 1200], ['1200.5', 1200.5], ['1200,50', 1200.5], ['12.5', 12.5], ['0,50', 0.5], ['0', 0],
  ['1.200', 1200], ['350.000', 350000], ['1.234.567', 1234567], ['1.234,56', 1234.56], ['-250,75', -250.75], ['-1.200', -1200],
  ['−12', -12], [' 1.200 € ', 1200], ['€350.000', 350000], ['1\u00a0200', 1200]];
const bad = ['0.500', '1.2345', '350,000', '1,234.56', '12.34,5', '1.2.3', '01.200', 'abc', '12abc', '12,', '.5', '--1', '1-', '1.000.000.000.000'];
good.forEach(([txt, n]) => t(`${JSON.stringify(txt)} → ${n}`, () => assert.deepStrictEqual(bkParseAmount(txt), { n })));
bad.forEach(txt => t(`${JSON.stringify(txt)} is refused`, () => { const a = bkParseAmount(txt); assert(a.err && a.n === undefined, JSON.stringify(a)); }));
t('empty, blank and missing are refused', () => ['', '   ', '€', null, undefined].forEach(v => assert.strictEqual(bkParseAmount(v).err, 'Enter an amount.')));
t('the no-negative form refuses a negative and passes everything else through', () => {
  assert.strictEqual(bkParseNonNeg('-1.200').err, 'The amount cannot be negative.');
  assert.deepStrictEqual(bkParseNonNeg('1.200'), { n: 1200 });
  assert(bkParseNonNeg('1,234.56').err);
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
