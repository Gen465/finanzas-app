// Unit tests for the bank CSV parsers. SYNTHETIC fixture text only: invented identifiers, names and amounts.
// Usage: node tests/csv-parsers.test.js
// Evaluates the block between <csv-pure> markers in index.html, so the test runs the shipped code.
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <csv-pure>([\s\S]*?)\/\/ <\/csv-pure>/);
if (!m) { console.error('csv-pure block not found in index.html'); process.exit(1); }
const L = new Function(m[1] + `; return { csvRecords, csvDetect, csvCents, csvDate, csvParseBank, csvResolveAccounts, csvStatements, csvAbnCents, csvAbnShape, csvAbnDescribe, csvFromRows,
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
// ── ABN AMRO account export (synthetic): two accounts, oldest first, same data as TSV / CSV / header-less TXT ──────
const A1 = '111000111', A2 = '222000222';                         // invented 9-digit account numbers
const ABN_HEAD = ['accountNumber', 'mutationcode', 'transactiondate', 'valuedate', 'startsaldo', 'endsaldo', 'amount', 'description'];
const pad = (s, n) => s + ' '.repeat(Math.max(0, n - s.length));
const D_SEPA = `${pad('SEPA Overboeking', 33)}${pad('IBAN: XX00TESTBANK0000PAYER1', 32)}${pad('BIC: TESTXX2A', 32)}${pad('Naam: Test Shop B.V.', 32)}Omschrijving: order 42`;
const D_INC = `${pad('SEPA Incasso algemeen doorlopend', 33)}Incassant: XX00ZZZ000000000000  ${pad('Naam: Energy Test', 32)}${pad('Machtiging: M-1', 32)}${pad('IBAN: XX00TESTBANK0000POWER1', 32)}Kenmerk: K-9`;
const D_SLASH = '/TRTP/iDEAL/Wero/IBAN/XX00TESTBANK0000IDEAL1/BIC/TESTXX2A/NAME/Test Web Shop/REMI/invoice 7/EREF/NOTPROVIDED';
const D_FEE = pad('ABN AMRO Bank N.V.', 20) + 'Basic package fee, period 01-26';
const D_INT = pad('ACCOUNT BALANCED', 33) + 'CREDIT INTEREST';
const D_BEA = 'BEA   NR:ABC123   05.01.26/12.34 Test Cafe Amsterdam,PAS999';
// [account, ccy, date, value date, start, end, amount, description] — per account: end of one row = start of the next
const ABN_ROWS = [
  [A1, 'EUR', '20260102', '20260102', '100.00', '70.00', '-30.00', D_SEPA],
  [A1, 'EUR', '20260103', '20260103', '70.00', '1070.00', '1000.00', D_SLASH],
  [A1, 'EUR', '20260104', '20260104', '1070.00', '1060.50', '-9.50', D_INC],
  [A1, 'EUR', '20260105', '20260105', '1060.50', '1055.00', '-5.50', D_BEA],
  [A1, 'EUR', '20260105', '20260105', '1055.00', '1050.00', '-5.00', D_FEE],
  [A2, 'EUR', '20260101', '20260101', '5000.00', '5012.50', '12.50', D_SEPA],
  [A2, 'EUR', '20260131', '20260201', '5012.50', '5013.25', '0.75', D_INT],
];
const tsv = (rows, { head = true, nl = '\r\n' } = {}) => [...(head ? [ABN_HEAD] : []), ...rows].map(r => r.join('\t')).join(nl) + nl;
const ABN_TSV = tsv(ABN_ROWS);
const dec = rows => rows.map(r => r.map((v, i) => i >= 4 && i <= 6 ? v.replace('.', ',') : v));
const ABN_SEMI = [ABN_HEAD, ...dec(ABN_ROWS)].map(r => r.map(q).join(';')).join('\r\n') + '\r\n';
const ABN_COMMA = [ABN_HEAD, ...ABN_ROWS].map(r => r.map(q).join(',')).join('\n') + '\n';
const ABN_TXT = tsv(dec(ABN_ROWS), { head: false });
const AIDS = [{ account_id: 'CUR', kind: 'iban_suffix', value: '000111' }, { account_id: 'SAV1', kind: 'iban', value: 'XX12ABNA0' + A2 }];
const abnLines = (text = ABN_TSV) => L.csvResolveAccounts(L.csvParseBank(text, 'bank_csv_current').lines, AIDS, ACC);

t('ABN: detected as a current-account file from the header (tab, semicolon, comma), from a header-less TXT, with BOM', () => {
  for (const x of [ABN_TSV, ABN_SEMI, ABN_COMMA, ABN_TXT, '﻿' + ABN_TSV, ABN_TSV.toLowerCase().replace(/\r\n/g, '\n')]) eq(L.csvDetect(x), 'bank_csv_current');
  eq(L.csvAbnShape(ABN_TXT).header, null); eq(L.csvAbnShape(ABN_TSV).delim, '\t');
  eq(L.csvDetect('a\tb\tc\n1\t2\t3\n'), null);
  eq(L.csvDetect('a;b;c;d;e;f;g;h\nx;y;z;1;2;3;4;5\n'), null);        // 8 columns alone are not enough
});
t('ABN: the same data in every layout gives the same lines', () => {
  const key = text => JSON.stringify(L.csvParseBank(text, 'bank_csv_current').lines.map(l => [l.date, l.value_date, l.amount, l.balance_after, l.start_balance, l.currency, l.own_ident, l.counterparty_name]));
  const ref = key(ABN_TSV);
  for (const x of [ABN_SEMI, ABN_COMMA, ABN_TXT, '﻿' + ABN_TSV]) eq(key(x), ref);
  const p = L.csvParseBank(ABN_TSV, 'bank_csv_current');
  eq(p.format, 'abn_account'); eq(p.errors, []); eq(p.lines.length, 7);
});
t('ABN: fields — signed amount, currency from mutationcode, value date, end = balance_after, start kept', () => {
  const [a, b, , , , , z] = L.csvParseBank(ABN_TSV, 'bank_csv_current').lines;
  eq([a.date, a.value_date, a.amount, a.balance_after, a.start_balance, a.currency, a.own_ident], ['2026-01-02', '2026-01-02', -30, 70, 100, 'EUR', A1]);
  eq(b.amount, 1000);
  eq([z.date, z.value_date], ['2026-01-31', '2026-02-01']);
});
t('ABN numbers: comma or point, thousands marks, sign; refuses ambiguous shapes', () => {
  const c = L.csvAbnCents;
  eq(c('-1.234,56'), -123456); eq(c('1234.5'), 123450); eq(c('1,234.56'), 123456); eq(c('12,5'), 1250); eq(c('0.05'), 5); eq(c('+7'), 700);
  eq(c('12,500'), 1250000); eq(c('1.234.567'), 123456700); eq(c('-0,01'), -1);
  for (const bad of ['', 'abc', '1,2,3', '1.2345', '12.345,6.7', '1,234.567', '--1', '1,23.45']) eq(c(bad), null);
});
t('ABN descriptions: labelled, slash, direct debit, card, fee, interest', () => {
  const d = L.csvAbnDescribe;
  eq([d(D_SEPA).name, d(D_SEPA).ident, d(D_SEPA).remit, d(D_SEPA).kind], ['Test Shop B.V.', 'XX00TESTBANK0000PAYER1', 'order 42', 'SEPA Overboeking']);
  eq([d(D_SLASH).name, d(D_SLASH).ident, d(D_SLASH).remit, d(D_SLASH).kind], ['Test Web Shop', 'XX00TESTBANK0000IDEAL1', 'invoice 7', 'iDEAL/Wero']);
  eq([d(D_INC).name, d(D_INC).ident, d(D_INC).kind], ['Energy Test', 'XX00TESTBANK0000POWER1', 'SEPA Incasso algemeen doorlopend']);
  eq([d(D_BEA).name, d(D_BEA).kind], ['Test Cafe Amsterdam', 'card_payment']);
  eq([d(D_FEE).name, d(D_FEE).kind, d(D_FEE).ident], ['ABN AMRO Bank N.V.', null, null]);
  eq([d(D_INT).kind, d(D_INT).name], ['interest', null]);
  eq(d('').name, null); eq(d(null).text, '');
  eq(d(D_SEPA).text.includes('  '), false);                            // stored text has single spaces only
});
t('ABN: interest rows are tx_kind interest; counterparty, remittance and description land in the bank_lines columns', () => {
  const ls = L.csvParseBank(ABN_TSV, 'bank_csv_current').lines;
  eq(ls[6].tx_kind, 'interest'); eq(ls[6].amount, 0.75);
  eq([ls[0].counterparty_name, ls[0].counterparty_ident, ls[0].notifications, ls[0].tx_kind], ['Test Shop B.V.', 'XX00TESTBANK0000PAYER1', 'order 42', 'SEPA Overboeking']);
  eq(ls[0].description.startsWith('SEPA Overboeking IBAN: '), true);
});
t('ABN: a lone quote inside a tab-separated description does not swallow the next lines', () => {
  const text = tsv([[A1, 'EUR', '20260102', '20260102', '10.00', '5.00', '-5.00', 'SEPA Overboeking   Naam: The "Big" Shop 5" pan   IBAN: XX00'],
    [A1, 'EUR', '20260103', '20260103', '5.00', '6.00', '1.00', 'x']]);
  const p = L.csvParseBank(text, 'bank_csv_current');
  eq(p.lines.length, 2); eq(p.lines[0].counterparty_name.startsWith('The "Big" Shop'), true);
});
t('ABN: accounts told apart by iban_suffix (account number is the IBAN tail) or a full IBAN; unknown and ambiguous', () => {
  const ls = abnLines();
  eq(ls.map(l => l.account_id), ['CUR', 'CUR', 'CUR', 'CUR', 'CUR', 'SAV1', 'SAV1']);
  eq(abnLines(ABN_TSV).every(l => l.resolution === 'ok'), true);
  const none = L.csvResolveAccounts(L.csvParseBank(ABN_TSV, 'bank_csv_current').lines, [], ACC);
  eq(none.every(l => l.account_id === null && l.resolution === 'unknown'), true);
  const two = L.csvResolveAccounts(L.csvParseBank(ABN_TSV, 'bank_csv_current').lines, [...AIDS, { account_id: 'SAV2', kind: 'iban_suffix', value: '111' }], ACC);
  eq(two.filter(l => l.own_ident === A1).every(l => l.resolution === 'ambiguous'), true);
  const short = L.csvResolveAccounts([{ own_ident: '1234', currency: 'EUR' }], [{ account_id: 'CUR', kind: 'iban', value: 'XX12ABNA00000001234' }], ACC);
  eq(short[0].account_id, null);                                      // a short number never matches a full IBAN by tail
});
t('ABN: a currency that differs from the account is refused, never converted', () => {
  const rows = ABN_ROWS.map(r => r[0] === A2 ? [...r.slice(0, 1), 'MXN', ...r.slice(2)] : r);
  const ls = abnLines(tsv(rows));
  eq(ls.filter(l => l.own_ident === A2).map(l => [l.account_id, l.resolution]), [[null, 'currency_mismatch'], [null, 'currency_mismatch']]);
});
t('ABN statements: one per account, period, opening from startsaldo, closing, chain ok, oldest-first', () => {
  const st = L.csvStatements(abnLines());
  eq(st.length, 2);
  const c = st.find(s => s.account_id === 'CUR'), v = st.find(s => s.account_id === 'SAV1');
  eq([c.period_from, c.period_to, c.line_count, c.opening_balance, c.closing_balance, c.chain_ok, c.chain_breaks, c.direction], ['2026-01-02', '2026-01-05', 5, 100, 1050, true, 0, 'oldest_first']);
  eq([v.period_from, v.period_to, v.opening_balance, v.closing_balance, v.chain_ok], ['2026-01-01', '2026-01-31', 5000, 5013.25, true]);
});
t('ABN statements: accounts interleaved in the file are still checked per account', () => {
  const mixed = [ABN_ROWS[0], ABN_ROWS[5], ABN_ROWS[1], ABN_ROWS[6], ABN_ROWS[2], ABN_ROWS[3], ABN_ROWS[4]];
  const st = L.csvStatements(abnLines(tsv(mixed)));
  eq(st.map(s => [s.account_id, s.chain_ok, s.chain_breaks]).sort(), [['CUR', true, 0], ['SAV1', true, 0]]);
});
t('ABN chain check: a row whose start + amount ≠ end, and a row whose start ≠ the previous end, are both reported', () => {
  const rowBreak = ABN_ROWS.map((r, i) => i === 1 ? [...r.slice(0, 5), '1071.00', ...r.slice(6)] : r);        // end typed wrong
  const a = L.csvStatements(abnLines(tsv(rowBreak))).find(s => s.account_id === 'CUR');
  eq(a.chain_ok, false); eq(a.chain_breaks >= 1, true);
  const gap = [ABN_ROWS[0], ABN_ROWS[1], ABN_ROWS[3], ABN_ROWS[4]];                                          // a line is missing between
  const g = L.csvStatements(abnLines(tsv(gap))).find(s => s.account_id === 'CUR');
  eq(g.chain_ok, false); eq(g.chain_breaks, 1);
});
t('ABN refs: overlapping exports give identical refs; two same-day lines with the same amount differ by balance', async () => {
  const a = await L.csvAssignRefs(abnLines(tsv(ABN_ROWS.slice(0, 4))));
  const b = await L.csvAssignRefs(abnLines(tsv(ABN_ROWS.slice(2, 5))));
  eq(a.slice(2, 4).map(l => l.bank_ref), b.slice(0, 2).map(l => l.bank_ref));
  const twin = [[A1, 'EUR', '20260106', '20260106', '50.00', '45.00', '-5.00', D_FEE], [A1, 'EUR', '20260106', '20260106', '45.00', '40.00', '-5.00', D_FEE]];
  const t2 = await L.csvAssignRefs(abnLines(tsv(twin)));
  eq(t2[0].bank_ref === t2[1].bank_ref, false);
});
t('ABN row errors carry the row number and a code only', () => {
  const bad = tsv([ABN_ROWS[0], [A1, 'EUR', '2026-13-40', '20260102', '1.00', '2.00', '1.00', 'x'], [A1, 'EUR', '20260102', '20260102', '1.00', '2.00', 'abc', 'x'],
    ['12', 'EUR', '20260102', '20260102', '1.00', '2.00', '1.00', 'x'], [A1, 'EUR', '20260102', '20260102', '1.00', '1.00', '0.00', 'x'], [A1, 'EU', '20260102', '20260102', '1.00', '2.00', '1.00', 'x'],
    [A1, 'EUR', '20260102', '20260102', '', '2.00', '1.00', 'x'], [A1, 'EUR']]);
  const p = L.csvParseBank(bad, 'bank_csv_current');
  eq(p.lines.length, 1);
  eq(p.errors, [{ line_no: 2, code: 'bad_date' }, { line_no: 3, code: 'bad_amount' }, { line_no: 4, code: 'bad_account' }, { line_no: 5, code: 'zero_amount' },
    { line_no: 6, code: 'bad_currency' }, { line_no: 7, code: 'bad_balance' }, { line_no: 8, code: 'short_row' }]);
});
t('ABN: account number saved by Excel as 111000111.0 still resolves; header only → no lines', () => {
  const ls = L.csvParseBank(tsv([[A1 + '.0', ...ABN_ROWS[0].slice(1)]]), 'bank_csv_current').lines;
  eq(ls[0].own_ident, A1);
  eq(L.csvParseBank(ABN_HEAD.join('\t') + '\r\n', 'bank_csv_current').lines, []);
});
t('ABN: only bank_lines columns reach the database (no start balance, no account number)', async () => {
  const [l] = await L.csvAssignRefs(abnLines());
  const row = L.csvForDb(l);
  eq(Object.keys(row), L.CSV_DB_FIELDS);
  eq(JSON.stringify(row).includes(A1), false); eq('start_balance' in row, false);
});
t('csvFromRows: spreadsheet rows → tab text the ABN reader takes (whole numbers whole, two decimals, no float noise, text cleaned)', () => {
  const rows = [ABN_HEAD, [111000111, 'EUR', 20260102, 20260102, 100, 70.30000000000001, -29.7, 'SEPA\tOverboeking\r\n  Naam: A'], ['', '', '', '', '', '', '', ''], [222000222, 'EUR', 20260103, 20260103, 5, 6, 1, '']];
  const text = L.csvFromRows(rows);
  eq(L.csvDetect(text), 'bank_csv_current');
  const p = L.csvParseBank(text, 'bank_csv_current');
  eq(p.errors, []); eq(p.lines.length, 2);
  eq([p.lines[0].own_ident, p.lines[0].date, p.lines[0].amount, p.lines[0].balance_after, p.lines[0].start_balance], ['111000111', '2026-01-02', -29.7, 70.3, 100]);
  eq(p.lines[0].counterparty_name, 'A');
  eq(L.csvFromRows([]), '\r\n');
});
t('quotes only open at the start of a field (existing quoted files unchanged)', () => {
  eq(L.csvRecords('a;b"c;d\ne;f;g', ';'), [['a', 'b"c', 'd'], ['e', 'f', 'g']]);
  eq(L.csvRecords('"a;b";"c"', ';'), [['a;b', 'c']]);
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
