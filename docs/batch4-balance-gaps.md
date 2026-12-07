# Batch 4: Balance check sees missing statements (coverage gaps)

Source: `docs/review-2026-12.md` §2 B2 (batch 4 of §9). Planning session, 2026-12-07.
**Build:** one session, Sonnet / medium, branch `claude/balance-gaps` from `master` (`761de66` or later).
**No schema change, no migration.** Do not edit `PLAN.md`, do not push to `master`, never touch the live Supabase,
synthetic data only. Runs in parallel with batch 6 (PWA shell / outbox) and batch 11 (CI): stay inside the Balance check,
`<recon-pure>` and the Inbox *Next* line.

## Problem

`reconBalance()` (in `<recon-pure>`) checks one account at one month end, counting from the account's anchor. It never asks
whether the statements actually **cover** the span from the anchor to that month end.

- If a month's file is missing (say February), confirmed app entries dated in February have no bank line. They get no
  *missing in bank* flag (`coverOf` is null), so they count as **pending** and "explain" the difference.
- For a file without balances, the bank balance is built as anchor + every line. February's bank lines are simply absent,
  so the gap is invisible.
- `bcCompute()` only creates rows for months that some statement spans, so February is not even listed.
- Result, confirmed with a synthetic probe: April can be **closed** although February was never checked.

## A. Coverage gaps (pure, in `<recon-pure>`)

Add `reconGaps(statements, accountId, fromExcl, toIncl, opts)`. It returns the holes in the account's statement coverage
between the day after `fromExcl` (the anchor's `as_of`) and `toIncl` (the check's end day):
`[{ from, to, days, reason }]`, oldest first.

**Statements** are `{ account_id, period_from, period_to, opening_balance, closing_balance }`. Periods come from the first and
last line dates, so short holes between files are normal (weekends, quiet days).

**Merge** the account's statement periods into covered intervals. Overlapping or touching periods merge: the next one
starts on or before the day after the previous one ends. Then look at each hole: before the first interval (after the
anchor), and between intervals. The span after the last interval up to `toIncl` is **not** a gap; it is the existing
*partial* case, where the check runs as of the statements' last day. One exception: a month no statement reaches at all
(see B2) is a gap for its whole length.

**A hole is a gap when:**

| Neighbours | Rule |
|---|---|
| Both sides carry balances: the previous statement's `closing_balance` (or, before the first statement, the anchor's `balance`), and the next statement's `opening_balance` | A gap **only if they differ** (cents). If they join, nothing is missing, whatever the length. |
| Otherwise | A gap if the hole is longer than `opts.maxQuietDays` (constant `RECON_GAP_DAYS = 7`). |

- `reason` is `'balances_break'` (balances present and different) or `'no_file'` (no balances, hole longer than 7 days).
- **Quiet spans:** `opts.quiet = [{ account_id, from, to }]`, spans the owner marked as "nothing missing" (see C). A gap
  fully inside a quiet span is dropped. A `balances_break` gap is **never** dropped by a quiet span: balances that don't
  join prove a booking is missing.

## B. Use it in the month-end check

1. **`reconBalance`:** when `input.statements` is given and `reconGaps(…, anchor.as_of, M, …)` is not empty:
   - `status: 'gap'`, `gaps: [...]`, `unexplained: null`;
   - keep `bank_balance` and `app_balance` when known, for display only;
   - a gap row can never be closed;
   - with no gap, the existing behaviour is unchanged (same numbers, same statuses).
2. **`bcCompute`:** also create a row for every month between an account's first and last statement month that no
   statement touches. Then the missing month itself is listed with status `gap`.
   - Put the month-key logic in one helper, used by both `bcCompute` and the `drop` step in `bcRefreshOnce`. Otherwise
     `bcRefreshOnce` deletes the gap rows and re-adds them on every refresh.
3. **Storage, no migration:** the `balance_checks.status` check constraint has no `'gap'` value.
   - Store a gap row as `status: 'no_bank'`, `unexplained: null`.
   - `bcSig` must map `gap` to `no_bank` the same way, so an unchanged gap row is not rewritten on every refresh.
   - The close guard (`status=in.(ok,explained)&unexplained=eq.0`) already refuses it.
   - Write the mapping in one place, with a comment saying why.
4. **A month closed earlier that now shows a gap:** that is drift. The existing *"The numbers changed since you closed it"*
   line appears, which is correct.

## C. What the owner sees (Balance check and Inbox)

- **Status chip:** `BC_STATUS.gap = 'Gap'`, styled with the existing warning colours (no new colour).
- **Row note for a gap**, using the first gap; with more than one, add "and N more":
  - `no_file`: **"No bank file covers 1–28 Feb 2026 for this account, so entries in that span can't be checked. Upload
    that file."**
  - `balances_break`: **"The files don't join between 30 Jan and 3 Feb 2026: the balance goes from X to Y. A file or some
    lines are missing. Upload the missing file."** X and Y are formatted with `bcMoney` in the account's currency.
- **"Nothing is missing" button**, only for a `no_file` gap that has **no confirmed app entry on that account dated
  inside it**. If there are entries, the note instead adds: "You have N entries in that span, so a file is missing."
  - The button stores the span in `app_settings` key `bc_quiet_spans`, value JSON `[{ account_id, from, to }]`. Read it
    in `bcLoadData`; a missing key is `[]`. Write it with the existing settings upsert pattern.
  - Then refresh, and show the standard undo toast (`showUndo`), whose undo removes the span.
  - A row whose check range includes a quiet span shows one line: "Includes 1–28 Feb 2026, which you marked as having
    no bookings." plus a small **Remove** button that deletes the span.
- **No typed-balance form** on a gap row (a typed balance can't fix missing lines). The Close button is not shown.
- **Inbox *Next* line (`ibNextInfo`):** if any open (not closed) row is `gap`, show, before the "unexplained" line:
  **"Next: a bank file is missing for <account short name> (1–28 Feb 2026)."** Button *Balance check*. Escape the name.
- Dates are written like the rest of Balance check (`bcDay` / `rqDate`). All new text goes through `escHtml` where it
  carries data.

## D. Tests (all synthetic)

1. **Unit, pure block.** New `tests/balance-gaps.test.js`, which evaluates `<recon-pure>` the same way
   `tests/recon-matcher.test.js` does. It covers:
   - **`reconGaps`:**
     - no statements → no gaps, and `reconBalance` stays `no_bank`;
     - contiguous files → none;
     - a 3-day hole without balances → none;
     - a 10-day hole without balances → `no_file`;
     - a 30-day hole whose balances join → none;
     - a 2-day hole whose balances differ → `balances_break`;
     - a hole between the anchor and the first statement, both with and without balances;
     - overlapping statements;
     - a quiet span that drops a `no_file` gap but not a `balances_break` gap;
     - a hole after the last statement → not a gap.
   - **The review's probe:**
     - Setup: a card account with an opening anchor; statements for January and March–April, none for February; an app
       entry of 500 in February.
     - February is `gap`, and April is `gap`, not closable.
     - After adding a February statement, April is back to `ok` / `explained` with the same numbers as before this batch.
   - **No regression:** every existing case in `tests/recon-matcher.test.js` keeps its result. A gap only appears where
     statements leave a hole.
2. **`tests/ui-smoke.js`, new step `balanceGaps`.** Seed the probe world through the fake REST.
   - Balance check lists February with the *Gap* chip and the note.
   - April shows *Gap* and has no enabled Close button.
   - The Inbox *Next* line names the missing file.
   - **"Nothing is missing":**
     - The button is absent while a February app entry exists.
     - Remove that entry: the button appears.
     - Tap it: the row is no longer `gap`, and `app_settings.bc_quiet_spans` holds the span.
     - Undo: the gap comes back.
   - Refresh twice: no `balance_checks` write on the second refresh (no churn).
   - Must fail before the change: run it once on `master` and say so.
3. **Whole suite green:**
   - `for f in tests/*.test.js; do node $f; done`
   - `OUT=<dir> node tests/ui-smoke.js` (every step)
   - `tests/db/run.sh`
   - Existing Balance check steps (`balanceCheck`, `proposalsNeverCount`, …) keep passing. If one relied on the old
     "pending explains a gap" behaviour, say which and why, and fix the test only if its world really has a hole.

## E. Deliverable

- Branch `claude/balance-gaps`, pushed. No PR, no `master`, no `PLAN.md`.
- A summary with:
  - every function changed;
  - the stored-status mapping;
  - test counts;
  - `balanceGaps` failing on `master` and passing on the branch.
- Phone-width screenshots (390×844, synthetic), not committed:
  - Balance check with a `no_file` gap row;
  - a `balances_break` row;
  - the Inbox *Next* line.
