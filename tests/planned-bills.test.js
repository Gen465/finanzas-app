// Unit tests for planned yearly bills, "Coming up", the year forecast and the debt-tracker balance rule (synthetic data).
// Usage: node tests/planned-bills.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const get = tag => { const m = html.match(new RegExp(`// <${tag}>([\\s\\S]*?)// </${tag}>`)); if (!m) { console.error(tag + ' block not found in index.html'); process.exit(1); } return m[1]; };
const F = new Function(get('recurring-pure') + get('bud-pure') + get('budget-pure') + get('planned-pure') + get('debt-pure') +
  '; return { plUpcoming, plComing, plToCome, plMonth, plSplit, plPlannedBy, plUnknown, plName, dbtTrackers, dbtDeltas, budYearPlan, budLines };')();
const { plUpcoming, plComing, plToCome, plMonth, plSplit, plPlannedBy, plUnknown, plName, dbtTrackers, dbtDeltas, budYearPlan, budLines } = F;
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual, deq = assert.deepStrictEqual;

const rule = (id, o) => ({ id, type: 'Expense', freq: 'yearly', interval_n: 1, day_of_month: null, active: true, end_date: null, generated_until: null, notes: null, sub_category: null, ...o });
const TAX   = rule('tax',   { category: 'Fixed Expenses', sub_category: 'Income Tax',     amount: 1200, start_date: '2026-07-10' });
const WATER = rule('water', { category: 'House Expenses', sub_category: 'Water',          amount: 300,  start_date: '2026-08-05' });
const ENERGY = rule('en',   { category: 'House Expenses', sub_category: 'Gas & Electricity', amount: 1, notes: 'Energy settlement, amount unknown', start_date: '2026-07-20' });
const REFUND = rule('ref',  { type: 'Income', category: 'Otros', amount: 150, notes: 'House tax refund', start_date: '2026-03-01' });
const SUB   = rule('sub',   { category: 'Suscripciones', amount: 80, notes: 'Game pass', start_date: '2026-08-15' });
const MONTHLY = rule('rent', { freq: 'monthly', category: 'House Expenses', sub_category: 'Water', amount: 50, start_date: '2026-01-01' });
const RULES = [TAX, WATER, ENERGY, REFUND, SUB, MONTHLY];

t('only yearly Expense / Income rules are planned bills; a monthly rule is not', () => {
  const items = plUpcoming(RULES, [], [], '2026-06-01', '2026-12-31');
  deq([...new Set(items.map(i => i.ruleId))].sort(), ['en', 'sub', 'tax', 'water']);
  eq(plPlannedBy(RULES, { type: 'Expense', date: '2026-01-10', category: 'House Expenses', sub_category: 'Water', amount: 50, recurring_id: 'rent' }), null);
});
t('names come from the note, else sub-category, else category; "amount unknown" is stripped and flags the amount', () => {
  eq(plName(ENERGY), 'Energy settlement'); eq(plName(TAX), 'Income Tax'); eq(plName(SUB), 'Game pass');
  eq(plUnknown(ENERGY), true); eq(plUnknown(TAX), false);
});
t('Coming up: a 90 day window; unknown amount is null; sorted by date', () => {
  const items = plUpcoming(RULES, [], [], '2026-05-20', '2026-08-18');       // 90 days
  deq(items.map(i => i.ruleId), ['tax', 'en', 'water', 'sub']);
  eq(items.find(i => i.ruleId === 'en').amount, null); eq(items[0].amount, 1200); eq(items[0].due, false);
  deq(plUpcoming(RULES, [], [], '2026-05-20', '2026-07-01').map(i => i.ruleId), []);
});
t('a payment (recurring link, or same category + sub-category within 20 days) removes the bill; 21 days away does not', () => {
  const linked = { type: 'Expense', date: '2026-07-14', category: 'Fixed Expenses', sub_category: 'Income Tax', amount: 1100, recurring_id: 'tax', recurring_due: '2026-07-10' };
  eq(plUpcoming([TAX], [linked], [], '2026-07-01', '2026-09-30').length, 0);
  const fuzzy = { type: 'Expense', date: '2026-07-28', category: 'Fixed Expenses', sub_category: 'Income Tax', amount: 1100 };
  eq(plUpcoming([TAX], [fuzzy], [], '2026-07-01', '2026-09-30').length, 0);
  const far = { ...fuzzy, date: '2026-07-31' };
  eq(plUpcoming([TAX], [far], [], '2026-07-01', '2026-09-30').length, 1);
  const otherSub = { ...fuzzy, sub_category: 'Phone' };
  eq(plUpcoming([TAX], [otherSub], [], '2026-07-01', '2026-09-30').length, 1);
});
t('stays visible every time until paid; a past-due unpaid bill stays, marked due, until paid', () => {
  const exp = [{ recurring_id: 'tax', status: 'expected', date: '2026-07-10', recurring_due: '2026-07-10', amount: 1200 }];
  for (const today of ['2026-06-20', '2026-07-09', '2026-07-10']) eq(plUpcoming([TAX], [], exp, today, '2026-10-31').length, 1);
  const late = plUpcoming([TAX], [], exp, '2026-08-01', '2026-10-31');
  eq(late.length, 1); eq(late[0].due, true); eq(late[0].date, '2026-07-10'); eq(late[0].amount, 1200);
  const paid = { type: 'Expense', date: '2026-08-02', category: 'Fixed Expenses', sub_category: 'Income Tax', amount: 1200, recurring_id: 'tax', recurring_due: '2026-07-10' };
  eq(plUpcoming([TAX], [paid], exp, '2026-08-03', '2026-10-31').length, 0);
});
t('last year\'s payment does not pay this year\'s bill', () => {
  const last = { type: 'Expense', date: '2025-07-12', category: 'Fixed Expenses', sub_category: 'Income Tax', amount: 1100, recurring_id: 'tax', recurring_due: '2025-07-10' };
  eq(plUpcoming([{ ...TAX, start_date: '2025-07-10' }], [last], [], '2026-05-01', '2026-09-01').length, 1);
});
t('a skipped occurrence (generated, no expected row) is not shown; paused and ended rules are not shown', () => {
  eq(plUpcoming([{ ...TAX, generated_until: '2026-08-01' }], [], [], '2026-07-01', '2026-09-30').length, 0);
  eq(plUpcoming([{ ...TAX, generated_until: '2026-08-01' }], [], [{ recurring_id: 'tax', status: 'expected', date: '2026-07-10', recurring_due: '2026-07-10', amount: 1200 }], '2026-07-01', '2026-09-30').length, 1);
  eq(plUpcoming([{ ...TAX, active: false }], [], [], '2026-07-01', '2026-09-30').length, 0);
  eq(plUpcoming([{ ...TAX, end_date: '2026-06-01' }], [], [], '2026-07-01', '2026-09-30').length, 0);
});
t('line: the 2 biggest by name, the rest summarised without unknown amounts; no escalation fields', () => {
  const items = plUpcoming([TAX, WATER, ENERGY, SUB, REFUND, rule('x', { category: 'Gym', amount: 20, notes: 'Pass', start_date: '2026-08-20' })], [], [], '2026-02-20', '2026-08-31');
  const c = plComing(items);
  deq(c.top.map(i => i.name), ['Income Tax', 'Water']);      // 1200 and 300, by date order for display
  eq(c.more, 4); eq(c.moreTotal, 80 + 20);                    // refund (income) and the unknown energy settlement do not count in the total
  const few = plComing(items.slice(0, 2)); eq(few.more, 0); eq(few.moreTotal, 0);
  deq(plComing([]).top, []);
});
t('a yearly Income rule is expected income in the forecast; unknown amounts are left out', () => {
  const tc = plToCome(plUpcoming(RULES, [], [], '2026-01-01', '2026-12-31'));
  eq(tc.income, 150); deq(tc.byCat, { 'Fixed Expenses': 1200, 'House Expenses': 300, Suscripciones: 80 });
});
t('monthly check: planned bills are left out of the spending, the rest stays', () => {
  const txs = [
    { type: 'Expense', date: '2026-07-12', category: 'Fixed Expenses', sub_category: 'Income Tax', amount: 1000, recurring_id: 'tax' },
    { type: 'Expense', date: '2026-07-03', category: 'Fixed Expenses', sub_category: 'Phone', amount: 30 },
    { date: '2026-07-20', category: 'House Expenses', sub_category: 'Water', amount: 40 },                    // 15 days from 5 Aug: planned, even with no type
    { date: '2026-07-01', category: 'House Expenses', sub_category: 'Water', amount: 40 }                     // 35 days away: regular
  ];
  const s = plSplit(RULES, txs);
  deq(s.spentBy, { 'Fixed Expenses': 30, 'House Expenses': 40 }); deq(s.plannedBy, { 'Fixed Expenses': 1000, 'House Expenses': 40 }); eq(s.planned.length, 2);
});
t('Budget Month view: paid bills with the real amount, unpaid ones expected, unknown flagged', () => {
  const txs = [{ type: 'Expense', date: '2026-07-12', category: 'Fixed Expenses', sub_category: 'Income Tax', amount: 1000, recurring_id: 'tax', recurring_due: '2026-07-10' }];
  const m = plMonth([TAX, ENERGY, WATER], txs, [], '2026-07-15', 2026, 6);
  deq(m.map(x => [x.name, x.amount, x.paid, x.unknown]), [['Income Tax', 1000, true, false], ['Energy settlement', null, false, true]]);
  deq(plMonth([TAX], txs, [], '2026-07-15', 2026, 7), []);
});
t('year forecast adds the bills still to come: group, monthly line and yearly line; plan unchanged', () => {
  const lines = budLines([{ category: 'Fixed Expenses', monthly_budget: 100, period: 'month' }, { category: 'Gym', monthly_budget: 600, period: 'year' }]);
  const groups = [{ label: 'Fixed', cats: ['Fixed Expenses', 'Gym'] }];
  const spent = { 'Fixed Expenses': Object.assign(Array(12).fill(0), [100, 100, 100, 100, 100, 100]), Gym: Object.assign(Array(12).fill(0), [200]) };
  const base = budYearPlan(lines, spent, 6, groups), withBills = budYearPlan(lines, spent, 6, groups, { 'Fixed Expenses': 1200, Gym: 500 });
  eq(withBills.total.yearPlan, base.total.yearPlan);
  eq(withBills.lines.find(l => l.cat === 'Fixed Expenses').forecast, base.lines.find(l => l.cat === 'Fixed Expenses').forecast + 1200);
  eq(withBills.lines.find(l => l.cat === 'Gym').forecast, 700);                              // max(600, 200 + 500)
  eq(withBills.groups[0].forecast, 3100);                                                    // spent 800 + monthly left 600 + Gym beyond its spent 0 + 1700 of bills
  eq(withBills.groups[0].forecast, withBills.lines.reduce((x, l) => x + l.forecast, 0));   // 2400 + 700
  eq(withBills.total.forecast, withBills.groups[0].forecast);
  eq(budYearPlan(lines, spent, 6, groups).total.forecast, base.total.forecast);
});
t('debt tracker: credit-card account with no identifiers and no statements', () => {
  const accts = [{ id: 'a', type: 'credit_card' }, { id: 'b', type: 'credit_card' }, { id: 'c', type: 'credit_card' }, { id: 'd', type: 'debit' }, { id: 'e', type: 'credit_card', archived: true }];
  deq([...dbtTrackers(accts, ['b'], ['c'])], ['a']);
});
t('debt tracker deltas: expense lowers, income and a transfer in raise, a transfer out lowers; other accounts untouched', () => {
  const ids = new Set(['v']);
  deq(dbtDeltas({ type: 'Expense', account_id: 'v', amount: 25.5 }, ids), [{ id: 'v', delta: -25.5 }]);
  deq(dbtDeltas({ type: 'Income', account_id: 'v', amount: 10 }, ids), [{ id: 'v', delta: 10 }]);
  deq(dbtDeltas({ type: 'Transfer', account_id: 'x', to_account_id: 'v', amount: 100 }, ids), [{ id: 'v', delta: 100 }]);
  deq(dbtDeltas({ type: 'Transfer', account_id: 'v', to_account_id: 'x', amount: 5 }, ids), [{ id: 'v', delta: -5 }]);
  deq(dbtDeltas({ type: 'Expense', account_id: 'x', amount: 25 }, ids), []);
  deq(dbtDeltas({ type: 'Expense', account_id: 'v', amount: 0 }, ids), []);
  deq(dbtDeltas({ type: 'Expense', account_id: 'v', amount: 25 }, new Set()), []);
});

t('a future year starts at its 1 January: the bills of the year before are left out (L2)', () => {
  const items = [{ date: '2027-03-01', amount: 600, type: 'Expense', cat: 'Fixed' }, { date: '2028-03-01', amount: 600, type: 'Expense', cat: 'Fixed' }, { date: '2027-05-01', amount: 40, type: 'Income' }];
  assert.strictEqual(plToCome(items, '2028-01-01').byCat.Fixed, 600); assert.strictEqual(plToCome(items, '2028-01-01').income, 0);
  assert.strictEqual(plToCome(items).byCat.Fixed, 1200);
});
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
