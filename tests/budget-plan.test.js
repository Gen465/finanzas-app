// Unit tests for budget periods: monthly vs yearly lines, year plan and forecast, new-year carry-over (synthetic).
// Usage: node tests/budget-plan.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const get = tag => { const m = html.match(new RegExp(`// <${tag}>([\\s\\S]*?)// </${tag}>`)); if (!m) { console.error(tag + ' block not found in index.html'); process.exit(1); } return m[1]; };
const { budLines, budMonthCheck, budOverList, budYearPlan, budCarryOver, budCatStatus, budInForce, budMonthOk } =
  new Function(get('bud-pure') + get('budget-pure') + '; return { budLines, budMonthCheck, budOverList, budYearPlan, budCarryOver, budCatStatus, budInForce, budMonthOk };')();
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual, deq = assert.deepStrictEqual;
const G = [{ label: 'Disc', cats: ['A', 'Hob'] }, { label: 'Fixed', cats: ['F', 'Tax'] }];
const rows = [
  { category: 'A', monthly_budget: 100, period: 'month' }, { category: 'Hob', monthly_budget: 600, period: 'year' },
  { category: 'F', monthly_budget: 50 },                                   // period missing = monthly (column default)
  { category: '_grp_Disc', monthly_budget: 400, period: 'month' }, { category: 'Tax', monthly_budget: 1200, period: 'year' }
];
const L = budLines(rows);
const m12 = (...v) => Object.assign(Array(12).fill(0), v);

t('budLines splits monthly and yearly; envelopes stay monthly; a missing period means monthly', () => {
  deq(L.monthly, { A: 100, F: 50, _grp_Disc: 400 }); deq(L.yearly, { Hob: 600, Tax: 1200 });
  deq(budLines([{ category: '_grp_X', monthly_budget: 9, period: 'year' }]).monthly, { _grp_X: 9 });
  deq(budLines(null), { monthly: {}, yearly: {} });
});
t('month check: monthly lines only, a yearly line\'s spending is ignored', () => {
  const c = budMonthCheck(L, { A: 90, Hob: 500, F: 60, Tax: 900 }, G);
  deq(c.lines.map(l => l.cat), ['A', 'F']);
  eq(c.lines[0].status, 'ok'); eq(c.lines[0].left, 10); eq(c.lines[1].status, 'over'); eq(c.lines[1].left, -10);
  eq(c.groups[0].cap, 100); eq(c.groups[0].spent, 90);                        // Disc: category lines (100) win over the envelope (400); Hob spend not counted
  eq(c.total.cap, 150); eq(c.total.spent, 150); eq(c.total.left, 0);
});
t('envelope fallback: a group with no monthly category line is capped by its envelope (yearly lines do not count as lines)', () => {
  const c = budMonthCheck(budLines([{ category: '_grp_Disc', monthly_budget: 400 }, { category: 'Hob', monthly_budget: 600, period: 'year' }]), { A: 330, Hob: 999 }, G);
  eq(c.groups[0].cap, 400); eq(c.groups[0].spent, 330); eq(c.groups[0].status, 'warn');
});
t('group thresholds as before (>80% warn, >100% over); a category within its line is ok', () => {
  const s = v => budMonthCheck(budLines([{ category: 'A', monthly_budget: 100 }]), { A: v }, G);
  eq(s(80).groups[0].status, 'ok'); eq(s(81).groups[0].status, 'warn'); eq(s(100).groups[0].status, 'warn'); eq(s(101).groups[0].status, 'over');
  eq(s(100).lines[0].status, 'ok');
});
t('over list: group over is red, yearly only when its year so far is over, envelope-only group on the envelope', () => {
  const o1 = budOverList(L, G, { A: 130, F: 10, Hob: 700 }, { Hob: 599 });
  deq(o1.map(x => [x.name, x.over, x.level]), [['Disc', 30, 'over']]);        // Disc limit 100 (A); Hob 599 of 600: not yet
  const o2 = budOverList(L, G, { A: 130 }, { Hob: 650, Tax: 1000 });
  deq(o2.map(x => [x.name, x.over]), [['Hob', 50], ['Disc', 30]]);           // sorted by size
  const env = budOverList(budLines([{ category: '_grp_Disc', monthly_budget: 400 }, { category: 'Hob', monthly_budget: 600, period: 'year' }]), G, { A: 380, Hob: 100 }, { Hob: 100 });
  deq(env, []);                                                              // Hob's 100 is not counted against the envelope: 380 < 400
  const env2 = budOverList(budLines([{ category: '_grp_Disc', monthly_budget: 400 }]), G, { A: 450 }, {});
  deq(env2.map(x => [x.name, x.over, x.cat]), [['Disc', 50, null]]);
});
const FL = budLines([{ category: 'A', monthly_budget: 100 }, { category: 'B', monthly_budget: 200 }, { category: '_grp_Disc', monthly_budget: 999 }, { category: 'Hob', monthly_budget: 600, period: 'year' }]);
const FG = [{ label: 'Disc', cats: ['A', 'B', 'Hob'] }];
t('flexible group: a category above its guide is amber while the group holds, and listed as covered', () => {
  const c = budMonthCheck(FL, { A: 140, B: 100 }, FG);
  eq(c.groups[0].cap, 300); eq(c.groups[0].spent, 240); eq(c.groups[0].status, 'ok'); eq(c.groups[0].hasLines, true);
  eq(c.lines.find(l => l.cat === 'A').status, 'amber'); eq(c.lines.find(l => l.cat === 'B').status, 'ok');
  const o = budOverList(FL, FG, { A: 140, B: 100 }, {});
  deq(o.map(x => [x.name, x.over, x.cat, x.kind, x.level]), [['A', 40, 'A', 'guide', 'amber']]);
});
t('flexible group: group over → red; its over-guide category is red too, and the banner shows one red group row', () => {
  const c = budMonthCheck(FL, { A: 180, B: 150 }, FG);
  eq(c.groups[0].status, 'over'); eq(c.lines.find(l => l.cat === 'A').status, 'over'); eq(c.lines.find(l => l.cat === 'B').status, 'ok');
  deq(budOverList(FL, FG, { A: 180, B: 150 }, {}).map(x => [x.name, x.over, x.kind, x.level]), [['Disc', 30, 'group', 'over']]);
});
t('red rows come before amber rows (red group, then amber line in another group)', () => {
  const g2 = [{ label: 'Disc', cats: ['A', 'B'] }, { label: 'Fixed', cats: ['F', 'G'] }];
  const l2 = budLines([{ category: 'A', monthly_budget: 100 }, { category: 'B', monthly_budget: 100 }, { category: 'F', monthly_budget: 50 }, { category: 'G', monthly_budget: 150 }]);
  deq(budOverList(l2, g2, { A: 130, B: 100, F: 80, G: 10 }, {}).map(x => [x.name, x.level]), [['Disc', 'over'], ['F', 'amber']]);
});
t('envelope counts only when the group has no monthly category lines; yearly categories sit outside the group limit', () => {
  eq(budMonthCheck(FL, {}, FG).groups[0].cap, 300);                           // envelope 999 ignored
  const e = budMonthCheck(budLines([{ category: '_grp_Disc', monthly_budget: 400 }, { category: 'Hob', monthly_budget: 600, period: 'year' }]), { A: 10, Hob: 500 }, FG);
  eq(e.groups[0].cap, 400); eq(e.groups[0].hasLines, false); eq(e.groups[0].spent, 10);
  eq(budCatStatus(null, false), 'none'); eq(budCatStatus(1, false), 'ok'); eq(budCatStatus(1.01, false), 'amber'); eq(budCatStatus(1.01, true), 'over');
});
t('year plan: monthly × months elapsed, yearly in full; spent to date; forecast', () => {
  const sp = { A: m12(100, 120, 80), Hob: m12(0, 300, 0, 400), F: m12(50, 50, 50), Tax: m12(0, 0, 0) };
  const y = budYearPlan(L, sp, 3, G);
  const a = y.lines.find(l => l.cat === 'A'), h = y.lines.find(l => l.cat === 'Hob');
  eq(a.plan, 300); eq(a.spent, 300); eq(a.left, 0); eq(a.forecast, 300 + 100 * 9); eq(a.yearPlan, 1200); eq(a.diff, 0);
  eq(h.plan, 600); eq(h.spent, 300); eq(h.forecast, 600); eq(h.diff, 0);        // month 4 (index 3) not elapsed yet
  const d = y.groups[0];                                                      // Disc: A monthly 100 + Hob yearly 600
  eq(d.plan, 300 + 600); eq(d.spent, 600); eq(d.yearPlan, 1200 + 600);
  eq(d.forecast, 600 + 100 * 9 + (600 - 300)); eq(d.diff, 1800 - d.forecast);
});
t('forecast: a yearly line already over its target forecasts what is spent; overspending shows as over plan', () => {
  const y = budYearPlan(L, { Hob: m12(0, 0, 0, 900), A: m12(150, 150, 150) }, 4, G);
  const h = y.lines.find(l => l.cat === 'Hob'), a = y.lines.find(l => l.cat === 'A');
  eq(h.forecast, 900); eq(h.diff, -300);
  eq(a.forecast, 450 + 100 * 8); eq(a.diff, 1200 - 1250);
  eq(y.total.diff, y.groups.reduce((s, g) => s + g.diff, 0));
});
t('forecast: an envelope-only group runs on its envelope; untargeted spending still counts', () => {
  const l = budLines([{ category: '_grp_Fixed', monthly_budget: 200 }]);
  const y = budYearPlan(l, { F: m12(250), Tax: m12(0, 30) }, 2, G);
  const f = y.groups[1];
  eq(f.monthlyCap, 200); eq(f.plan, 400); eq(f.spent, 280); eq(f.forecast, 280 + 200 * 10); eq(f.yearPlan, 2400);
});
t('year boundaries: a past year is 12 months elapsed, a future year 0; no budget gives zeros', () => {
  const past = budYearPlan(L, { A: m12(...Array(12).fill(100)) }, 12, G);
  eq(past.lines.find(l => l.cat === 'A').plan, 1200); eq(past.lines.find(l => l.cat === 'A').forecast, 1200);
  const fut = budYearPlan(L, {}, 0, G);
  eq(fut.total.plan, 600 + 1200); eq(fut.total.spent, 0);                      // only the yearly lines are "planned" in full; monthly × 0
  const none = budYearPlan(budLines([]), {}, 5, G);
  eq(none.total.plan, 0); eq(none.total.forecast, 0);
});
t('carry-over: copies every line with its period only when the year is empty and the year before is not', () => {
  const out = budCarryOver([], rows, 2027);
  eq(out.length, 5); deq(out.find(r => r.category === 'Hob'), { year: 2027, category: 'Hob', monthly_budget: 600, period: 'year' });
  eq(out.find(r => r.category === 'F').period, 'month'); eq(out.find(r => r.category === '_grp_Disc').period, 'month');
  deq(budCarryOver([{ category: 'A', monthly_budget: 1 }], rows, 2027), []);   // 2027 already has lines
  deq(budCarryOver([], [], 2027), []);                                         // nothing to copy from
  deq(budCarryOver(undefined, undefined, 2027), []);
});
t('forecast: the running month counts the larger of spent and planned, per line; yearly lines unchanged', () => {
  const G1 = [{ label: 'Disc', cats: ['A', 'F', 'Hob'] }];
  const l = budLines([{ category: 'A', monthly_budget: 100 }, { category: 'F', monthly_budget: 50 }, { category: 'Hob', monthly_budget: 600, period: 'year' }]);
  const y = budYearPlan(l, { A: m12(40), F: m12(80), Hob: m12(30) }, 1, G1, {}, true);
  eq(y.lines.find(x => x.cat === 'A').forecast, 1200);        // 40 spent, 100 planned: January counts 100
  eq(y.lines.find(x => x.cat === 'F').forecast, 630);         // 80 spent, 50 planned: January counts 80
  eq(y.lines.find(x => x.cat === 'Hob').forecast, 600);
  eq(y.total.forecast, 1200 + 630 + 600);
  eq(budYearPlan(l, { A: m12(40), F: m12(80) }, 1, G1, {}).lines.find(x => x.cat === 'A').forecast, 1140);   // a finished month counts what was spent
  const env = budLines([{ category: '_grp_Disc', monthly_budget: 400 }]);
  eq(budYearPlan(env, { A: m12(90) }, 1, G1, {}, true).total.forecast, 4800);   // envelope only: it is the line
});
t('dots: a month is judged as Budget → Month does, with the amounts in force at its end', () => {
  const l = budLines([{ category: 'A', monthly_budget: 100 }, { category: 'F', monthly_budget: 50 }, { category: 'Tax', monthly_budget: 1200, period: 'year' }]);
  const hist = [{ category: 'A', monthly_budget: 300, effective_from: '2026-01-01' }, { category: 'A', monthly_budget: 100, effective_from: '2026-07-01' }];
  deq(budInForce(l, hist, '2026-06-30').monthly, { A: 300, F: 50 });   // F has no history: today's amount (L5: it used to count as 0)
  deq(budInForce(l, hist, '2026-07-31').monthly, { A: 100, F: 50 });
  deq(budInForce(l, [{ category: 'A', monthly_budget: 7, effective_from: '2026-09-01' }], '2026-06-30').monthly, { A: 100, F: 50 });
  const spent = { A: 200, F: 40, Tax: 5000 };   // the yearly line's spending is not the month's business
  eq(budMonthOk(l, hist, '2026-06-30', spent, G), true); eq(budMonthOk(l, hist, '2026-07-31', spent, G), false);
  [['2026-06-30', 351], ['2026-07-31', 151]].forEach(([d, a]) => { const tot = budMonthCheck(budInForce(l, hist, d), { A: a }, G).total; eq(budMonthOk(l, hist, d, { A: a }, G), tot.spent <= tot.cap); });
  eq(budMonthOk(budLines([]), [], '2026-06-30', { A: 9 }, G), true);   // no budget: green, as before
});
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
