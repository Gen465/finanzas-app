// Unit tests for the reconciliation matcher (synthetic accounts, lines and entries only).
// Usage: node tests/recon-matcher.test.js
// Evaluates the block between <recon-pure> markers in index.html, so the test runs the shipped code.
// Spec: docs/p2-matcher.md (cases E1–E15 are the worked examples there).
const fs = require('fs'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.resolve(__dirname, '..', 'index.html'), 'utf8');
const m = html.match(/\/\/ <recon-pure>([\s\S]*?)\/\/ <\/recon-pure>/);
if (!m) { console.error('recon-pure block not found in index.html'); process.exit(1); }
const { reconcile, reconBalance, reconNorm, reconCpKey, RECON_VERSION } =
  new Function(m[1] + '; return { reconcile, reconBalance, reconNorm, reconCpKey, RECON_VERSION };')();

let failed = 0, passed = 0;
const ALL = [];   // every result, for the contract checks at the end
function t(name, fn) {
  try { fn(); passed++; console.log('PASS  ' + name); }
  catch (e) { failed++; console.log('FAIL  ' + name + '\n      ' + e.message.split('\n').join('\n      ')); }
}
const eq = (a, b) => assert.deepStrictEqual(a, b);

// ── Synthetic world ─────────────────────────────────────────────────────────
// CUR debit EUR · SAV1, SAV2 savings EUR · CARD credit card EUR · MXS savings MXN. Identifiers are invented.
const ACC = [
  { id: 'CUR', currency: 'EUR', type: 'debit' }, { id: 'SAV1', currency: 'EUR', type: 'savings' },
  { id: 'SAV2', currency: 'EUR', type: 'savings' }, { id: 'CARD', currency: 'EUR', type: 'credit_card' },
  { id: 'MXS', currency: 'MXN', type: 'savings' }];
const IDS = [
  { account_id: 'CUR', kind: 'iban_suffix', value: 'TEST01' }, { account_id: 'SAV1', kind: 'iban_suffix', value: 'TEST02' },
  { account_id: 'SAV2', kind: 'iban_suffix', value: 'TEST03' }, { account_id: 'MXS', kind: 'iban_suffix', value: 'TEST05' },
  { account_id: 'CARD', kind: 'settlement_text', value: 'CARD SETTLEMENT' }];
const CP = s => 'XX00TESTBANK00' + s;            // a fake counterparty account ending in an identifier
const OCT = acct => ({ account_id: acct, period_from: '2026-10-01', period_to: '2026-10-31' });
const STMTS = [OCT('CUR'), OCT('SAV1')];
const RULES = [
  { key: 'NAME:COFFEE CORNER', type: 'Expense', category: 'Cafe / Antojos', hits: 3 },
  { key: 'NAME:SUPER DEMO', type: 'Expense', category: 'Super', hits: 5 },
  { key: 'NAME:STREAMFLIX', type: 'Expense', category: 'Suscripciones', hits: 2 },
  { key: 'NAME:ACME PAYROLL', type: 'Income', category: 'Salario', hits: 4 }];
let n = 0;
const L = (account_id, date, amount, o = {}) => { n++; return { id: o.id || 'L' + String(n).padStart(3, '0'), account_id, date, amount, bank_ref: 'ref-' + n, ...o }; };
const X = o => ({ type: 'Expense', status: 'confirmed', source: 'manual', ...o });
const EXP = o => X({ status: 'expected', source: 'recurring', recurring_id: 'R1', ...o });
function run(lines, txs, extra = {}) {
  const r = reconcile({ accounts: ACC, identifiers: IDS, rules: RULES, statements: STMTS, lines, txs, ...extra });
  ALL.push(r);
  return r;
}
const kinds = r => r.proposals.map(p => p.kind + (p.kind === 'mismatch' ? '(' + p.reason.code + ')' : '')).sort();
const links = r => r.links.map(k => `${k.line_id}~${k.tx_id}:${k.leg}`).sort();
const only = (r, kind) => { const p = r.proposals.filter(x => x.kind === kind); assert.strictEqual(p.length, 1, `one ${kind}, got ${kinds(r)}`); return p[0]; };

// ── Text ────────────────────────────────────────────────────────────────────
t('text: accents, case, numbers, references and rail noise are dropped', () => {
  eq(reconNorm('Café Corner  0042 SEPA iDEAL 12:30 Ref:AB12345'), ['CAFE', 'CORNER']);
  eq(reconCpKey({ counterparty_name: 'COFFEE CORNER 0042 AMSTERDAM' }), 'NAME:COFFEE CORNER AMSTERDAM');
  eq(reconCpKey({ counterparty_ident: ' xx00 testbank00 test02 ', counterparty_name: 'X' }), 'IBAN:XX00TESTBANK00TEST02');
  eq(reconCpKey({ description: '1234 5678' }), null);
});

// ── Matched ─────────────────────────────────────────────────────────────────
t('E1 matched: same account, exact amount, bank one day later', () => {
  const r = run([L('CUR', '2026-10-03', -4.50, { id: 'a', counterparty_name: 'COFFEE CORNER 0042' })],
                [X({ id: 'T1', date: '2026-10-02', account_id: 'CUR', category: 'Cafe / Antojos', amount: 4.50 })]);
  eq(links(r), ['a~T1:from']); eq(r.proposals, []);
});
t('E2 same amount on nearby days pairs in date order', () => {
  const r = run([L('CUR', '2026-10-09', -4.50, { id: 'a' }), L('CUR', '2026-10-10', -4.50, { id: 'b' })],
                [X({ id: 'T2', date: '2026-10-10', account_id: 'CUR', category: 'Cafe / Antojos', amount: 4.50 }),
                 X({ id: 'T1', date: '2026-10-09', account_id: 'CUR', category: 'Cafe / Antojos', amount: 4.50 })]);
  eq(links(r), ['a~T1:from', 'b~T2:from']); eq(r.proposals, []);
});
t('same amount, staggered dates (bank one day behind each): order is kept, no crossing', () => {
  const r = run([L('CUR', '2026-10-10', -7, { id: 'a' }), L('CUR', '2026-10-12', -7, { id: 'b' })],
                [X({ id: 'T1', date: '2026-10-09', account_id: 'CUR', category: 'Otros', amount: 7 }),
                 X({ id: 'T2', date: '2026-10-11', account_id: 'CUR', category: 'Otros', amount: 7 })]);
  eq(links(r), ['a~T1:from', 'b~T2:from']);
});
t('three equal entries, two bank lines: the middle one is a duplicate of a linked twin', () => {
  const r = run([L('CUR', '2026-10-09', -4.5, { id: 'a' }), L('CUR', '2026-10-11', -4.5, { id: 'b' })],
                [X({ id: 'T1', date: '2026-10-09', account_id: 'CUR', category: 'Cafe / Antojos', amount: 4.5 }),
                 X({ id: 'T2', date: '2026-10-10', account_id: 'CUR', category: 'Cafe / Antojos', amount: 4.5 }),
                 X({ id: 'T3', date: '2026-10-11', account_id: 'CUR', category: 'Cafe / Antojos', amount: 4.5 })]);
  eq(links(r), ['a~T1:from', 'b~T3:from']);
  const d = only(r, 'duplicate');
  eq(d.fix, [{ op: 'delete_tx', id: 'T2', expect: { status: 'confirmed', amount: 4.5, date: '2026-10-10' } }]);
  eq(d.effects, [{ account_id: 'CUR', date: '2026-10-10', amount: 4.5 }]);
});
t('exact amount 6 days apart, nothing similar: not matched (missing in app + missing in bank)', () => {
  const r = run([L('CUR', '2026-10-03', -30, { id: 'a', counterparty_name: 'SHOP ONE' })],
                [X({ id: 'T1', date: '2026-10-09', account_id: 'CUR', category: 'Ropa/Zapatos', amount: 30 })]);
  eq(kinds(r), ['missing_in_app', 'missing_in_bank']);
});
t('E10 month end: entry 10-31, bank 11-01 → matched (timing shows in the balance check)', () => {
  const r = reconcile({ accounts: ACC, identifiers: IDS, rules: RULES,
    statements: [{ account_id: 'CUR', period_from: '2026-10-01', period_to: '2026-11-30' }],
    lines: [L('CUR', '2026-11-01', -20, { id: 'a' })], txs: [X({ id: 'T1', date: '2026-10-31', account_id: 'CUR', category: 'Fiesta', amount: 20 })] });
  ALL.push(r);
  eq(links(r), ['a~T1:from']); eq(r.proposals, []);
});
t('leap day: entry 2028-02-28, bank 2028-03-02 (3 days across Feb 29) → matched', () => {
  const r = run([L('CUR', '2028-03-02', -12, { id: 'a' })], [X({ id: 'T1', date: '2028-02-28', account_id: 'CUR', category: 'Otros', amount: 12 })],
                { statements: [] });
  eq(links(r), ['a~T1:from']);
});
t('year end: entry 2026-12-30, bank 2027-01-01 → matched', () => {
  const r = run([L('CUR', '2027-01-01', -15, { id: 'a' })], [X({ id: 'T1', date: '2026-12-30', account_id: 'CUR', category: 'Otros', amount: 15 })],
                { statements: [] });
  eq(links(r), ['a~T1:from']);
});

// ── Recurring ───────────────────────────────────────────────────────────────
t('E3 recurring: due 10-06 12.99, bank 10-04 13.49 → confirm with the bank date and amount, recurring_due kept', () => {
  const r = run([L('CUR', '2026-10-04', -13.49, { id: 'a', counterparty_name: 'STREAMFLIX' })],
                [EXP({ id: 'E1', date: '2026-10-06', recurring_due: '2026-10-06', account_id: 'CUR', category: 'Suscripciones', amount: 12.99 })]);
  const p = only(r, 'recurring_match');
  eq(p.fix, [{ op: 'patch_tx', id: 'E1', expect: { status: 'expected', date: '2026-10-06', amount: 12.99 },
               set: { status: 'confirmed', date: '2026-10-04', amount: 13.49 } },
             { op: 'link', line_id: 'a', tx_id: 'E1', leg: 'from' }]);
  eq(p.confidence, 'high');
  eq(p.effects, [{ account_id: 'CUR', date: '2026-10-04', amount: -13.49 }]);
  eq(r.links, []);
});
t('recurring exact amount, bank 5 days early → confirm with the bank date only', () => {
  const r = run([L('CUR', '2026-10-01', -12.99, { id: 'a' })],
                [EXP({ id: 'E1', date: '2026-10-06', recurring_due: '2026-10-06', account_id: 'CUR', category: 'Suscripciones', amount: 12.99 })]);
  eq(only(r, 'recurring_match').fix[0].set, { status: 'confirmed', date: '2026-10-01' });
});
t('recurring 6 days off → not matched; overdue expected is flagged with Skip', () => {
  const r = run([L('CUR', '2026-10-12', -12.99, { id: 'a', counterparty_name: 'STREAMFLIX' })],
                [EXP({ id: 'E1', date: '2026-10-06', recurring_due: '2026-10-06', account_id: 'CUR', category: 'Suscripciones', amount: 12.99 })]);
  eq(kinds(r), ['missing_in_app', 'missing_in_bank']);
  const b = only(r, 'missing_in_bank');
  eq(b.reason.code, 'overdue_expected'); eq(b.fix[0].expect.status, 'expected'); eq(b.effects, []);
});
t('recurring amount off by more than 10% (12.99 vs 15.00) → not matched', () => {
  const r = run([L('CUR', '2026-10-06', -15.00, { id: 'a', counterparty_name: 'STREAMFLIX' })],
                [EXP({ id: 'E1', date: '2026-10-06', recurring_due: '2026-10-06', account_id: 'CUR', category: 'Suscripciones', amount: 12.99 })]);
  eq(kinds(r), ['missing_in_app', 'missing_in_bank']);
});
t('recurring near amount with two candidate lines → only the similar one is taken', () => {
  const r = run([L('CUR', '2026-10-05', -13.20, { id: 'a', counterparty_name: 'CORNER SHOP' }),
                 L('CUR', '2026-10-07', -13.49, { id: 'b', counterparty_name: 'STREAMFLIX' })],
                [EXP({ id: 'E1', date: '2026-10-06', recurring_due: '2026-10-06', account_id: 'CUR', category: 'Suscripciones', amount: 12.99 })]);
  eq(only(r, 'recurring_match').line_ids, ['b']);
});
t('weekly rule: one line between two due dates takes the nearest; the other is overdue', () => {
  const r = run([L('CUR', '2026-10-12', -10, { id: 'a' })],
                [EXP({ id: 'W1', date: '2026-10-07', recurring_due: '2026-10-07', account_id: 'CUR', category: 'Gym', amount: 10 }),
                 EXP({ id: 'W2', date: '2026-10-14', recurring_due: '2026-10-14', account_id: 'CUR', category: 'Gym', amount: 10 })]);
  eq(only(r, 'recurring_match').tx_ids, ['W2']);
  eq(only(r, 'missing_in_bank').tx_ids, ['W1']);
});
t('recurring due on a month end (10-31), bank 11-02 → confirmed into November', () => {
  const r = run([L('CUR', '2026-11-02', -50, { id: 'a' })],
                [EXP({ id: 'E1', date: '2026-10-31', recurring_due: '2026-10-31', account_id: 'CUR', category: 'Gym', amount: 50 })],
                { statements: [{ account_id: 'CUR', period_from: '2026-10-01', period_to: '2026-11-30' }] });
  const p = only(r, 'recurring_match');
  eq(p.fix[0].set, { status: 'confirmed', date: '2026-11-02' }); eq(p.month, '2026-11-01');
});
t('expected due 10-28 with coverage to 10-31 is not overdue yet (no flag)', () => {
  const r = run([], [EXP({ id: 'E1', date: '2026-10-28', recurring_due: '2026-10-28', account_id: 'CUR', category: 'Gym', amount: 10 })]);
  eq(r.proposals, []);
});
t('a recurring entry the owner already confirmed matches like any confirmed entry (by its date)', () => {
  const r = run([L('CUR', '2026-10-05', -12.99, { id: 'a' })],
                [X({ id: 'C1', date: '2026-10-04', recurring_due: '2026-10-06', recurring_id: 'R1', source: 'recurring', account_id: 'CUR', category: 'Suscripciones', amount: 12.99 })]);
  eq(links(r), ['a~C1:from']); eq(r.proposals, []);
});
t('MXN recurring: 500 vs 515 MXN within tolerance → recurring_match with the amount', () => {
  const r = run([L('MXS', '2026-10-03', -515, { id: 'a' })],
                [EXP({ id: 'E1', date: '2026-10-03', recurring_due: '2026-10-03', account_id: 'MXS', category: 'Otros', amount: 500 })],
                { statements: [OCT('MXS')] });
  eq(only(r, 'recurring_match').fix[0].set, { status: 'confirmed', date: '2026-10-03', amount: 515 });
});

// ── Mismatch ────────────────────────────────────────────────────────────────
t('E4 amount mismatch 62.04 → 62.40 (learned rule agrees)', () => {
  const r = run([L('CUR', '2026-10-15', -62.40, { id: 'a', counterparty_name: 'SUPER DEMO 123' })],
                [X({ id: 'T1', date: '2026-10-15', account_id: 'CUR', category: 'Super', amount: 62.04 })]);
  const p = only(r, 'mismatch');
  eq(p.reason, { code: 'amount', app: 62.04, bank: 62.4 });
  eq(p.fix[0], { op: 'patch_tx', id: 'T1', expect: { status: 'confirmed', amount: 62.04 }, set: { amount: 62.4 } });
  eq(p.effects, [{ account_id: 'CUR', date: '2026-10-15', amount: -0.36 }]);
});
t('amount within tolerance but nothing similar → no mismatch guessed', () => {
  const r = run([L('CUR', '2026-10-15', -62.40, { id: 'a', counterparty_name: 'HARDWARE PLACE' })],
                [X({ id: 'T1', date: '2026-10-15', account_id: 'CUR', category: 'Super', amount: 62.04 })]);
  eq(kinds(r), ['missing_in_app', 'missing_in_bank']);
});
t('E15 date mismatch: exact amount 8 days apart, rule agrees → date fix', () => {
  const r = run([L('CUR', '2026-10-01', -75, { id: 'a', counterparty_name: 'SUPER DEMO' })],
                [X({ id: 'T1', date: '2026-10-09', account_id: 'CUR', category: 'Super', amount: 75 })]);
  const p = only(r, 'mismatch');
  eq(p.fix[0].set, { date: '2026-10-01' });
  eq(p.effects, [{ account_id: 'CUR', date: '2026-10-01', amount: -75 }, { account_id: 'CUR', date: '2026-10-09', amount: 75 }]);
});
t('E14 wrong account: logged on SAV1, bank shows CUR, note matches', () => {
  const r = run([L('CUR', '2026-10-05', -15, { id: 'a', counterparty_name: 'GYM VIDA' })],
                [X({ id: 'T1', date: '2026-10-05', account_id: 'SAV1', category: 'Gym', notes: 'gym vida', amount: 15 })]);
  const p = only(r, 'mismatch');
  eq(p.reason.code, 'account'); eq(p.fix[0].set, { account_id: 'CUR' }); eq(p.confidence, 'medium');
  eq(p.account_ids, ['CUR', 'SAV1']);
});
t('wrong account without similarity is proposed only when the other account has no coverage (low)', () => {
  const r = run([L('CUR', '2026-10-05', -23.10, { id: 'a', counterparty_name: 'SHOP TWO' })],
                [X({ id: 'T1', date: '2026-10-05', account_id: 'CARD', category: 'Otros', amount: 23.10 })]);
  const p = only(r, 'mismatch'); eq(p.confidence, 'low'); eq(p.fix[0].set, { account_id: 'CUR' });
  const r2 = run([L('CUR', '2026-10-05', -23.10, { id: 'a', counterparty_name: 'SHOP TWO' })],
                 [X({ id: 'T1', date: '2026-10-05', account_id: 'SAV1', category: 'Otros', amount: 23.10 })]);
  eq(kinds(r2), ['missing_in_app', 'missing_in_bank']);
});
t('a proposed (P4) entry: exact match → confirm_proposed; unmatched → no flag', () => {
  const r = run([L('CUR', '2026-10-05', -8, { id: 'a' })],
                [X({ id: 'P1', status: 'proposed', source: 'screenshot', date: '2026-10-04', account_id: 'CUR', category: 'Otros', amount: 8 }),
                 X({ id: 'P2', status: 'proposed', source: 'screenshot', date: '2026-10-10', account_id: 'CUR', category: 'Otros', amount: 99 })]);
  const p = only(r, 'confirm_proposed');
  eq(p.fix[0], { op: 'patch_tx', id: 'P1', expect: { status: 'proposed' }, set: { status: 'confirmed' } });
  eq(kinds(r), ['confirm_proposed']);
});

// ── Transfers between own accounts ──────────────────────────────────────────
t('E5 transfer pair: both lines, no transfer in the app → one Transfer CUR → SAV1, both lines linked', () => {
  const r = run([L('CUR', '2026-10-20', -250, { id: 'a', counterparty_ident: CP('TEST02'), bank_ref: 'rc' }),
                 L('SAV1', '2026-10-20', 250, { id: 'b', counterparty_ident: CP('TEST01'), bank_ref: 'rs' })], []);
  const p = only(r, 'transfer_pair');
  eq(p.fix, [{ op: 'insert_tx', values: { date: '2026-10-20', type: 'Transfer', account_id: 'CUR', to_account_id: 'SAV1', amount: 250, source: 'bank_csv', bank_ref: 'rc' } },
             { op: 'link', line_id: 'a', tx_id: '$0', leg: 'from' }, { op: 'link', line_id: 'b', tx_id: '$0', leg: 'to' }]);
  eq(p.effects, [{ account_id: 'CUR', date: '2026-10-20', amount: -250 }, { account_id: 'SAV1', date: '2026-10-20', amount: 250 }]);
  eq(kinds(r), ['transfer_pair']);
});
t('transfer already in the app: both legs matched, nothing proposed', () => {
  const r = run([L('CUR', '2026-10-20', -250, { id: 'a', counterparty_ident: CP('TEST02') }),
                 L('SAV1', '2026-10-21', 250, { id: 'b', counterparty_ident: CP('TEST01') })],
                [X({ id: 'T1', type: 'Transfer', date: '2026-10-20', account_id: 'CUR', to_account_id: 'SAV1', amount: 250 })]);
  eq(links(r), ['a~T1:from', 'b~T1:to']); eq(r.proposals, []);
});
t('one side only (SAV2 has no statement): transfer from the CUR line, marked one_side', () => {
  const r = run([L('CUR', '2026-10-08', -100, { id: 'a', counterparty_ident: CP('TEST03') })], []);
  const p = only(r, 'transfer_pair');
  eq(p.reason, { code: 'one_side', via: 'identifier' }); eq(p.fix[0].values.to_account_id, 'SAV2');
});
t('incoming side only: SAV1 +80 from CUR → Transfer CUR → SAV1, linked as the to leg', () => {
  const r = run([L('SAV1', '2026-10-08', 80, { id: 'b', counterparty_ident: CP('TEST01') })], [], { statements: [OCT('SAV1')] });
  const p = only(r, 'transfer_pair');
  eq(p.fix, [{ op: 'insert_tx', values: { date: '2026-10-08', type: 'Transfer', account_id: 'CUR', to_account_id: 'SAV1', amount: 80, source: 'bank_csv' } },
             { op: 'link', line_id: 'b', tx_id: '$0', leg: 'to' }]);
});
t('two transfers of the same amount on nearby days pair by date', () => {
  const r = run([L('CUR', '2026-10-05', -50, { id: 'a1', counterparty_ident: CP('TEST02') }), L('CUR', '2026-10-07', -50, { id: 'a2', counterparty_ident: CP('TEST02') }),
                 L('SAV1', '2026-10-05', 50, { id: 'b1', counterparty_ident: CP('TEST01') }), L('SAV1', '2026-10-07', 50, { id: 'b2', counterparty_ident: CP('TEST01') })], []);
  eq(r.proposals.map(p => p.line_ids.slice().sort().join('+')).sort(), ['a1+b1', 'a2+b2']);
});
t('a transfer logged from the wrong savings account (SAV2 instead of SAV1) → account fix, not a new transfer', () => {
  const r = run([L('CUR', '2026-10-09', 40, { id: 'a', counterparty_ident: CP('TEST02') })],
                [X({ id: 'T1', type: 'Transfer', date: '2026-10-09', account_id: 'SAV2', to_account_id: 'CUR', amount: 40 })]);
  eq(links(r), []);
  const p = only(r, 'mismatch');
  eq(p.reason, { code: 'account', app: 'SAV2', bank: 'SAV1' });
  eq(p.fix, [{ op: 'patch_tx', id: 'T1', expect: { status: 'confirmed', account_id: 'SAV2' }, set: { account_id: 'SAV1' } },
             { op: 'link', line_id: 'a', tx_id: 'T1', leg: 'to' }]);
});

// ── Credit card ─────────────────────────────────────────────────────────────
t('E6 card settlement differs from the estimated transfer → amount fix on the transfer', () => {
  const r = run([L('CUR', '2026-10-28', -431.17, { id: 'a', description: 'CARD SETTLEMENT 09' })],
                [X({ id: 'T1', type: 'Transfer', date: '2026-10-27', account_id: 'CUR', to_account_id: 'CARD', amount: 400 })]);
  const p = only(r, 'mismatch');
  eq(p.fix[0], { op: 'patch_tx', id: 'T1', expect: { status: 'confirmed', amount: 400 }, set: { amount: 431.17 } });
  eq(p.effects, [{ account_id: 'CARD', date: '2026-10-27', amount: 31.17 }, { account_id: 'CUR', date: '2026-10-27', amount: -31.17 }]);
});
t('card settlement with no transfer in the app → card_settlement (a Transfer, never an Expense)', () => {
  const r = run([L('CUR', '2026-10-28', -431.17, { id: 'a', description: 'CARD SETTLEMENT 09', bank_ref: 'rcs' })], []);
  const p = only(r, 'card_settlement');
  eq(p.fix[0].values, { date: '2026-10-28', type: 'Transfer', account_id: 'CUR', to_account_id: 'CARD', amount: 431.17, source: 'bank_csv', bank_ref: 'rcs' });
  eq(kinds(r), ['card_settlement']);
});
t('card purchases on the card account without a card statement → no flags', () => {
  const r = run([], [X({ id: 'T1', date: '2026-10-10', account_id: 'CARD', category: 'Comida Fuera', amount: 31 })]);
  eq(r.proposals, []);
});
t('card statement lines (P4) on the card account match card expenses like any statement', () => {
  const r = run([L('CARD', '2026-10-11', -31, { id: 'k' }), L('CARD', '2026-10-28', 431.17, { id: 's', description: 'PAYMENT RECEIVED' })],
                [X({ id: 'T1', date: '2026-10-10', account_id: 'CARD', category: 'Comida Fuera', amount: 31 }),
                 X({ id: 'T2', type: 'Transfer', date: '2026-10-28', account_id: 'CUR', to_account_id: 'CARD', amount: 431.17 })],
                { statements: [OCT('CARD')] });
  eq(links(r), ['k~T1:from', 's~T2:to']);
});

// ── Pesos and amount2 ───────────────────────────────────────────────────────
t('E11 EUR → MXN transfer with amount2 unknown: EUR side matched, MXS uncovered → nothing else', () => {
  const r = run([L('CUR', '2026-10-08', -100, { id: 'a', counterparty_ident: CP('TEST05') })],
                [X({ id: 'T1', type: 'Transfer', date: '2026-10-08', account_id: 'CUR', to_account_id: 'MXS', amount: 100, amount2: null })]);
  eq(links(r), ['a~T1:from']); eq(r.proposals, []);
});
t('E11 with the MXS line: amount2 filled from the MXN line (no conversion)', () => {
  const r = run([L('CUR', '2026-10-08', -100, { id: 'a', counterparty_ident: CP('TEST05') }),
                 L('MXS', '2026-10-09', 1980, { id: 'm', counterparty_ident: CP('TEST01') })],
                [X({ id: 'T1', type: 'Transfer', date: '2026-10-08', account_id: 'CUR', to_account_id: 'MXS', amount: 100, amount2: null })],
                { statements: [OCT('CUR'), OCT('MXS')] });
  eq(links(r), ['a~T1:from']);
  const p = only(r, 'mismatch');
  eq(p.reason, { code: 'amount2', app: null, bank: 1980 });
  eq(p.fix[0], { op: 'patch_tx', id: 'T1', expect: { status: 'confirmed', amount2: null }, set: { amount2: 1980 } });
  eq(p.effects, [{ account_id: 'MXS', date: '2026-10-08', amount: 1980 }]);
});
t('known amount2 differs from the MXN line → amount2 fix', () => {
  const r = run([L('MXS', '2026-10-09', 1990, { id: 'm', counterparty_ident: CP('TEST01') })],
                [X({ id: 'T1', type: 'Transfer', date: '2026-10-08', account_id: 'CUR', to_account_id: 'MXS', amount: 100, amount2: 1980 })],
                { statements: [OCT('MXS')] });
  eq(only(r, 'mismatch').fix[0].set, { amount2: 1990 });
});
t('cross-currency pair with nothing in the app → Transfer with amount (EUR) and amount2 (MXN) from the two lines', () => {
  const r = run([L('CUR', '2026-10-08', -100, { id: 'a', counterparty_ident: CP('TEST05'), bank_ref: 'rc' }),
                 L('MXS', '2026-10-09', 1980, { id: 'm', counterparty_ident: CP('TEST01') })], [],
                { statements: [OCT('CUR'), OCT('MXS')] });
  const v = only(r, 'transfer_pair').fix[0].values;
  eq([v.amount, v.amount2, v.account_id, v.to_account_id], [100, 1980, 'CUR', 'MXS']);
});
t('EUR line one side → MXN account: amount2 stays null (never computed)', () => {
  const r = run([L('CUR', '2026-10-08', -100, { id: 'a', counterparty_ident: CP('TEST05') })], []);
  const v = only(r, 'transfer_pair').fix[0].values;
  eq([v.amount, v.amount2], [100, null]);
});
t('MXN line and a EUR entry with the same number are never matched', () => {
  const r = run([L('MXS', '2026-10-05', -50, { id: 'm', counterparty_name: 'TIENDA' })],
                [X({ id: 'T1', date: '2026-10-05', account_id: 'CARD', category: 'Otros', notes: 'tienda', amount: 50 })],
                { statements: [OCT('MXS')] });
  eq(links(r), []); eq(kinds(r), ['missing_in_app']);
});

// ── Duplicates ──────────────────────────────────────────────────────────────
t('E9 duplicate: manual + 1money for one bank line → delete the unlinked one', () => {
  const r = run([L('CUR', '2026-10-22', -9.90, { id: 'a', counterparty_name: 'COFFEE CORNER' })],
                [X({ id: 'T1', date: '2026-10-22', account_id: 'CUR', category: 'Cafe / Antojos', amount: 9.90 }),
                 X({ id: 'T2', date: '2026-10-22', account_id: 'CUR', category: 'Cafe / Antojos', amount: 9.90, source: '1money' })]);
  eq(links(r), ['a~T1:from']);
  const d = only(r, 'duplicate'); eq(d.fix[0].id, 'T2'); eq(d.reason.code, 'linked_twin'); eq(d.tx_ids, ['T2', 'T1']);
});
t('no coverage: same day, same amount, manual + 1money → delete the 1money copy', () => {
  const r = run([], [X({ id: 'T1', date: '2026-10-22', account_id: 'CARD', category: 'Fiesta', amount: 30, source: '1money', created_at: '2026-10-01' }),
                     X({ id: 'T2', date: '2026-10-22', account_id: 'CARD', category: 'Fiesta', amount: 30, source: 'manual', created_at: '2026-10-23' })]);
  const d = only(r, 'duplicate'); eq(d.fix[0].id, 'T1'); eq(d.reason.code, 'same_day_other_source');
});
t('no coverage: two equal manual entries the same day are two real purchases (no flag)', () => {
  const r = run([], [X({ id: 'T1', date: '2026-10-22', account_id: 'CARD', category: 'Cafe / Antojos', amount: 3 }),
                     X({ id: 'T2', date: '2026-10-22', account_id: 'CARD', category: 'Cafe / Antojos', amount: 3 })]);
  eq(r.proposals, []);
});
t('a twin in another category is not a duplicate (missing in bank instead)', () => {
  const r = run([L('CUR', '2026-10-22', -9.90, { id: 'a' })],
                [X({ id: 'T1', date: '2026-10-22', account_id: 'CUR', category: 'Cafe / Antojos', amount: 9.90 }),
                 X({ id: 'T2', date: '2026-10-22', account_id: 'CUR', category: 'Transporte', amount: 9.90 })]);
  eq(kinds(r), ['missing_in_bank']);
});

// ── Missing ─────────────────────────────────────────────────────────────────
t('E7 missing in app without a rule → Expense, Otros, note = counterparty, learns the rule on accept', () => {
  const r = run([L('CUR', '2026-10-12', -18, { id: 'a', counterparty_name: 'PARKING CITY', bank_ref: 'r7' })], []);
  const p = only(r, 'missing_in_app');
  eq(p.fix, [{ op: 'insert_tx', values: { date: '2026-10-12', type: 'Expense', account_id: 'CUR', category: 'Otros', amount: 18, source: 'bank_csv', notes: 'PARKING CITY', bank_ref: 'r7' } },
             { op: 'link', line_id: 'a', tx_id: '$0', leg: 'from' },
             { op: 'learn_rule', key: 'NAME:PARKING CITY', type: 'Expense', category: 'Otros', sub_category: null }]);
  eq(p.confidence, 'low');
  eq(p.effects, [{ account_id: 'CUR', date: '2026-10-12', amount: -18 }]);
});
t('missing in app with a learned rule → category from the rule, high', () => {
  const p = only(run([L('CUR', '2026-10-12', -41.30, { id: 'a', counterparty_name: 'SUPER DEMO 77' })], []), 'missing_in_app');
  eq([p.fix[0].values.category, p.confidence], ['Super', 'high']);
});
t('a positive line is Income (rule Salario)', () => {
  const p = only(run([L('CUR', '2026-10-25', 2000, { id: 'a', counterparty_name: 'ACME PAYROLL' })], []), 'missing_in_app');
  eq([p.fix[0].values.type, p.fix[0].values.category], ['Income', 'Salario']);
});
t('rules that tie give no guess (Otros)', () => {
  const r = reconcile({ accounts: ACC, identifiers: IDS, statements: STMTS, txs: [],
    rules: [{ key: 'NAME:MARKET HALL', type: 'Expense', category: 'Super', hits: 2 }, { key: 'NAME:MARKET HALL', type: 'Expense', category: 'Comida Fuera', hits: 2 }],
    lines: [L('CUR', '2026-10-12', -10, { id: 'a', counterparty_name: 'MARKET HALL' })] });
  ALL.push(r);
  eq(only(r, 'missing_in_app').fix[0].values.category, 'Otros');
});
t('a pinned rule wins over more hits', () => {
  const r = reconcile({ accounts: ACC, identifiers: IDS, statements: STMTS, txs: [],
    rules: [{ key: 'NAME:MARKET HALL', type: 'Expense', category: 'Super', hits: 9 }, { key: 'NAME:MARKET HALL', type: 'Expense', category: 'Comida Fuera', hits: 1, pinned: true }],
    lines: [L('CUR', '2026-10-12', -10, { id: 'a', counterparty_name: 'MARKET HALL' })] });
  ALL.push(r);
  eq(only(r, 'missing_in_app').fix[0].values.category, 'Comida Fuera');
});
t('E8 missing in bank → delete (low) with "keep" as the alternative', () => {
  const p = only(run([], [X({ id: 'T1', date: '2026-10-14', account_id: 'CUR', category: 'Fiesta', amount: 35 })]), 'missing_in_bank');
  eq(p.fix, [{ op: 'delete_tx', id: 'T1', expect: { status: 'confirmed', amount: 35, date: '2026-10-14' } }]);
  eq(p.alternatives, [{ label: 'keep', fix: [] }]); eq(p.confidence, 'low');
  eq(p.effects, [{ account_id: 'CUR', date: '2026-10-14', amount: 35 }]);
});
t('E13 an entry in the last 3 days of coverage is pending, not missing', () => {
  eq(run([], [X({ id: 'T1', date: '2026-10-30', account_id: 'CUR', category: 'Otros', amount: 7 })]).proposals, []);
  eq(run([], [X({ id: 'T1', date: '2026-10-28', account_id: 'CUR', category: 'Otros', amount: 7 })]).proposals.length, 1);
});
t('half a transfer: CUR side matched, SAV1 side missing → flagged without a recommended delete', () => {
  const r = run([L('CUR', '2026-10-05', -60, { id: 'a', counterparty_ident: CP('TEST02') })],
                [X({ id: 'T1', type: 'Transfer', date: '2026-10-05', account_id: 'CUR', to_account_id: 'SAV1', amount: 60 })]);
  eq(links(r), ['a~T1:from']);
  const p = only(r, 'missing_in_bank'); eq(p.reason, { code: 'transfer_half', leg: 'to' }); eq(p.fix, []);
});

// ── Scope, re-runs and bookkeeping ──────────────────────────────────────────
t('lines and entries before the opening anchor are not reconciled', () => {
  const r = run([L('CUR', '2026-09-28', -5, { id: 'a' })], [X({ id: 'T1', date: '2026-09-20', account_id: 'CUR', category: 'Otros', amount: 9 })],
                { statements: [{ account_id: 'CUR', period_from: '2026-09-01', period_to: '2026-10-31', opening_balance: 100 }],
                  anchors: [{ account_id: 'CUR', as_of: '2026-09-30', kind: 'opening' }] });
  eq(r.proposals, []);
});
t('already linked and ignored lines are skipped (a re-run after accepting proposes nothing new)', () => {
  const r = run([L('CUR', '2026-10-03', -4.5, { id: 'a', tx_id: 'T1', tx_leg: 'from' }), L('CUR', '2026-10-04', -99, { id: 'b', ignored: true })],
                [X({ id: 'T1', date: '2026-10-02', account_id: 'CUR', category: 'Cafe / Antojos', amount: 4.5 })]);
  eq(r.links, []); eq(r.proposals, []);
});
t('a line with no account → unknown_account', () => {
  eq(kinds(run([L(null, '2026-10-03', -4.5, { id: 'a' })], [])), ['unknown_account']);
});
t('statement with an opening balance and no anchor → opening_anchor proposal (day before the period)', () => {
  const r = run([], [], { statements: [{ account_id: 'SAV1', period_from: '2026-10-01', period_to: '2026-10-31', opening_balance: 1234.5 }] });
  eq(only(r, 'opening_anchor').fix, [{ op: 'add_anchor', account_id: 'SAV1', as_of: '2026-09-30', balance: 1234.5, kind: 'opening' }]);
});
t('a broken balance chain removes the coverage (no missing-in-bank on an incomplete statement)', () => {
  const r = run([], [X({ id: 'T1', date: '2026-10-14', account_id: 'CUR', category: 'Fiesta', amount: 35 })],
                { statements: [{ ...OCT('CUR'), chain_ok: false }] });
  eq(r.proposals, []);
});
t('deterministic: the same input gives the same output, input order does not matter', () => {
  const lines = [L('CUR', '2026-10-09', -4.5, { id: 'a' }), L('CUR', '2026-10-10', -4.5, { id: 'b' }), L('CUR', '2026-10-12', -18, { id: 'c', counterparty_name: 'PARKING CITY' })];
  const txs = [X({ id: 'T1', date: '2026-10-09', account_id: 'CUR', category: 'Otros', amount: 4.5 }), X({ id: 'T2', date: '2026-10-10', account_id: 'CUR', category: 'Otros', amount: 4.5 }),
               X({ id: 'T3', date: '2026-10-14', account_id: 'CUR', category: 'Fiesta', amount: 35 })];
  eq(run(lines, txs), run([...lines].reverse(), [...txs].reverse()));
});

// ── Balance check ───────────────────────────────────────────────────────────
// October on CUR, opening 1,000.00 at 09-30. Bank: −4.50, −62.40, −18.00, −20.00 (10-31) → 895.10.
// App: −4.50 (matched), −62.04 (mismatch), −35.00 (missing in bank), −7.00 (10-30, pending), −20.00 dated 11-01 (timing).
function octoberCase() {
  const lines = [L('CUR', '2026-10-03', -4.5, { id: 'b1', line_no: 1, balance_after: 995.5, counterparty_name: 'COFFEE CORNER' }),
                 L('CUR', '2026-10-15', -62.4, { id: 'b2', line_no: 2, balance_after: 933.1, counterparty_name: 'SUPER DEMO' }),
                 L('CUR', '2026-10-12', -18, { id: 'b3', line_no: 3, balance_after: 915.1, counterparty_name: 'PARKING CITY' }),
                 L('CUR', '2026-10-31', -20, { id: 'b4', line_no: 4, balance_after: 895.1, counterparty_name: 'BAR NIGHT' })];
  const txs = [X({ id: 'T1', date: '2026-10-02', account_id: 'CUR', category: 'Cafe / Antojos', amount: 4.5 }),
               X({ id: 'T2', date: '2026-10-15', account_id: 'CUR', category: 'Super', amount: 62.04 }),
               X({ id: 'T3', date: '2026-10-14', account_id: 'CUR', category: 'Fiesta', amount: 35 }),
               X({ id: 'T4', date: '2026-10-30', account_id: 'CUR', category: 'Otros', amount: 7 }),
               X({ id: 'T5', date: '2026-11-01', account_id: 'CUR', category: 'Fiesta', notes: 'bar night', amount: 20 })];
  const stmts = [{ account_id: 'CUR', period_from: '2026-10-01', period_to: '2026-10-31' }];
  const r = run(lines, txs, { statements: stmts, anchors: [{ account_id: 'CUR', as_of: '2026-09-30', kind: 'opening' }] });
  // the caller writes the links: reflect them on the lines
  const linked = lines.map(l => { const k = r.links.find(x => x.line_id === l.id); return k ? { ...l, tx_id: k.tx_id, tx_leg: k.leg } : l; });
  return { r, lines: linked, txs };
}
t('balance: October is fully explained by open flags, timing and pending', () => {
  const { r, lines, txs } = octoberCase();
  eq(kinds(r), ['mismatch(amount)', 'missing_in_app', 'missing_in_bank']);
  eq(links(r), ['b1~T1:from', 'b4~T5:from']);
  const b = reconBalance({ account_id: 'CUR', monthEnd: '2026-10-31', anchor: { as_of: '2026-09-30', balance: 1000 }, accounts: ACC, txs, lines, proposals: r.proposals });
  // app = 1000 − 4.50 − 62.04 − 35 − 7 = 891.46; difference = 895.10 − 891.46 = 3.64
  eq(b, { account_id: 'CUR', month: '2026-10-01', bank_balance: 895.1, app_balance: 891.46, flags_sum: 16.64, timing_sum: -20,
          pending_sum: 7, ignored_sum: 0, unexplained: 0, status: 'explained' });
});
t('balance: a bank line nobody explains shows up as unexplained', () => {
  const { r, lines, txs } = octoberCase();
  const b = reconBalance({ account_id: 'CUR', monthEnd: '2026-10-31', anchor: { as_of: '2026-09-30', balance: 1000 }, accounts: ACC, txs, lines,
                           proposals: r.proposals.filter(p => p.kind !== 'missing_in_app') });
  eq([b.status, b.unexplained], ['unexplained', -18]);
});
t('balance: once everything is accepted the difference is 0 (ok); without an anchor: no_anchor; no lines: no_bank', () => {
  const lines = [L('CUR', '2026-10-03', -4.5, { id: 'c1', balance_after: 95.5, tx_id: 'T1', tx_leg: 'from' })];
  const txs = [X({ id: 'T1', date: '2026-10-03', account_id: 'CUR', category: 'Otros', amount: 4.5 })];
  eq(reconBalance({ account_id: 'CUR', monthEnd: '2026-10-31', anchor: { as_of: '2026-09-30', balance: 100 }, accounts: ACC, txs, lines }).status, 'ok');
  eq(reconBalance({ account_id: 'CUR', monthEnd: '2026-10-31', anchor: null, accounts: ACC, txs, lines }).status, 'no_anchor');
  eq(reconBalance({ account_id: 'CUR', monthEnd: '2026-10-31', anchor: { as_of: '2026-09-30', balance: 100 }, accounts: ACC, txs, lines: [] }).status, 'no_bank');
});
t('balance: an ignored line is reported on its own, and an owner-typed bank balance can replace the statement', () => {
  const lines = [L('CUR', '2026-10-03', -4.5, { id: 'i1', balance_after: 95.5, ignored: true })];
  const b = reconBalance({ account_id: 'CUR', monthEnd: '2026-10-31', anchor: { as_of: '2026-09-30', balance: 100 }, accounts: ACC, txs: [], lines });
  eq([b.ignored_sum, b.unexplained, b.status], [-4.5, 0, 'explained']);
  eq(reconBalance({ account_id: 'CUR', monthEnd: '2026-10-31', anchor: { as_of: '2026-09-30', balance: 100 }, bankBalance: 100, accounts: ACC, txs: [], lines: [] }).status, 'ok');
});
const DST = [{ period_from: '2026-10-01', period_to: '2026-10-31' }];
const dRun = (o = {}) => reconBalance({ account_id: 'CUR', monthEnd: '2026-10-31', anchor: { as_of: '2026-09-30', balance: 100 }, accounts: ACC, statements: DST, ...o });
const nb = (id, d, a, o = {}) => L('CUR', d, a, { id, ...o });
t('derived balance: file without balances, covered month, everything entered → ok and flagged derived', () => {
  const lines = [nb('n1', '2026-10-03', -4.5, { tx_id: 'T1', tx_leg: 'from' }), nb('n2', '2026-10-09', -10, { tx_id: 'T2', tx_leg: 'from' })];
  const txs = [X({ id: 'T1', date: '2026-10-03', account_id: 'CUR', category: 'Otros', amount: 4.5 }), X({ id: 'T2', date: '2026-10-09', account_id: 'CUR', category: 'Otros', amount: 10 })];
  const b = dRun({ txs, lines });
  eq([b.bank_balance, b.app_balance, b.status, b.bank_derived], [85.5, 85.5, 'ok', true]);
});
t('derived balance: a file line with no app entry is unexplained', () => {
  const b = dRun({ txs: [], lines: [nb('n1', '2026-10-03', -4.5)] });
  eq([b.bank_balance, b.status, b.unexplained, b.bank_derived], [95.5, 'unexplained', -4.5, true]);
});
t('derived balance: statements ending on day 29 with monthEnd = 29 → built balance, derived', () => {
  const b = dRun({ monthEnd: '2026-10-29', txs: [], lines: [nb('n1', '2026-10-03', -4.5)], statements: [{ period_from: '2026-10-01', period_to: '2026-10-29' }] });
  eq([b.bank_balance, b.status, b.bank_derived], [95.5, 'unexplained', true]);
});
t('derived balance: statements that stop before month end → no_bank', () => {
  const b = dRun({ txs: [], lines: [nb('n1', '2026-10-03', -4.5)], statements: [{ period_from: '2026-10-01', period_to: '2026-10-20' }] });
  eq([b.status, b.bank_balance, b.bank_derived], ['no_bank', null, undefined]);
  eq(dRun({ txs: [], lines: [], statements: [] }).status, 'no_bank');
});
t('derived balance: lines with balance_after keep using them; a typed balance wins', () => {
  const lines = [nb('n1', '2026-10-03', -4.5, { balance_after: 95.5 })];
  const a = dRun({ txs: [], lines });
  eq([a.bank_balance, a.bank_derived], [95.5, undefined]);
  const t2 = dRun({ txs: [], lines: [nb('n1', '2026-10-03', -4.5)], bankBalance: 50 });
  eq([t2.bank_balance, t2.bank_derived], [50, undefined]);
});
t('derived balance: an ignored line counts in the bank balance and is explained by the ignored term', () => {
  const b = dRun({ txs: [], lines: [nb('n1', '2026-10-03', -4.5, { ignored: true })] });
  eq([b.bank_balance, b.ignored_sum, b.unexplained, b.status, b.bank_derived], [95.5, -4.5, 0, 'explained', true]);
});
t('balance: the month-end bank balance is the end of the last day\'s chain, whichever way the file runs', () => {
  // three equal debits on the last day; anchor 100 → 90 → 80 → 70. Newest-first file: the latest line has the lowest line_no.
  const mk = nos => [-10, -10, -10].map((a, i) => L('CUR', '2026-10-29', a, { id: 'd' + i, balance_after: 90 - 10 * i, line_no: nos[i] }));
  const txs = [0, 1, 2].map(i => X({ id: 'D' + i, date: '2026-10-29', account_id: 'CUR', category: 'Otros', amount: 10 }));
  const run = lines => reconBalance({ account_id: 'CUR', monthEnd: '2026-10-31', anchor: { as_of: '2026-09-30', balance: 100 }, accounts: ACC, txs, lines });
  const newestFirst = run(mk([3, 2, 1])), oldestFirst = run(mk([1, 2, 3]));
  eq(newestFirst.app_balance, 70);
  eq([newestFirst.bank_balance, oldestFirst.bank_balance], [70, 70]);
});

// ── Split legs (one bank line = several entries, e.g. mortgage principal + interest) ──
const MP = o => X({ account_id: 'CUR', date: '2026-10-02', ...o });
t('split: interest leg whose bank_ref is the linked line\'s + #int is explained, not "in the app, not in the bank"', () => {
  const lines = [L('CUR', '2026-10-02', -1000, { id: 'm1', bank_ref: 'mref1', tx_id: 'P1', tx_leg: 'from' })];
  const txs = [MP({ id: 'P1', category: 'Mortgage Principal', amount: 700, bank_ref: 'mref1' }),
               MP({ id: 'I1', category: 'Mortgage Interest', amount: 300, bank_ref: 'mref1#int' })];
  eq(kinds(run(lines, txs)), []);
});
t('split: #int leg is explained by its ref even when the amounts do not add up (the ref is the link)', () => {
  const lines = [L('CUR', '2026-10-02', -1000, { id: 'm1', bank_ref: 'mref1', tx_id: 'P1', tx_leg: 'from' })];
  const txs = [MP({ id: 'P1', category: 'Mortgage Principal', amount: 700, bank_ref: 'mref1' }),
               MP({ id: 'I1', category: 'Mortgage Interest', amount: 299, date: '2026-10-03', bank_ref: 'mref1#int' })];
  eq(kinds(run(lines, txs)), []);
});
t('split: older entries without bank_ref: same account + date and principal + interest = the line', () => {
  const lines = [L('CUR', '2026-10-02', -1000, { id: 'm1', bank_ref: 'mref1', tx_id: 'P1', tx_leg: 'from' })];
  const txs = [MP({ id: 'P1', category: 'Mortgage Principal', amount: 700, source: '1money' }),
               MP({ id: 'I1', category: 'Mortgage Interest', amount: 300, source: '1money' })];
  eq(kinds(run(lines, txs)), []);
});
t('split: no bank_ref and the sum does not match (or another day / account) → still flagged', () => {
  const lines = [L('CUR', '2026-10-02', -1000, { id: 'm1', bank_ref: 'mref1', tx_id: 'P1', tx_leg: 'from' })];
  const P = MP({ id: 'P1', category: 'Mortgage Principal', amount: 700 });
  eq(only(run(lines, [P, MP({ id: 'I1', category: 'Mortgage Interest', amount: 299 })]), 'missing_in_bank').tx_ids, ['I1']);
  eq(only(run(lines, [P, MP({ id: 'I1', category: 'Mortgage Interest', amount: 300, date: '2026-10-03' })]), 'missing_in_bank').tx_ids, ['I1']);
  eq(only(run(lines, [P, MP({ id: 'I1', category: 'Mortgage Interest', amount: 300, account_id: 'SAV1' })]), 'missing_in_bank').tx_ids, ['I1']);
  eq(only(run(lines, [P, MP({ id: 'I1', category: 'Mortgage Interest', amount: 299, bank_ref: 'other#int' })]), 'missing_in_bank').tx_ids, ['I1']);
});
t('split: a fully explained line does not absorb an unrelated same-day entry', () => {
  const lines = [L('CUR', '2026-10-02', -1000, { id: 'm1', bank_ref: 'mref1', tx_id: 'P1', tx_leg: 'from' })];
  const txs = [MP({ id: 'P1', category: 'Mortgage Principal', amount: 1000 }), MP({ id: 'Z1', category: 'Super', amount: 300 })];
  eq(only(run(lines, txs), 'missing_in_bank').tx_ids, ['Z1']);
});

// ── Balance check with split legs (ABN shape: one bank line = principal + interest, linked to the principal only) ──
const sb = (txs, lines) => reconBalance({ account_id: 'CUR', monthEnd: '2026-10-31', anchor: { as_of: '2026-09-30', balance: 5000 }, accounts: ACC, txs, lines });
const abnLine = () => [L('CUR', '2026-10-02', -1000, { id: 'm1', bank_ref: 'mref1', tx_id: 'P1', tx_leg: 'from', balance_after: 4000 })];
t('balance: split interest leg with bank_ref "<line>#int" is not pending; unexplained 0', () => {
  const b = sb([MP({ id: 'P1', category: 'Mortgage Principal', amount: 700, bank_ref: 'mref1' }),
                MP({ id: 'I1', category: 'Mortgage Interest', amount: 300, bank_ref: 'mref1#int' })], abnLine());
  eq([b.status, b.pending_sum, b.unexplained, b.timing_sum, b.flags_sum], ['ok', 0, 0, 0, 0]);
});
t('balance: split interest leg with no ref, same date, principal + interest = line → pending 0, unexplained 0', () => {
  const b = sb([MP({ id: 'P1', category: 'Mortgage Principal', amount: 700 }), MP({ id: 'I1', category: 'Mortgage Interest', amount: 300 })], abnLine());
  eq([b.status, b.pending_sum, b.unexplained], ['ok', 0, 0]);
});
t('balance: an unrelated unlinked entry still counts as pending', () => {
  const txs = [MP({ id: 'P1', category: 'Mortgage Principal', amount: 1000 }), MP({ id: 'Z1', category: 'Super', amount: 300 })];
  const b = sb(txs, abnLine());
  eq([b.pending_sum, b.status], [300, 'explained']);
  // also when the sum does not match the line (no ref): not a split leg
  const c = sb([MP({ id: 'P1', category: 'Mortgage Principal', amount: 700 }), MP({ id: 'I1', category: 'Mortgage Interest', amount: 299 })], abnLine());
  eq(c.pending_sum, 299);
});

// ── Contract over every result above ────────────────────────────────────────
t('contract: no fix ever writes from_account / month_year / currency or a non-confirmed status', () => {
  const ops = ALL.flatMap(r => r.proposals.flatMap(p => [...p.fix, ...p.alternatives.flatMap(a => a.fix)]));
  assert(ops.length > 50, 'enough operations checked: ' + ops.length);
  for (const o of ops) {
    const fields = Object.keys({ ...(o.values || {}), ...(o.set || {}) });
    ['from_account', 'month_year', 'currency', 'currency2', 'id', 'created_at'].forEach(f => assert(!fields.includes(f), `${o.op} sets ${f}`));
    if (o.set && 'status' in o.set) assert.strictEqual(o.set.status, 'confirmed');
    if (o.values) assert(!('status' in o.values));
    assert(['insert_tx', 'patch_tx', 'delete_tx', 'link', 'learn_rule', 'add_anchor'].includes(o.op), 'op ' + o.op);
  }
});
t('contract: dedupe keys are unique within a run, every proposal names the matcher version and a month', () => {
  for (const r of ALL) {
    const keys = r.proposals.map(p => p.dedupe_key);
    eq(new Set(keys).size, keys.length);
    r.proposals.forEach(p => { eq(p.matcher_version, RECON_VERSION); assert(/^\d{4}-\d{2}-01$/.test(p.month)); });
    const lineIds = r.links.map(k => k.line_id).concat(r.proposals.flatMap(p => p.line_ids));
    eq(new Set(lineIds).size, lineIds.length);   // a line is in at most one link or proposal
  }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
