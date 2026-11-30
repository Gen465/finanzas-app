// Unit tests for the bank CSV parsers. SYNTHETIC fixture text only: invented identifiers, names and amounts.
// Usage: node tests/csv-parsers.test.js
// Evaluates the block between <csv-pure> markers in index.html, so the test runs the shipped code.
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <csv-pure>([\s\S]*?)\/\/ <\/csv-pure>/);
if (!m) { console.error('csv-pure block not found in index.html'); process.exit(1); }
const L = new Function(m[1] + `; return { csvRecords, csvDetect, csvCents, csvDate, csvParseBank, csvResolveAccounts, csvStatements,
  bankRef, csvAssignRefs, csvForDb, csvDecode, csvSha256, CSV_DB_FIELDS };`)();

let failed = 0, passed = 0;
const queue = [];
const t = (name, fn) => queue.push([name, fn]);
const eq = (a, b) => assert.deepStrictEqual(a, b);

// ── Synthetic fixtures ──────────────────────────────────────────────────────
const CUR_HEAD = ['Date', 'Name / Description', 'Account', 'Counterparty', 'Code', 'Debit/credit', 'Amount (EUR)', 'Transaction type', 'Notifications', 'Resulting balance', 'Tag'];
const SAV_HEAD = ['Date', 'Description', 'Account', 'Account name', 'Counterparty', 'Debit/credit', 'Amount', 'Currency', 'Transaction type', 'Notifications', 'Resulting balance'];
const q = s => '"' + String(s).replace(/"/g, '""') + '"';
const csv = (head, rows, { nl = '\r\n', bom = false, trail = true } = {}) =>
  (bom ? '﻿' : '') + [head, ...rows].map(r => r.map(q).join(';')).join(nl) + (trail ? nl : '');
const OWN = 'XX00TESTBANK0000TEST01';           // invented own IBAN (suffix TEST01)
const CP2 = 'XX00TESTBANK0000TEST02';           // invented IBAN of another own account
// current-account row: [date YYYYMMDD, name, dc, amount, balance, extra]
const cr = (d, name, dc, amt, bal, x = {}) => [d, name, OWN, x.cp ?? '', x.code ?? 'BA', dc, amt, x.type ?? 'Payment terminal', x.note ?? '', bal, x.tag ?? ''];
const sr = (d, desc, acct, dc, amt, bal, x = {}) => [d, desc, acct, 'savings account', x.cp ?? CP2, dc, amt, x.ccy ?? 'EUR', dc === 'Debit' ? 'Withdrawal' : 'Deposit', '', bal];

// newest first, as the bank writes it: balances 100,00 → 80,00 → 1.080,00 → 1.050,00
const CUR_ROWS = [
  cr('20260105', 'SHOP B', 'Debit', '30,00', '1.050,00', { note: 'terminal 1' }),
  cr('20260104', 'SALARY CO', 'Credit', '1.000,00', '1.080,00', { type: 'Transfer', cp: 'XX00TESTBANK0000PAYER', code: 'OV' }),
  cr('20260103', 'SHOP "A"; & SONS', 'Debit', '20,00', '80,00'),
  cr('20260102', 'SHOP C', 'Debit', '5,50', '100,00'),
];
const CUR = csv(CUR_HEAD, CUR_ROWS);
const SAV_ROWS = [
  sr('2026-01-06', 'Transfer to current account', 'T 111-11111', 'Debit', '40,00', '0,00'),
  sr('2026-01-05', 'Transfer from current account', 'T 111-11111', 'Credit', '40,00', '40,00'),
  sr('2026-01-05', 'Transfer from current account', 'U 222-22222', 'Credit', '25,00', '25,00'),
  sr('2026-01-02', 'Transfer from current account', 'M 333-33333', 'Credit', '100,00', '100,00', { ccy: 'MXN' }),
];
const SAV = csv(SAV_HEAD, SAV_ROWS);
const ACC = [{ id: 'CUR', currency: 'EUR' }, { id: 'SAV1', currency: 'EUR' }, { id: 'SAV2', currency: 'EUR' }, { id: 'MXS', currency: 'MXN' }];
const IDS = [
  { account_id: 'CUR', kind: 'iban_suffix', value: 'TEST01' }, { account_id: 'SAV1', kind: 'file_label', value: 'T 111-11111' },
  { account_id: 'SAV2', kind: 'file_label', value: 'u  222-22222' }, { account_id: 'MXS', kind: 'file_label', value: 'M 333-33333' }];

// ── Detection ───────────────────────────────────────────────────────────────
t('detect current account, savings, BOM, LF-only', () => {
  eq(L.csvDetect(CUR), 'bank_csv_current');
  eq(L.csvDetect(SAV), 'bank_csv_savings');
  eq(L.csvDetect(csv(CUR_HEAD, CUR_ROWS, { bom: true, nl: '\n' })), 'bank_csv_current');
});
t('detect 1Money (comma header), unknown, empty', () => {
  eq(L.csvDetect('"DATE","TYPE","FROM","TO","AMOUNT"\n"01/01/2026","Expense"\n'), 'onemoney_csv');
  eq(L.csvDetect('a;b;c\n1;2;3\n'), null);
  eq(L.csvDetect(''), null);
  eq(L.csvDetect(csv(['Date', 'Amount'], [['1', '2']])), null);
});

// ── Records and numbers ─────────────────────────────────────────────────────
t('records: quoted delimiter, doubled quotes, newline inside quotes, CRLF, blank trailing lines', () => {
  eq(L.csvRecords('"a;b";"he said ""hi""";"x\r\ny"\r\n\r\n\r\n'), [['a;b', 'he said "hi"', 'x\r\ny']]);
  eq(L.csvRecords('﻿a;b\nc;d'), [['a', 'b'], ['c', 'd']]);
  eq(L.csvRecords('"";"";""\n'), []);                                  // a row of only empty fields is a blank row
  eq(L.csvRecords('"";"x";""\n'), [['', 'x', '']]);                    // empty fields inside a real row are kept
});
t('csvCents: decimal comma, thousands point, minus, rejects other shapes', () => {
  eq(L.csvCents('12,5'), 1250); eq(L.csvCents('1.234,56'), 123456); eq(L.csvCents('7'), 700); eq(L.csvCents('-9999,99'), -999999);
  eq(L.csvCents('0,05'), 5); eq(L.csvCents('1,234.56'), null); eq(L.csvCents('abc'), null); eq(L.csvCents(''), null); eq(L.csvCents('1,234'), null);
});
t('csvDate: YYYYMMDD and ISO, rejects impossible dates', () => {
  eq(L.csvDate('20260105'), '2026-01-05'); eq(L.csvDate('2026-01-05'), '2026-01-05');
  eq(L.csvDate('20260230'), null); eq(L.csvDate('05/01/2026'), null); eq(L.csvDate('2026-13-01'), null);
});

// ── Parsing ─────────────────────────────────────────────────────────────────
t('current account: signs, ISO dates, EUR, thousands separator, quoted ; and "', () => {
  const r = L.csvParseBank(CUR, 'bank_csv_current');
  eq(r.errors, []); eq(r.fileError, null); eq(r.lines.length, 4);
  eq(r.lines.map(l => l.amount), [-30, 1000, -20, -5.5]);
  eq(r.lines.map(l => l.balance_after), [1050, 1080, 80, 100]);
  eq(r.lines.map(l => l.date), ['2026-01-05', '2026-01-04', '2026-01-03', '2026-01-02']);
  eq(r.lines.map(l => l.line_no), [1, 2, 3, 4]);
  eq(r.lines.every(l => l.currency === 'EUR'), true);
  eq(r.lines[2].counterparty_name, 'SHOP "A"; & SONS');
  eq(r.lines[1].counterparty_ident, 'XX00TESTBANK0000PAYER'); eq(r.lines[1].code, 'OV'); eq(r.lines[1].tx_kind, 'Transfer');
  eq(r.lines[0].description, 'terminal 1'); eq(r.lines[0].notifications, 'terminal 1'); eq(r.lines[0].counterparty_ident, null);
  eq(r.lines[0].own_ident, OWN);
});
t('current account: BOM, LF line endings, no trailing newline', () => {
  const r = L.csvParseBank(csv(CUR_HEAD, CUR_ROWS, { bom: true, nl: '\n', trail: false }), 'bank_csv_current');
  eq(r.errors, []); eq(r.lines.length, 4);
});
t('thousands separator in amounts and a negative balance', () => {
  const r = L.csvParseBank(csv(CUR_HEAD, [cr('20260105', 'BIG', 'Credit', '12.345,60', '-1.234,50')]), 'bank_csv_current');
  eq(r.lines[0].amount, 12345.6); eq(r.lines[0].balance_after, -1234.5);
});
t('savings: ISO dates, currency column (MXN kept), several accounts in one file', () => {
  const r = L.csvParseBank(SAV, 'bank_csv_savings');
  eq(r.errors, []); eq(r.lines.length, 4);
  eq(r.lines.map(l => l.currency), ['EUR', 'EUR', 'EUR', 'MXN']);
  eq(r.lines.map(l => l.own_ident), ['T 111-11111', 'T 111-11111', 'U 222-22222', 'M 333-33333']);
  eq(r.lines[0].amount, -40); eq(r.lines[1].amount, 40);
  eq(r.lines[0].description, 'Transfer to current account'); eq(r.lines[0].counterparty_name, null); eq(r.lines[0].counterparty_ident, CP2);
});
t('Dutch Af / Bij accepted as Debit / Credit', () => {
  const r = L.csvParseBank(csv(CUR_HEAD, [cr('20260105', 'X', 'Af', '3,00', '1,00'), cr('20260104', 'Y', 'Bij', '4,00', '4,00')]), 'bank_csv_current');
  eq(r.lines.map(l => l.amount), [-3, 4]);
});
t('row errors give the row number and a code, never the content; good rows are kept', () => {
  const rows = [cr('20260105', 'SECRET NAME', 'Debit', '1,00', '9,00'), cr('20261301', 'SECRET NAME', 'Debit', '1,00', '9,00'),
    cr('20260104', 'SECRET NAME', 'Sideways', '1,00', '9,00'), cr('20260103', 'SECRET NAME', 'Debit', '1,x0', '9,00'),
    cr('20260102', 'SECRET NAME', 'Debit', '0,00', '9,00'), cr('20260101', 'SECRET NAME', 'Debit', '1,00', 'nine'), ['20260101', 'short']];
  const r = L.csvParseBank(csv(CUR_HEAD, rows), 'bank_csv_current');
  eq(r.lines.length, 1);
  eq(r.errors.map(e => [e.line_no, e.code]), [[2, 'bad_date'], [3, 'bad_direction'], [4, 'bad_amount'], [5, 'zero_amount'], [6, 'bad_balance'], [7, 'short_row']]);
  eq(JSON.stringify(r.errors).includes('SECRET'), false);
});
t('file errors: missing column, empty, wrong kind', () => {
  eq(L.csvParseBank(csv(CUR_HEAD.filter(h => h !== 'Code'), []), 'bank_csv_current').fileError, 'missing_columns:Code');
  eq(L.csvParseBank('', 'bank_csv_current').fileError, 'empty');
  eq(L.csvParseBank(CUR, 'nope').fileError, 'unsupported_kind');
  eq(L.csvParseBank(SAV, 'bank_csv_current').fileError.startsWith('missing_columns:'), true);
});
t('columns are read by name, so their order does not matter', () => {
  const idx = [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
  const swapped = csv(idx.map(i => CUR_HEAD[i]), CUR_ROWS.map(r => idx.map(i => r[i])));
  eq(L.csvParseBank(swapped, 'bank_csv_current').lines.map(l => l.amount), [-30, 1000, -20, -5.5]);
});

// ── Account resolution ──────────────────────────────────────────────────────
t('resolve: iban_suffix endsWith, file_label equal (case and spaces), unknown', () => {
  const cur = L.csvResolveAccounts(L.csvParseBank(CUR, 'bank_csv_current').lines, IDS, ACC);
  eq(cur.every(l => l.account_id === 'CUR' && l.resolution === 'ok'), true);
  const sav = L.csvResolveAccounts(L.csvParseBank(SAV, 'bank_csv_savings').lines, IDS, ACC);
  eq(sav.map(l => l.account_id), ['SAV1', 'SAV1', 'SAV2', 'MXS']);
  const none = L.csvResolveAccounts(L.csvParseBank(CUR, 'bank_csv_current').lines, [IDS[1]], ACC);
  eq(none.every(l => l.account_id === null && l.resolution === 'unknown'), true);
});
t('resolve: full iban equal; ambiguous when two accounts match', () => {
  const lines = L.csvParseBank(CUR, 'bank_csv_current').lines;
  eq(L.csvResolveAccounts(lines, [{ account_id: 'CUR', kind: 'iban', value: 'xx00 testbank 0000 test01' }], ACC)[0].account_id, 'CUR');
  const amb = L.csvResolveAccounts(lines, [{ account_id: 'CUR', kind: 'iban_suffix', value: 'TEST01' }, { account_id: 'SAV1', kind: 'iban_suffix', value: 'ST01' }], ACC);
  eq(amb.every(l => l.account_id === null && l.resolution === 'ambiguous'), true);
  // the same account matched twice (suffix and full iban) is not ambiguous
  eq(L.csvResolveAccounts(lines, [{ account_id: 'CUR', kind: 'iban_suffix', value: 'TEST01' }, { account_id: 'CUR', kind: 'iban', value: OWN }], ACC)[0].account_id, 'CUR');
});
t('resolve: a MXN line is refused for a EUR account (never converted); card kinds are not own-account keys', () => {
  const lines = L.csvParseBank(SAV, 'bank_csv_savings').lines;
  const r = L.csvResolveAccounts(lines, [...IDS.slice(0, 3), { account_id: 'SAV1', kind: 'file_label', value: 'M 333-33333' }], ACC);
  eq(r[3].account_id, null); eq(r[3].resolution, 'currency_mismatch');
  const c = L.csvResolveAccounts(L.csvParseBank(CUR, 'bank_csv_current').lines, [{ account_id: 'CUR', kind: 'card_suffix', value: 'TEST01' }, { account_id: 'CUR', kind: 'settlement_text', value: 'SHOP' }], ACC);
  eq(c.every(l => l.account_id === null), true);
});

// ── Statements ──────────────────────────────────────────────────────────────
const resolved = (text, kind) => L.csvResolveAccounts(L.csvParseBank(text, kind).lines, IDS, ACC);
t('statement: period, opening / closing balance, chain ok (newest-first file)', () => {
  const [s] = L.csvStatements(resolved(CUR, 'bank_csv_current'));
  eq(s, { account_id: 'CUR', period_from: '2026-01-02', period_to: '2026-01-05', line_count: 4, opening_balance: 105.5, closing_balance: 1050, chain_ok: true, chain_breaks: 0, direction: 'newest_first' });
});
t('statement: oldest-first file gives the same result', () => {
  const rev = csv(CUR_HEAD, [...CUR_ROWS].reverse());
  const [s] = L.csvStatements(resolved(rev, 'bank_csv_current'));
  eq([s.opening_balance, s.closing_balance, s.chain_ok, s.direction], [105.5, 1050, true, 'oldest_first']);
});
t('statement: a missing line breaks the chain and is counted', () => {
  const rows = CUR_ROWS.filter((_, i) => i !== 2);                       // drop the 20,00 line
  const [s] = L.csvStatements(resolved(csv(CUR_HEAD, rows), 'bank_csv_current'));
  eq([s.chain_ok, s.chain_breaks, s.line_count], [false, 1, 3]);
});
t('statement: one savings file → one statement per account; unknown lines left out', () => {
  const st = L.csvStatements(resolved(SAV, 'bank_csv_savings'));
  eq(st.map(s => [s.account_id, s.line_count, s.opening_balance, s.closing_balance, s.chain_ok]),
    [['SAV1', 2, 0, 0, true], ['SAV2', 1, 0, 25, true], ['MXS', 1, 0, 100, true]]);
  eq(L.csvStatements(L.csvResolveAccounts(L.csvParseBank(SAV, 'bank_csv_savings').lines, [IDS[1]], ACC)).map(s => s.account_id), ['SAV1']);
});
t('statement: lines on one day keep the file order (debit listed above the credit that came first)', () => {
  const rows = [sr('2026-01-05', 'out', 'T 111-11111', 'Debit', '10,00', '90,00'), sr('2026-01-05', 'in', 'T 111-11111', 'Credit', '100,00', '100,00')];
  const [s] = L.csvStatements(resolved(csv(SAV_HEAD, rows), 'bank_csv_savings'));
  eq([s.chain_ok, s.opening_balance, s.closing_balance], [true, 0, 90]);
});

// ── bank_ref ────────────────────────────────────────────────────────────────
t('bankRef: two lines on one day with the same amount get different refs (different balances)', async () => {
  const rows = [cr('20260105', 'SAME', 'Debit', '5,00', '90,00'), cr('20260105', 'SAME', 'Debit', '5,00', '95,00')];
  const lines = await L.csvAssignRefs(resolved(csv(CUR_HEAD, rows), 'bank_csv_current'));
  eq(lines[0].bank_ref === lines[1].bank_ref, false);
  eq(lines.every(l => /^b1:[0-9a-f]{64}$/.test(l.bank_ref)), true);
});
t('bankRef: overlapping exports give identical refs for the shared lines', async () => {
  const a = await L.csvAssignRefs(resolved(csv(CUR_HEAD, CUR_ROWS.slice(0, 3)), 'bank_csv_current'));     // newer three
  const b = await L.csvAssignRefs(resolved(csv(CUR_HEAD, CUR_ROWS.slice(1)), 'bank_csv_current'));        // older three
  eq(a.slice(1).map(l => l.bank_ref), b.slice(0, 2).map(l => l.bank_ref));
  eq(new Set([...a, ...b].map(l => l.bank_ref)).size, 4);
});
t('bankRef: the bank rewording a description does not change the ref; the account does', async () => {
  const one = rows => L.csvAssignRefs(resolved(csv(CUR_HEAD, rows), 'bank_csv_current'));
  const [a] = await one([cr('20260105', 'SHOP B', 'Debit', '30,00', '1.050,00')]);
  const [b] = await one([cr('20260105', 'SHOP B  (new wording)', 'Debit', '30,00', '1.050,00', { note: 'other' })]);
  eq(a.bank_ref, b.bank_ref);
  eq(await L.bankRef({ ...a, account_id: 'OTHER' }) === a.bank_ref, false);
});
t('bankRef without a balance: description and occurrence number', async () => {
  const base = { account_id: 'CARD', date: '2026-01-05', amount: -12.5, balance_after: null, description: 'Shop  X' };
  const r1 = await L.bankRef(base, 1), r2 = await L.bankRef(base, 2);
  eq(/^b2:[0-9a-f]{64}$/.test(r1), true); eq(r1 === r2, false);
  eq(r1, await L.bankRef({ ...base, description: 'SHOP X' }, 1));
  const lines = await L.csvAssignRefs([base, { ...base }, { ...base, amount: -3 }]);
  eq(lines[0].bank_ref === lines[1].bank_ref, false);
  eq(lines[0].bank_ref, r1); eq(lines[1].bank_ref, r2);
});
t('csvForDb: only bank_lines columns; own_ident and resolution never leave', async () => {
  const [l] = await L.csvAssignRefs(resolved(CUR, 'bank_csv_current'));
  const row = L.csvForDb(l);
  eq(Object.keys(row), L.CSV_DB_FIELDS);
  eq('own_ident' in row || 'resolution' in row, false);
  eq(JSON.stringify(row).includes(OWN), false);
});
t('csvDecode: UTF-8, and Windows-1252 when the bytes are not valid UTF-8', () => {
  eq(L.csvDecode(Buffer.from('café;1', 'utf8')), 'café;1');
  eq(L.csvDecode(Buffer.from([0x63, 0x61, 0x66, 0xe9])), 'café');
});
t('csvSha256 is the standard digest', async () => {
  eq(await L.csvSha256('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
});

(async () => {
  for (const [name, fn] of queue) {
    try { await fn(); passed++; console.log('PASS  ' + name); }
    catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message.split('\n').join('\n      ')); }
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})();
