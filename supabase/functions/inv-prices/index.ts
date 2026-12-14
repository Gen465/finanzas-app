// Edge Function inv-prices: fetch daily closes for inv_securities and upsert into inv_prices.
// Runs as the signed-in caller (anon key + their Authorization header), so owner-only RLS is the access check.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { addDays, candidateSymbols, checkText, chooseListing, fetchChart, fromDate, searchSymbols } from './lib.js';

const ALLOWED = ['https://gen465.github.io'];
const DEV = /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/;

function cors(req: Request) {
  const o = req.headers.get('origin') || '';
  const h: Record<string, string> = {
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Vary': 'Origin',
  };
  if (ALLOWED.includes(o) || DEV.test(o)) h['Access-Control-Allow-Origin'] = o;
  return h;
}
const json = (req: Request, body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors(req), 'Content-Type': 'application/json' } });
const msg = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 300);

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors(req) });
  if (req.method !== 'POST') return json(req, { ok: false, error: 'POST only' }, 405);

  const auth = req.headers.get('Authorization') || '';
  const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!, {
    global: { headers: { Authorization: auth } },
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: u, error: ue } = await db.auth.getUser();
  if (ue || !u || !u.user) return json(req, { ok: false, error: 'not signed in' }, 401);

  const { data: secs, error: se } = await db.from('inv_securities').select('ticker,isin,price_symbol').order('ticker');
  if (se) return json(req, { ok: false, error: 'cannot read inv_securities: ' + se.message }, 500);

  const nowUnix = Math.floor(Date.now() / 1000);
  const today = new Date().toISOString().slice(0, 10);
  const tickers: unknown[] = [], errors: { ticker: string; error: string }[] = [];

  for (const s of secs || []) {
    try {
      const { data: trades, error: te } = await db.from('inv_trades').select('date,price').eq('ticker', s.ticker).order('date');
      if (te) throw new Error(te.message);
      const firstTrade = trades && trades.length ? trades[0].date : null;
      let symbol: string | null = s.price_symbol;
      let check: string | null = null;

      if (!symbol) {
        if (!s.isin) throw new Error('no price_symbol and no ISIN');
        if (!firstTrade) throw new Error('no trades to check a listing against');
        const cands = [];
        for (const sym of candidateSymbols(s.ticker, await searchSymbols(fetch, s.isin).catch(() => []))) {
          try {
            const c = await fetchChart(fetch, sym, firstTrade, nowUnix);
            cands.push({ symbol: sym, currency: c.currency, closes: c.closes });
          } catch (_) { /* skip a candidate that fails */ }
        }
        const sel = chooseListing(cands, trades);
        check = checkText(sel);
        if (!sel.best) {
          await db.from('inv_securities').update({ price_check: check }).eq('ticker', s.ticker);
          tickers.push({ ticker: s.ticker, symbol: null, added: 0, last_date: null, check });
          continue;
        }
        symbol = sel.best.symbol;
        const { error: ue2 } = await db.from('inv_securities').update({ price_symbol: symbol, price_check: check }).eq('ticker', s.ticker);
        if (ue2) throw new Error(ue2.message);
      }

      const { data: last, error: le } = await db.from('inv_prices').select('date').eq('ticker', s.ticker).eq('source', 'market').order('date', { ascending: false }).limit(1);
      if (le) throw new Error(le.message);
      const from = fromDate(last && last.length ? last[0].date : null, firstTrade, today);
      let added = 0, lastDate: string | null = last && last.length ? last[0].date : null;
      if (from <= addDays(today, 0)) {
        const chart = await fetchChart(fetch, symbol, from, nowUnix);
        const fetchedAt = new Date().toISOString();
        const rows = chart.closes.map((c: { date: string; close: number }) => ({ ticker: s.ticker, date: c.date, close: c.close, source: 'market', fetched_at: fetchedAt }));
        for (let i = 0; i < rows.length; i += 500) {
          const { error: pe } = await db.from('inv_prices').upsert(rows.slice(i, i + 500), { onConflict: 'ticker,date' });
          if (pe) throw new Error(pe.message);
        }
        added = rows.filter(r => !lastDate || r.date > lastDate).length;
        if (rows.length) lastDate = rows[rows.length - 1].date;
      }
      tickers.push({ ticker: s.ticker, symbol, added, last_date: lastDate, check });
    } catch (e) {
      errors.push({ ticker: s.ticker, error: msg(e) });
    }
  }
  return json(req, { ok: true, tickers, errors });
});
