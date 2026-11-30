// Unit tests for the pure recurring-date logic (synthetic rules only).
// Usage: node tests/recurring-dates.test.js
// Evaluates the block between <recurring-pure> markers in index.html, so the test runs the shipped code.
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <recurring-pure>([\s\S]*?)\/\/ <\/recurring-pure>/);
if (!m) { console.error('recurring-pure block not found in index.html'); process.exit(1); }
const { recurringOccurrences: occ, recurringPlan: plan, REC_HORIZON_DAYS } =
  new Function(m[1] + '; return { recurringOccurrences, recurringPlan, REC_HORIZON_DAYS };')();

let failed = 0, passed = 0;
function t(name, fn) {
  try { fn(); passed++; console.log('PASS  ' + name); }
  catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message.split('\n').join('\n      ')); }
}
const eq = (a, b) => assert.deepStrictEqual(a, b);
const R = (o) => ({ freq: 'monthly', interval_n: 1, day_of_month: null, start_date: '2026-01-01', end_date: null,
                    active: true, generated_until: null, ...o });

// ── Month ends ──────────────────────────────────────────────────────────────
t('month ends: day 31 clamps to the last day and never drifts (Feb 28, back to Mar 31)', () =>
  eq(occ(R({ start_date: '2026-01-31' }), null, '2026-06-30'),
     ['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30']));
t('month ends: day_of_month 30 overrides the start day; Feb clamps', () =>
  eq(occ(R({ start_date: '2026-01-15', day_of_month: 30 }), null, '2026-03-31'), ['2026-01-30', '2026-02-28', '2026-03-30']));
t('month ends: day_of_month 29 → Feb 28 in 2027, Feb 29 in the leap year 2028', () =>
  eq(occ(R({ start_date: '2027-01-01', day_of_month: 29 }), '2027-02-01', '2028-03-01'),
     ['2027-02-28', '2027-03-29', '2027-04-29', '2027-05-29', '2027-06-29', '2027-07-29', '2027-08-29', '2027-09-29',
      '2027-10-29', '2027-11-29', '2027-12-29', '2028-01-29', '2028-02-29']));
t('month ends: December → January rolls the year', () =>
  eq(occ(R({ start_date: '2026-11-15' }), null, '2027-02-15'), ['2026-11-15', '2026-12-15', '2027-01-15', '2027-02-15']));
t('month ends: day 31 skips no month (30-day months land on the 30th)', () =>
  eq(occ(R({ start_date: '2026-03-31' }), null, '2026-06-30'), ['2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30']));

// ── Leap years ──────────────────────────────────────────────────────────────
t('leap: yearly from Feb 29 → Feb 28 in common years, Feb 29 again in 2028 (no drift)', () =>
  eq(occ(R({ freq: 'yearly', start_date: '2024-02-29' }), null, '2028-12-31'),
     ['2024-02-29', '2025-02-28', '2026-02-28', '2027-02-28', '2028-02-29']));
t('leap: yearly every 2 from Feb 29, 2024', () =>
  eq(occ(R({ freq: 'yearly', interval_n: 2, start_date: '2024-02-29' }), null, '2030-12-31'), ['2024-02-29', '2026-02-28', '2028-02-29', '2030-02-28']));
t('leap: century rule — 2100 is not a leap year, 2000 was', () => {
  eq(occ(R({ day_of_month: 29, start_date: '2100-02-01' }), null, '2100-02-28'), ['2100-02-28']);
  eq(occ(R({ day_of_month: 29, start_date: '2000-02-01' }), null, '2000-02-29'), ['2000-02-29']);
});
t('leap: yearly day_of_month 30 in a February start → Feb 28 / Feb 29', () =>
  eq(occ(R({ freq: 'yearly', start_date: '2026-02-10', day_of_month: 30 }), null, '2028-12-31'), ['2026-02-28', '2027-02-28', '2028-02-29']));
t('leap: yearly keeps the start month for day 31', () =>
  eq(occ(R({ freq: 'yearly', start_date: '2026-12-31' }), null, '2028-12-31'), ['2026-12-31', '2027-12-31', '2028-12-31']));

// ── Every N ─────────────────────────────────────────────────────────────────
t('every N: every 3 months from Jan 10', () =>
  eq(occ(R({ interval_n: 3, start_date: '2026-01-10' }), null, '2027-01-31'), ['2026-01-10', '2026-04-10', '2026-07-10', '2026-10-10', '2027-01-10']));
t('every N: every 2 months on day 31 keeps clamping from the anchor', () =>
  eq(occ(R({ interval_n: 2, start_date: '2026-01-31' }), null, '2026-12-31'),
     ['2026-01-31', '2026-03-31', '2026-05-31', '2026-07-31', '2026-09-30', '2026-11-30']));
t('every N: every 12 months behaves like yearly', () =>
  eq(occ(R({ interval_n: 12, start_date: '2026-05-05' }), null, '2028-12-31'), ['2026-05-05', '2027-05-05', '2028-05-05']));
t('every N: a missing/zero interval is treated as 1', () => {
  eq(occ(R({ interval_n: 0, start_date: '2026-01-05' }), null, '2026-03-05'), ['2026-01-05', '2026-02-05', '2026-03-05']);
  eq(occ(R({ interval_n: null, start_date: '2026-01-05' }), null, '2026-03-05'), ['2026-01-05', '2026-02-05', '2026-03-05']);
});

// ── Weekly ──────────────────────────────────────────────────────────────────
t('weekly: every week across a month and a year boundary (Mon 2026-11-30)', () =>
  eq(occ(R({ freq: 'weekly', start_date: '2026-11-30' }), null, '2027-01-04'),
     ['2026-11-30', '2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']));
t('weekly: every 2 weeks (fortnightly) from Dec 28', () =>
  eq(occ(R({ freq: 'weekly', interval_n: 2, start_date: '2026-12-28' }), null, '2027-02-08'), ['2026-12-28', '2027-01-11', '2027-01-25', '2027-02-08']));
t('weekly: unaffected by the EU daylight-saving change on 2026-10-25', () =>
  eq(occ(R({ freq: 'weekly', start_date: '2026-10-19' }), null, '2026-11-09'), ['2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09']));
t('weekly: day_of_month is ignored', () =>
  eq(occ(R({ freq: 'weekly', day_of_month: 15, start_date: '2026-11-30' }), null, '2026-12-14'), ['2026-11-30', '2026-12-07', '2026-12-14']));
t('weekly: a window starting far after the start stays on the weekly grid', () =>
  eq(occ(R({ freq: 'weekly', interval_n: 3, start_date: '2026-01-05' }), '2026-12-01', '2027-01-31'), ['2026-12-07', '2026-12-28', '2027-01-18']));

// ── Start / end dates and the window ────────────────────────────────────────
t('start and end are inclusive', () => {
  eq(occ(R({ start_date: '2026-03-05', end_date: '2026-05-05' }), null, '2026-12-31'), ['2026-03-05', '2026-04-05', '2026-05-05']);
  eq(occ(R({ start_date: '2026-03-05', end_date: '2026-05-04' }), null, '2026-12-31'), ['2026-03-05', '2026-04-05']);
});
t('start after the first day-of-month: the first occurrence is the next month', () =>
  eq(occ(R({ start_date: '2026-03-20', day_of_month: 5 }), null, '2026-06-30'), ['2026-04-05', '2026-05-05', '2026-06-05']));
t('start after the first day-of-month, every 2: Mar 5 is before start, so the next one is May', () =>
  eq(occ(R({ interval_n: 2, start_date: '2026-03-20', day_of_month: 5 }), null, '2026-08-31'), ['2026-05-05', '2026-07-05']));
t('window: from is inclusive, to is inclusive', () => {
  eq(occ(R({ start_date: '2026-01-10' }), '2026-03-10', '2026-05-09'), ['2026-03-10', '2026-04-10']);
  eq(occ(R({ start_date: '2026-01-10' }), '2026-03-11', '2026-05-10'), ['2026-04-10', '2026-05-10']);
});
t('window: a from before the start changes nothing; a window entirely before the start is empty', () => {
  eq(occ(R({ start_date: '2026-05-05' }), '2020-01-01', '2026-06-30'), ['2026-05-05', '2026-06-05']);
  eq(occ(R({ start_date: '2026-05-05' }), '2026-01-01', '2026-05-04'), []);
});
t('window: end_date before the window is empty; to is capped at end_date', () => {
  eq(occ(R({ start_date: '2026-01-05', end_date: '2026-02-28' }), '2026-03-01', '2026-12-31'), []);
  eq(occ(R({ start_date: '2026-01-05', end_date: '2026-02-28' }), null, '2099-01-01'), ['2026-01-05', '2026-02-05']);
});
t('single occurrence: start == end', () =>
  eq(occ(R({ start_date: '2026-05-05', end_date: '2026-05-05' }), null, '2026-12-31'), ['2026-05-05']));
t('window far from the start is cheap and exact (start 2000, window Nov–Dec 2026)', () =>
  eq(occ(R({ start_date: '2000-01-01' }), '2026-11-01', '2026-12-31'), ['2026-11-01', '2026-12-01']));
t('no upper bound at all → no occurrences (callers always pass one)', () => eq(occ(R({}), null, null), []));
t('unknown frequency → no occurrences', () => eq(occ(R({ freq: 'daily' }), null, '2026-12-31'), []));
t('output is ascending, unique and inside the window (all frequencies)', () => {
  for (const r of [R({ start_date: '2026-01-31' }), R({ freq: 'weekly', start_date: '2026-01-02', interval_n: 5 }),
                   R({ freq: 'yearly', start_date: '2024-02-29' }), R({ interval_n: 7, start_date: '2025-08-31', day_of_month: 31 })]) {
    const o = occ(r, '2026-02-15', '2029-02-15');
    eq(o, [...new Set(o)].sort());
    assert(o.every(d => d >= '2026-02-15' && d <= '2029-02-15' && d >= r.start_date));
  }
});

// ── Generation plan (today + 35 days, generated_until, existing pairs) ──────
t('plan: horizon is today + 35 days (2026-11-30 → 2027-01-04)', () => {
  eq(REC_HORIZON_DAYS, 35);
  eq(plan(R({ freq: 'weekly', start_date: '2026-11-30', generated_until: '2026-11-29' }), '2026-11-30').dates.pop(), '2027-01-04');
});
t('plan: day-31 rule in February (today 2027-02-10) inserts Feb 28, not Mar 31 (beyond the horizon 2027-03-17)', () => {
  const p = plan(R({ start_date: '2026-12-31', generated_until: '2027-01-31' }), '2027-02-10');
  eq(p.dates, ['2027-02-28']); eq(p.generatedUntil, '2027-03-17');
});
t('plan: never generated → from start_date (backfills the past, then up to the horizon)', () =>
  eq(plan(R({ start_date: '2026-12-31' }), '2027-02-10').dates, ['2026-12-31', '2027-01-31', '2027-02-28']));
t('plan: existing (recurring_due) pairs are not planned again', () =>
  eq(plan(R({ start_date: '2026-12-31' }), '2027-02-10', ['2027-01-31']).dates, ['2026-12-31', '2027-02-28']));
t('plan: a second run right after the first plans nothing (idempotent)', () => {
  const r = R({ start_date: '2026-12-31' }), first = plan(r, '2027-02-10');
  const after = { ...r, generated_until: first.generatedUntil };
  const second = plan(after, '2027-02-10', first.dates);
  eq(second.dates, []); eq(second.generatedUntil, first.generatedUntil);
});
t('plan: a skipped (deleted) occurrence is not regenerated — generated_until covers it', () =>
  eq(plan(R({ start_date: '2026-12-31', generated_until: '2027-03-17' }), '2027-02-10', []).dates, []));
t('plan: the next day only adds what newly entered the window', () =>
  eq(plan(R({ start_date: '2026-12-31', generated_until: '2027-03-17' }), '2027-02-24').dates, ['2027-03-31']));
t('plan: a paused rule generates nothing and keeps generated_until', () => {
  const p = plan(R({ active: false, start_date: '2026-01-05', generated_until: '2026-09-01' }), '2026-11-30');
  eq(p.dates, []); eq(p.generatedUntil, '2026-09-01');
});
t('plan: an ended rule (end_date before today) generates nothing', () => {
  const p = plan(R({ start_date: '2026-01-05', end_date: '2026-10-31', generated_until: '2026-10-31' }), '2026-11-30');
  eq(p.dates, []); eq(p.generatedUntil, '2026-10-31');
});
t('plan: an end_date inside the window stops generation there and caps generated_until', () => {
  const p = plan(R({ start_date: '2026-01-05', end_date: '2026-12-10', generated_until: '2026-11-30' }), '2026-11-30');
  eq(p.dates, ['2026-12-05']); eq(p.generatedUntil, '2026-12-10');
});
t('plan: end_date today is not ended yet', () =>
  eq(plan(R({ start_date: '2026-01-30', end_date: '2026-11-30', generated_until: '2026-11-01' }), '2026-11-30').dates, ['2026-11-30']));
t('plan: a rule starting beyond the horizon plans nothing and leaves generated_until empty', () => {
  const p = plan(R({ start_date: '2027-03-01' }), '2026-11-30');
  eq(p.dates, []); eq(p.generatedUntil, null);
});
t('plan: a rule starting inside the window plans from its start date; the horizon edge is exact', () => {
  eq(plan(R({ start_date: '2026-12-20', day_of_month: 3 }), '2026-11-30').dates, ['2027-01-03']);   // Dec 3 is before the start
  eq(plan(R({ start_date: '2026-12-20', day_of_month: 4 }), '2026-11-30').dates, ['2027-01-04']);   // horizon day itself is included
  eq(plan(R({ start_date: '2026-12-20', day_of_month: 5 }), '2026-11-30').dates, []);               // one day past the horizon
});
t('plan: generated_until never moves backwards', () =>
  eq(plan(R({ start_date: '2026-01-05', generated_until: '2030-01-01' }), '2026-11-30').generatedUntil, '2030-01-01'));
t('plan: weekly rule with the existing pairs of two weeks already present', () =>
  eq(plan(R({ freq: 'weekly', start_date: '2026-11-30' }), '2026-11-30', ['2026-11-30', '2026-12-07']).dates,
     ['2026-12-14', '2026-12-21', '2026-12-28', '2027-01-04']));

console.log(`\n${failed ? failed + ' FAILED' : 'ALL PASSED'} · ${passed} passed`);
process.exit(failed ? 1 : 0);
