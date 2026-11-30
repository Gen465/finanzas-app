// Unit tests for the order of the Add circles (synthetic entries only).
// Usage: node tests/cat-use.test.js
// Evaluates the block between <catuse-pure> markers in index.html, so the test runs the shipped code.
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <catuse-pure>([\s\S]*?)\/\/ <\/catuse-pure>/);
if (!m) { console.error('catuse-pure block not found in index.html'); process.exit(1); }
const { catUseCounts, catUseRank, acctUseCounts } = new Function(m[1] + '; return { catUseCounts, catUseRank, acctUseCounts };')();
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual;
const TODAY = '2026-12-01';
const E = (category, date, amount, extra = {}) => ({ type: 'Expense', category, date, amount, account_id: 'A', source: 'manual', ...extra });

t('hand-typed entries are counted per category', () => {
  const c = catUseCounts([E('Super', '2026-11-03', 20), E('Super', '2026-11-09', 31), E('Fiesta', '2026-11-05', 40)], TODAY);
  eq(c.Super, 2); eq(c.Fiesta, 1);
});
t('a coffee habit (several a month, same amount) still counts', () => {
  const rows = []; for (const mo of ['08', '09', '10', '11']) for (const d of ['03', '11', '19']) rows.push(E('Cafe', `2026-${mo}-${d}`, 3.5));
  eq(catUseCounts(rows, TODAY).Cafe, 12);
});
t('a monthly charge with the same amount is automatic: not counted', () => {
  const rows = ['08', '09', '10', '11'].map(mo => E('Gym', `2026-${mo}-${mo === '09' ? '17' : '05'}`, 40));
  eq(catUseCounts(rows, TODAY).Gym, undefined);
});
t('a monthly charge on about the same day with a changing amount (mortgage) is automatic', () => {
  const rows = [['08', 410.1], ['09', 409.4], ['10', 408.7], ['11', 408.0]].map(([mo, a]) => E('Mortgage Interest', `2026-${mo}-02`, a));
  eq(catUseCounts(rows, TODAY)['Mortgage Interest'], undefined);
});
t('once a month on changing days with changing amounts is a real habit: counted', () => {
  const rows = [['08', '03', 12], ['09', '19', 30], ['10', '08', 25], ['11', '27', 18]].map(([mo, d, a]) => E('Hobbies', `2026-${mo}-${d}`, a));
  eq(catUseCounts(rows, TODAY).Hobbies, 4);
});
t('entries from recurring rules and bank files never count', () => {
  const c = catUseCounts([E('Super', '2026-11-03', 20, { source: 'recurring' }), E('Super', '2026-11-04', 20, { source: 'bank_csv' }), E('Super', '2026-11-05', 9)], TODAY);
  eq(c.Super, 1);
});
t('1Money imports count as hand-typed', () => eq(catUseCounts([E('Super', '2026-11-03', 20, { source: '1money' })], TODAY).Super, 1));
t('older than six months is ignored', () => eq(catUseCounts([E('Super', '2026-05-30', 20), E('Super', '2026-06-02', 20)], TODAY).Super, 1));
t('income is kept apart by the caller; type is part of the series key', () => {
  const rows = ['08', '09', '10', '11'].map(mo => ({ type: 'Income', category: 'Salario', date: `2026-${mo}-25`, amount: 2000, account_id: 'A', source: 'manual' }));
  eq(catUseCounts(rows, TODAY).Salario, undefined);
});
t('rank: most used first, ties and unused keep the given order', () => {
  eq(catUseRank(['A', 'B', 'C', 'D', 'E'], { C: 5, B: 2, D: 2 }).join(), 'C,B,D,A,E');
});
t('rank: nothing counted keeps the given order; an unknown count is zero', () => eq(catUseRank(['X', 'Y', 'Z'], {}).join(), 'X,Y,Z'));
t('empty or missing input is fine', () => { eq(JSON.stringify(catUseCounts([], TODAY)), '{}'); eq(JSON.stringify(catUseCounts(null, TODAY)), '{}'); });
t('which account you pay with: counted per account, automatic charges ignored', () => {
  const rows = [E('Super', '2026-11-03', 20, { account_id: 'CARD' }), E('Fiesta', '2026-11-05', 40, { account_id: 'CARD' }), E('Super', '2026-11-07', 9, { account_id: 'DEB' }),
    ...['08', '09', '10', '11'].map(mo => E('Mortgage Interest', `2026-${mo}-02`, 400, { account_id: 'DEB' }))];
  const c = acctUseCounts(rows, TODAY); eq(c.CARD, 2); eq(c.DEB, 1);
});
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
