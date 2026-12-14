# Finax (robo-advisor) — holdings, prices and value

Spec written 2026-12-14 by the planning session. No real amounts, account names or IBANs here.

## What the owner wants

- Paste the Finax web pages as **plain text** (the "Trades" list and the "Account transactions" list), any time,
  as often as wanted. A paste will usually **repeat rows already imported** (each export holds all history, or a
  big part of it): duplicates must be skipped, never doubled.
- Rebuild the portfolio from those rows: **shares per ETF and cash, at every month end and today**.
- Value it with **daily closing prices** per ETF.
- It feeds the existing Wealth view (investment card, "Update value", `account_history`), and it stays proposals-only:
  nothing changes a balance or adds a `Valuacion` entry without the owner's confirm.

## Paste formats (structure only)

One field per line, as copied from the browser.

- **Trades**: header `Date / Ticker symbol / Type of trade / Shares / For the price per share / Trade volume`, then
  groups of 6 lines: `DD.MM.YYYY`, ticker, `BUY`|`SELL`, shares with a **dot** decimal and 4 decimals, price
  `12,34 €` (comma decimal), volume `-1 234,56 €` (negative = BUY, space thousands separator, maybe U+00A0 / U+202F).
- **Account transactions**: header `Date / Type / Comment / Amount`, groups of 4 lines; Type is
  `Dividends | Fee | Withdrawal | Deposit`; the comment can hold the **bank IBAN → masked before storing**. Ends with
  `Summarized account transactions info` and totals per type plus `Total`. The summary is a check only: after import,
  the totals of the stored rows must equal it (shown to the owner as ✓ / ✗).
- Either part can be pasted alone; headers can repeat.

Checked on the owner's real export (in the session scratchpad only, never in the repo): about 1.3k trades and 400 cash
rows since 2020; the summary totals match to the cent; broker cash rebuilt = the cash shown on screen (±0.05);
shares per ETF match the screen within **0.002 shares** (Finax rounds each trade's shares to 4 decimals, so a
long history drifts by thousandths; the value effect is cents). Eight ETFs today (equities + two bond funds); the
ticker → ISIN → name list is stored in the DB (`inv_securities`), not in code.

## Schema (migration, needs the owner's OK)

Owner-only RLS on every table, like the rest (`private.is_owner()`), anon gets nothing.

- `inv_securities`: `ticker` PK, `isin`, `name`, `price_symbol` (the market listing used for prices, e.g. an
  exchange-suffixed symbol), `currency` (EUR), `price_check` (text: how well the listing matched the trade prices).
- `inv_trades`: `id`, `account_id` → accounts, `date`, `ticker` → inv_securities, `side` (BUY|SELL),
  `shares numeric(18,6) > 0`, `price numeric(14,4)`, `amount numeric(14,2)` (signed as Finax: BUY < 0),
  `import_id`, `created_at`.
- `inv_cash`: `id`, `account_id`, `date`, `kind` (dividend | fee | withdrawal | deposit), `comment` (IBAN masked),
  `amount numeric(14,2)` signed, `import_id`.
- `inv_prices`: `ticker`, `date`, `close numeric(14,4)`, `source` (market | trade), PK (`ticker`, `date`). A `market`
  close wins over a `trade` price for the same day.
- `inv_imports`: `id`, `account_id`, `at`, `kind` (trades | cash | both), `rows_new`, `rows_dup`, `summary_ok`.

**Duplicates**: key = `account_id|date|ticker|side|shares|amount` (trades) and `account_id|date|kind|amount|comment`
(cash). Two genuinely identical rows can exist (e.g. two equal deposits on one day), so dedup is by **count**: for
each key, insert `count in paste − count already stored` rows (never fewer than 0). A paste can't delete anything.

## Rebuild (pure JS block `<finax-pure>`, unit-tested with synthetic data)

- `holdings(trades, d)` = Σ BUY shares − Σ SELL shares per ticker, dates ≤ d.
- `cash(trades, cash, d)` = Σ cash rows + Σ trade amounts, dates ≤ d.
- `priceAt(prices, ticker, d)` = last close on or before d (market first, else trade price); flagged **stale** if older
  than 5 days.
- `value(d)` = Σ shares × priceAt + cash. Computed for each month end since the first trade and for today.
- `flows(d1, d2)` = deposits − withdrawals between two dates (these are the transfers already in `transactions` from
  the bank side) → market change = Δvalue − flows (same rule as the "Update value" sheet).

## Prices

- A Supabase **Edge Function** `inv-prices` (runs on Supabase, not in the browser) + `pg_cron` on weekdays in the
  evening: fetches the last ~10 daily closes for each `price_symbol` and upserts `inv_prices`. A one-off backfill call
  fetches everything since the first trade.
- Source: a free, key-less daily chart endpoint (Yahoo chart API). The **listing is chosen automatically**: try the EUR
  listings of each ETF (Xetra, Amsterdam, Milan…) and keep the one whose closes are nearest to the Finax trade prices
  on trade days (median gap < 1 %); the result is written to `price_check` and shown in Settings.
- Fallback that always works: every imported trade also writes a `trade` price for its day (Finax trades almost every
  month), so month-end values exist even if the fetcher is down; the app says "prices as of <date>".
- Prices are public market data: no secret is needed; the function writes with the service role inside Supabase.

## Screens (owner to confirm)

1. **Wealth → investment card (Finax account)**: "Calculated value €X · prices as of <date>" under the stored value;
   a fold-out **Holdings** table: ETF, shares, price, value, weight %, and the cash line.
   **"Update value"** opens prefilled with the calculated value (the owner confirms; same Undo as today).
2. **Paste import**: button "Paste Finax" on that card (desktop-first; works on the phone). Textarea → preview:
   "N new trades, M new cash rows, K already imported; summary ✓" → Import. Undo removes that import.
3. **History**: one proposal "Fill month-end values (N months)" that writes `account_history` value rows for the
   months that have none (reviewed as one list, accept / dismiss). Existing rows are never overwritten.

## Build split (cheapest model that can do it; the planner reviews each)

| Step | What | Model |
|---|---|---|
| 1 | Paste parser + dedup + rebuild (pure block, unit tests, synthetic fixtures) | Haiku low (parser already drafted and checked against the real export in the scratchpad) |
| 2 | Migration (5 tables, RLS, grants) + `tests/db` checks | Sonnet medium, planner reviews (schema) |
| 3 | Edge Function `inv-prices` + cron + listing choice | Sonnet medium |
| 4 | UI: paste sheet, holdings table, prefilled Update value, history proposal + ui-smoke | Sonnet medium |
| 5 | Load the real data (owner pastes in the app) and compare with the Finax screen | owner + planner |
