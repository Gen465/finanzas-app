// Unit tests for the Budget tab's spent-vs-budget numbers (synthetic).
// Usage: node tests/budget.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <bud-pure>([\s\S]*?)\/\/ <\/bud-pure>/);
if (!m) { console.error('bud-pure block not found in index.html'); process.exit(1); }
const { budGroupStats, budStatus } = new Function(m[1] + '; return { budGroupStats, budStatus };')();
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual;
t('cap = category targets when set; spent adds the group categories', () => {
  const s = budGroupStats(['A', 'B', 'C'], { A: 100, B: 50 }, 400, { A: 40, B: 70, C: 10 });
  eq(s.cap, 150); eq(s.spent, 120); eq(s.left, 30); eq(s.ratio, 0.8);
});
t('envelope-only group: cap = envelope', () => { const s = budGroupStats(['A', 'B'], {}, 300, { A: 100 }); eq(s.cap, 300); eq(s.left, 200); });
t('no target and no envelope: spent counts, left and ratio are null', () => { const s = budGroupStats(['A'], {}, 0, { A: 25 }); eq(s.spent, 25); eq(s.left, null); eq(s.ratio, null); });
t('spending in a category without a target still counts in the group', () => eq(budGroupStats(['A', 'B'], { A: 10 }, 0, { B: 5 }).spent, 5));
t('over budget gives a negative left', () => eq(budGroupStats(['A'], { A: 100 }, 0, { A: 130 }).left, -30));
t('status thresholds match the Dashboard (>80% warn, >100% over)', () => {
  eq(budStatus(null), 'none'); eq(budStatus(0.5), 'ok'); eq(budStatus(0.8), 'ok'); eq(budStatus(0.81), 'warn'); eq(budStatus(1), 'warn'); eq(budStatus(1.01), 'over');
});
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
