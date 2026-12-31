// Unit tests for the mortgage payment split (synthetic accounts, lines and rates only).
// Usage: node tests/mortgage-split.test.js
// Evaluates the block between <mtg-pure> markers in index.html, so the test runs the shipped code.
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <mtg-pure>([\s\S]*?)\/\/ <\/mtg-pure>/);
if (!m) { console.error('mtg-pure block not found in index.html'); process.exit(1); }
const { mtgSplitAmounts, mtgEventFor, mtgLastPayment, mtgApplySplits, MTG_VERSION, mtgValidDate, mtgIsNewestHouse } =
  new Function(m[1] + '; return { mtgSplitAmounts, mtgEventFor, mtgLastPayment, mtgApplySplits, MTG_VERSION, mtgValidDate, mtgIsNewestHouse };')();

let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.deepStrictEqual;

const CFG = { account_id: 'CUR', day_from: 1, day_to: 10 };
const EV = [{ type: 'rate', value: 0.036, effective_from: '2026-01-01', payment: 1000 }];
const LINE = (id, date, amount, o = {}) => ({ id, account_id: 'CUR', date, amount, bank_ref: 'ref-' + id, counterparty_name: 'LENDER DEMO', ...o });
const MISSING = l => ({ kind: 'missing_in_app', dedupe_key: 'missing_in_app||' + l.id + '||', month: l.date.slice(0, 7) + '-01', account_ids: ['CUR'],
  line_ids: [l.id], tx_ids: [], fix: [{ op: 'insert_tx', values: { date: l.date, type: 'Expense', account_id: 'CUR', category: 'Otros', amount: Math.abs(l.amount) } }],
  alternatives: [], effects: [{ e: 1 }], reason: { code: 'no_rule' }, confidence: 'low', matcher_version: 'r1' });
const run = (lines, o = {}) => mtgApplySplits({ cfg: CFG, events: EV, debt: 200000, last: null, txs: [], lines, proposals: lines.map(MISSING), ...o });
const ins = p => p.fix.filter(o => o.op === 'insert_tx').map(o => o.values);
const sumC = vs => vs.reduce((s, v) => s + Math.round(v.amount * 100), 0);

t('split amounts: interest = debt × rate ÷ 12 in cents, parts add up exactly', () => {
  eq(mtgSplitAmounts(100000, 20000000, 0.036), { interest: 60000, principal: 40000 });
  const a = mtgSplitAmounts(99999, 17333333, 0.0377);          // odd cents
  assert.strictEqual(a.interest + a.principal, 99999);
});
t('split amounts: no debt / no payment / negative rate → null; interest never above the payment', () => {
  eq(mtgSplitAmounts(1000, 0, 0.03), null); eq(mtgSplitAmounts(0, 1000, 0.03), null); eq(mtgSplitAmounts(1000, 1000, -1), null);
  eq(mtgSplitAmounts(1000, 99999999, 0.5), { interest: 1000, principal: 0 });
});
t('rate event: latest on or before the date', () => {
  const ev = [{ type: 'rate', value: 0.03, effective_from: '2026-01-01' }, { type: 'rate', value: 0.04, effective_from: '2026-06-01' }, { type: 'house_value', value: 1, effective_from: '2026-07-01' }];
  assert.strictEqual(mtgEventFor('2026-05-31', ev, 'rate').value, 0.03);
  assert.strictEqual(mtgEventFor('2026-06-01', ev, 'rate').value, 0.04);
  assert.strictEqual(mtgEventFor('2025-12-31', ev, 'rate'), null);
});
t('last payment from history: payment and implied rate', () => {
  const rows = [{ amount: 600, category: 'Mortgage Principal', month_year: 'Sep-26' }, { amount: 400, category: 'Mortgage Interest ', month_year: 'Sep-26' },
    { amount: 590, category: 'Mortgage Principal', month_year: 'Ago-26' }, { amount: 410, category: 'Mortgage Interest', month_year: 'Ago-26' }];
  const l = mtgLastPayment(rows, 100000);
  assert.strictEqual(l.month, 'Sep-26'); assert.strictEqual(l.payment, 1000);
  assert.ok(Math.abs(l.rate - 400 * 12 / 100600) < 1e-12);
  eq(mtgLastPayment([], 1000), null);
});
t('a payment line on the paying account becomes one split proposal (two entries and one link)', () => {
  const l = LINE('a', '2026-10-02', -1000), r = run([l]);
  eq(r.split, 1); eq(r.proposals.length, 1);
  const p = r.proposals[0];
  eq(p.kind, 'mortgage_split'); eq(p.line_ids, ['a']); eq(p.dedupe_key, 'mortgage_split||a||');
  const v = ins(p);
  eq(v.map(x => x.category), ['Mortgage Principal', 'Mortgage Interest']);
  eq(v.map(x => x.amount), [400, 600]);                                 // 200000 × 3.6% ÷ 12 = 600
  eq(sumC(v), 100000);
  eq(v.map(x => x.bank_ref), ['ref-a', 'ref-a#int']);
  eq(p.fix[2], { op: 'link', line_id: 'a', tx_id: '$0', leg: 'from' });
  eq(p.reason.code, 'rate_event'); eq(p.confidence, 'high');
  eq(p.alternatives, [{ label: 'single', fix: MISSING(l).fix }]);       // "Add as one entry" = what the matcher proposed
  eq(p.effects, [{ e: 1 }]); eq(p.matcher_version, 'r1+' + MTG_VERSION);
});
t('nothing is written by the function and the input is not changed', () => {
  const l = LINE('a', '2026-10-02', -1000), props = [MISSING(l)], snap = JSON.stringify(props);
  mtgApplySplits({ cfg: CFG, events: EV, debt: 200000, txs: [], lines: [l], proposals: props });
  assert.strictEqual(JSON.stringify(props), snap);
});
t('not set up (no config) → proposals returned as they are', () => {
  const l = LINE('a', '2026-10-02', -1000), props = [MISSING(l)];
  const r = mtgApplySplits({ cfg: null, events: EV, debt: 200000, txs: [], lines: [l], proposals: props });
  eq(r.proposals, props); eq(r.split, 0);
});
t('other account, income, out-of-window day, or far-off amount → matcher proposal stays', () => {
  const lines = [LINE('b', '2026-10-02', -1000, { account_id: 'SAV' }), LINE('c', '2026-10-02', 1000), LINE('d', '2026-10-15', -1000), LINE('e', '2026-10-02', -400), LINE('f', '2026-10-02', -1500)];
  const r = run(lines);
  eq(r.split, 0); eq(r.proposals.map(p => p.kind), lines.map(() => 'missing_in_app'));
});
t('text that says hypotheek / mortgage counts on any day; the amount is still checked; other text does not help', () => {
  const said = (date, amount, notifications) => run([LINE('a', date, amount, { notifications })]).split;
  eq(said('2026-10-20', -1000, 'Termijnbetaling hypotheek PERIODE 10-2026'), 1);
  eq(said('2026-10-20', -1000, 'MORTGAGE instalment'), 1);
  eq(said('2026-10-20', -1000, 'Termijnbetaling internet'), 0);
  eq(said('2026-10-20', -400, 'Termijnbetaling hypotheek'), 0);
});
t('amount within ±25% of the expected payment is still recognised (a rate reset)', () => {
  eq(run([LINE('a', '2026-10-02', -1200)]).split, 1); eq(run([LINE('a', '2026-10-02', -800)]).split, 1);
});
t('no rate event with a payment: the last known payment and rate are used (medium confidence)', () => {
  const r = run([LINE('a', '2026-10-02', -1000)], { events: [], last: { payment: 1000, rate: 0.036 } });
  eq(r.split, 1); eq(r.proposals[0].reason.code, 'last_month'); eq(r.proposals[0].confidence, 'medium');
  eq(ins(r.proposals[0]).map(x => x.amount), [400, 600]);
});
t('nothing to compare with (no events, no history) → nothing is guessed', () => {
  eq(run([LINE('a', '2026-10-02', -1000)], { events: [], last: null }).split, 0);
  eq(run([LINE('a', '2026-10-02', -1000)], { events: [{ type: 'rate', value: 0.036, effective_from: '2026-01-01', payment: null }], last: null }).split, 0);
});
t('no debt known → not split (the interest cannot be computed)', () => { eq(run([LINE('a', '2026-10-02', -1000)], { debt: 0 }).split, 0); });
t('two payments waiting: the second starts from the debt reduced by the first principal', () => {
  const r = run([LINE('a', '2026-09-02', -1000), LINE('b', '2026-10-02', -1000)]);
  eq(r.split, 2);
  const [a, b] = r.proposals.map(p => ins(p).map(x => x.amount));
  eq(a, [400, 600]);
  const debt2 = 200000 - 400, interest2 = Math.round(debt2 * 0.036 / 12 * 100) / 100;
  eq(b, [Math.round((1000 - interest2) * 100) / 100, interest2]);
});
t('a rate change picks the rate of the payment date', () => {
  const ev = [{ type: 'rate', value: 0.03, effective_from: '2026-01-01', payment: 1000 }, { type: 'rate', value: 0.048, effective_from: '2026-10-01', payment: 1000 }];
  const amounts = (date) => ins(run([LINE('a', date, -1000)], { events: ev }).proposals[0]).map(x => x.amount);
  eq(amounts('2026-09-02'), [500, 500]);        // 200000 × 3% ÷ 12 = 500
  eq(amounts('2026-10-02'), [200, 800]);        // 200000 × 4.8% ÷ 12 = 800
});
t('interest at or above the payment → no split (principal would be zero)', () => {
  eq(run([LINE('a', '2026-10-02', -1000)], { events: [{ type: 'rate', value: 0.06, effective_from: '2026-01-01', payment: 1000 }] }).split, 0);   // 200000 × 6% ÷ 12 = 1000
});
t('lines already handled by the matcher (other kinds) are left alone', () => {
  const l = LINE('a', '2026-10-02', -1000), other = { ...MISSING(l), kind: 'recurring_match', dedupe_key: 'recurring_match||a||x' };
  const r = mtgApplySplits({ cfg: CFG, events: EV, debt: 200000, txs: [], lines: [l], proposals: [other] });
  eq(r.proposals, [other]);
});
t('the interest leg (bank_ref ends #int) is not flagged "in the app, not in the bank"; other legs still are', () => {
  const txs = [{ id: 't1', bank_ref: 'ref-a#int' }, { id: 't2', bank_ref: null }];
  const flag = id => ({ kind: 'missing_in_bank', dedupe_key: 'missing_in_bank||' + id, line_ids: [], tx_ids: [id], fix: [], alternatives: [] });
  const r = mtgApplySplits({ cfg: CFG, events: EV, debt: 0, txs, lines: [], proposals: [flag('t1'), flag('t2')] });
  eq(r.proposals.map(p => p.tx_ids[0]), ['t2']);
});
t('re-running gives the same proposals (same keys, same fix)', () => {
  const lines = [LINE('a', '2026-10-02', -1000)];
  eq(run(lines).proposals, run(lines).proposals);
});

t('house value dates: a real YYYY-MM-DD; only the newest one is today\'s value (M9)', () => {
  ['2026-12-31', '2028-02-29'].forEach(d => eq(mtgValidDate(d), true));
  ['31/12/2026', '2027-02-29', '2026-13-01', '2026-1-5', '', 'soon'].forEach(d => eq(mtgValidDate(d), false));
  const ev = [{ type: 'house_value', effective_from: '2026-01-01' }, { type: 'rate', effective_from: '2027-06-01' }];
  eq(mtgIsNewestHouse(ev, '2025-06-01'), false); eq(mtgIsNewestHouse(ev, '2026-01-01'), true); eq(mtgIsNewestHouse(ev, '2027-01-01'), true); eq(mtgIsNewestHouse([], '2020-01-01'), true);
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
