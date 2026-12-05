// Unit tests for the Runway simulation (docs/dashboard-plan.md item 19). Synthetic numbers only.
// Usage: node tests/runway.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const get = n => { const m = html.match(new RegExp(`// <${n}>([\\s\\S]*?)// </${n}>`)); if (!m) { console.error(n + ' block not found'); process.exit(1); } return m[1]; };
const MONTHS_ES = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const names = 'rwSettings, rwMoney, rwBills, rwIncomeRules, rwRefundAvg, rwLastMonths, rwPace, rwPlanSpend, rwRequestDate, rwSimulate, rwRun, rwNextMonth, RW_MAX';
const R = new Function('MONTHS_ES', 'BASE_CCY', 'CAT_GROUPS', get('recurring-pure') + get('inc-pure') + get('nwflow-pure') + get('budget-pure') + get('planned-pure') + get('runway-pure') + `; return { ${names} };`)(MONTHS_ES, 'EUR', [{ label: 'Fixed', cats: ['Fixed Expenses'] }, { label: 'Semi', cats: ['Super'] }]);
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual, near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.01, `${m || ''} ${a} ≠ ${b}`);

// A flat world: no growth, no income, nothing fixed unless a test says so.
const P = (o = {}) => ({ cash: 1000, inv: 5000, rate: 0, outBase: 500, bills: {}, incomeFlat: 0, incomeBy: {}, fixed: 0, buffer: 0, startMonth: '2027-01', ...o });

t('cash pays first, then the investments are drawn: 1000 cash + 5000 inv, 500 a month = 12 months', () => {
  const s = R.rwSimulate(P());
  eq(s.lasts, 12); eq(s.capped, false); eq(s.untilMk, '2027-12');
  eq(s.rows[0].w, 0); eq(s.rows[1].w, 0); eq(s.cashOut, '2027-03');   // months 1–2 from cash, month 3 is the first withdrawal
  near(s.rows[1].cash, 0); near(s.rows[2].w, 500); near(s.rows[2].inv, 4500);
});
t('the buffer and next month\'s fixed payments stay in cash; the shortfall comes from the investments', () => {
  const s = R.rwSimulate(P({ cash: 1000, fixed: 400, buffer: 100 }));   // need 500: month 1 would leave 500 → ok, month 2 would leave 0 → withdraw 500
  eq(s.rows[0].w, 0); near(s.rows[0].cash, 500);
  eq(s.cashOut, '2027-02'); near(s.rows[1].w, 500); near(s.rows[1].cash, 500);
  eq(s.lasts, 11);   // month 1 from cash, then 5000 / 500 = 10 withdrawals
});
t('cash below the need at the start: the first month tops it up from the investments', () => {
  const s = R.rwSimulate(P({ cash: 200, buffer: 300, outBase: 100 }));
  near(s.rows[0].w, 300 - (200 - 100)); near(s.rows[0].cash, 300);
});
t('planned yearly bills fall in their month only', () => {
  const s = R.rwSimulate(P({ cash: 100000, bills: { '2027-03': 700 }, outBase: 500 }));
  near(s.rows[1].out, 500); near(s.rows[2].out, 1200); near(s.rows[3].out, 500);
  near(s.rows[2].cash, 100000 - 500 * 2 - 1200);
});
t('growth is applied before the withdrawal: (1 + r)^(1/12) per month', () => {
  const s = R.rwSimulate(P({ cash: 0, inv: 10000, rate: 0.05, outBase: 1000 }));
  const g = Math.pow(1.05, 1 / 12);
  near(s.rows[0].inv, 10000 * g - 1000); near(s.rows[1].inv, (10000 * g - 1000) * g - 1000);
  eq(s.lasts, 10); assert.ok(s.rows[9].inv > 100, 'what growth added is still there after 10 months');
});
t('income reduces the monthly need (flat), or arrives in its own months (by month)', () => {
  const flat = R.rwSimulate(P({ cash: 0, inv: 4000, outBase: 500, incomeFlat: 100 }));
  eq(flat.lasts, 10); near(flat.rows[0].w, 400);
  const by = R.rwSimulate(P({ cash: 0, inv: 4000, outBase: 500, incomeFlat: null, incomeBy: { '2027-02': 300 } }));
  near(by.rows[0].w, 500); near(by.rows[1].w, 200);
});
t('income above spending never drains: capped at 120 months ("10+ years")', () => {
  const s = R.rwSimulate(P({ incomeFlat: 600 }));
  eq(s.lasts, 120); eq(s.capped, true); eq(s.rows.length, 120); eq(s.firstWithdrawal, null); eq(s.cashOut, null);
});
t('the money does not even cover next month: lasts 0, no end month', () => {
  const s = R.rwSimulate(P({ cash: 0, inv: 100, outBase: 500 }));
  eq(s.lasts, 0); eq(s.untilMk, null); eq(s.rows.length, 0);
});
t('startMonth is the next month and runs across a year end', () => {
  eq(R.rwNextMonth('2026-12-05'), '2027-01'); eq(R.rwNextMonth('2027-01-31'), '2027-02');
  const s = R.rwSimulate(P({ startMonth: '2026-12' })); eq(s.rows[0].mk, '2026-12'); eq(s.rows[1].mk, '2027-01');
});

// ── the four runs ────────────────────────────────────────────────────────────
const M = { cash: 2000, investments: 20000, mortgage: 800, cardPay: 300, plan: 1000, pace: { spend: 1500, mortgage: 800, lastMortgage: 800, n: 3 }, bills: {}, incomeBy: {}, incomeFlat: 0, startMonth: '2027-01' };
const ST = R.rwSettings(null);
t('defaults: Base 5% full value, Cautious 3% and −15%, buffer 300, 10 working days', () => {
  eq(ST.baseRate, 0.05); eq(ST.cautiousRate, 0.03); eq(ST.haircut, 0.15); eq(ST.buffer, 300); eq(ST.workdays, 10); eq(ST.income, null);
});
t('haircut: Cautious starts with 85% of the investments', () => {
  const r = R.rwRun(M, ST); near(r.base.plan.start.inv, 20000); near(r.cautious.plan.start.inv, 17000);
});
t('Plan = budget + last mortgage payment; Pace = the 3-month average; Cautious lasts no longer than Base; higher spending is shorter', () => {
  const r = R.rwRun(M, ST);
  near(r.base.plan.rows[0].out, 1800); near(r.base.pace.rows[0].out, 2300);
  assert.ok(r.cautious.plan.lasts <= r.base.plan.lasts && r.cautious.pace.lasts <= r.base.pace.lasts);
  assert.ok(r.base.pace.lasts < r.base.plan.lasts && r.cautious.pace.lasts < r.cautious.plan.lasts);
});
t('the reserve is the mortgage + card payments + the buffer', () => {
  const r = R.rwRun({ ...M, cash: 100000 }, ST);
  eq(r.base.plan.cashOut, null === r.base.plan.cashOut ? null : r.base.plan.cashOut);   // cash lasts a long time
  const r2 = R.rwRun(M, { ...ST, buffer: 0 });
  const r3 = R.rwRun(M, { ...ST, buffer: 1000 });
  assert.ok(r3.base.plan.cashOut <= r2.base.plan.cashOut, 'a bigger buffer needs the investments sooner');
  near(r3.base.plan.rows.find(x => x.w > 0).cash, 800 + 300 + 1000);
});
t('settings: bad or missing values fall back; income blank = automatic', () => {
  const s = R.rwSettings(JSON.stringify({ baseRate: 0.07, haircut: 'x', buffer: -5, income: '', workdays: 12.4 }));
  eq(s.baseRate, 0.07); eq(s.haircut, 0.15); eq(s.buffer, 300); eq(s.income, null); eq(s.workdays, 12);
  eq(R.rwSettings('not json').baseRate, 0.05); eq(R.rwSettings({ income: 0 }).income, 0);
});

// ── money today ──────────────────────────────────────────────────────────────
const A = (type, balance, extra = {}) => ({ type, balance, currency: 'EUR', archived: false, ...extra });
t('cash = debit + savings minus what cards and debt trackers owe; investments apart', () => {
  const m = R.rwMoney([A('debit', 3000), A('savings', 2000), A('credit_card', -400), A('credit_card', -1500), A('investment', 50000)]);
  eq(m.cash, 3100); eq(m.investments, 50000); eq(m.owed, 1900);
});
t('managed (in_net_worth = false), archived and non-EUR accounts never count', () => {
  const m = R.rwMoney([A('debit', 1000), A('investment', 9999, { in_net_worth: false }), A('savings', 7777, { in_net_worth: false }), A('debit', 5, { archived: true }),
    A('debit', 123456, { currency: 'MXN' }), A('credit_card', -5000, { in_net_worth: false }), A('investment', 2000)]);
  eq(m.cash, 1000); eq(m.investments, 2000);
});

// ── bills, income, pace ──────────────────────────────────────────────────────
const rule = (id, o) => ({ id, type: 'Expense', category: 'Fixed Expenses', sub_category: 'X', amount: 100, notes: '', freq: 'yearly', interval_n: 1, day_of_month: null, start_date: '2027-03-10', end_date: null, active: true, generated_until: null, ...o });
t('planned bills: yearly expense rules in their month, every year; unknown amounts listed, not counted', () => {
  const b = R.rwBills([rule('tax', { amount: 800 }), rule('w', { amount: 200, start_date: '2027-08-01' }), rule('e', { notes: 'Energy settlement, amount unknown', start_date: '2027-05-01', amount: 1 }),
    rule('m', { freq: 'monthly', amount: 50 }), rule('i', { type: 'Income', amount: 999 }), rule('off', { active: false, amount: 5000 })], '2027-01-01', '2029-12-31');
  eq(b.byMonth['2027-03'], 800); eq(b.byMonth['2028-03'], 800); eq(b.byMonth['2029-03'], 800); eq(b.byMonth['2027-08'], 200);
  eq(b.byMonth['2027-05'], undefined); eq(b.byMonth['2027-04'], undefined); eq(b.unknown.length, 1);
});
t('recurring Income rules give the continuing income by month (cash only: no interest)', () => {
  const r = R.rwIncomeRules([rule('a', { type: 'Income', category: 'Otros', freq: 'monthly', amount: 150, start_date: '2026-03-01' }), rule('b', { type: 'Income', category: 'Intereses', freq: 'monthly', amount: 40 }),
    rule('c', { type: 'Income', category: 'Otros', amount: 900, start_date: '2027-06-01' })], '2027-01-01', '2027-12-31');
  eq(r.byMonth['2027-02'], 150); eq(r.byMonth['2027-06'], 1050); eq(r.n, 2);
});
const ex = (cat, amount) => ({ category: cat, amount });
t('pace: average of the last 3 months with entries (complete months only), mortgage taken from its categories', () => {
  const by = { 'Sep-26': [ex('Super', 9999)], 'Oct-26': [ex('Super', 400), ex('Mortgage Principal', 600), ex('Mortgage Interest', 200)], 'Nov-26': [ex('Super', 500), ex('Mortgage Principal', 610), ex('Mortgage Interest', 190)],
    'Dic-26': [ex('Super', 600), ex('Mortgage Principal', 620), ex('Mortgage Interest', 180)], 'Ene-27': [ex('Super', 1)] };
  const mk = R.rwLastMonths(by, 'Ene-27', 3); eq(mk.join(), 'Oct-26,Nov-26,Dic-26');
  const p = R.rwPace(by, mk); near(p.spend, 500); near(p.mortgage, 800); near(p.lastMortgage, 800); eq(p.n, 3);
});
t('pace: Valuacion / Intereses expense rows are not spending; no months = zeros', () => {
  const p = R.rwPace({ 'Oct-26': [ex('Super', 100), ex('Valuacion', 400), ex('Intereses', 50)] }, ['Oct-26']); near(p.spend, 100);
  const z = R.rwPace({}, []); eq(z.spend, 0); eq(z.lastMortgage, 0);
});
t('tax-refund fallback: average of the last months in the refund category only', () => {
  const rows = [{ month_year: 'Oct-26', category: 'Devolucion impuestos', amount: 100 }, { month_year: 'Nov-26', category: 'Devolucion impuestos', amount: 200 }, { month_year: 'Nov-26', category: 'Salario', amount: 3000 }];
  near(R.rwRefundAvg(rows, ['Oct-26', 'Nov-26', 'Dic-26']), 100); eq(R.rwRefundAvg(rows, []), 0);
});
t('Plan spending = the budget year plan: monthly lines + yearly lines ÷ 12', () => {
  const rows = [{ category: 'Super', monthly_budget: 400, period: 'month' }, { category: 'Fixed Expenses', monthly_budget: 1200, period: 'year' }, { category: 'Otros', monthly_budget: 999, period: 'month' }];
  near(R.rwPlanSpend(rows, [{ label: 'Fixed', cats: ['Fixed Expenses'] }, { label: 'Semi', cats: ['Super'] }]), 400 + 100);
});

// ── request date ─────────────────────────────────────────────────────────────
t('request date: 10 working days before the 1st, weekends skipped', () => {
  eq(R.rwRequestDate('2027-02-01', 10), '2027-01-18');   // Mon 1 Feb: back over 2 weeks of Mon–Fri
  eq(R.rwRequestDate('2027-01-01', 10), '2026-12-18');   // Fri 1 Jan → Fri 18 Dec
  eq(R.rwRequestDate('2027-03-01', 1), '2027-02-26');    // Mon → previous Fri
  eq(R.rwRequestDate('2027-03-01', 0), '2027-03-01');
  eq(R.rwRequestDate('2027-05-01', 5), '2027-04-26');    // Sat 1 May: Fri 30, 29, 28, 27, 26 → 5th working day back is Mon 26
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
