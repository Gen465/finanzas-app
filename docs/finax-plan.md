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

## Owner's decisions (2026-12-14)

- **No paste screen in the app.** The owner sends the Finax text to Claude in a chat; Claude imports it with
  `tools/finax/` (parse → one idempotent SQL statement, run against the live DB), then shows the new month-end values
  and today's value in the chat, and writes `account_history` value rows only after the owner's OK.
- **Prices are fetched on demand, not on a schedule**: a **"Refresh prices"** button on the Finax card, and Claude calls
  the same function after each import. Every call fetches all missing days since the last stored close, so month-end
  closes are exact however rarely it runs.
- Tables approved; the price function on Supabase approved (the browser can't call the price site itself).
- Per-fund breakdown shown folded on the card.

## Prices

- Supabase **Edge Function** `inv-prices` (`verify_jwt` on). It runs **as the signed-in owner** (a supabase-js client
  built from the caller's `Authorization` header), so RLS does the access check and no service key is used.
  For each `inv_securities` row: if `price_symbol` is empty, search the price site by ISIN, keep the EUR listings, and
  pick the one whose closes are nearest the Finax trade prices on trade days (median gap; result text in
  `price_check`). Then fetch daily closes from the day after the last `market` close (or the first trade date) to
  today and upsert them (`source = market`, replacing a `trade` price on the same day). Returns per ticker: symbol,
  rows added, last date; errors per ticker (one bad ticker doesn't stop the rest).
- Source: Yahoo's chart endpoint (free, no key). If it fails, the `trade` prices written at import keep month-end
  values available; the app shows "prices as of <date>".
- No cron.

## Screens

- **Wealth → the investment card that has Finax trades**: "Calculated value €X · prices as of <date>" (amber when the
  newest close is more than 7 days old), a **Refresh prices** button (spinner, then "N new prices" or the error), and
  a folded **Holdings** list: ETF, shares (3 dp), price, value, weight %, plus the cash line.
- **Update value** opens prefilled with the calculated value (the owner still confirms; same Undo).
- No paste screen; the month-end history is filled from the chat, after the owner's OK.

## Build split (cheapest model that can do it; the planner reviews each)

| Step | What | Model |
|---|---|---|
| A | `tools/finax/` parser + SQL generator + unit tests (synthetic fixtures) | Haiku low |
| B | Migration (5 tables, RLS) + `tests/db/finax.sql` + Edge Function `inv-prices` | Sonnet medium |
| C | `<finax-pure>` rebuild + Wealth card (value line, Refresh prices, Holdings, prefilled Update value) + tests | Sonnet medium |
| D | Apply migration + deploy function (planner, owner OK given 2026-12-14), load the real data from the chat, compare with the Finax screen | planner |

## Gap filling (owner, 2026-12-14)

- **Statement values are golden** (the investment account's `account_history` value rows and the `Valuacion` entries
  built from the provider's PDF statements). They are never replaced; calculated values only **fill gaps**.
- Calculated month-end values matched the golden ones within ±0.3 % for nearly all months 2020–2025 (exceptions:
  the month a full sale settled after month end, and one month at 1.7 %), so they are trusted as gap fillers.
- A month with no golden value gets an `account_history` value row (note "calculated from Finax trades and closing
  prices"). A golden market change covering several months (a quarter) is split into monthly `Valuacion` entries: the
  earlier months get the calculated change (Δ value − deposits + withdrawals), the last month gets the rest, so the
  golden total is kept to the cent; the golden entry's note keeps its original total (that is the undo record).
- Dividends are not shown separately (they are reinvested; market change already includes them).
- Applied for 2025 (4 months) and 2026 (Q1–Q3 and Oct–Nov) on 2026-12-14. Future months: after an import + price
  refresh, Claude proposes the same split for the new statement period and writes it after the owner's OK.
