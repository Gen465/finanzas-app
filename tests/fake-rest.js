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
    last_updated: extra.last_updated ?? day(0, 1), created_at: '2026-01-01T00:00:00Z' });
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
  ];
  const cats = [['Super','Mercado'],['Super','Tienda'],['Comida Fuera',null],['Cafe / Antojos',null],['Otros',null],
    ['Transporte','Gasolina'],['Transporte','Bus'],['Fiesta',null],['Salario',null],['House Expenses',null],['Mortgage Interest',null]]
    .map(([category, sub_category], i) => ({ id: 'c' + i, category, sub_category }));
  const tx = [];
  const T = (mOff, d, type, account_id, amount, category, extra = {}) =>
    tx.push({ id: crypto.randomUUID(), date: day(mOff, d), type, account_id, amount, category, sub_category: null,
      notes: null, tags: null, to_account_id: null, amount2: null, source: '1money', status: 'confirmed', bank_ref: null,
      recurring_id: null, created_at: '2026-01-01T00:00:00Z', ...extra });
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
  const budget = ['Super','Comida Fuera','Otros','Transporte'].map((c, i) => ({ id: 'b' + i, year: yr, category: c, monthly_budget: [300, 150, 80, 60][i] }));
  const db = {
    accounts, categories: cats, transactions: [],
    budget_targets: budget,
    budget_history: budget.map((b, i) => ({ id: i + 1, year: yr, category: b.category, monthly_budget: b.monthly_budget, effective_from: `${yr}-01-01` })),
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
    import_log: [{ id: 'l1', filename: 'synthetic.csv', imported_at: `${yr}-01-02T10:00:00Z`, row_count: 10 }],
  };
  tx.forEach(r => db.transactions.push(syncTx(db, r)));
  return db;
}

function syncTx(db, r, old) {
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
    case 'like': ok = v != null && new RegExp('^' + val.split('*').map(x => x.replace(/[.+?^${}()|[\]\\]/g, '\\$&')).join('.*') + '$').test(String(v)); break;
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
    if (!db[table]) return { status: 404, body: { message: 'unknown table ' + table } };
    const filters = [...u.searchParams.entries()].filter(([k]) => !RESERVED.has(k));
    const pick = rows => rows.filter(r => filters.every(([k, e]) => test(r, k, e)));
    const body = bodyText ? JSON.parse(bodyText) : null;
    log.push({ method, table, query: u.search, body });
    try {
      if (method === 'GET') {
        let rows = pick(db[table]);
        const ord = u.searchParams.get('order');
        if (ord) {
          const keys = ord.split(',').map(s => s.split('.'));
          rows = [...rows].sort((a, b) => { for (const [k, dir] of keys) { const c = (a[k] == null) - (b[k] == null) || (a[k] == null ? 0 : cmp(a[k], b[k])); if (c) return dir === 'desc' ? -c : c; } return 0; });
        }
        const lim = u.searchParams.get('limit');
        if (lim) rows = rows.slice(0, +lim);
        return { status: 200, body: JSON.parse(JSON.stringify(rows)) };
      }
      if (method === 'POST') {
        const items = Array.isArray(body) ? body : [body];
        const out = [];
        for (const it of items) {
          if (table === 'transactions') {
            ['from_account', 'month_year', 'currency'].forEach(f => { if (f in it) violations.push(`POST transactions sent ${f}`); });
            const row = syncTx(db, { id: crypto.randomUUID(), notes: null, sub_category: null, tags: null, amount2: null,
              to_account_id: null, source: 'manual', status: 'confirmed', bank_ref: null, recurring_id: null,
              created_at: new Date().toISOString(), ...it });
            db.transactions.push(row); out.push(row);
          } else {
            const pk = table === 'app_settings' ? 'key' : 'id';
            const ex = it[pk] != null && db[table].find(r => r[pk] === it[pk]);
            if (ex && prefer.includes('merge-duplicates')) { Object.assign(ex, it); out.push(ex); }
            else { const row = { id: it.id ?? crypto.randomUUID(), ...it }; db[table].push(row); out.push(row); }
          }
        }
        return { status: 201, body: out };
      }
      if (method === 'PATCH') {
        if (!filters.length) return { status: 400, body: { message: 'UPDATE requires a WHERE clause' } };
        const rows = pick(db[table]);
        for (const r of rows) {
          if (table === 'transactions') ['from_account', 'month_year', 'currency'].forEach(f => { if (f in body) violations.push(`PATCH transactions sent ${f}`); });
          const oldName = r.name;
          Object.assign(r, body);
          if (table === 'transactions') syncTx(db, r);
          if (table === 'accounts' && body.name && body.name !== oldName)   // mirrors the rename trigger
            db.transactions.forEach(t => { if (t.account_id === r.id) t.from_account = r.name; if (t.to_account_id === r.id) t.category = r.name; });
        }
        return { status: 200, body: JSON.parse(JSON.stringify(rows)) };
      }
      if (method === 'DELETE') {
        if (!filters.length) return { status: 400, body: { code: '21000', message: 'DELETE requires a WHERE clause' } };
        const rows = pick(db[table]);
        db[table] = db[table].filter(r => !rows.includes(r));
        return { status: 204, body: null };
      }
      return { status: 405, body: { message: 'method' } };
    } catch (e) { return { status: e.status || 500, body: { message: e.message } }; }
  }
  return { handle, log, violations, db };
}
module.exports = { fixtures, createFakeRest };
