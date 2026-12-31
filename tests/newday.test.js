// Unit tests for "a new day while the app is open": which month views move.
// Usage: node tests/newday.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <newday-pure>([\s\S]*?)\/\/ <\/newday-pure>/);
if (!m) { console.error('newday-pure block not found in index.html'); process.exit(1); }
const { newDayViews } = new Function(m[1] + '; return { newDayViews };')();
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }

const views = (y, mo, extra = {}) => ({ add: { y, m: mo }, tx: { y, m: mo }, year: y, dash: mo, bud: mo, ...extra });
const moved = r => Object.keys(r.moved).filter(k => r.moved[k]).join();
const plain = r => { const { moved: _, ...v } = r; return v; };

t('same month: nothing moves', () => { const v = views(2026, 10), r = newDayViews('2026-11-05', '2026-11-06', v); assert.deepStrictEqual(plain(r), v); assert.strictEqual(moved(r), ''); });
t('new month: every view on the old month moves', () => { const r = newDayViews('2026-10-31', '2026-11-01', views(2026, 9)); assert.deepStrictEqual(plain(r), views(2026, 10)); assert.strictEqual(moved(r), 'add,tx,dash,bud'); });
t('new year: all move, the shared year too', () => { const r = newDayViews('2026-12-31', '2027-01-01', views(2026, 11)); assert.deepStrictEqual(plain(r), views(2027, 0)); assert.strictEqual(moved(r), 'add,tx,dash,bud'); });
t('views on another month stay', () => {
  const v = views(2026, 9), r = newDayViews('2026-12-31', '2027-01-01', v);
  assert.deepStrictEqual(plain(r), v); assert.strictEqual(moved(r), '');
});
t('same month name of another year is another month', () => assert.strictEqual(moved(newDayViews('2026-12-31', '2027-01-01', views(2025, 11))), ''));
t('Dashboard and Budget on different months, same year: only the one on the old month moves', () => {
  const r = newDayViews('2026-10-31', '2026-11-01', views(2026, 9, { bud: 4 }));
  assert.strictEqual(r.dash, 10); assert.strictEqual(r.bud, 4); assert.strictEqual(moved(r), 'add,tx,dash');
});
t('Dashboard and Budget on different months, year changes: both go to the new month', () => {
  [{ bud: 4 }, { dash: 4 }].forEach(extra => {
    const r = newDayViews('2026-12-31', '2027-01-01', views(2026, 11, extra));
    assert.strictEqual(r.year, 2027); assert.strictEqual(r.dash, 0); assert.strictEqual(r.bud, 0); assert.strictEqual(moved(r), 'add,tx,dash,bud');
  });
});
t('several months selected in Activity (tx null): left alone', () => { const r = newDayViews('2026-10-31', '2026-11-01', views(2026, 9, { tx: null })); assert.strictEqual(r.tx, null); assert.strictEqual(moved(r), 'add,dash,bud'); });
t('more than a month away from the screen', () => assert.deepStrictEqual(plain(newDayViews('2026-10-31', '2027-02-03', views(2026, 9))), views(2027, 1)));
console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
