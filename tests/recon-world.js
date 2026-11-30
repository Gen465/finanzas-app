// Synthetic E1–E15 world for the UI tests (docs/p2-matcher.md §10), seeded into tests/fake-rest.js' database.
// Accounts: CUR debit EUR · SAV1 savings EUR · SAV2 savings EUR · CARD credit card EUR · MXS savings MXN (invented identifiers
// TEST01…TEST05 and the settlement text CARD SETTLEMENT). Coverage: CUR and SAV1 for October 2026. Nothing here is real data.
// Two entries differ from the doc table so that no case disturbs another: E12's expected entry is a different subscription,
// and the extra cases at the bottom (proposed entry, second card payment, one-sided pesos transfer, a line without an account)
// give every proposal kind a card.
const crypto = require('crypto');
const { syncTx } = require('./fake-rest');

const CP = suffix => 'XX00TESTBANK00' + suffix;
const WORLD_KINDS = ['confirm_proposed', 'card_settlement', 'duplicate', 'missing_in_app', 'missing_in_bank', 'mismatch', 'opening_anchor',
  'recurring_match', 'transfer_pair'];

function seedReconWorld(db) {
  const acct = (id, type, currency, sort) => ({ id, name: 'World ' + id, type, currency, sort, balance: 0, institution: 'Test Bank', short_name: id,
    archived: false, last_updated: '2026-10-01', created_at: '2026-01-01T00:00:00Z' });
  db.accounts.push(acct('CUR', 'debit', 'EUR', 21), acct('SAV1', 'savings', 'EUR', 22), acct('SAV2', 'savings', 'EUR', 23),
    acct('CARD', 'credit_card', 'EUR', 24), acct('MXS', 'savings', 'MXN', 25));
  const ident = (account_id, kind, value) => db.account_identifiers.push({ id: 'wi-' + db.account_identifiers.length, account_id, kind, value, created_at: '2026-01-01T00:00:00Z' });
  ident('CUR', 'iban_suffix', 'TEST01'); ident('SAV1', 'iban_suffix', 'TEST02'); ident('SAV2', 'iban_suffix', 'TEST03');
  ident('MXS', 'iban_suffix', 'TEST05'); ident('CARD', 'settlement_text', 'CARD SETTLEMENT');
  // learned rules: replace the base fixture's so that the world is self-contained
  const rule = (key, category, hits) => ({ id: 'wr-' + key, key, account_id: null, type: 'Expense', category, sub_category: null, to_account_id: null, hits, pinned: false,
    last_seen: '2026-10-01', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' });
  db.recon_rules = [rule('NAME:COFFEE CORNER', 'Cafe / Antojos', 3), rule('NAME:SUPER DEMO', 'Super', 5), rule('NAME:STREAMFLIX', 'Suscripciones', 2)];
  // files and statements (coverage)
  const file = (id, kind, sha) => ({ id, storage_path: `2026/${id}.csv`, original_name: id + '.csv', mime: 'text/csv', size_bytes: 100, sha256: sha.repeat(64), kind,
    status: 'parsed', parser: kind, parser_version: 'c1', error: null, line_count: 0, uploaded_at: '2026-11-01T10:00:00Z', processed_at: null });
  db.inbox_files.push(file('f-cur', 'bank_csv_current', 'a'), file('f-sav', 'bank_csv_savings', 'b'));
  const stmt = (id, file_id, account_id, opening) => ({ id, file_id, account_id, period_from: '2026-10-01', period_to: '2026-10-31', opening_balance: opening, closing_balance: opening,
    line_count: 0, chain_ok: true, chain_breaks: 0, created_at: '2026-11-01T10:00:00Z' });
  db.bank_statements.push(stmt('st-cur', 'f-cur', 'CUR', 1000), stmt('st-sav1', 'f-sav', 'SAV1', 500));
  // bank lines
  let n = 0;
  const L = (id, account_id, date, amount, o = {}) => { n++; db.bank_lines.push({ id, file_id: account_id === 'CUR' || account_id == null ? 'f-cur' : 'f-sav',
    statement_id: account_id === 'CUR' ? 'st-cur' : account_id === 'SAV1' ? 'st-sav1' : null, line_no: n, account_id, date, value_date: null, amount,
    currency: account_id === 'MXS' ? 'MXN' : 'EUR', balance_after: null, counterparty_name: null, counterparty_ident: null, description: null, code: null,
    tx_kind: null, notifications: null, tag: null, bank_ref: 'b1:' + crypto.createHash('sha256').update(id).digest('hex'), tx_id: null, tx_leg: null,
    link_kind: null, ignored: false, created_at: '2026-11-01T10:00:00Z', ...o }); };
  L('l-e1', 'CUR', '2026-10-03', -4.5, { counterparty_name: 'COFFEE CORNER 0042' });
  L('l-e2a', 'CUR', '2026-10-09', -4.5, { counterparty_name: 'COFFEE CORNER' });
  L('l-e2b', 'CUR', '2026-10-10', -4.5, { counterparty_name: 'COFFEE CORNER' });
  L('l-e3', 'CUR', '2026-10-04', -13.49, { counterparty_name: 'STREAMFLIX' });
  L('l-e4', 'CUR', '2026-10-15', -62.4, { counterparty_name: 'SUPER DEMO 123' });
  L('l-e5a', 'CUR', '2026-10-20', -250, { counterparty_name: 'Savings top-up', counterparty_ident: CP('TEST02') });
  L('l-e5b', 'SAV1', '2026-10-20', 250, { counterparty_name: 'From current', counterparty_ident: CP('TEST01') });
  L('l-e6', 'CUR', '2026-10-28', -431.17, { counterparty_name: 'CARD SETTLEMENT 09' });
  L('l-e7', 'CUR', '2026-10-12', -18, { counterparty_name: 'PARKING CITY' });
  L('l-e9', 'CUR', '2026-10-22', -9.9, { counterparty_name: 'COFFEE CORNER' });
  L('l-e10', 'CUR', '2026-10-30', -20, { counterparty_name: 'NIGHT BAR' });
  L('l-e11', 'CUR', '2026-10-08', -100, { counterparty_name: 'To pesos account', counterparty_ident: CP('TEST05') });
  L('l-e14', 'CUR', '2026-10-05', -15, { counterparty_name: 'GYM VIDA' });
  L('l-e15', 'CUR', '2026-10-01', -75, { counterparty_name: 'SUPER DEMO' });
  L('l-cp', 'CUR', '2026-10-17', -12, { counterparty_name: 'BOOKSHOP' });                       // matches a proposed (receipt) entry
  L('l-cs', 'CUR', '2026-10-11', -52.3, { counterparty_name: 'CARD SETTLEMENT 08' });          // a second card payment, nothing in the app
  L('l-na', 'MXS', '2026-10-19', 500, { counterparty_name: 'From current', counterparty_ident: CP('TEST01') });   // pesos in, euros out unknown
  L('l-un', null, '2026-10-16', -3.2, { counterparty_name: 'NO ACCOUNT YET' });                 // left out of the matcher
  // the owner's entries
  const T = (id, date, type, account_id, amount, category, o = {}) => db.transactions.push(syncTx(db, { id, date, type, account_id, amount, category, sub_category: null,
    notes: null, tags: null, to_account_id: null, amount2: null, source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null,
    created_at: '2026-10-01T00:00:00Z', ...o }));
  db.recurring_rules.push(...['R1', 'R2'].map((id, i) => ({ id, type: 'Expense', account_id: 'CUR', to_account_id: null, category: 'Suscripciones', sub_category: null,
    amount: [12.99, 2.99][i], notes: null, freq: 'monthly', interval_n: 1, day_of_month: 6, start_date: '2026-01-06', end_date: null, active: false,
    generated_until: '2026-12-31', created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' })));
  T('t-e1', '2026-10-02', 'Expense', 'CUR', 4.5, 'Cafe / Antojos');
  T('t-e2a', '2026-10-09', 'Expense', 'CUR', 4.5, 'Cafe / Antojos');
  T('t-e2b', '2026-10-10', 'Expense', 'CUR', 4.5, 'Cafe / Antojos');
  T('t-e3', '2026-10-06', 'Expense', 'CUR', 12.99, 'Suscripciones', { status: 'expected', source: 'recurring', recurring_id: 'R1', recurring_due: '2026-10-06' });
  T('t-e4', '2026-10-15', 'Expense', 'CUR', 62.04, 'Super');
  T('t-e6', '2026-10-27', 'Transfer', 'CUR', 400, null, { to_account_id: 'CARD' });
  T('t-e8', '2026-10-14', 'Expense', 'CUR', 35, 'Fiesta');
  T('t-e9a', '2026-10-22', 'Expense', 'CUR', 9.9, 'Cafe / Antojos', { created_at: '2026-10-22T09:00:00Z' });
  T('t-e9b', '2026-10-22', 'Expense', 'CUR', 9.9, 'Cafe / Antojos', { source: '1money', created_at: '2026-10-23T09:00:00Z' });
  T('t-e10', '2026-10-31', 'Expense', 'CUR', 20, 'Fiesta');
  T('t-e11', '2026-10-08', 'Transfer', 'CUR', 100, null, { to_account_id: 'MXS' });
  T('t-e12', '2026-10-06', 'Expense', 'CUR', 2.99, 'Suscripciones', { status: 'expected', source: 'recurring', recurring_id: 'R2', recurring_due: '2026-10-06' });
  T('t-e13', '2026-10-30', 'Expense', 'CUR', 7, 'Otros');
  T('t-e14', '2026-10-05', 'Expense', 'SAV1', 15, 'Gym', { notes: 'gym vida' });
  T('t-e15', '2026-10-09', 'Expense', 'CUR', 75, 'Super');
  T('t-cp', '2026-10-17', 'Expense', 'CUR', 12, 'Hobbies', { status: 'proposed', source: 'receipt', notes: 'bookshop' });
}
module.exports = { seedReconWorld, WORLD_KINDS };
