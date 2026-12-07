// Unit tests for the phone outbox (synthetic entries).
// Usage: node tests/outbox.test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <outbox-pure>([\s\S]*?)\/\/ <\/outbox-pure>/);
if (!m) { console.error('outbox-pure block not found in index.html'); process.exit(1); }
const { outboxParse, outboxIsDup, outboxFlush, outboxMerge } = new Function(m[1] + '; return { outboxParse, outboxIsDup, outboxFlush, outboxMerge };')();
let failed = 0, passed = 0;
async function t(name, fn) { try { await fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual;
const item = (id, extra = {}) => ({ body: { id, amount: 5 }, what: 'Super', ...extra });
const err = (status, message) => Object.assign(new Error(message), { status });
const asleep = e => /asleep/.test(e.message), txt = e => e.message;
(async () => {
  await t('parse: bad or foreign storage content gives an empty list; entries without an id are dropped', () => {
    eq(outboxParse(null).length, 0); eq(outboxParse('not json').length, 0); eq(outboxParse('{"a":1}').length, 0);
    eq(outboxParse(JSON.stringify([item('a'), { body: {} }, null])).length, 1);
  });
  await t('duplicate-key answer is recognised, other 409s and other errors are not', () => {
    eq(outboxIsDup(err(409, '{"code":"23505"}')), true); eq(outboxIsDup(err(409, '{"message":"duplicate key value violates unique constraint"}')), true); eq(outboxIsDup(err(409, '{"code":"23503"}')), false); eq(outboxIsDup(err(500, '23505')), false);
  });
  await t('all sent in order, list empties', async () => {
    const seen = []; const r = await outboxFlush([item('a'), item('b')], async b => { seen.push(b.id); }, asleep, txt);
    eq(seen.join(), 'a,b'); eq(r.sent, 2); eq(r.left.length, 0); eq(r.stopped, false);
  });
  await t('asleep stops the run: that entry and the rest stay, nothing is marked rejected', async () => {
    const seen = []; const r = await outboxFlush([item('a'), item('b'), item('c')], async b => { seen.push(b.id); if (b.id === 'b') throw err(0, 'Database is asleep.'); }, asleep, txt);
    eq(seen.join(), 'a,b'); eq(r.sent, 1); eq(r.left.map(x => x.body.id).join(), 'b,c'); eq(r.left.some(x => x.rejected), false); eq(r.stopped, true);
  });
  await t('a real error rejects only that entry; the others still go', async () => {
    const r = await outboxFlush([item('a'), item('b'), item('c')], async b => { if (b.id === 'b') throw err(400, 'check constraint failed'); }, asleep, txt);
    eq(r.sent, 2); eq(r.left.length, 1); eq(r.left[0].body.id, 'b'); assert(/check constraint/.test(r.left[0].rejected));
  });
  await t('a rejected entry is kept and never retried', async () => {
    let calls = 0; const r = await outboxFlush([item('a', { rejected: 'no' })], async () => { calls++; }, asleep, txt);
    eq(calls, 0); eq(r.left.length, 1);
  });
  await t('an entry that had already arrived (duplicate key) counts as sent, once', async () => {
    const r = await outboxFlush([item('a')], async () => { throw err(409, '{"code":"23505"}'); }, asleep, txt);
    eq(r.sent, 1); eq(r.left.length, 0);
  });
  await t('an entry removed while the send runs is skipped, not sent', async () => {
    const seen = []; const gone = new Set(['b']);
    const r = await outboxFlush([item('a'), item('b'), item('c')], async b => { seen.push(b.id); }, asleep, txt, it => !gone.has(it.body.id));
    eq(seen.join(), 'a,c'); eq(r.sent, 2); eq(r.left.length, 0);
  });
  const ids = l => l.map(x => x.body.id).join();
  await t('merge: an entry queued during the send survives, after the ones that stayed', () => {
    const before = [item('a'), item('b')], left = [item('b')], current = [item('a'), item('b'), item('c')];
    eq(ids(outboxMerge(before, left, current)), 'b,c');
  });
  await t('merge: an entry removed during the send stays removed', () => {
    const before = [item('a'), item('b')], left = [item('a', { rejected: 'no' }), item('b')], current = [item('b')];
    eq(ids(outboxMerge(before, left, current)), 'b');
  });
  await t('merge: a rejected entry is kept, with its reason', () => {
    const out = outboxMerge([item('a')], [item('a', { rejected: 'bad' })], [item('a')]);
    eq(out.length, 1); eq(out[0].rejected, 'bad');
  });
  await t('merge: nothing is duplicated, even when current repeats an id', () => {
    const out = outboxMerge([item('a')], [item('a')], [item('a'), item('n'), item('n')]);
    eq(ids(out), 'a,n');
  });
  await t('merge: order is kept (left first, then the new ones in stored order)', () => {
    const out = outboxMerge([item('a'), item('b'), item('c')], [item('a'), item('c')], [item('a'), item('b'), item('c'), item('x'), item('y')]);
    eq(ids(out), 'a,c,x,y');
  });
  await t('merge: nothing changed during the send gives what the flush kept', () => {
    eq(ids(outboxMerge([item('a'), item('b')], [], [item('a'), item('b')])), '');
  });
  console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
})();
