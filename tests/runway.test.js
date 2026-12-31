// Unit tests for the Runway simulation (docs/dashboard-plan.md item 19). Synthetic numbers only.
// Usage: node tests/runway.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const get = n => { const m = html.match(new RegExp(`// <${n}>([\\s\\S]*?)// </${n}>`)); if (!m) { console.error(n + ' block not found'); process.exit(1); } return m[1]; };
const MONTHS_ES = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const names = 'rwSettings, rwMoney, rwBills, rwIncomeRules, rwRefundAvg, rwLastMonths, rwPace, rwPlanSpend, rwRequestDate, rwSimulate, rwRun, rwNextMonth, rwTone, rwPast, rwMoneyByMonth, rwWalkBack, rwView, rwPaceTiles, rwVsWord, RW_MAX, RW_PACE_WINS, RW_HERO_WIN, rwRefDate, rwRest, rwStillToPay, rwRequestBy, rwHistMonths';
const R = new Function('MONTHS_ES', 'BASE_CCY', 'CAT_GROUPS', get('recurring-pure') + get('inc-pure') + get('nwflow-pure') + get('budget-pure') + get('planned-pure') + get('runway-pure') + `; return { ${names} };`)(MONTHS_ES, 'EUR', [{ label: 'Fixed', cats: ['Fixed Expenses'] }, { label: 'Semi', cats: ['Super'] }]);
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual, near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.01, `${m || ''} ${a} ≠ ${b}`);

const ex = (cat, amount) => ({ category: cat, amount });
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
const M = { cash: 2000, investments: 20000, mortgage: 800, cardPay: 300, target: 1000, pace: { spend: 1500, n: 3 }, bills: {}, incomeBy: {}, incomeFlat: 0, startMonth: '2027-01' };
const ST = R.rwSettings(null);
t('defaults: Base 5% full value, Cautious 3% and −15%, buffer 300, 10 working days, target = budget, pace window 3; no income setting', () => {
  eq(ST.baseRate, 0.05); eq(ST.cautiousRate, 0.03); eq(ST.haircut, 0.15); eq(ST.buffer, 300); eq(ST.workdays, 10); eq(ST.target, null); eq('paceWin' in ST, false); eq('income' in ST, false);
});
t('haircut: Cautious starts with 85% of the investments', () => {
  const r = R.rwRun(M, ST); near(r.base.target.start.inv, 20000); near(r.cautious.target.start.inv, 17000);
});
t('target excludes the mortgage and the mortgage is added on top; pace = pace spending (no mortgage) + the same mortgage', () => {
  const r = R.rwRun(M, ST);
  near(r.base.target.rows[0].out, 1800); near(r.base.pace.rows[0].out, 2300);   // 1000 + 800; 1500 + 800
  const r2 = R.rwRun({ ...M, mortgage: 1000 }, ST); near(r2.base.target.rows[0].out, 2000); near(r2.base.pace.rows[0].out, 2500);
  const r3 = R.rwRun({ ...M, target: 400 }, ST); near(r3.base.target.rows[0].out, 1200);
});
t('Cautious lasts no longer than Base; higher spending is shorter', () => {
  const r = R.rwRun(M, ST);
  assert.ok(r.cautious.target.lasts <= r.base.target.lasts && r.cautious.pace.lasts <= r.base.pace.lasts);
  assert.ok(r.base.pace.lasts < r.base.target.lasts && r.cautious.pace.lasts < r.cautious.target.lasts);
  assert.ok(R.rwRun({ ...M, target: 2000 }, ST).base.target.lasts < r.base.target.lasts);
});
t('pace window 1 / 3 / 6: the average of that many last complete months (mortgage apart)', () => {
  const by = {}; ['Jun-26', 'Jul-26', 'Ago-26', 'Sep-26', 'Oct-26', 'Nov-26'].forEach((mk, i) => { by[mk] = [ex('Super', 100 * (i + 1)), ex('Mortgage Principal', 700), ex('Mortgage Interest', 100)]; });
  const avg = n => R.rwPace(by, R.rwLastMonths(by, 'Dic-26', n)).spend;
  near(avg(1), 600); near(avg(3), 500); near(avg(6), 350); eq(R.rwLastMonths(by, 'Dic-26', 6).length, 6); eq(R.rwLastMonths(by, 'Dic-26', 99).length, 6);
  near(R.rwPace(by, R.rwLastMonths(by, 'Dic-26', 1)).lastMortgage, 800);
  eq(R.RW_PACE_WINS.join(), '1,3,6'); eq(R.RW_HERO_WIN, 3);
});
t('three pace tiles: 1 / 3 / 6 months each with its own result; fewer months than the window = what there is; none = no result', () => {
  const by = {}; ['Jun-26', 'Jul-26', 'Ago-26', 'Sep-26', 'Oct-26', 'Nov-26'].forEach((mk, i) => { by[mk] = [ex('Super', 100 * (i + 1)), ex('Mortgage Principal', 700), ex('Mortgage Interest', 100)]; });
  const tiles = R.rwPaceTiles(M, ST, by, 'Dic-26');
  eq(tiles.map(x => x.win).join(), '1,3,6'); eq(tiles.map(x => x.n).join(), '1,3,6');
  near(tiles[0].spend, 600); near(tiles[1].spend, 500); near(tiles[2].spend, 350);
  assert.ok(tiles[0].base.lasts < tiles[1].base.lasts && tiles[1].base.lasts < tiles[2].base.lasts, 'a slower pace lasts longer');
  assert.ok(tiles.every(x => x.cautious.lasts <= x.base.lasts));
  eq(tiles[1].base.lasts, R.rwRun({ ...M, pace: { spend: 500 } }, ST).base.pace.lasts);
  const few = R.rwPaceTiles(M, ST, { 'Oct-26': by['Oct-26'], 'Nov-26': by['Nov-26'] }, 'Dic-26'); eq(few.map(x => x.n).join(), '1,2,2'); near(few[2].spend, 550);
  const none = R.rwPaceTiles(M, ST, {}, 'Dic-26'); assert.ok(none.every(x => x.n === 0 && x.base === null && x.cautious === null));
});
t('past months in words: over / under / on target, never a bare sign', () => {
  eq(R.rwVsWord(200.4).text, 'over 200'); eq(R.rwVsWord(200.4).tone, 'over'); eq(R.rwVsWord(-49.6).text, 'under 50'); eq(R.rwVsWord(-49.6).tone, 'under');
  eq(R.rwVsWord(0.2).text, 'on target'); eq(R.rwVsWord(0).tone, '');
  ['over 3', 'under 3', 'on target'].forEach(x => assert.ok(!/^[+−-]/.test(x)));
});
t('hero colour: red under 6 months, amber under 12, otherwise normal', () => {
  eq(R.rwTone(0), 'red'); eq(R.rwTone(5), 'red'); eq(R.rwTone(6), 'amber'); eq(R.rwTone(11), 'amber'); eq(R.rwTone(12), ''); eq(R.rwTone(120), '');
});
t('Base | Cautious switch: the view follows the scenario (numbers and the future rows)', () => {
  const res = R.rwRun(M, ST), today = { cash: M.cash, investments: M.investments };
  const b = R.rwView([], res, 'base', today, M, 1000), c = R.rwView([], res, 'cautious', today, M, 1000);
  eq(b.target.lasts, res.base.target.lasts); eq(c.target.lasts, res.cautious.target.lasts); assert.ok(c.target.lasts < b.target.lasts);
  assert.notStrictEqual(b.future[0].money, c.future[0].money); near(b.now.money, 22000);
});
t('view: future rows at target = spending without the mortgage, the mortgage apart, vs target = spending − target (planned bills show), max 36 rows', () => {
  const m = { ...M, cash: 500000, bills: { '2027-03': 700 } }, res = R.rwRun(m, ST), v = R.rwView([], res, 'base', { cash: m.cash, investments: m.investments }, m, 1000);
  eq(v.future.length, 36); eq(v.more, true);
  const mar = v.future.find(r => r.mk === '2027-03'); near(mar.spend, 1700); near(mar.mortgage, 800); near(mar.vs, 700);
  near(v.future[0].spend, 1000); near(v.future[0].vs, 0);
  const small = R.rwView([], R.rwRun(M, ST), 'base', { cash: M.cash, investments: M.investments }, M, 1000); assert.ok(small.future.length < 36 && !small.more);
});
t('view: future rows carry the yearly bills due that month (names and amounts), none = empty list; the first withdrawal row is found', () => {
  const m = { ...M, cash: 500000, bills: { '2027-03': 700 }, billNames: { '2027-03': [{ name: 'Car insurance', amount: 450 }, { name: 'Water', amount: 250 }] } };
  const v = R.rwView([], R.rwRun(m, ST), 'base', { cash: m.cash, investments: m.investments }, m, 1000);
  eq(v.future.find(r => r.mk === '2027-03').bills.map(b => b.name).join(), 'Car insurance,Water'); eq(v.future[0].bills.length, 0); eq(v.firstW, -1);
  const w = R.rwView([], R.rwRun({ ...M, cash: 20000 }, ST), 'base', { cash: 20000, investments: M.investments }, { ...M, cash: 20000 }, 1000);
  assert.ok(w.firstW > 0 && w.future[w.firstW].w > 0 && w.future.slice(0, w.firstW).every(r => r.w === 0));
});
t('the view marks the withdrawal months (cash first, then withdrawals)', () => {
  const m = { ...M, cash: 20000 }, v = R.rwView([], R.rwRun(m, ST), 'base', { cash: m.cash, investments: m.investments }, m, 1000);
  assert.ok(v.future[0].w === 0 && v.future.some(r => r.w > 0));
});
t('cash walk-back: the balance of today minus the entries after each month end; no entries = unchanged', () => {
  const w = R.rwWalkBack(1000, [{ ym: '2026-10', change: -300 }, { ym: '2026-11', change: -200 }, { ym: '2026-12', change: 50 }], ['2026-09', '2026-10', '2026-11']);
  near(w['2026-11'].value, 950); near(w['2026-10'].value, 1150); near(w['2026-09'].value, 1450);
  near(R.rwWalkBack(700, [], ['2026-09']) ['2026-09'].value, 700);
});
t('past months: spending without the mortgage, the mortgage apart, vs target; money from the month-end values', () => {
  const by = { 'Oct-26': [ex('Super', 400), ex('Mortgage Principal', 600), ex('Mortgage Interest', 200)], 'Nov-26': [ex('Super', 1500), ex('Mortgage Principal', 610), ex('Mortgage Interest', 190), ex('Valuacion', 99)] };
  const mb = R.rwMoneyByMonth([{ kind: 'cash', values: { '2026-10': { value: 3000 }, '2026-11': { value: 2500 } } }, { kind: 'card', values: { '2026-10': { value: -200 }, '2026-11': { value: -500 } } }, { kind: 'inv', values: { '2026-10': { value: 10000 }, '2026-11': { value: null } } }], ['2026-10', '2026-11']);
  eq(mb['2026-11'], null); near(mb['2026-10'].cash, 2800); near(mb['2026-10'].inv, 10000); near(mb['2026-10'].money, 12800);
  const p = R.rwPast(by, ['Oct-26', 'Nov-26'], mb, 1000);
  eq(p[0].mk, '2026-10'); near(p[0].spend, 400); near(p[0].mortgage, 800); near(p[0].vs, -600); near(p[0].money, 12800);
  near(p[1].spend, 1500); near(p[1].vs, 500); eq(p[1].money, null);
});
t('the reserve is the mortgage + card payments + the buffer', () => {
  const r = R.rwRun({ ...M, cash: 100000 }, ST);
  eq(1, 1);   // cash lasts a long time
  const r2 = R.rwRun(M, { ...ST, buffer: 0 });
  const r3 = R.rwRun(M, { ...ST, buffer: 1000 });
  assert.ok(r3.base.target.cashOut <= r2.base.target.cashOut, 'a bigger buffer needs the investments sooner');
  near(r3.base.target.rows.find(x => x.w > 0).cash, 800 + 300 + 1000);
});
t('settings: bad or missing values fall back; target blank = budget; an old paceWin or income value is ignored', () => {
  const s = R.rwSettings(JSON.stringify({ baseRate: 0.07, haircut: 'x', buffer: -5, income: 400, workdays: 12.4, target: '', paceWin: 4 }));
  eq(s.baseRate, 0.07); eq(s.haircut, 0.15); eq(s.buffer, 300); eq('income' in s, false); eq(s.workdays, 12); eq(s.target, null); eq('paceWin' in s, false);
  eq(R.rwSettings('not json').baseRate, 0.05); eq(R.rwSettings({ target: 0 }).target, 0); eq(R.rwSettings({ target: 2500, paceWin: 6 }).target, 2500); eq('paceWin' in R.rwSettings({ paceWin: '1' }), false);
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
t('planned bills also return their names per month (a yearly bill shows in its month only)', () => {
  const b = R.rwBills([rule('c', { amount: 450, notes: 'Car insurance', start_date: '2027-03-10' }), rule('w', { amount: 200, notes: 'Water', start_date: '2027-03-20' }), rule('p', { amount: 90, notes: 'Privium', start_date: '2027-06-01' })], '2027-01-01', '2027-12-31');
  eq(b.names['2027-03'].map(x => x.name + ' ' + x.amount).join(), 'Car insurance 450,Water 200'); eq(b.names['2027-06'].length, 1); eq(b.names['2027-04'], undefined); eq(b.byMonth['2027-03'], 650);
});
t('recurring Income rules give the continuing income by month (cash only: no interest)', () => {
  const r = R.rwIncomeRules([rule('a', { type: 'Income', category: 'Otros', freq: 'monthly', amount: 150, start_date: '2026-03-01' }), rule('b', { type: 'Income', category: 'Intereses', freq: 'monthly', amount: 40 }),
    rule('c', { type: 'Income', category: 'Otros', amount: 900, start_date: '2027-06-01' })], '2027-01-01', '2027-12-31');
  eq(r.byMonth['2027-02'], 150); eq(r.byMonth['2027-06'], 1050); eq(r.n, 2);
});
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

// ── the rest of this month (round 4) ─────────────────────────────────────────
// Every expected figure is worked out by hand from the spec: everyday = (target − recurring of the month, not below 0) × days left ÷ days in the month.
const mtg = date => [{ category: 'Mortgage Principal', amount: 600, date }, { category: 'Mortgage Interest', amount: 200, date }];
const BEFORE = [...mtg('2026-10-01'), ...mtg('2026-11-02'), ...mtg('2026-12-03')];   // booked on the 1st to 3rd
const rest = (ref, o = {}) => R.rwRest({ ref, today: '2027-01-31', rules: [], mortgage: 800, expRows: BEFORE, useIncomeRules: false, incomeFlat: 0, ...o });
const pay = (r, target = 1000) => R.rwStillToPay(r, target);
t('balance on the 1st with the January mortgage booked: 30 days of 31 left, mortgage not subtracted', () => {
  const r = rest('2027-01-01', { expRows: [...BEFORE, ...mtg('2027-01-01')] });
  near(pay(r), 1000 * 30 / 31); eq(r.mortgage, 0); eq(r.hasMortgage, true); eq(r.months.length, 1);
});
t('balance on the 1st without the entry: the 3rd is the latest booking day, so the mortgage is still to pay', () => {
  near(pay(rest('2027-01-01')), 1000 * 30 / 31 + 800);
});
t('balance on the 3rd and on the 15th without an entry: counted as paid', () => {
  near(pay(rest('2027-01-03')), 1000 * 28 / 31); near(pay(rest('2027-01-15')), 1000 * 16 / 31);
});
t('an entry dated after the balance is not in it: still to pay', () => {
  near(pay(rest('2027-01-02', { expRows: [...BEFORE, ...mtg('2027-01-04')] })), 1000 * 29 / 31 + 800);
});
t('balance on the last day of the month: nothing left', () => {
  eq(rest('2027-01-31'), null); eq(pay(rest('2027-01-31')), 0);
});
t('balance of 31 December, today in January (year border): the whole of January and its mortgage', () => {
  const r = rest('2026-12-31', { today: '2027-01-15' }); near(pay(r), 1000 + 800); eq(r.months.length, 1); eq(r.to, '2027-01-31');
});
t('balance in the previous month: the months in between too', () => {
  const r = rest('2026-12-20', { today: '2027-01-15' });   // December paid on the 3rd; 11 days of December + January
  near(pay(r), 1000 * 11 / 31 + 1000 + 800); eq(r.months.length, 2);
});
t('28-day month', () => {
  near(pay(rest('2027-02-14', { today: '2027-02-20', expRows: [...BEFORE, ...mtg('2027-02-01')] })), 1000 * 14 / 28);
});
t('no mortgage: nothing added for it', () => {
  const r = rest('2027-01-15', { mortgage: 0, expRows: [] }); eq(r.hasMortgage, false); near(pay(r), 1000 * 16 / 31);
});
// monthly 100 on the 10th, weekly 25 on Mondays (4, 11, 18, 25 January) = 200 of recurring in January
const REG = [rule('rent', { freq: 'monthly', amount: 100, start_date: '2026-06-10' }), rule('gym', { freq: 'weekly', amount: 25, start_date: '2027-01-04' })];
t('recurring expenses: due dates after the balance in full, the ones before are already out of it', () => {
  near(pay(rest('2027-01-15', { rules: REG, mortgage: 0 })), 800 * 16 / 31 + 50);          // 18 and 25
  near(pay(rest('2027-01-09', { rules: REG, mortgage: 0 })), 800 * 22 / 31 + 100 + 75);     // 10, 11, 18, 25
});
t('no double count: with the whole month ahead, everyday + recurring is exactly the target', () => {
  near(pay(rest('2026-12-31', { today: '2027-01-01', rules: REG, mortgage: 0 })), 1000);
});
t('recurring above the target: no everyday spending below 0, the due ones still count', () => {
  near(pay(rest('2026-12-31', { today: '2027-01-01', rules: REG, mortgage: 0 }), 150), 200);
});
t('mortgage, card, paused and unknown-amount rules are not added as recurring expenses', () => {
  const r = rest('2027-01-15', { mortgage: 0, rules: [rule('m', { freq: 'monthly', category: 'Mortgage Principal', amount: 900, start_date: '2026-06-20' }),
    rule('tr', { type: 'Transfer', freq: 'monthly', amount: 300, start_date: '2026-06-20' }), rule('off', { freq: 'monthly', active: false, amount: 40, start_date: '2026-06-20' }),
    rule('u', { freq: 'monthly', notes: 'Water, amount unknown', amount: 1, start_date: '2026-06-20' })] });
  near(pay(r), 1000 * 16 / 31); eq(r.unknown.join(), 'Water');
});
t('a yearly bill due after the balance is added in full (on top of the target); one before it is not', () => {
  const bill = [rule('tax', { amount: 300, start_date: '2027-01-20' })];
  near(pay(rest('2027-01-15', { rules: bill, mortgage: 0 })), 1000 * 16 / 31 + 300); near(pay(rest('2027-01-25', { rules: bill, mortgage: 0 })), 1000 * 6 / 31);
});
t('paid before its due date and already in the balance: not subtracted again', () => {
  const bill = [rule('tax', { amount: 300, start_date: '2027-01-20' })], paid = date => [{ type: 'Expense', category: 'Otros', amount: 300, date, recurring_id: 'tax', recurring_due: '2027-01-20' }];
  near(pay(rest('2027-01-15', { rules: bill, mortgage: 0, expRows: paid('2027-01-12') })), 1000 * 16 / 31);
  near(pay(rest('2027-01-15', { rules: bill, mortgage: 0, expRows: paid('2027-01-16') })), 1000 * 16 / 31 + 300);   // booked after the balance: still to come off
  const gym = d => [{ type: 'Expense', category: 'Otros', amount: 25, date: '2027-01-15', recurring_id: 'gym', recurring_due: d }];
  near(pay(rest('2027-01-15', { rules: REG, mortgage: 0, expRows: gym('2027-01-18') })), 800 * 16 / 31 + 25);       // only the 25th is left
  near(pay(rest('2027-01-15', { rules: REG, mortgage: 0, expRows: gym('2027-01-11') })), 800 * 16 / 31 + 50);       // the week before is another payment
});
t('income that continues: rules by due date, else the flat average by days left', () => {
  const inc = [rule('s', { type: 'Income', category: 'Otros', freq: 'monthly', amount: 500, start_date: '2026-06-25' })];
  near(rest('2027-01-15', { rules: inc, useIncomeRules: true }).income, 500); near(rest('2027-01-26', { rules: inc, useIncomeRules: true }).income, 0);
  near(rest('2027-01-15', { incomeFlat: 310 }).income, 160);
});
t('the four runs take it off the starting cash, each at its own spending; cash below the need is withdrawn', () => {
  const r = rest('2027-01-01'), res = R.rwRun({ ...M, rest: r, startMonth: '2027-02' }, ST);
  near(res.base.target.start.cash, 2000 - (1000 * 30 / 31 + 800)); near(res.base.pace.start.cash, 2000 - (1500 * 30 / 31 + 800));
  near(res.cautious.target.start.cash, res.base.target.start.cash);
  const left = 2000 - (1000 * 30 / 31 + 800), need = 800 + 300 + 300;   // mortgage + card payments + buffer
  near(res.base.target.rows[0].w, need - (left - 1800)); near(res.base.target.rows[0].cash, need);
  assert.ok(res.base.target.lasts < R.rwRun({ ...M, startMonth: '2027-02' }, ST).base.target.lasts + 1);
  const tiles = R.rwPaceTiles({ ...M, rest: r }, ST, { 'Dic-26': [ex('Super', 600)] }, 'Ene-27'); near(tiles[0].base.start.cash, 2000 - (600 * 30 / 31 + 800));
});
t('the day of the balance: the account that paid the last mortgage, else the debit account updated last, never after today', () => {
  const A = (id, type, last_updated, extra) => ({ id, type, last_updated, currency: 'EUR', in_net_worth: true, ...extra });
  const accts = [A('d1', 'debit', '2027-01-03'), A('d2', 'debit', '2027-01-12'), A('s', 'savings', '2027-01-14'), A('mx', 'debit', '2027-01-20', { currency: 'MXN' })];
  const paid = [{ category: 'Mortgage Interest', date: '2026-12-01', account_id: 'd2' }, { category: 'Mortgage Interest', date: '2027-01-02', account_id: 'd1' }];
  eq(R.rwRefDate(accts, paid, '2027-01-15'), '2027-01-03');
  eq(R.rwRefDate(accts, [], '2027-01-15'), '2027-01-12');
  eq(R.rwRefDate(accts, [], '2027-01-10'), '2027-01-10');
  eq(R.rwRefDate([], [], '2027-01-15'), '2027-01-15');
});
t('request by: a date already past means request now', () => {
  eq(R.rwRequestBy('2027-01-01', 10, '2026-12-31'), null); eq(R.rwRequestBy('2027-02-01', 10, '2027-01-18'), '2027-01-18'); eq(R.rwRequestBy('2027-02-01', 10, '2027-01-19'), null);
});
t('history = the last 12 calendar months before this one', () => {
  const by = {}; ['Nov-25', 'Dic-25', 'Ene-26', 'Feb-26', 'Nov-26', 'Dic-26', 'Ene-27'].forEach(k => { by[k] = [ex('Super', 1)]; });
  eq(R.rwHistMonths(by, 'Ene-27').join(), 'Ene-26,Feb-26,Nov-26,Dic-26');
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
