// Unit tests for the "database asleep" classifier (no data at all).
// Usage: node tests/db-errors.test.js
// Evaluates the block between <db-err-pure> markers in index.html, so the test runs the shipped code.
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <db-err-pure>([\s\S]*?)\/\/ <\/db-err-pure>/);
if (!m) { console.error('db-err-pure block not found in index.html'); process.exit(1); }
const { dbStatusAsleep, dbMakeError, dbErrKind, dbIsAsleep, dbErrText, DB_ASLEEP_MSG } =
  new Function(m[1] + '; return { dbStatusAsleep, dbMakeError, dbErrKind, dbIsAsleep, dbErrText, DB_ASLEEP_MSG };')();
let failed = 0, passed = 0;
function t(name, fn) { try { fn(); passed++; console.log('PASS  ' + name); } catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message); } }
const eq = assert.strictEqual;

for (const msg of ['Failed to fetch', 'Load failed', 'NetworkError when attempting to fetch resource.', 'Network request failed', 'The Internet connection appears to be offline.', 'fetch failed'])
  t('network failure is asleep: ' + msg, () => eq(dbErrKind(new TypeError(msg)), 'asleep'));
for (const s of [502, 503, 504, 520, 522, 523, 524, 540])
  t('gateway ' + s + ' with an HTML body is asleep', () => { const e = dbMakeError(s, '<html>bad gateway</html>'); eq(e.kind, 'asleep'); eq(e.message, DB_ASLEEP_MSG); });
t('540 is asleep even with a JSON body (project paused)', () => eq(dbMakeError(540, '{"message":"paused"}').kind, 'asleep'));
t('503 with a PostgREST JSON error stays a real error', () => { const e = dbMakeError(503, '{"code":"PGRST002","message":"schema cache"}'); eq(e.kind, 'db'); assert(/PGRST002/.test(e.message)); });
t('permission error keeps its own text', () => { const e = dbMakeError(403, '{"code":"42501","message":"permission denied"}'); eq(e.kind, 'db'); eq(dbIsAsleep(e), false); assert(/permission denied/.test(dbErrText(e))); });
t('CHECK violation (400) is a real error', () => eq(dbErrKind(dbMakeError(400, '{"code":"23514","message":"violates check"}')), 'db'));
t('401 / not signed in is never asleep', () => { eq(dbIsAsleep(dbMakeError(401, '{"message":"JWT expired"}')), false); eq(dbIsAsleep(new Error('Not signed in')), false); });
t('a code bug TypeError is not mistaken for the network', () => eq(dbIsAsleep(new TypeError("Cannot read properties of undefined (reading 'x')")), false));
t('plain errors and strings are not asleep; text passes through unchanged', () => { eq(dbIsAsleep(new Error('boom')), false); eq(dbErrText(new Error('boom')), 'boom'); eq(dbErrText(null), 'Unknown error'); });
t('asleep text says nothing was changed', () => assert(/Nothing was changed/.test(dbErrText(new TypeError('Failed to fetch')))));
t('status helper: 200 / 404 / 500 are not gateway', () => { for (const s of [200, 404, 500]) eq(dbStatusAsleep(s, 'x'), false); });
console.log(`\n${passed} passed, ${failed} failed`); process.exit(failed ? 1 : 0);
