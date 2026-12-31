// In-memory stand-in for the Supabase REST API (PostgREST subset the app uses)
// with SYNTHETIC data only. Mirrors the tx_sync trigger closely enough for UI tests.
const crypto = require('crypto');
const MON = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
const pad = n => String(n).padStart(2, '0');
const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const mkOf = date => { const [y, m] = date.split('-'); return `${MON[+m - 1]}-${y.slice(2)}`; };

function fixtures(now = new Date()) {
  const day = (mOff, d) => iso(new Date(now.getFullYear(), now.getMonth() + mOff, Math.min(d, 28)));
  const A = (id, name, type, currency, sort, balance, extra = {}) => ({ id, name, type, currency, sort, balance,
    institution: extra.institution ?? 'Test Bank', short_name: extra.short_name ?? null, archived: !!extra.archived,
    last_updated: extra.last_updated ?? day(0, 1), created_at: '2026-01-01T00:00:00Z', in_net_worth: extra.in_net_worth ?? true });
  const accounts = [
    A('a-deb1', 'Everyday Debit', 'debit', 'EUR', 1, 1520.40, { short_name: 'Debit', institution: 'Bank A' }),
    A('a-deb2', 'Second Debit', 'debit', 'EUR', 2, 310, { institution: 'Bank B' }),
    A('a-card', 'Card One', 'credit_card', 'EUR', 3, -250.75, { short_name: 'Card', institution: 'Bank A' }),
    A('a-pot', 'Pot Holiday', 'savings', 'EUR', 4, 1200, { short_name: 'Holiday' }),
    A('a-brk', 'Broker', 'investment', 'EUR', 5, 5000, { institution: 'Broker Co' }),
    A('a-mxn', 'Peso Cuenta', 'savings', 'MXN', 6, 15000, { short_name: 'Pesos', institution: 'Banco X' }),
    A('a-mxc', 'Peso Card', 'credit_card', 'MXN', 7, -1000, { institution: 'Banco X' }),
    A('a-house', 'House', 'property', 'EUR', 8, 300000, { institution: null }),
    A('a-mtg', 'Mortgage Principal', 'mortgage', 'EUR', 9, -200000, { institution: 'Lender Z' }),
    A('a-old', 'Old Account', 'debit', 'EUR', 10, 0, { archived: true }),
    A('a-mgd', 'Managed Fund', 'investment', 'EUR', 11, 7777, { institution: 'Fund Co', short_name: 'Managed', in_net_worth: false }),   // managed for someone else: in no total
  ];
  const cats = [['Super','Mercado'],['Super','Tienda'],['Comida Fuera',null],['Cafe / Antojos',null],['Otros',null],
    ['Transporte','Gasolina'],['Transporte','Bus'],['Fiesta',null],['Salario',null],['House Expenses',null],['Mortgage Interest',null]]
    .map(([category, sub_category], i) => ({ id: 'c' + i, category, sub_category }));
  const tx = [];
  const T = (mOff, d, type, account_id, amount, category, extra = {}) =>
    tx.push({ id: crypto.randomUUID(), date: day(mOff, d), type, account_id, amount, category, sub_category: null,
      notes: null, tags: null, to_account_id: null, amount2: null, source: '1money', status: 'confirmed', bank_ref: null,
      recurring_id: null, recurring_due: null, owner_edited_at: null, created_at: '2026-01-01T00:00:00Z', ...extra });
  for (const m of [0, -1, -2]) {
    T(m, 3, 'Expense', 'a-deb1', 45.2, 'Super', { sub_category: 'Mercado' });
    T(m, 5, 'Expense', 'a-card', 30, 'Comida Fuera');
    T(m, 6, 'Expense', 'a-deb1', 12.5, 'Otros', { notes: 'synthetic note' });
    T(m, 1, 'Income', 'a-deb1', 2500, 'Salario');
    T(m, 2, 'Expense', 'a-deb1', 600, 'Mortgage Principal');
    T(m, 2, 'Expense', 'a-deb1', 400, 'Mortgage Interest');
    T(m, 7, 'Transfer', 'a-deb1', 200, null, { to_account_id: 'a-pot' });
    T(m, 8, 'Expense', 'a-mxn', 350, 'Super');
  }
  T(0, 9, 'Transfer', 'a-deb1', 100, null, { to_account_id: 'a-mxn', amount2: 2000 });
  const yr = now.getFullYear();
  const budget = ['Super','Comida Fuera','Otros','Transporte'].map((c, i) => ({ id: 'b' + i, year: yr, category: c, monthly_budget: [300, 150, 80, 60][i], period: 'month' }));
  budget.push({ id: 'b-yr', year: yr, category: 'Hobbies', monthly_budget: 600, period: 'year' });   // a yearly line: 600 for the whole year
  const db = {
    accounts, categories: cats, transactions: [],
    budget_targets: budget,
    budget_history: budget.slice(0, 4).map((b, i) => ({ id: i + 1, year: yr, category: b.category, monthly_budget: b.monthly_budget, effective_from: `${yr}-01-01` })),
    app_settings: [
      { key: 'account_config', value: JSON.stringify({ investment: { account: 'Broker', label: 'Broker' },
          savings: { account: 'Pot Holiday', label: 'Holiday pot', rate: 0.02 }, liquid_pool: ['Everyday Debit', 'Second Debit', 'Pot Holiday'] }) },
      { key: 'rw_income', value: '2500' }, { key: 'rw_incomeUntil', value: `${yr + 1}-06` }, { key: 'rw_target', value: '1000' }, { key: 'rw_pace', value: '1800' },
      { key: 'invest_cost_basis', value: '4000' }, { key: 'invest_return_pct', value: '10' },
    ],
    mortgage_events: [
      { id: 1, type: 'house_value', value: 300000, effective_from: `${yr - 2}-01-01`, payment: null, notes: null },
      { id: 2, type: 'rate', value: 3.5, effective_from: `${yr - 2}-01-01`, payment: 1000, notes: null },
    ],
    mortgage_payments: [],
    account_history: [],
    inv_securities: [], inv_trades: [], inv_cash: [], inv_prices: [],
    recurring_rules: [],
    account_identifiers: [], balance_anchors: [], balance_checks: [], inbox_files: [], bank_statements: [], bank_lines: [], recon_proposals: [],
    recon_rules: [
      { id: 'r-sup', key: 'NAME:SUPER DEMO', account_id: null, type: 'Expense', category: 'Super', sub_category: 'Mercado', to_account_id: null,
        hits: 5, pinned: false, last_seen: day(0, 3), created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
      { id: 'r-xfr', key: 'NAME:CARD SETTLEMENT', account_id: 'a-deb1', type: 'Transfer', category: null, sub_category: null, to_account_id: 'a-card',
        hits: 2, pinned: false, last_seen: day(-1, 5), created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z' },
    ],
    import_log: [{ id: 'l1', filename: 'synthetic.csv', imported_at: `${yr}-01-02T10:00:00Z`, row_count: 10 }],
  };
  tx.forEach(r => db.transactions.push(syncTx(db, r)));
  return db;
}

function syncTx(db, r, old) {
  // like the live trigger (private.tx_sync): the 1Money import sends account names, the ids are looked up from them
  const idOf = name => (db.accounts.find(a => a.name === name) || {}).id;
  if (r.account_id == null && r.from_account) r.account_id = idOf(r.from_account);
  if (r.type === 'Transfer' && r.to_account_id == null && r.category) r.to_account_id = idOf(r.category);
  const src = db.accounts.find(a => a.id === r.account_id);
  if (!src) throw Object.assign(new Error('Unknown account'), { status: 409 });
  r.from_account = src.name; r.currency = src.currency; r.month_year = mkOf(r.date);
  if (r.type === 'Transfer') {
    const dst = db.accounts.find(a => a.id === r.to_account_id);
    if (!dst) throw Object.assign(new Error('Unknown transfer destination'), { status: 409 });
    if (dst.id === src.id) throw Object.assign(new Error('transfer_distinct'), { status: 400 });
    r.category = dst.name;
    if (dst.currency === src.currency) { r.amount2 = null; r.currency2 = null; } else r.currency2 = dst.currency;
  } else {
    r.to_account_id = null;
    if (!r.category) throw Object.assign(new Error('category required'), { status: 400 });
  }
  if (!(+r.amount > 0)) throw Object.assign(new Error('amount must be > 0'), { status: 400 });
  return r;
}

// recurring_rules: same CHECK constraints as the migration, plus a column whitelist
// (PostgREST answers 400 PGRST204 for a column that does not exist).
const RULE_COLS = new Set(['id','type','account_id','to_account_id','category','sub_category','amount','notes','freq','interval_n',
  'day_of_month','start_date','end_date','active','generated_until','created_at','updated_at']);
function checkRule(db, r) {
  const bad = m => Object.assign(new Error(m), { status: 400 });
  if (!['Expense','Income','Transfer'].includes(r.type)) throw bad('rule type');
  if (!db.accounts.some(a => a.id === r.account_id)) throw Object.assign(new Error('rule account FK'), { status: 409 });
  if (r.to_account_id && !db.accounts.some(a => a.id === r.to_account_id)) throw Object.assign(new Error('rule to_account FK'), { status: 409 });
  if ((r.type === 'Transfer') !== (r.to_account_id != null)) throw bad('recurring_transfer_dest');
  if (r.to_account_id != null && r.to_account_id === r.account_id) throw bad('recurring_transfer_distinct');
  if (r.type !== 'Transfer' && r.category == null) throw bad('recurring_category_required');
  if (!(+r.amount > 0)) throw bad('amount > 0');
  if (!['weekly','monthly','yearly'].includes(r.freq)) throw bad('freq');
  if (!(r.interval_n >= 1 && r.interval_n <= 24)) throw bad('interval_n between 1 and 24');
  if (r.day_of_month != null && !(r.day_of_month >= 1 && r.day_of_month <= 31)) throw bad('day_of_month between 1 and 31');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.start_date || '')) throw bad('start_date required');
  if (r.end_date != null && r.end_date < r.start_date) throw bad('recurring_dates');
}
// transactions: the unique (recurring_id, recurring_due) pair and the recurring_due check
function checkRecurringPair(db, row, staged = []) {
  if (row.recurring_id == null) return;
  if (row.recurring_due == null) throw Object.assign(new Error('transactions_recurring_due'), { status: 400 });
  if (!db.recurring_rules.some(x => x.id === row.recurring_id)) throw Object.assign(new Error('recurring_id FK'), { status: 409 });
  const dup = [...db.transactions, ...staged].find(t => t !== row && t.recurring_id === row.recurring_id && t.recurring_due === row.recurring_due);
  if (dup) throw Object.assign(new Error('duplicate key value violates unique constraint "transactions_recurring_uniq"'), { status: 409, code: '23505' });
}

// P2 tables, same CHECK / UNIQUE rules as supabase/migrations/20261201120000_p2_inbox_recon.sql
const IDENT_KINDS = ['iban','iban_suffix','card_suffix','settlement_text','file_label'];
const dupErr = name => Object.assign(new Error(`duplicate key value violates unique constraint "${name}"`), { status: 409, code: '23505' });
function checkIdent(db, r, staged = []) {
  const bad = m => Object.assign(new Error(m), { status: 400 });
  if (!IDENT_KINDS.includes(r.kind)) throw bad('account_identifiers_kind_check');
  if (!db.accounts.some(a => a.id === r.account_id)) throw Object.assign(new Error('account_identifiers account FK'), { status: 409 });
  if (typeof r.value !== 'string' || r.value !== r.value.trim().toUpperCase() || r.value.length < 2 || r.value.length > 64) throw bad('account_identifiers_value_norm');
  if (['iban','iban_suffix','card_suffix'].includes(r.kind) && !/^[A-Z0-9]+$/.test(r.value)) throw bad('account_identifiers_value_alnum');
  if ([...db.account_identifiers, ...staged].some(x => x !== r && x.kind === r.kind && x.value === r.value)) throw dupErr('account_identifiers_uniq');
}
function checkAnchor(db, r, staged = []) {
  const bad = m => Object.assign(new Error(m), { status: 400 });
  if (!db.accounts.some(a => a.id === r.account_id)) throw Object.assign(new Error('balance_anchors account FK'), { status: 409 });
  if (!['opening','statement','owner'].includes(r.kind)) throw bad('balance_anchors_kind_check');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.as_of || '')) throw bad('as_of required');
  if (typeof r.balance !== 'number' || !isFinite(r.balance) || Math.abs(r.balance) >= 1e12) throw bad('numeric field overflow');
  if ([...db.balance_anchors, ...staged].some(x => x !== r && x.account_id === r.account_id && x.as_of === r.as_of)) throw dupErr('balance_anchors_uniq');
}

// Inbox tables (migration 20261201120000): inbox_files, bank_statements, bank_lines
const FILE_KINDS = ['bank_csv_current','bank_csv_savings','card_pdf','onemoney_csv','receipt','screenshot','investment','document','other'];
const FILE_STATUS = ['uploaded','parsed','failed','processed','archived'];
const LINE_COLS = new Set(['id','file_id','statement_id','line_no','account_id','date','value_date','amount','currency','balance_after',
  'counterparty_name','counterparty_ident','description','code','tx_kind','notifications','tag','bank_ref','tx_id','tx_leg','link_kind','ignored','created_at']);
const ST_COLS = new Set(['id','file_id','account_id','period_from','period_to','opening_balance','closing_balance','line_count','chain_ok','chain_breaks','created_at']);
const FILE_COLS = new Set(['id','storage_path','original_name','mime','size_bytes','sha256','kind','status','parser','parser_version','error','line_count','uploaded_at','processed_at','origin','onedrive_path','doc_date','filed_at']);
const colCheck = (set, it) => Object.keys(it).forEach(k => { if (!set.has(k)) throw Object.assign(new Error(`PGRST204 column ${k} does not exist`), { status: 400 }); });
function checkFile(db, r, staged = []) {
  const bad = m => Object.assign(new Error(m), { status: 400 });
  if (!FILE_KINDS.includes(r.kind)) throw bad('inbox_files_kind_check');
  if (!FILE_STATUS.includes(r.status)) throw bad('inbox_files_status_check');
  if (!/^[0-9a-f]{64}$/.test(r.sha256 || '')) throw bad('inbox_files_sha256_check');
  if (!['app', 'desktop'].includes(r.origin)) throw bad('inbox_files_origin_check');
  if (!r.storage_path && !r.onedrive_path) throw bad('inbox_files_somewhere');                      // storage_path null = filed in OneDrive
  if (r.onedrive_path && (/^\//.test(r.onedrive_path) || /(^|\/)\.\.(\/|$)/.test(r.onedrive_path) || /^OneMoneyApp\//i.test(r.onedrive_path) || r.onedrive_path.length > 400)) throw bad('inbox_files_onedrive_path_ok');
  if ([...db.inbox_files, ...staged].some(x => x !== r && (x.sha256 === r.sha256 || (r.storage_path && x.storage_path === r.storage_path) || (r.onedrive_path && x.onedrive_path === r.onedrive_path)))) throw dupErr('inbox_files_sha256_key');
}
function checkStatement(db, r, staged = []) {
  if (!db.inbox_files.some(f => f.id === r.file_id)) throw Object.assign(new Error('bank_statements file FK'), { status: 409 });
  if (!db.accounts.some(a => a.id === r.account_id)) throw Object.assign(new Error('bank_statements account FK'), { status: 409 });
  if (r.period_to < r.period_from) throw Object.assign(new Error('bank_statements_period'), { status: 400 });
  if ([...db.bank_statements, ...staged].some(x => x !== r && x.file_id === r.file_id && x.account_id === r.account_id)) throw dupErr('bank_statements_uniq');
}
function checkLine(db, r) {
  const bad = m => Object.assign(new Error(m), { status: 400 });
  if (!db.inbox_files.some(f => f.id === r.file_id)) throw Object.assign(new Error('bank_lines file FK'), { status: 409 });
  if (r.statement_id != null && !db.bank_statements.some(x => x.id === r.statement_id)) throw Object.assign(new Error('bank_lines statement FK'), { status: 409 });
  if (!(+r.amount !== 0)) throw bad('bank_lines amount <> 0');
  if (!/^[A-Z]{3}$/.test(r.currency || '')) throw bad('bank_lines currency check');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.date || '')) throw bad('bank_lines date');
  if (!r.bank_ref) throw bad('bank_ref required');
  if (r.account_id != null) {                                              // private.bank_line_check trigger
    const a = db.accounts.find(x => x.id === r.account_id);
    if (!a) throw Object.assign(new Error('bank_lines account FK'), { status: 409 });
    if (a.currency !== r.currency) throw Object.assign(new Error(`Line currency ${r.currency} differs from the account currency ${a.currency}`), { status: 400 });
  }
}
const sameRef = (x, r) => x.account_id === r.account_id && x.bank_ref === r.bank_ref;           // nulls not distinct


// recon_proposals: CHECKs and the unique dedupe_key of the migration
const PROP_KINDS = ['recurring_match','confirm_proposed','mismatch','transfer_pair','card_settlement','duplicate','missing_in_app','missing_in_bank','unknown_account','opening_anchor','mortgage_split'];
const PROP_STATUS = ['open','accepted','dismissed','superseded'];
const PROP_COLS = new Set(['id','kind','status','dedupe_key','month','account_ids','line_ids','tx_ids','fix','alternatives','effects','reason','confidence','matcher_version','applied','created_at','resolved_at']);
function checkProposal(db, r, staged = []) {
  const bad = m => Object.assign(new Error(m), { status: 400 });
  if (!PROP_KINDS.includes(r.kind)) throw bad('recon_proposals_kind_check');
  if (!PROP_STATUS.includes(r.status)) throw bad('recon_proposals_status_check');
  if (!/^\d{4}-\d{2}-01$/.test(r.month || '')) throw bad('recon_proposals_month_check');
  if (!['high','medium','low'].includes(r.confidence)) throw bad('recon_proposals_confidence_check');
  if (!r.dedupe_key || !r.matcher_version) throw bad('recon_proposals not null');
  ['fix', 'alternatives', 'effects'].forEach(k => { if (!Array.isArray(r[k])) throw bad(`recon_proposals_${k}_check`); });
  if (!r.reason || typeof r.reason !== 'object' || Array.isArray(r.reason)) throw bad('recon_proposals_reason_check');
  ['account_ids', 'line_ids', 'tx_ids'].forEach(k => { if (!Array.isArray(r[k])) throw bad(`recon_proposals ${k} must be an array`); });
}
function checkLinkRow(db, r) {                                                      // bank_lines CHECK + the one-line-per-leg unique index
  const bad = m => Object.assign(new Error(m), { status: 400 });
  if (r.tx_id != null) {
    if (!r.tx_leg || !r.link_kind) throw bad('bank_lines_link_complete');
    if (!['from', 'to'].includes(r.tx_leg) || !['matched', 'accepted'].includes(r.link_kind)) throw bad('bank_lines link check');
    if (!db.transactions.some(t => t.id === r.tx_id)) throw Object.assign(new Error('bank_lines tx FK'), { status: 409 });
    if (db.bank_lines.some(x => x !== r && x.tx_id === r.tx_id && x.tx_leg === r.tx_leg)) throw dupErr('bank_lines_leg_uniq');
  }
}

// rpc/recon_apply and rpc/recon_undo: the same whitelist, stale checks and error codes as private.recon_exec in the migration
// (the SQL itself is verified by tests/db/run.sh). Atomic: any failure puts every touched table back.
const INS_KEYS = ['date','type','account_id','to_account_id','category','sub_category','amount','amount2','notes','source','bank_ref','recurring_id','recurring_due'];
const SET_KEYS = ['date','type','account_id','to_account_id','category','sub_category','amount','amount2','notes','status'];
const pgErr = (code, message, status = 400) => Object.assign(new Error(message), { status, code });
const same = (a, b) => (a == null && b == null) || (a != null && b != null && (typeof a === 'number' || typeof b === 'number' ? Number(a) === Number(b) : String(a) === String(b)));
const clone = x => JSON.parse(JSON.stringify(x));
function reconExec(db, ops, undo) {
  if (!Array.isArray(ops)) throw pgErr('22023', 'fix must be an array');
  const made = {}, inv = [], ref = v => (typeof v === 'string' && v.startsWith('$') ? made[v.slice(1)] : v);
  ops.forEach((op, i) => {
    switch (op.op) {
      case 'insert_tx': {
        const v = op.values || {}, badk = Object.keys(v).filter(k => !INS_KEYS.includes(k));
        if (badk.length) throw pgErr('22023', `insert_tx: field(s) not allowed: ${badk.join(',')}`);
        const row = syncTx(db, { id: crypto.randomUUID(), notes: null, sub_category: null, tags: null, amount2: null, to_account_id: null,
          source: 'bank_csv', bank_ref: null, recurring_id: null, recurring_due: null, created_at: new Date().toISOString(), ...v, status: 'confirmed' });
        if (row.bank_ref && db.transactions.some(t => t.account_id === row.account_id && t.bank_ref === row.bank_ref)) throw dupErr('transactions_bank_ref_uniq');
        checkRecurringPair(db, row);
        db.transactions.push(row); made[i] = row.id;
        inv.unshift({ op: 'delete_tx', id: row.id, expect: { status: 'confirmed' } });
        break;
      }
      case 'patch_tx': case 'delete_tx': {
        const tid = ref(op.id), t = db.transactions.find(x => x.id === tid);
        if (!t) throw pgErr('P0002', `${op.op}: entry ${tid} not found`, 404);
        for (const k of Object.keys(op.expect || {})) if (!same(t[k], op.expect[k])) throw pgErr('40001', `Stale proposal: ${k} changed since the matcher ran`, 409);
        if (op.op === 'delete_tx') {
          db.bank_lines.filter(l => l.tx_id === tid).forEach(l => inv.unshift({ op: 'link', line_id: l.id, tx_id: tid, leg: l.tx_leg, link_kind: l.link_kind }));
          inv.unshift({ op: 'restore_tx', row: clone(t) });
          db.transactions.splice(db.transactions.indexOf(t), 1);
          db.bank_lines.forEach(l => { if (l.tx_id === tid) l.tx_id = null; });           // ON DELETE SET NULL: leg and kind stay
        } else {
          const s = op.set || {}, badk = Object.keys(s).filter(k => !SET_KEYS.includes(k));
          if (badk.length) throw pgErr('22023', `patch_tx: field(s) not allowed: ${badk.join(',')}`);
          if ('status' in s && !undo && s.status !== 'confirmed') throw pgErr('22023', 'patch_tx: a fix can only confirm an entry');
          const old = clone(t); Object.assign(t, s); syncTx(db, t); checkRecurringPair(db, t);
          inv.unshift({ op: 'patch_tx', id: tid, expect: Object.fromEntries(Object.keys(s).map(k => [k, t[k] ?? null])),
                        set: Object.fromEntries(Object.keys(s).map(k => [k, old[k] ?? null])) });
        }
        break;
      }
      case 'restore_tx':
        if (!undo) throw pgErr('22023', 'restore_tx is only used by Undo');
        db.transactions.push(clone(op.row)); break;
      case 'link': {
        const l = db.bank_lines.find(x => x.id === op.line_id), tid = ref(op.tx_id);
        if (!l) throw pgErr('P0002', `link: line ${op.line_id} not found`, 404);
        if (l.tx_id != null && l.tx_id !== tid) throw pgErr('40001', 'Stale proposal: the bank line is already linked', 409);
        if (!db.transactions.some(t => t.id === tid && ((op.leg === 'from' && t.account_id === l.account_id) || (op.leg === 'to' && t.to_account_id === l.account_id))))
          throw pgErr('23514', "link: the entry is not on the line's account");
        Object.assign(l, { tx_id: tid, tx_leg: op.leg, link_kind: undo ? (op.link_kind || 'accepted') : 'accepted' });
        inv.unshift({ op: 'unlink', line_id: l.id });
        break;
      }
      case 'unlink':
        if (!undo) throw pgErr('22023', 'unlink is only used by Undo');
        Object.assign(db.bank_lines.find(x => x.id === op.line_id) || {}, { tx_id: null, tx_leg: null, link_kind: null }); break;
      case 'ignore_line': case 'unignore_line': {
        const l = db.bank_lines.find(x => x.id === op.line_id); if (l) l.ignored = op.op === 'ignore_line';
        inv.unshift({ op: op.op === 'ignore_line' ? 'unignore_line' : 'ignore_line', line_id: op.line_id });
        break;
      }
      case 'learn_rule': case 'unlearn_rule': {
        const r = db.recon_rules.find(x => x.key === op.key && same(x.account_id, op.account_id) && x.type === op.type && same(x.category, op.category) &&
          same(x.sub_category, op.sub_category) && same(x.to_account_id, op.to_account_id));
        if (op.op === 'learn_rule') {
          if (!r) db.recon_rules.push({ id: crypto.randomUUID(), key: op.key, account_id: op.account_id ?? null, type: op.type, category: op.category ?? null,
            sub_category: op.sub_category ?? null, to_account_id: op.to_account_id ?? null, hits: 1, pinned: false, last_seen: iso(new Date()),
            created_at: new Date().toISOString(), updated_at: new Date().toISOString() });
          else { r.hits += 1; r.last_seen = iso(new Date()); }
          inv.unshift({ ...op, op: 'unlearn_rule' });
        } else if (r) { r.hits = Math.max(r.hits - 1, 0); if (r.hits === 0 && !r.pinned) db.recon_rules.splice(db.recon_rules.indexOf(r), 1); }
        break;
      }
      case 'add_anchor': {
        const row = { id: crypto.randomUUID(), account_id: op.account_id, as_of: op.as_of, balance: Number(op.balance), kind: op.kind || 'statement', note: op.note ?? null,
          created_at: new Date().toISOString() };
        checkAnchor(db, row); db.balance_anchors.push(row);
        inv.unshift({ op: 'delete_anchor', id: row.id });
        break;
      }
      case 'delete_anchor':
        if (!undo) throw pgErr('22023', 'delete_anchor is only used by Undo');
        db.balance_anchors = db.balance_anchors.filter(x => x.id !== op.id); break;
      default: throw pgErr('22023', `Unknown fix operation: ${op.op || '(none)'}`);
    }
  });
  return { made, inverse: inv };
}
const CHECK_COLS = new Set(['id','account_id','month','bank_balance','bank_source','app_balance','flags_sum','timing_sum','pending_sum','ignored_sum','unexplained','status','computed_at','closed_at','created_at']);
// balance_checks: same CHECK / UNIQUE rules as the migration (unique account + month, month = first day, status and bank_source lists)
function checkBalanceCheck(db, r, staged = []) {
  const bad = m => Object.assign(new Error(m), { status: 400 });
  if (!db.accounts.some(a => a.id === r.account_id)) throw Object.assign(new Error('balance_checks account FK'), { status: 409 });
  if (!/^\d{4}-\d{2}-01$/.test(r.month || '')) throw bad('balance_checks_month_check');
  if (r.bank_source != null && !['statement','owner'].includes(r.bank_source)) throw bad('balance_checks_bank_source_check');
  if (!['ok','explained','unexplained','no_anchor','no_bank'].includes(r.status)) throw bad('balance_checks_status_check');
  ['flags_sum','timing_sum','pending_sum','ignored_sum'].forEach(k => { if (r[k] == null) throw bad(`null value in column "${k}"`); });
  if ([...db.balance_checks, ...staged].some(x => x !== r && x.account_id === r.account_id && x.month === r.month)) throw dupErr('balance_checks_uniq');
}
const RPC_TABLES = ['transactions', 'bank_lines', 'recon_rules', 'balance_anchors', 'recon_proposals'];
function rpc(db, fn, args) {
  const snap = Object.fromEntries(RPC_TABLES.map(t => [t, db[t].map(o => [o, clone(o)])]));   // keep the row objects: tests hold references
  try {
    const p = db.recon_proposals.find(x => x.id === (args || {}).p_id);
    if (!p) throw pgErr('P0002', 'Proposal not found', 404);
    if (fn === 'recon_apply') {
      if (p.status !== 'open') throw pgErr('55000', `Proposal is ${p.status}`);
      const ops = args.p_fix ?? p.fix, res = reconExec(db, ops, false);
      Object.assign(p, { status: 'accepted', resolved_at: new Date().toISOString(), applied: { fix: ops, edited: args.p_fix != null, ...res } });
      return res;
    }
    if (fn === 'recon_undo') {
      if (p.status !== 'accepted' || !p.applied) throw pgErr('55000', 'Only an accepted proposal can be undone');
      const res = reconExec(db, p.applied.inverse, true);
      Object.assign(p, { status: 'open', resolved_at: null, applied: null });
      return res;
    }
    throw pgErr('42883', `function ${fn} does not exist`, 404);
  } catch (e) {                                                  // roll back in place (same row objects, same order)
    RPC_TABLES.forEach(t => { snap[t].forEach(([o, c]) => { Object.keys(o).forEach(k => delete o[k]); Object.assign(o, c); }); db[t].splice(0, db[t].length, ...snap[t].map(([o]) => o)); });
    throw e;
  }
}

function cmp(a, b) { const na = +a, nb = +b; return !isNaN(na) && !isNaN(nb) && a !== '' && b !== '' ? na - nb : String(a).localeCompare(String(b)); }
function test(row, key, expr) {
  let neg = false;
  if (expr.startsWith('not.')) { neg = true; expr = expr.slice(4); }
  const i = expr.indexOf('.'), op = expr.slice(0, i), val = expr.slice(i + 1), v = row[key];
  let ok;
  switch (op) {
    case 'eq':  ok = v != null && String(v) === val; break;
    case 'neq': ok = v != null && String(v) !== val; break;
    case 'gt':  ok = v != null && cmp(v, val) > 0; break;
    case 'gte': ok = v != null && cmp(v, val) >= 0; break;
    case 'lt':  ok = v != null && cmp(v, val) < 0; break;
    case 'lte': ok = v != null && cmp(v, val) <= 0; break;
    case 'in':  ok = v != null && val.replace(/^\(|\)$/g, '').split(',').map(x => x.replace(/^"|"$/g, '')).includes(String(v)); break;
    case 'is':  ok = val === 'null' ? v == null : String(v) === val; break;
    case 'like': ok = v != null && new RegExp('^' + val.split(/[*%]/).map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(String(v)); break;   // PostgREST: * and SQL % are both wildcards
    default: throw Object.assign(new Error('unsupported operator ' + op), { status: 400 });
  }
  return neg ? !ok : ok;
}
const RESERVED = new Set(['select', 'order', 'limit', 'offset']);

function createFakeRest(db) {
  const log = [], violations = [];
  function handle(method, url, bodyText, prefer = '') {
    const u = new URL(url);
    const table = decodeURIComponent(u.pathname.split('/rest/v1/')[1]);
    if (table.startsWith('rpc/')) {
      const args = bodyText ? JSON.parse(bodyText) : {};
      log.push({ method, table, query: u.search, body: args });
      try { return { status: 200, body: rpc(db, table.slice(4), args) }; }
      catch (e) { return { status: e.status || 500, body: { code: e.code || 'P0001', message: e.message } }; }
    }
    if (!db[table]) return { status: 404, body: { message: 'unknown table ' + table } };
    const filters = [...u.searchParams.entries()].filter(([k]) => !RESERVED.has(k));
    const pick = rows => rows.filter(r => filters.every(([k, e]) => test(r, k, e)));
    const body = bodyText ? JSON.parse(bodyText) : null;
    log.push({ method, table, query: u.search, body });
    try {
      if (method === 'GET' || method === 'HEAD') {
        let rows = pick(db[table]);
        const ord = u.searchParams.get('order');
        if (ord) {
          const keys = ord.split(',').map(s => s.split('.'));
          rows = [...rows].sort((a, b) => { for (const [k, dir] of keys) { const c = (a[k] == null) - (b[k] == null) || (a[k] == null ? 0 : cmp(a[k], b[k])); if (c) return dir === 'desc' ? -c : c; } return 0; });
        }
        const total = rows.length, lim = u.searchParams.get('limit'), off = +(u.searchParams.get('offset') || 0);
        if (off) rows = rows.slice(off);
        rows = rows.slice(0, lim ? Math.min(+lim, 1000) : 1000);   // PostgREST max-rows: one GET never returns more than 1000
        return { status: 200, body: JSON.parse(JSON.stringify(rows)), count: total };
      }
      if (method === 'POST') {
        const items = Array.isArray(body) ? body : [body];
        const staged = [];                       // a batch is atomic: one violation rejects every row
        for (const it of items) {
          if (table === 'transactions') {
            ['from_account', 'month_year', 'currency'].forEach(f => { if (f in it) violations.push(`POST transactions sent ${f}`); });
            const row = syncTx(db, { id: crypto.randomUUID(), notes: null, sub_category: null, tags: null, amount2: null,
              to_account_id: null, source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null, recurring_due: null, owner_edited_at: null,
              created_at: new Date().toISOString(), ...it });
            checkRecurringPair(db, row, staged);
            if ([...db.transactions, ...staged].some(x => x.id === row.id)) throw dupErr('transactions_pkey');
            staged.push(row);
          } else if (table === 'recurring_rules') {
            Object.keys(it).forEach(k => { if (!RULE_COLS.has(k)) throw Object.assign(new Error(`PGRST204 column ${k} does not exist`), { status: 400 }); });
            const row = { id: crypto.randomUUID(), type: null, to_account_id: null, category: null, sub_category: null, notes: null,
              freq: 'monthly', interval_n: 1, day_of_month: null, end_date: null, active: true, generated_until: null,
              created_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...it };
            checkRule(db, row);
            staged.push(row);
          } else if (table === 'inbox_files') {
            colCheck(FILE_COLS, it);
            const row = { id: crypto.randomUUID(), original_name: null, mime: null, size_bytes: null, kind: 'other', status: 'uploaded', parser: null,
              parser_version: null, error: null, line_count: null, uploaded_at: new Date().toISOString(), processed_at: null,
              origin: 'app', storage_path: null, onedrive_path: null, doc_date: null, filed_at: null, ...it };
            checkFile(db, row, staged); staged.push(row);
          } else if (table === 'bank_statements') {
            colCheck(ST_COLS, it);
            const row = { id: crypto.randomUUID(), opening_balance: null, closing_balance: null, line_count: 0, chain_ok: null, chain_breaks: 0, created_at: new Date().toISOString(), ...it };
            checkStatement(db, row, staged); staged.push(row);
          } else if (table === 'bank_lines') {
            colCheck(LINE_COLS, it);
            const row = { id: crypto.randomUUID(), statement_id: null, value_date: null, balance_after: null, counterparty_name: null, counterparty_ident: null,
              description: null, code: null, tx_kind: null, notifications: null, tag: null, tx_id: null, tx_leg: null, link_kind: null, ignored: false,
              created_at: new Date().toISOString(), ...it };
            checkLine(db, row);
            if ([...db.bank_lines, ...staged].some(x => x.file_id === row.file_id && x.line_no === row.line_no)) throw dupErr('bank_lines_file_line_uniq');
            const clash = [...db.bank_lines, ...staged].some(x => sameRef(x, row));
            if (clash && prefer.includes('ignore-duplicates') && u.searchParams.get('on_conflict') === 'account_id,bank_ref') continue;   // skipped, not returned
            if (clash) throw dupErr('bank_lines_ref_uniq');
            staged.push(row);
          } else if (table === 'recon_proposals') {
            colCheck(PROP_COLS, it);
            const row = { id: crypto.randomUUID(), status: 'open', account_ids: [], line_ids: [], tx_ids: [], fix: [], alternatives: [], effects: [], reason: {},
              confidence: 'medium', applied: null, created_at: new Date().toISOString(), resolved_at: null, ...it };
            checkProposal(db, row, staged);
            const clash = [...db.recon_proposals, ...staged].some(x => x.dedupe_key === row.dedupe_key);
            if (clash && prefer.includes('ignore-duplicates') && u.searchParams.get('on_conflict') === 'dedupe_key') continue;
            if (clash) throw dupErr('recon_proposals_dedupe_key_key');
            staged.push(row);
          } else if (table === 'account_identifiers') {
            const row = { id: crypto.randomUUID(), created_at: new Date().toISOString(), ...it };
            checkIdent(db, row, staged); staged.push(row);
          } else if (table === 'balance_checks') {
            colCheck(CHECK_COLS, it);
            const merge = prefer.includes('merge-duplicates') && u.searchParams.get('on_conflict') === 'account_id,month';   // without on_conflict the key would be the id
            const ex = merge && [...db.balance_checks, ...staged].find(x => x.account_id === it.account_id && x.month === it.month);
            if (ex) { const before = { ...ex }; Object.assign(ex, it); try { checkBalanceCheck(db, ex, staged); } catch (e) { Object.assign(ex, before); throw e; } staged.push(ex); continue; }
            const row = { id: crypto.randomUUID(), bank_balance: null, bank_source: null, app_balance: null, flags_sum: 0, timing_sum: 0, pending_sum: 0, ignored_sum: 0,
              unexplained: null, computed_at: new Date().toISOString(), closed_at: null, created_at: new Date().toISOString(), ...it };
            checkBalanceCheck(db, row, staged); staged.push(row);
          } else if (table === 'balance_anchors') {
            const row = { id: crypto.randomUUID(), kind: 'owner', note: null, created_at: new Date().toISOString(), ...it };
            checkAnchor(db, row, staged); staged.push(row);
          } else {
            const pk = table === 'app_settings' ? 'key' : 'id';
            const ex = it[pk] != null && db[table].find(r => r[pk] === it[pk]);
            if (ex && prefer.includes('merge-duplicates')) { Object.assign(ex, it); staged.push(ex); }
            else { staged.push({ id: it.id ?? crypto.randomUUID(), ...it }); }
          }
        }
        staged.forEach(r => { if (!db[table].includes(r)) db[table].push(r); });
        return { status: 201, body: staged };
      }
      if (method === 'PATCH') {
        if (!filters.length) return { status: 400, body: { message: 'UPDATE requires a WHERE clause' } };
        const rows = pick(db[table]);
        if (table === 'recurring_rules') Object.keys(body).forEach(k => { if (!RULE_COLS.has(k)) throw Object.assign(new Error(`PGRST204 column ${k} does not exist`), { status: 400 }); });
        for (const r of rows) {
          if (table === 'transactions') ['from_account', 'month_year', 'currency'].forEach(f => { if (f in body) violations.push(`PATCH transactions sent ${f}`); });
          const oldName = r.name, before = { ...r };
          Object.assign(r, body);
          try {
            if (table === 'transactions') { syncTx(db, r); checkRecurringPair(db, r); }
            if (table === 'recurring_rules') checkRule(db, r);
            if (table === 'account_identifiers') checkIdent(db, r);
            if (table === 'balance_anchors') checkAnchor(db, r);
            if (table === 'balance_checks') { colCheck(CHECK_COLS, body); checkBalanceCheck(db, r); }
            if (table === 'inbox_files') { colCheck(FILE_COLS, body); checkFile(db, r); }
            if (table === 'bank_lines') { colCheck(LINE_COLS, body); checkLinkRow(db, r); }
            if (table === 'recon_proposals') { colCheck(PROP_COLS, body); checkProposal(db, r); }
            if (table === 'recon_rules' && !(r.hits >= 0)) throw Object.assign(new Error('recon_rules hits'), { status: 400 });
          } catch (e) { Object.assign(r, before); throw e; }
          if (table === 'accounts' && body.name && body.name !== oldName)   // mirrors the rename trigger
            db.transactions.forEach(t => { if (t.account_id === r.id) t.from_account = r.name; if (t.to_account_id === r.id) t.category = r.name; });
        }
        return { status: 200, body: JSON.parse(JSON.stringify(rows)) };
      }
      if (method === 'DELETE') {
        if (!filters.length) return { status: 400, body: { code: '21000', message: 'DELETE requires a WHERE clause' } };
        const rows = pick(db[table]);
        db[table] = db[table].filter(r => !rows.includes(r));
        if (table === 'transactions') { const ids = new Set(rows.map(r => r.id)); db.bank_lines.forEach(l => { if (ids.has(l.tx_id)) l.tx_id = null; }); }   // FK ON DELETE SET NULL
        if (table === 'inbox_files') { const ids = new Set(rows.map(r => r.id)); db.bank_statements = db.bank_statements.filter(x => !ids.has(x.file_id)); db.bank_lines = db.bank_lines.filter(x => !ids.has(x.file_id)); }
        if (table === 'bank_statements') { const ids = new Set(rows.map(r => r.id)); db.bank_lines = db.bank_lines.filter(x => !ids.has(x.statement_id)); }
        return { status: 204, body: null };
      }
      return { status: 405, body: { message: 'method' } };
    } catch (e) { return { status: e.status || 500, body: { message: e.message } }; }
  }
  // Storage: only the private 'inbox' bucket, with its MIME allow-list and 25 MB limit. fail = next upload answers 500.
  const storage = { objects: {}, log: [], fail: false };
  const OK_MIME = ['application/pdf','text/csv','text/plain','application/vnd.ms-excel','image/jpeg','image/png','image/heic','image/heif','image/webp'];
  function handleStorage(method, url, body, headers) {
    const p = decodeURIComponent(new URL(url).pathname.replace('/storage/v1/', ''));
    storage.log.push({ method, path: p });
    let m;
    if (method === 'POST' && (m = /^object\/inbox\/(.+)$/.exec(p))) {
      if (storage.fail) { storage.fail = false; return { status: 500, body: { message: 'storage unavailable' } }; }
      const ct = (headers['content-type'] || '').split(';')[0];
      if (!OK_MIME.includes(ct)) return { status: 415, body: { message: 'mime type ' + ct + ' is not supported' } };
      if (body && body.length > 26214400) return { status: 413, body: { message: 'too large' } };
      if (storage.objects[m[1]]) return { status: 409, body: { message: 'The resource already exists' } };
      storage.objects[m[1]] = { body, ct };
      return { status: 200, body: { Key: 'inbox/' + m[1] } };
    }
    if (method === 'GET' && (m = /^object\/authenticated\/inbox\/(.+)$/.exec(p))) {
      const o = storage.objects[m[1]]; return o ? { status: 200, raw: o.body, ct: o.ct } : { status: 404, body: { message: 'Object not found' } };
    }
    if (method === 'DELETE' && (m = /^object\/inbox\/(.+)$/.exec(p))) { delete storage.objects[m[1]]; return { status: 200, body: { message: 'Successfully deleted' } }; }
    return { status: 404, body: { message: 'unknown storage route' } };
  }
  return { handle, handleStorage, storage, log, violations, db };
}
module.exports = { fixtures, createFakeRest, syncTx };
