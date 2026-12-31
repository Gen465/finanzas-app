// Unit tests for editing a saved entry (round 3): what the owner may change, when an entry counts as linked, what gets written. Synthetic data.
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const block = name => html.match(new RegExp(`// <${name}-pure>([\\s\\S]*?)// </${name}-pure>`))[1];
const { editRules, editIsLinked, editPatch, editTouchesMoney, EDIT_LINKED } =
  new Function(block('recon') + block('edit') + '; return { editRules, editIsLinked, editPatch, editTouchesMoney, EDIT_LINKED };')();

let passed = 0, failed = 0;
const t = (name, fn) => { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } };

const ACC = { deb: { id: 'deb', currency: 'EUR' }, pot: { id: 'pot', currency: 'EUR' } };
const tx = (id, extra = {}) => ({ id, date: '2026-03-10', type: 'Expense', status: 'confirmed', account_id: 'deb', to_account_id: null,
  amount: 40, amount2: null, bank_ref: null, recurring_due: null, category: 'Super', sub_category: null, notes: null, ...extra });
const line = (extra = {}) => ({ id: 'l1', account_id: 'deb', date: '2026-03-10', amount: -40, bank_ref: 'R1', tx_id: null, tx_leg: null, ...extra });

t('typed, not linked: everything can change, Delete is there', () =>
  assert.deepStrictEqual(editRules(tx('a'), false, ''), { money: true, category: true, note: true, del: true, why: '' }));
t('linked: only category and note, no Delete, the bank line says why', () => {
  assert.deepStrictEqual(editRules(tx('a'), true, ''), { money: false, category: true, note: true, del: false, why: EDIT_LINKED });
  assert.strictEqual(EDIT_LINKED, "Matched to your bank: amount, date and account can't be changed.");
});
t('linked transfer: only the note', () => {
  const r = editRules(tx('a', { type: 'Transfer' }), true, '');
  assert(!r.money && !r.category && r.note && !r.del);
});
t('typed transfer: amounts, date, accounts and note', () => {
  const r = editRules(tx('a', { type: 'Transfer' }), false, '');
  assert(r.money && !r.category && r.note && r.del);
});
t('closed month: category and note only; Delete answers with the month', () => {
  const r = editRules(tx('a'), false, 'February 2026');
  assert(!r.money && r.category && r.del);
  assert.strictEqual(r.why, 'February 2026 is closed. Reopen it in the Balance check first.');
});
t('linked in a closed month: the linked rule wins', () => assert.strictEqual(editRules(tx('a'), true, 'February 2026').why, EDIT_LINKED));

t('linked: a bank line points to the entry', () => assert(editIsLinked(tx('a'), [tx('a')], [line({ tx_id: 'a', tx_leg: 'from' })], ACC)));
t('not linked: no line, or a line linked to someone else that needs no other leg', () => {
  assert(!editIsLinked(tx('a'), [tx('a')], [], ACC));
  assert(!editIsLinked(tx('a'), [tx('a'), tx('b')], [line({ tx_id: 'b', tx_leg: 'from' })], ACC));
});
t('split leg by bank_ref (mortgage interest): linked', () => {
  const p = tx('p', { amount: 600 }), i = tx('i', { amount: 400, bank_ref: 'R1#interest' });
  assert(editIsLinked(i, [p, i], [line({ amount: -1000, tx_id: 'p', tx_leg: 'from' })], ACC));
});
t('split leg by sum (same day, adds up to the line): linked', () => {
  const p = tx('p', { amount: 600 }), i = tx('i', { amount: 400 });
  assert(editIsLinked(i, [p, i], [line({ amount: -1000, tx_id: 'p', tx_leg: 'from' })], ACC));
});
t('a transfer received on a linked line counts too', () =>
  assert(editIsLinked(tx('x', { type: 'Transfer', to_account_id: 'pot' }), [], [line({ account_id: 'pot', amount: 40, tx_id: 'x', tx_leg: 'to' })], ACC)));

const form = (o, extra) => ({ amount: o.amount, date: o.date, account_id: o.account_id, to_account_id: o.to_account_id, amount2: o.amount2,
  category: o.category, sub_category: o.sub_category, notes: o.notes ?? '', ...extra });
const FREE = editRules(tx('a'), false, ''), LOCKED = editRules(tx('a'), true, '');
t('nothing changed: nothing is written', () => {
  const o = tx('a', { notes: ' kept as it is ', amount: 40.5 });
  assert.deepStrictEqual(editPatch(o, form(o), FREE, 'NOW'), {});
});
t('only what differs is written', () => {
  const o = tx('a'), p = editPatch(o, form(o, { amount: 41, date: '2026-03-11' }), FREE, 'NOW');
  assert.deepStrictEqual(p, { amount: 41, date: '2026-03-11' });
  assert(editTouchesMoney(p));
});
t('owner_edited_at: set for category, sub-category or note; not for money alone', () => {
  const o = tx('a');
  assert.strictEqual(editPatch(o, form(o, { category: 'Otros' }), FREE, 'NOW').owner_edited_at, 'NOW');
  assert.strictEqual(editPatch(o, form(o, { sub_category: 'Mercado' }), FREE, 'NOW').owner_edited_at, 'NOW');
  assert.strictEqual(editPatch(o, form(o, { notes: 'hi' }), LOCKED, 'NOW').owner_edited_at, 'NOW');
  assert(!('owner_edited_at' in editPatch(o, form(o, { amount: 2, date: '2026-03-01', account_id: 'pot' }), FREE, 'NOW')));
});
t('a locked entry never gets money columns, whatever the form says', () => {
  const o = tx('a'), p = editPatch(o, form(o, { amount: 1, date: '2026-01-01', account_id: 'pot', notes: 'hi' }), LOCKED, 'NOW');
  assert.strictEqual(p.notes, 'hi');
  assert(!editTouchesMoney(p));
});
t('a transfer never gets a category', () => {
  const o = tx('a', { type: 'Transfer', to_account_id: 'pot', category: 'Pot' });
  const p = editPatch(o, form(o, { category: null, sub_category: null, to_account_id: 'deb2' }), editRules(o, false, ''), 'NOW');
  assert.deepStrictEqual(p, { to_account_id: 'deb2' });
});
t('a cleared note is written as null', () => assert.strictEqual(editPatch(tx('a', { notes: 'x' }), form(tx('a'), { notes: '  ' }), FREE, 'NOW').notes, null));

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
