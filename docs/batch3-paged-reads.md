# Batch 3: read every row (no silent 1000-row cut)

Source: `docs/review-2026-12.md` §2 B1 (batch 3 of §9). Planning session, 2026-12-07.
**Build:** one session, Sonnet / medium, branch `claude/paged-reads`, built **on top of `claude/escape-sri-csp`**
(batch 1, in review; both batches touch `index.html` and `tests/ui-smoke.js`).
**No schema change, no behaviour or layout change.** Totals only become complete. Do not edit `PLAN.md`, do not
push to `master`, never touch the live Supabase, synthetic data only.

## Problem

`dbGet` makes one request, and the Supabase API returns at most 1000 rows per request. The code already knows this:
see the comment on `dbGetAll`, which pages with `limit` / `offset`.

`txGet` / `txGetAllCcy` and several direct `dbGet('transactions', …)` calls use `dbGet`. The live ledger already has
more than 1000 confirmed EUR expenses in one year (count only, from the review). Year views, Budget, Runway and the
1Money duplicate check therefore work on an arbitrary subset (no `order`, so which rows are dropped is arbitrary).
In the 1Money import that means **duplicates get written**.

`wealthTx()` already does it right (`dbGetAll` with `order=date.asc,id.asc`); copy that pattern.

## A. Code

1. **`txGet` / `txGetAllCcy` page through `dbGetAll`.**
   - Every page needs a stable, unique order. If the caller gives no `order=`, add `order=date.asc,id.asc`. If the
     caller gives one (e.g. `order=amount.desc`, `order=date.desc,amount.desc`), append `,id.asc` so ties are stable.
   - Callers that pass their own `limit=` keep that limit as a total: stop paging once that many rows are collected.
     The category-use read (`…&order=date.desc&limit=5000`) must return the newest 5000, not 1000.
   - Keep the function names and signatures, so callers don't change unless they must.
2. **Direct transaction reads** (`dbGet('transactions', …)`) that can exceed 1000 rows move to `dbGetAll` with a
   stable order, in particular:
   - **the 1Money import duplicate check** (both copies: the OneDrive pull and the manual CSV import, the
     `?status=eq.confirmed&date=gte.…&date=lte.…&select=date,type,from_account,category,amount` reads);
   - the Activity expected-entries reads and the list of months (`select=month_year`).

   Small, already-bounded reads can stay as they are: single row, by id, by `recurring_id`. Say which in the summary.
3. **Reads covered by A1** (check each still works and receives every row):
   - Dashboard Year (income and expense for the year, next-year read);
   - Dashboard Month (month income / expense, yearly budget lines);
   - Budget (year expenses, which month *spent* is derived from);
   - Runway (expenses and income since `from`, transfers);
   - Activity (multi-month list, months available);
   - Add grid (month totals);
   - planned yearly bills;
   - mortgage history (`category=like.Mortgage%`);
   - category use (newest 5000).
4. **Other tables that grow:** check every `dbGet` on `bank_lines`, `recon_rules`, `account_history`,
   `recon_proposals` and `balance_checks`.
   - If it can exceed 1000 rows, use `dbGetAll`.
   - The Inbox's "lines with no account" read (`account_id=is.null&limit=1000`) and the "Matched" list
     (`limit=100`) are intentionally bounded: leave them.
5. **No new behaviour:** same totals as before whenever a read is under 1000 rows. No monthly-sum RPC in this batch
   (it would need a migration).

## B. Tests (all synthetic)

1. **`tests/fake-rest.js`:** GET responses are capped at **1000 rows** like PostgREST. A `limit` above 1000, or no
   `limit`, returns at most 1000. `offset` keeps working. Unordered results should come back in insertion order
   (that is fine).
2. **A big synthetic seed** (a helper in the test, not in `fixtures()`, so other steps are unchanged): more than 1000
   confirmed EUR expenses in one year spread over all 12 months, plus income.
3. **New ui-smoke step `pagedReads`:**
   - **Dashboard Year:** spending total and the per-month figures equal the sums computed in the test from the seed.
   - **Budget:** Year spent equals the seed's sum. Month spent for one month equals the seed's sum for that month.
   - **Runway:** the past-months spend in its table equals the seed's sums for at least two months.
   - **Activity:** the month stripe reaches the oldest month of the seed.
   - **1Money import:** import a synthetic 1Money CSV whose rows already exist in the big seed (more than 1000 rows in
     the date range). It reports 0 new and writes 0 rows. A second CSV with 3 new rows writes exactly 3.
   - **Category use:** the Add screen's bubble order uses more than 1000 rows (seed a category that only appears in
     rows older than the newest 1000 and check it is counted).
4. **Show the step fails before the change:** run `pagedReads` against the batch-1 `index.html` with the capped fake
   and confirm it fails. Say so in the summary.
5. **Whole suite green:** `for f in tests/*.test.js; do node $f; done`, `OUT=<dir> node tests/ui-smoke.js` (every step,
   including batch 1's `xssSweep` and `scriptsLazy`), `tests/db/run.sh`. Existing steps must keep passing with the cap
   in place. If one relied on more than 1000 rows, fix the test, not the app, and say so.

## C. Deliverable

- Branch `claude/paged-reads` on top of `claude/escape-sri-csp`, pushed. No PR, no `master`, no `PLAN.md`.
- A summary listing:
  - every read changed (function + query) and every read left as is, with why;
  - the test counts;
  - `pagedReads` failing before vs passing after.
- Phone-width screenshots (390×844, synthetic, big seed) of Dashboard Year and Budget Year. Save them under the
  session's output folder; do not commit them.
