// Unit tests for "Bank files loaded until …" (round 3): when the line shows and what it says. Synthetic dates.
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const block = html.match(/\/\/ <bankline-pure>([\s\S]*?)\/\/ <\/bankline-pure>/)[1];
const full = html.match(/const MONTHS_FULL = [^\n]*;/)[0];
const bankLoadedText = new Function(full + block + '; return bankLoadedText;')();

let passed = 0, failed = 0;
const t = (name, fn) => { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } };
const DEC = 'Bank files loaded until 15 December', TODAY = '2026-12-31';

t('a month that ends before the date: nothing', () => assert.strictEqual(bankLoadedText('2026-12-15', 2026, 10, TODAY), ''));
t('the date inside the viewed month: shown', () => assert.strictEqual(bankLoadedText('2026-12-15', 2026, 11, TODAY), DEC));
t('the date on the last day of the month: complete, nothing', () => assert.strictEqual(bankLoadedText('2026-12-31', 2026, 11, TODAY), ''));
t('the date before the viewed month: shown', () => assert.strictEqual(bankLoadedText('2026-10-03', 2026, 11, TODAY), 'Bank files loaded until 3 October'));
t('a future month: nothing', () => assert.strictEqual(bankLoadedText('2026-12-15', 2027, 0, TODAY), ''));
t('year border: the year is added when it differs from the viewed one', () => {
  assert.strictEqual(bankLoadedText('2026-12-31', 2027, 0, '2027-01-02'), 'Bank files loaded until 31 December 2026');
  assert.strictEqual(bankLoadedText('2027-01-01', 2026, 11, '2027-01-02'), '');
});
t('February and leap years', () => {
  assert.strictEqual(bankLoadedText('2027-02-28', 2027, 1, '2027-03-05'), '');
  assert.strictEqual(bankLoadedText('2028-02-28', 2028, 1, '2028-03-05'), 'Bank files loaded until 28 February');
});
t('no key, or not a date: nothing', () => ['', null, undefined, 'soon', '2026-13-01', '2026-02-30', '31-12-2026'].forEach(v => assert.strictEqual(bankLoadedText(v, 2026, 11, TODAY), '')));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
