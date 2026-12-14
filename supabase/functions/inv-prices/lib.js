// Pure helpers for the inv-prices Edge Function (plain ES module: no Deno APIs, unit-tested in node).
// Yahoo response shapes assumed (not verified against the live service here):
//   search: { quotes: [{ symbol, quoteType, ... }] }
//   chart:  { chart: { result: [{ meta: { currency, symbol, gmtoffset }, timestamp: [unix...],
//             indicators: { quote: [{ close: [number|null...] }] } }], error: null | {code, description} } }

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const DAY = 86400;

/** Unix seconds + exchange gmtoffset (seconds) -> the exchange's local date 'YYYY-MM-DD'. */
export function localDate(ts, gmtoffset) {
  return new Date((ts + (gmtoffset || 0)) * 1000).toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' + n days -> 'YYYY-MM-DD' (UTC arithmetic, no DST issues). */
export function addDays(iso, n) {
  return new Date(Date.parse(iso + 'T00:00:00Z') + n * DAY * 1000).toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD' -> unix seconds at 00:00 UTC. */
export function toUnix(iso) { return Math.floor(Date.parse(iso + 'T00:00:00Z') / 1000); }

/** First day to fetch: 3 days before the latest stored market close (re-fetched so a mid-day price stored while the market
 *  was open is replaced by the real close), else the first trade date, else 30 days before today. */
export function fromDate(lastMarketDate, firstTradeDate, today) {
  if (lastMarketDate) return addDays(lastMarketDate, -3);
  if (firstTradeDate) return firstTradeDate;
  return addDays(today, -30);
}

/** Parse a Yahoo chart JSON -> { symbol, currency, gmtoffset, closes: [{date, close}] } (null/non-positive closes skipped, later duplicate dates win). */
export function parseChart(json) {
  const c = json && json.chart;
  if (!c) throw new Error('unexpected chart response');
  if (c.error) throw new Error('chart error: ' + (c.error.description || c.error.code || 'unknown'));
  const r = c.result && c.result[0];
  if (!r || !r.meta) throw new Error('chart has no result');
  const off = r.meta.gmtoffset || 0;
  const ts = r.timestamp || [];
  const cl = (r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].close) || [];
  const byDate = new Map();
  for (let i = 0; i < ts.length; i++) {
    const v = cl[i];
    if (v == null || !(v > 0)) continue;
    byDate.set(localDate(ts[i], off), Math.round(v * 1e4) / 1e4);
  }
  const closes = [...byDate].map(([date, close]) => ({ date, close })).sort((a, b) => a.date < b.date ? -1 : 1);
  return { symbol: r.meta.symbol, currency: r.meta.currency, gmtoffset: off, closes };
}

/** Candidate symbols from a Yahoo search JSON. */
export function parseSearch(json) {
  const q = (json && json.quotes) || [];
  return [...new Set(q.map(x => x && x.symbol).filter(s => typeof s === 'string' && s))];
}

const LISTING_SUFFIXES = ['.AS', '.DE', '.MI', '.PA', '.F', '.SG', '.MU', '.BE', '.DU', '.HM'];

/** Symbols to try for a security without price_symbol: Yahoo search results first, then the ticker and ticker + each EUR-exchange suffix. De-duplicated, order kept. */
export function candidateSymbols(ticker, searchResults) {
  const out = [];
  const add = s => { if (s && !out.includes(s)) out.push(s); };
  for (const s of searchResults || []) add(s);
  add(ticker);
  for (const sfx of LISTING_SUFFIXES) add(ticker + sfx);
  return out;
}

async function getJson(fetchFn, url) {
  const res = await fetchFn(url, { headers: { 'User-Agent': UA, 'Accept': 'application/json' } });
  if (!res.ok) throw new Error('HTTP ' + res.status + ' from price site');
  return res.json();
}

export async function fetchChart(fetchFn, symbol, fromIso, nowUnix) {
  const url = 'https://query1.finance.yahoo.com/v8/finance/chart/' + encodeURIComponent(symbol)
    + '?period1=' + toUnix(fromIso) + '&period2=' + nowUnix + '&interval=1d&events=history';
  return parseChart(await getJson(fetchFn, url));
}

export async function searchSymbols(fetchFn, isin) {
  const url = 'https://query2.finance.yahoo.com/v1/finance/search?q=' + encodeURIComponent(isin) + '&quotesCount=10&newsCount=0';
  return parseSearch(await getJson(fetchFn, url));
}

/** Median of |close(trade date) - trade price| / trade price. Trades on dates without a close are skipped. -> { median, n } (median null if n = 0). */
export function medianGap(closes, trades) {
  const m = new Map(closes.map(c => [c.date, c.close]));
  const gaps = [];
  for (const t of trades) {
    const c = m.get(t.date);
    if (c == null || !(t.price > 0)) continue;
    gaps.push(Math.abs(c - t.price) / t.price);
  }
  if (!gaps.length) return { median: null, n: 0 };
  gaps.sort((a, b) => a - b);
  const k = gaps.length >> 1;
  return { median: gaps.length % 2 ? gaps[k] : (gaps[k - 1] + gaps[k]) / 2, n: gaps.length };
}

/** cands: [{symbol, currency, closes}] -> best EUR listing by median gap: { symbol, median, n } | { best: null, rejected } . Threshold 2%. */
export function chooseListing(cands, trades, threshold = 0.02) {
  let best = null, nearest = null;
  for (const c of cands) {
    if (c.currency !== 'EUR') continue;
    const g = medianGap(c.closes, trades);
    if (g.median == null) continue;
    const s = { symbol: c.symbol, median: g.median, n: g.n };
    if (!nearest || s.median < nearest.median) nearest = s;
  }
  if (nearest && nearest.median <= threshold) best = nearest;
  return { best, nearest };
}

export const pct = x => (x * 100).toFixed(1) + '%';

export function checkText(sel) {
  if (sel.best) return sel.best.symbol + ' median gap ' + pct(sel.best.median) + ' over ' + sel.best.n + ' trades';
  if (sel.nearest) return 'no listing within 2%: ' + sel.nearest.symbol + ' ' + pct(sel.nearest.median);
  return 'no listing within 2%: no EUR candidate with matching trade days';
}
