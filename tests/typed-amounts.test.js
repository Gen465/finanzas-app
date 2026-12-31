// Unit tests for the one parser of typed money (synthetic amounts).
// Usage: node tests/typed-amounts.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <amount-pure>([\s\S]*?)\/\/ <\/amount-pure>/);
if (!m) { console.error('amount-pure block not found in index.html'); process.exit(1); }
const { bkParseAmount, bkParseNonNeg } = new Function(m[1] + '; return { bkParseAmount, bkParseNonNeg };')();
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }

const good = [['1200', 1200], ['1200.5', 1200.5], ['1200.50', 1200.5], ['1,200', 1200], ['350,000', 350000], ['1,234,567', 1234567], ['-1,200', -1200], ['−1,200', -1200],
  ['1,234.56', 1234.56], ['12,5', 12.5], ['1200,50', 1200.5], ['1.234,56', 1234.56], ['12.5', 12.5], ['0,50', 0.5], ['0.50', 0.5], ['0', 0],
  ['-250.75', -250.75], ['-250,75', -250.75], ['−12', -12], [' 1,200 € ', 1200], ['€350,000', 350000], ['1\u00a0200', 1200]];
const bad = ['1.200', '350.000', '1.234.567', '-1.200', '0,500', '0.500', '1,2345', '1.2345', '12,34.5', '1,23,456', '12.34,5', '1.2.3', '01,200', '01.200,50', '1,234.567', 'abc', '12abc', '12,', '.5', '--1', '1-', '1,000,000,000,000'];
good.forEach(([txt, n]) => t(`${JSON.stringify(txt)} → ${n}`, () => assert.deepStrictEqual(bkParseAmount(txt), { n })));
bad.forEach(txt => t(`${JSON.stringify(txt)} is refused`, () => { const a = bkParseAmount(txt); assert(a.err && a.n === undefined, JSON.stringify(a)); }));
t('the error says what to type', () => assert.strictEqual(bkParseAmount('1.200').err, 'Use a number like 1,234.56 (up to 2 decimals).'));
t('empty, blank and missing are refused', () => ['', '   ', '€', null, undefined].forEach(v => assert.strictEqual(bkParseAmount(v).err, 'Enter an amount.')));
t('the no-negative form refuses a negative and passes everything else through', () => {
  assert.strictEqual(bkParseNonNeg('-1,200').err, 'The amount cannot be negative.');
  assert.deepStrictEqual(bkParseNonNeg('1,200'), { n: 1200 });
  assert(bkParseNonNeg('1.200').err);
});
// ── the formatter (<fmt-pure>): comma for thousands, dot for cents, symbol after the number
const f = html.match(/\/\/ <fmt-pure>([\s\S]*?)\/\/ <\/fmt-pure>/);
const { fmt, fmtNum, axisEur } = new Function("const BASE_CCY = 'EUR';" + f[1] + '; return { fmt, fmtNum, axisEur };')();
const nb = s => s.replace(/\u00a0/g, ' ');
[[[0], '0 €'], [[0, 2], '0.00 €'], [[999], '999 €'], [[1000], '1,000 €'], [[1234.56, 2], '1,234.56 €'], [[-1234.56, 2], '-1,234.56 €'], [[1234567], '1,234,567 €'],
  [[-0, 2], '0.00 €'], [[-0.001, 2], '0.00 €'], [[1980, 2, 'MXN'], '1,980.00 MX$'], [[null], '—']].forEach(([args, want]) =>
  t(`fmt(${args.map(String).join(', ')}${Object.is(args[0], -0) ? ' (−0)' : ''}) → ${want}`, () => assert.strictEqual(nb(fmt(...args)), want)));
t('fmtNum: no symbol, optional decimals', () => assert.deepStrictEqual([fmtNum(12345.678, 3), fmtNum(3.77, 0, 4), fmtNum(-0.4)], ['12,345.678', '3.77', '0']));
t('chart axis labels never repeat: a decimal is added when the steps need it', () => {
  const axis = v => v.map(x => axisEur(x, v)).join(' ');
  assert.strictEqual(axis([0, 500, 1000, 1500]), '€0 €500 €1.0k €1.5k');
  assert.strictEqual(axis([103500, 104000, 104500]), '€103.5k €104k €104.5k');
  assert.strictEqual(axis([100000, 120000]), '€100k €120k');
  assert.strictEqual(axis([2000, 2050, 2100]), '€2.0k €2.05k €2.1k');
  assert.strictEqual(axis([0, 0.5, 1]), '€0 €0.5 €1');
  assert.strictEqual(axis([-1500, 0]), '−€1.5k €0');
  [[0, 20, 40, 60], [2000, 2500, 3000], [104000, 104200, 104400], [0, 0.2, 0.4]].forEach(v => assert.strictEqual(new Set(v.map(x => axisEur(x, v))).size, v.length, axis(v)));
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
