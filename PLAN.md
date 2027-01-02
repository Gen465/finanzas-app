# Finanzas — Plan

Living document. Update the **Status** table at the end of every working session.
Decisions are recorded here so any session (any model) can pick up without re-asking.

> This repo is **public** (hosting option a). Never put real account names, IBANs,
> balances, statements or any personal data in this file, in commits, or in test
> fixtures. History was squashed to one clean commit on 2026-11-30 to remove
> earlier personal data; don't reintroduce it.

## Goal

Keep the part of 1Money the owner loves (fast input), drop the part that hurts
(export → upload → import), and make Finanzas the single place for input,
accounts, budget, overview, mortgage and reconciliation.

## What the owner wants (decided 2026-11-30)

**Input — feel like 1Money**
- Home of input = a grid of category bubbles (expenses / income toggle), month
  totals shown in the grid, month switcher, "All accounts" total on top.
  Categories keep their Spanish names (Super, Comida Fuera, Cafe / Antojos,
  Fiesta, Otros, Salario, …).
- Tap a category → bottom sheet: amount keypad → **account or card (required)**
  → note → save. Date defaults to today, account to the last one used.
- **Notes matter**, especially for "Otros".
- **Transfers** between accounts are a first-class entry type (from → to).
- No cash tracking.
- Logs everything as it happens, but some days are missed (e.g. a night out):
  the bank statement fills the gaps.

**Accounts overview**
- One screen with every account, grouped: debit, savings ("apartados"),
  investments, credit cards, mortgage, pesos.
- 16 accounts since P1: 13 in EUR (debit, credit cards, savings, investments,
  house, mortgage) + 3 in MXN (savings ×2, credit card). Names live in the DB only.
- Pesos accounts **stay in MXN** (no conversion; their total is shown separately).
  Currency code confirmed: MXN.

**Reconciliation — replaces the monthly balance chore**
- A script compares bank data with app entries and flags: missing in app,
  missing in bank, wrong amount / account / date, duplicates. Each flag comes
  with a **recommended fix**.
- **Always reviewed by the owner** (one tap to accept / edit / dismiss).
  Nothing is auto-applied.
- Month-end balance check per account: bank balance vs app balance, with the
  difference explained by open flags.

**Recurring payments**
- Easy to schedule (amount, account, category, note, day, frequency).
- When the statement shows the real date (e.g. the 4th instead of the 6th) or a
  slightly different amount, the expected entry is matched and a date/amount
  adjustment is proposed (reviewed, like every fix).

**Mortgage ↔ house**
- The app already calculates the schedule from rate and term and tracks rate
  and house-value changes (Mortgage tab).
- Link it: each mortgage payment is split automatically into principal and
  interest (the existing "Mortgage Principal" / "Mortgage Interest"
  categories), principal reduces the debt, equity = house value − debt.

**Not wanted from 1Money:** its budget, overview and loans. Finanzas owns those.
**1Money stays as a backup input:** its CSV can still be dropped in; duplicates skipped.

## Data sources (formats, no personal data)

| Source | Format | Notes |
|---|---|---|
| Current account | CSV, `;`-separated, quoted, decimal comma, ISO dates. Columns: Date, Name / Description, Account, Counterparty, Code, Debit/credit, Amount (EUR), Transaction type, Notifications, Resulting balance, Tag | Resulting balance per line → exact balance check. PDF export also exists. |
| Savings accounts (all in one file) | CSV, same style. Columns: Date, Description, Account, Account name, Counterparty, Debit/credit, Amount, Currency, Transaction type, Notifications, Resulting balance | Many transfers to/from the current account → match as transfers. |
| Credit card | PDF only (Dutch) | Card spend is detailed only here; the current account shows one monthly settlement → match settlement as transfer current → card. |
| Receipts / invoices, bank-app screenshots, photos of statements | Images / PDF | Go through the Inbox (below). |
| 1Money | CSV (existing importer + OneDrive pull) | Backup path, keep working. |
| Other banks (investments, mortgage, pesos) | Already modelled in the app's `accounts` table | Check the live data in P0. |

Real statements were shared in a chat for format only and were **not** stored
anywhere in the repo. Real data enters the app only after P0 is done.

## Architecture today

- Single `index.html` (~3.6k lines, vanilla JS + Chart.js), PWA, hosted on
  **GitHub Pages**.
- Supabase (Postgres via REST with the anon key). Tables: `accounts`,
  `transactions`, `categories`, `budget_targets`, `budget_history`,
  `app_settings`, `mortgage_events`, `import_log`.
- Transactions keyed by account **name** (`from_account`) and `month_year`
  (e.g. `Nov-26`); dedup key = date|type|account|category|amount.
- 1Money import: CSV upload, OneDrive pull (MSAL, Files.Read), and a Windows
  PowerShell script with the anon key and a local path baked in.
- ~~No login~~ → fixed in P0 (2026-11-30): owner-only sign-in (passkey + email
  code), RLS on every table, anon key gets nothing. Account names/groups live in
  `app_settings.account_config`, not in code.

## Phases

### P0 — Revive and lock down (Opus, high effort) — BLOCKS EVERYTHING ELSE
1. Restore the paused Supabase project. Inventory tables, columns, RLS state, row counts.
2. Auth: **passkey** login was chosen. **Decided 2026-11-30:** Supabase Auth's
   native passkeys (experimental; supabase-js 2.119.0 pinned with SRI) for daily
   sign-in, email one-time code as setup/recovery (`shouldCreateUser:false`).
   Sign-ups and anonymous sign-ins disabled; one owner account. Passkeys are
   bound to the RP ID (`gen465.github.io` today): changing hosting = re-add the
   passkey on each device and update the Supabase passkey + URL settings.
3. RLS on every table: only the owner's `auth.uid()` can select/insert/update/delete.
   Verify with an anonymous request that returns nothing / is refused.
   Done: `supabase/migrations/20261130120000_p0_owner_rls.sql`. Owner = the single
   row in `private.owner` (schema not exposed); policies call `private.is_owner()`.
   anon has no grants; TRUNCATE revoked (it bypasses RLS).
4. Remove personal data from the code (seeded account names) → it lives in the DB only.
5. Retire `import-1money.ps1` / `import.bat` (anon key + local path); the in-app import replaces them.
6. **Hosting decision** (needed before making the repo private):
   - a) Keep repo public — acceptable once 1–4 are done (the anon key is designed to be public with RLS), or
   - b) Private repo + free host that supports private repos (e.g. Cloudflare Pages), or
   - c) Private repo + GitHub Pro (Pages on private repos).
   Recommendation was **b**. **Decided 2026-11-30: a** — repo stays public on
   GitHub Pages; git history squashed to a single clean commit (0 forks / 0 PRs
   at the time). Optional extra: ask GitHub Support to purge cached views of the
   removed commits.
7. Private Supabase Storage bucket for the Inbox (owner-only policies).
Exit: anonymous access returns nothing; owner can log in on phone and desktop.

### P1 — Input and accounts (design with Opus, build with Sonnet medium)
- Category-grid input + bottom sheet (above), transfers, last-used account.
- Accounts overview grouped by type, pesos separate.
- Recurring rules (create / edit / pause) that generate *expected* entries.
- Schema: accounts get `type`, `currency`, `institution`, `sort`; transactions get
  a stable `id`, `account_id`, `to_account_id` (transfers), `note`, `source`
  (manual / 1money / bank_csv / pdf / screenshot / recurring), `bank_ref`,
  `status` (confirmed / expected / proposed), `recurring_id`.
  Migrate existing rows (name → id) without losing history.
- Use the `impeccable` skill (Operate mode) and `apple-design` for the input feel.

#### P1 data layer (done 2026-11-30)
Migration `supabase/migrations/20261130130000_p1_accounts_transactions.sql`.
- `accounts`: `type` (debit · savings · investment · credit_card · mortgage ·
  property), `currency` (ISO, NOT NULL), `institution`, `sort`, `short_name`,
  `archived`. "Pesos" is not a type: it is any account with `currency ≠ EUR`.
- `transactions`: `account_id` (NOT NULL), `to_account_id` (Transfer only),
  `source`, `bank_ref` (unique per account), `status` (confirmed / expected /
  proposed), `recurring_id` + `recurring_due` (unique pair). The plan's `note`
  is the existing `notes` column.
- Trigger `private.tx_sync` keeps the legacy names in sync (`from_account`,
  and `category` on Transfer rows = destination name), sets `currency` from the
  source account and `month_year` from `date`. Unknown account names are
  refused. Legacy columns stay until P3; drop them only after the 1Money import
  writes ids.
- `recurring_rules`: owner-only RLS like every table.
- `amount` is always > 0 and in the source account's currency. A transfer
  between currencies carries `amount2` in the destination currency (null = not
  known yet). Never convert between currencies.
- index.html: `loadAccounts()` → `ACCOUNTS`, `ACCT_BY_ID`, `ACCT_BY_NAME`,
  `NW_GROUPS` (by type, plus one group per non-EUR currency). `txGet()` = confirmed
  EUR rows (for totals); `txGetAllCcy()` = confirmed rows in every currency.
  `account_config` keeps only roles (investment, savings + rate, liquid_pool);
  the pre-P1 version is kept in `app_settings.account_config_pre_p1`.

#### P1 UI spec (for the Sonnet UI session)
> **Model switch:** build steps 1–5 below with **Sonnet, medium**. Before step 6
> (recurring rules + expected entries), **stop and tell the owner to switch to
> Sonnet high in a fresh session**: idempotent generation and month-end
> clamping are easy to get subtly wrong.

Data contract for writes: POST `transactions` with `{date, type, account_id,
to_account_id?, category, sub_category?, amount, amount2?, notes?, source:'manual',
status:'confirmed'}`. Do **not** send `from_account`, `month_year` or `currency`
(the trigger sets them). Refresh `loadAccounts()` after writes that move money.

1. **Input home (category grid)**: a new first tab, "Add" (phone-first, one thumb).
   - Top: "All accounts" total for the month (EUR). Pesos are shown on their own small line, never added.
   - Expenses / Income toggle and a month switcher (`Ene-26` keys).
   - A grid of round category bubbles (Spanish names) showing each category's total for the month.
     - Expense order: `CAT_GROUPS`, then the other categories seen as Expense.
     - Income: the categories seen as Income (Salario, …).
   - A separate "Transfer" button.
2. **Bottom sheet** (tap a bubble):
   - Big amount keypad (decimal comma, backspace).
   - **Account, required**: chips ordered by `sort`, preselected to the last used one. The currency symbol follows the account.
   - Sub-category chips when the category has any.
   - Date: Today / Yesterday / pick.
   - **Note**: always visible; autofocus it when the category is Otros.
   - Save.
   - Interaction: drag down to dismiss, spring motion, reduced-motion respected (apple-design).
   - After saving, the grid totals update and a toast offers Undo (delete the row) for ~5 s.
3. **Transfers**: the same sheet with From → To account pickers (they must differ), amount, note and date.
   - When the two currencies differ, show a second amount field for `amount2` in the destination currency. It's optional.
4. **Last-used account**: `localStorage['fin.lastAccountId']`, a per-device convenience wrapped in try/catch. Fallback: the first debit account by `sort`.
5. **Accounts overview**: extend the Balances tab.
   - Groups by type, in this order: Debit, Credit cards, Savings ("Apartados"), Investments, Mortgage + property (equity = house − debt). Then **Pesos** separately, with its own total in its own currency.
   - Each row shows `short_name || name`, institution, balance and `last_updated`. Archived accounts are hidden.
   - Net worth = EUR accounts only.
   - Add a simple account editor in Settings: name, type, institution, short name, sort, archived. Currency is not editable in the UI (changing it needs a reviewed data change).
6. **Recurring rules screen** (Settings → Recurring). ⚠️ **Sonnet high, fresh session** (see the note above):
   - List of rules, active first, each with a pause toggle.
   - Create/edit form: type, account(s), category/sub-category, amount, note, frequency (weekly/monthly/yearly) + every N, day of month, start/end date.
   - Expected entries:
     - **Generation:** on app start, for each active rule, insert the missing occurrences up to today + 35 days as `status:'expected', source:'recurring', recurring_id, recurring_due = date`. Clamp day 31 to the end of the month.
     - **Idempotent:** read the existing `(recurring_id, recurring_due)` pairs first and insert only the missing ones (the unique index backs this up), then set `generated_until`.
     - **Display:** expected entries appear in Activity as muted rows with Confirm (edit date/amount, then `status:'confirmed'`) and Skip (delete). They never count in totals until confirmed. Bank matching comes in P2.
7. Out of scope for this session: offline queue, Inbox, reconciliation, mortgage split.
8. Testing: synthetic fixtures only (stub Supabase REST in Playwright). Every existing tab must keep working.
   Done: `OUT=<dir> node tests/ui-smoke.js [step1 step2 step3 recurringUI generation expectedUI neverCounted
   importDedup tabs reduced]` serves a test copy of `index.html` (SRI attribute removed, supabase-js / Chart.js /
   MSAL replaced by `tests/stubs/`) and answers REST calls from `tests/fake-rest.js` (synthetic data, mirrors the
   `tx_sync` trigger and the `recurring_rules` CHECKs, enforces the unique `(recurring_id, recurring_due)` pair,
   atomic batch inserts, flags any write that sends `from_account` / `month_year` / `currency`). `newPage` takes
   `{ now, seed }` for a fixed clock and extra synthetic rows. `node tests/recurring-dates.test.js` runs the pure
   date logic (45 cases) straight from the block marked `<recurring-pure>` in `index.html`.

Status of the items above (2026-11-30): 1–6 built and tested with the synthetic suite. The owner's phone check is not recorded for any of them yet.
UI notes: the Add tab's sheet (`openEntrySheet` / `openTransferSheet` / `openConfirmSheet`, `saveSheet`,
`presentSheet`) and `dbDelete` / `afterMoneyWrite` / `showUndo(text, id, revert)` are reusable; the account editor
only edits existing accounts (creating one needs a currency, which the UI does not set).

**Item 6 as built** (decisions an incoming session should not re-derive):
- **Where:** Settings → Recurring (`renderRecurring`, rule form `recForm`); generation `generateExpected()` runs on
  app start (after accounts load) and after a rule is saved or resumed, serialised so runs never overlap; Activity
  shows an Expected card above the confirmed list.
- **Date rules** (`recurringOccurrences`, pure): weekly = every N weeks on the start date's weekday; monthly /
  yearly = every N months / years from the start month on `day_of_month` (empty = the start date's day), days
  29–31 clamp to the month end without drifting (31 → 28 Feb → 31 Mar; 29 Feb → 28 Feb → 29 Feb 2028).
  Start and end dates are inclusive; an occurrence before `start_date` is never produced.
- **Generation** (`recurringPlan`): occurrences after `generated_until` (or from `start_date` if never generated)
  up to today + 35 days, minus the `(recurring_id, recurring_due)` pairs already present, inserted as one atomic
  batch per rule (retried once on a unique-pair conflict, i.e. another device raced), then `generated_until` moves
  forward. **`generated_until` is what makes Skip stick** (Skip deletes the row; the pair is gone, the date is
  still covered). A rule that has never generated back-fills from its start date; the form warns and refuses
  more than 120 past entries.
- **Generates nothing:** paused rules, rules whose `end_date` is before today (even if an occurrence before the
  end was never generated, e.g. the app was closed for weeks: extend the end date to catch up), and rules on an
  archived account (tagged in the list). Resuming sets `generated_until` to yesterday: the paused period is not
  back-filled. Pausing leaves already generated expected entries in place (Skip them).
- **Editing a rule** deletes its still-expected entries dated today or later and steps `generated_until` back to
  yesterday, so they are recreated from the new schedule. Confirmed entries and earlier (overdue) expected ones
  are never touched. The form says so. There is no delete-rule in the UI (pause instead).
- **Confirm** = PATCH `date`, `amount`, `notes`, `status:'confirmed'` (+ `amount2` for a cross-currency transfer)
  with `status=eq.expected` in the filter. `recurring_id` / `recurring_due` / `source:'recurring'` stay, so the P2
  matcher can use `recurring_due` as the scheduled date and `date` as what actually happened. **Skip** = DELETE
  (same status guard). Both show Undo for ~5 s.
- **Never counted:** every total reads through `txGet` / `txGetAllCcy` (`status=eq.confirmed`). Two reads that did
  not are now confirmed-only: the 1Money import dedup (an expected row used to swallow an identical imported row)
  and the Add grid's category list. `neverCounted` compares every tab and its chart data with vs without
  expected entries. Budget reads `budget_targets` only (spent-per-category is on the Dashboard).
- **Known, left for later:** the 1Money import still writes `from_account` / `month_year` / `currency` (the
  trigger accepts it; P3 moves it to ids). A rule's cross-currency transfer leaves `amount2` empty until Confirm.

### P2 — Inbox and reconciliation (Opus high to design the matcher, Sonnet to build UI)
- **Inbox:** drop/upload files on phone or desktop → private bucket.
- **CSV (current, savings):** parsed in the app, deterministic.
- **PDF / screenshots / photos:** processed by the desktop flow (P4) into
  *proposed* transactions.
- **Matcher:** same account, exact amount, date ±3 days (±5 for recurring),
  description/counterparty similarity, learned rules (counterparty → category).
  Outcomes: matched · missing in app (propose create, category guessed) ·
  missing in bank · mismatch (propose fix) · duplicate · transfer pair ·
  card settlement.
- **Review queue:** one card per flag with the recommended fix; accept / edit / dismiss.
- **Balance check:** per account per month, bank vs app; remaining difference
  must equal open flags.

**Before P2 starts** (written at the end of P1 UI item 6; the owner's items are the only ones a session cannot do):
- Owner: phone-check P1 and merge the P1 branch to `master`; P2 builds on `expected` / `recurring_due` (Confirm keeps
  the scheduled date, so the matcher can compare it with the bank date).
- Owner: opening balances for the accounts added in P1 (they start at 0) — the month-end balance check needs them.
- Owner: how each bank file identifies its account (IBAN or last digits) → stored **in the database** (e.g. on
  `accounts` or `app_settings`), never in the repo. Format samples for parser fixtures must be synthetic (same
  columns as the Data sources table, invented rows).
- Design session (Opus, high): matcher rules and tolerances, the flag / proposal data model and its migration + RLS,
  the Inbox tables around the existing private bucket. Build sessions (Sonnet, medium): CSV parsers and the
  review-queue UI against that spec. PDF / screenshot reading stays in P4.

#### P2 design (done 2026-11-30, branch `claude/great-franklin-k903ou`)
Documents: `docs/p2-matcher.md` (spec + synthetic worked examples), `docs/p2-data-model.md`, `docs/p2-build-plan.md`
(sub-tasks, models, exact prompts). Migration `supabase/migrations/20261201120000_p2_inbox_recon.sql`: **applied 2026-11-30**
(owner-approved; live version `p2_inbox_recon`). Verified live: RLS + one owner-only policy on all 8 new tables, 0 rows,
anon refused on tables and on `recon_apply` (permission denied), a signed-in non-owner gets "Not allowed", no TRUNCATE,
functions with a fixed search_path; advisors: nothing new (only the leaked-password note, irrelevant with passkey /
email code, and unused indexes on empty tables).
Decisions (an incoming session should not re-derive them):
- `transactions` stays the owner's ledger. Bank data lives in `bank_lines` (signed amounts, account currency,
  `bank_ref` unique per account). Differences live in `recon_proposals` with the fix as data (a whitelisted list of
  operations) and are applied only by `rpc/recon_apply` (one transaction, stale-checked, Undo via `recon_undo`).
  `status:'proposed'` is for P4 receipts / screenshots only. The card PDF (P4) is a statement → `bank_lines`.
- Exact matches are **links** (`bank_lines.tx_id`), not proposals: they change nothing in the ledger and can be
  unlinked. Everything that changes the ledger is a proposal.
- Expected entries match on `recurring_due` ±5 days; accepting is the P1 Confirm (date = bank date).
- Pesos: lines only meet legs in their own currency; `amount2` is filled from a destination-currency line, never computed.
- Bank accounts are identified by `account_identifiers` (owner-typed suffixes / settlement text), never in the repo.
- Balance check: opening anchors (`balance_anchors`) + confirmed legs vs the statement's resulting balance; the
  difference must equal open flags + timing + pending + ignored. `accounts.balance` is not used (unchanged).
- No change to existing tables or to P1 behaviour is needed.
Tests: `node tests/recon-matcher.test.js` (65 cases, matcher in `<recon-pure>` in `index.html`, inert until the build);
`tests/db/run.sh` applies P0 → P2 on a throwaway local Postgres and checks `recon_apply` / `recon_undo`, RLS, anon.

### P3 — Mortgage link and polish
- Auto principal/interest split for mortgage payments from the existing schedule.
- Equity on the accounts overview and dashboard.
- Budget and overview tabs reviewed (they replace 1Money's).
- Better error states (e.g. "database asleep, tap to retry"), offline queue for input.

### P3b — Look and feel (after P3, before P4)
Added 2026-11-30 at the owner's request: the design skills were named in `CLAUDE.md` and used for P1, but no step covered a pass over the whole app.
- Sonnet, medium, one session. Use `impeccable` (Operate mode, review first) and `apple-design`; `hallmark` only if the owner names it.
- Start with a written review: per tab, what is inconsistent, cluttered or hard to scan (spacing, type scale, colours, dark mode, phone width). Stop for the owner's OK on the list before changing anything.
- **Inbox first** (owner got lost on it on 2026-11-30: Upload, Balance check and Review are long and dense on the phone; the Review box says "176 to review" with no way to focus). Ideas to weigh, not decided: collapse sections, a clear "what to do next" line, show only the newest month by default.
- Then Add, Activity, Balances, Budget, Mortgage, Runway, Settings.
- Rules: no change to behaviour, data or schema; keep motion respectful of reduced-motion; synthetic data only; run the whole test suite; screenshots at phone width before / after.
- **Built (owner approved the whole list, 2026-12-01; no behaviour, data or schema change):** (1) type scale and colour tokens in `:root` (seven text sizes, none under 11 px), dark palette via `prefers-color-scheme` (`light-dark()` for the group colours, charts follow `--muted`, two `theme-color` metas); (2) Inbox: Upload / Balance check / Review / Files are folding rows with a one-line summary (`ibFold`, state in `IBV`, screen-only), a **Next** line on top (`ibNextInfo`), Review shows the newest month and one button for older months, review cards are compact (the bank-line / entries detail is one tap away, open while editing), the Balance check explainer and "What does Reconcile do?" are collapsed; (3) other tabs: edge shadow on sideways-scrolling tables (`.hscroll`), month names never wrap, nav bar fades at the edge that has more tabs and keeps the active tab in view, Activity drops the EXP badge and the dashed side bar on Expected rows, Budget envelope header wraps, KPI tiles fit four across, Settings → Danger zone moved to the bottom. Not done (owner's call, not in the approved list): fewer / re-grouped nav tabs, bulk accept, filters by kind.
- Possible small step earlier than P3b if the Inbox keeps blocking the owner: bulk accept per month, or a start date for Reconcile (both only ideas, nothing built).

### P4 — Desktop automation (no paid API)
- Scheduled Claude Code task on the desktop (owner's plan, no API bill):
  checks the Inbox, reads receipts / PDFs / screenshots, writes *proposed*
  transactions, never confirms them.
- Trigger: evening schedule and/or a "process now" flag set from the phone.
- Requires the desktop on and the Claude app running.

## Model guidance

| Work | Model / effort |
|---|---|
| Planning, security, auth/RLS, schema migrations, matcher design | Opus, high |
| UI building, styling, small fixes, parsers with a clear spec | Sonnet, medium |
| Clicking buttons (Supabase restore, GitHub settings) | No model |

One phase (or one sub-task) per session; start fresh sessions instead of one long chat.

## Open questions

- Mortgage lender (institution is empty on the house and mortgage accounts).
- Opening balances for the 5 accounts added in P1 (they start at 0, "never synced"). Since P2 they are `balance_anchors` (kind `opening`); CSV accounts can take them from the first statement.
- P2: ~~approval of the migration~~ (applied 2026-11-30); exact header rows and value formats of the current-account and savings CSVs;
  whether P1 is merged; identifiers per bank account (typed in the app, never in the repo).
- Wealth view shows one investment role; the second investment account added in
  P1 is not in it yet (P3 overview review).
- ~~Pesos currency code / account kinds and banks~~ → done in P1 (2026-11-30): MXN;
  no existing account was in pesos, so 3 MXN accounts were added instead of
  converting one; 0 transactions changed currency.
- ~~Hosting option a / b / c~~ → decided: a, history squashed (P0 step 6).
- ~~Passkey implementation route~~ → decided (P0 step 2).

## Status

Dashboard improvements (2026-12-05): list kept in `docs/dashboard-plan.md`, discussed one item at a time. Items 1–2 built on `master` (Year view: income by source + money earned; one savings-rate rule; interest is the category `Intereses`, now fixed in Dashboard and Activity). Pure `<inc-pure>`; tests `tests/income-split.test.js` (12), `ui-smoke` step `yearSources`. Item 3 (Year view split into Spending / Cash flow / Net worth change; net worth walked back from today, principal not a loss, past years anchored) built by a Sonnet session on `claude/year-tables`, reviewed here and merged; pure `<nwflow-pure>`, tests `tests/nwflow.test.js` (10), `ui-smoke` step `yearTables`. Item 5 (Year charts: cash against cash, mortgage at the base of the red stack) built by Sonnet on `claude/year-charts`, reviewed (drawn with the real Chart.js) and merged. Investment entries rebuilt in the live DB on 2026-12-05 with the owner's OK (see the plan file). Items 7–10 (Wealth view rebuild, `account_history`, accounts managed for others via `accounts.in_net_worth` + Settings switch) built by Sonnet on `claude/wealth-view`, reviewed (real Chart.js) and merged; chart axis labels `axisEur`. Item 11 (Month view: tiles, savings-rate / over-budget banner, folded Top 10 and Otros) built by Sonnet, reviewed and merged. Item 12a (budget lines monthly / yearly, Budget Month | Year with forecast, new-year carry-over; `budget_targets.period` live) built by Sonnet, reviewed and merged; 12b (flexible groups: the group total is the limit, categories are guides, amber when covered) merged. New budget in the app for 2027 and for 2026 from November. Item 17 (Wealth: Update value, 6-week reminder, one Savings box, period returns chained month by month) merged. Item 15 (planned yearly bills, Coming up, debt-tracker balance) merged; item 18 (Activity: Dashboard-style month tiles, Selection card, type-aware category filter) merged; item 19 (Runway rebuilt: cash first, then monthly investment withdrawals; Base 5% / Cautious −15% + 3%; Plan vs Pace; request date 10 working days before the 1st) merged 2026-12-06; item 19b (Runway v3: hero with Base | Cautious, levers on screen (target spend without the mortgage + the mortgage as a fixed line, pace window 1/3/6, no income lever), money-journey and spend-vs-target charts, history + NOW + projection table) built by Sonnet on `claude/runway-v3`, reviewed and merged 2026-12-07; 19c (pace as three tiles 1 / 3 / 6 months, money journey from the month after today with one first-withdrawal marker, yearly bills named in the future rows, past rows "over / under", NOW row total only + a plain Today line) merged 2026-12-07. Owner (2026-12-07): the monthly budget lines do not include the planned yearly bills, so adding the bills in their month is no double count. Known: the current month is not simulated (the Today line says when cards owed exceed the bank). Open: owner's phone checklist; P4 in a fresh session. Waiting for the owner's look on the phone. Runway still counts interest as cash income on purpose (it is real money). The `ui-smoke` inbox "duplicate file refused" flake is fixed (2026-12-05): the test's `upload()` helper returned before the reconcile run that follows a parse had made its last write (`balance_checks` POST from `bcSettled`), so that POST sometimes landed in the duplicate check's "nothing written" count; the helper in steps `inbox` and `inboxAbn` now also waits for `.rq-run` to be enabled again. Test-only, no app change.
Reconcile fixes (2026-12-07, merged to `master`, no DB change): (1) `reconBalance()` read the month-end bank balance from the highest `line_no` of the last day, but ING files are newest-first, so days with several lines gave the balance before the last debits; it now takes the line that ends the day's balance chain, in either file order (test in `tests/recon-matcher.test.js`). This cleared every "unexplained" Debito ING month. (2) The matcher flagged mortgage interest as "in the app, not in the bank" when the bank line was linked to the principal only; an entry whose `bank_ref` minus its `#…` suffix equals a linked line's ref, or with no ref but principal + it = the line on the same account and day, now counts as in the bank (5 synthetic tests). Owner: run Reconcile and Balance check refresh once to clear the old proposals / checks. Later the same day (merged): (3) a file without a balance column (credit cards, Trade212) builds the bank balance as opening anchor + all its lines (ignored ones included) when its statements reach the check's end; a statement that stops mid-month is built as of its last day (partial, cannot be closed); a balance printed in the file wins over a typed one, a typed one wins over a built one, and the typed form shows only when there is no file (`reconBalance` `input.statements`, `bank_derived`, "Built from the file's lines"). (4) The split-leg rule lives in one pure helper `reconSplitLegs()` used by both `reconcile()` and `reconBalance()`, so mortgage interest paid inside the principal's bank line is no longer counted as Pending in the balance check. Tests: `tests/recon-matcher.test.js` (80), `ui-smoke` step `balanceCheck` reworked (typed flow on CUR with its file removed).

Full review + batch 1 (2026-12-07): review report `docs/review-2026-12.md` and batch specs on branch `claude/full-review` (fix plan in 11 batches, §9). **Batch 1 merged to `master`** (no behaviour, data or schema change; screens pixel-identical): every data value that reaches `innerHTML` is escaped (stored XSS from bank text in notes closed), Chart.js is `dist/chart.umd.js` with SRI + `defer`, MSAL is loaded on demand in `getMSAL()` with SRI, meta CSP added (scripts only from self + jsDelivr; connect only to Supabase, Graph, Microsoft login and the OneDrive file hosts). Tests: `ui-smoke` steps `xssSweep`, `scriptsLazy`, any CSP violation fails the run; whole suite green (unit 377, ui-smoke 984, db). Owner phone check done (2026-12-07): charts, sign-in and OneDrive work under the CSP (OneDrive asked to reconnect once: expected after ~24 h, Microsoft's SPA sign-in limit; not caused by batch 1). **Batch 3 merged to `master`** (2026-12-07, no schema or layout change): `txGet` / `txGetAllCcy` page through `dbGetAll` with a stable `…,id.asc` order (a caller's `limit=` is a total), and the 1Money duplicate checks, Activity expected reads, planned-bills expected read, category use (newest 5000) and Learned rules read every row. Year views, Budget, Runway and the 1Money import no longer lose rows past 1000. Tests: `fake-rest` caps every GET at 1000 like PostgREST; new `ui-smoke` step `pagedReads` (1215-row synthetic year) fails 7 on the old code, passes now; whole suite green (unit 377, ui-smoke 998, db). **Batches 11, 4 and 6 merged to `master`** (2026-12-07, no schema change; specs on `claude/full-review`). **11 CI:** `.github/workflows/tests.yml` runs unit, ui-smoke, `tests/db/run.sh` and the desktop PowerShell tests (Windows) on every push; no third-party actions (plain `git fetch`), no secrets. **4 Balance check gaps:** pure `reconGaps` (balances that don't join = gap; without balances a hole > 7 days = gap); `reconBalance` status `gap` (never closable, stored as `no_bank` since the DB constraint has no `gap`); months no file touches are listed; "Nothing is missing" stores spans in `app_settings.bc_quiet_spans`; Inbox Next names the missing file. Live data read-only: 0 gaps today. **6 Offline:** `sw.js` (GET allowlist: app page network-first 4 s, shell + pinned CDN cache-first; Supabase/Microsoft never cached); Add screen opens offline from `fin.offlineMeta` (names only, no amounts); `outboxMerge` fixes the send race; `isoLocal` for every local today. Tests: unit 409, ui-smoke 1034, db, CI green. **Owner phone check:** open once online, airplane mode, close and reopen → Add screen; keep an entry on the phone; airplane off → sent once (also confirms staying signed in offline). Batch 2 (auth settings) **parked by the owner** (2026-12-07); when resumed, sign-out must also clear `fin.offlineMeta`. **Batch 5 (data tidy, 2026-12-07, owner OK):** deleted the 5 unused `app_settings` keys (`rw_income`, `rw_incomeUntil`, `rw_pace`, `rw_target`, `account_config_pre_p1`; nothing reads them). The 16 `initial-fill` `inbox_files` rows are kept on purpose (deleting one cascades to its statements and bank lines; `other` is the right kind for the 11 card CSVs and 1 savings PDF: the app has no kind for them); Re-parse now says the original is not stored. **Owner to do:** delete the 4 orphan objects in Storage → `inbox` → folder `2026` (the only objects in the bucket; SQL deletes are blocked by Supabase), and add the missing identifier of the one savings account in Settings → Accounts. **Batch 8 (robot hardening) merged to `master` and its migration `20261207150000_p4_robot_guard.sql` applied live** (2026-12-07, owner OK; verified: new guard body, trigger on, no anon execute): the robot sets `onedrive_path` once (only exception: re-filing a lost non-bank desktop copy with no storage copy), files only rows `p4-file.ps1` files, clears `storage_path` only on a filed row; `desktop/.claude/settings.json` (`dontAsk` + exact allow-list, no web/MCP, no reading `robot.cred` / `config.json` / `OneMoneyApp`); scripts always log the robot out (`try/finally`); `p4-task.md` treats document text as data. Tests: db R13–R18, desktop e2e injection + LOGOUT; whole suite green. **Owner to do on the desktop:** pull the repo, start runs (and the scheduled task's working folder) in `<repo>\desktop`; fix the paths in `desktop\.claude\settings.json` only if OneDrive or `%LOCALAPPDATA%` are not in the default place. Batches 7, 9, 10 not started.

Year change (2026-12-31): the app opens on the current year (it was hardcoded to 2026), and the month arrows on Dashboard and Budget cross the year border (← from January goes to December of the year before; both tabs share the year, so both move). Test: `ui-smoke` step `openingYear`; the whole suite was also run with the clock on 2 January 2027. Known: the year button in the header only changes data on Dashboard, Budget and Mortgage; hidden on the other tabs in round 1.

App review (2026-12-31): report `docs/review-2027-01.md` on branch `claude/app-review-2027-01` (2 high, 9 medium, 10 low; synthetic data). Planner's check against the live data (counts only): no saved amount looks damaged by the thousands-dot bug (H1); no month is closed yet (H2 is real for the owner); M4 and M5 do not affect the owner today. Order agreed as rounds: **1** amounts, new day, year button (spec `docs/round-1-fixes.md`; built by Sonnet, reviewed, **merged to `master` 2026-12-31 with the owner's OK**; one parser `bkParseAmount` in `<amount-pure>`, `checkNewDay` / `<newday-pure>`, year button on Dashboard, Budget and Mortgage only; tests `typed-amounts`, `newday`, `ui-smoke` steps `typedAmounts`, `newDay`, `yearButton`; owner's phone check of the amounts passed 2026-12-31); **2** number format `1,234.56 €`, closing a month once the next file is in (owner: no "nothing more was booked" button, the newest month stays open until then), (H2; spec `docs/round-2-closing-and-format.md`; built by Sonnet, reviewed, **merged to `master` 2026-12-31 with the owner's OK**: one formatter `<fmt-pure>`, `bkParseAmount` in the new format, `reconCheckEnd`; tests `ui-smoke` step `round2`; part C, bringing back dismissed lines, dropped the same day); **3** edit / delete a saved entry and the "Bank files loaded until" line (spec `docs/round-3-edit-entry.md`; built by Sonnet, reviewed, **merged to `master` 2026-12-31 with the owner's OK**; migration `round3_owner_edited_at` applied live the same day; `<edit-pure>`, `<bankline-pure>`; tests `edit-entry`, `bank-loaded`, `db/round3.sql`, `ui-smoke` steps `editEntry`, `bankLine`); **4** budget forecast, Runway counts the rest of the month, small fixes (spec `docs/round-4-budget-and-small-fixes.md`; built by Sonnet, reviewed with three corrections, **merged to `master` 2026-12-31 with the owner's OK**; `rwRest` / `rwStillToPay`, `budMonthOk`, `whAsOf`, `axisEur`; tests `runway`, `budget-plan`, `wealth`, `ui-smoke` step `round4`; next: load the December bank files from the chat, `docs/fill-from-chat.md`; M6, M8, L1–L10, M7, M9; chart scales that repeat a label such as "€2k €2k").

**Way of working changed (owner, 2026-12-31): Claude is the brain.** Files are dropped in a chat and Claude fills the app after the owner's OK (`docs/fill-from-chat.md`); the app records and shows. So: Inbox upload, Review and the desktop filing (P4 M1) stay as a backup without new features; **P4 M2 (photo → suggested entry in the app), P4 M3 (weekly desktop run) and old batch 7 (balances computed by the app) are dropped** unless the owner asks for them again. M1 (dismissed lines) and M2 (tracked debt when accepting in Review) of the review only matter in the backup path.

Keep-alive (2026-12-29, owner OK): `.github/workflows/keepalive.yml` calls `public.ping()` daily so the free-tier database is not paused. Migration `20261229120000_keepalive_ping.sql` applied live; `ping` is the only thing anon can call (no table access). GitHub disables the schedule after 60 days without repository activity: re-enable in the Actions tab. If Supabase still sends a pause warning, run it more often.

Round 5, Look setting (2027-01-01, merged to `master` after the owner's OK, no schema or data change): Settings → Appearance → **Look**: Current (default, unchanged), Quiet, Control room, The Monthly, Combined. Colours, type, shapes and menu icons only; saved per device (`fin.look`, `data-look` on `<html>`). Spec `docs/round-5-looks.md`; fonts in `fonts/`, loaded only for the chosen look. New colours go in variables, never as literals, with a value for each look. In the four looks ordinary spending is not red. Test: `ui-smoke` step `looks`. It is a trial: the owner keeps the looks they like and the rest are removed. Waiting for the owner's phone check. Fix 2027-01-02: tables on a phone are tighter in the looks, so they are never wider than in Current whatever font the phone uses (GitHub's tests caught it). Known, in Current: on a 390 px phone the "Now" amounts of Savings and Investments in Balances can lose their last characters (synthetic data).

| Phase | State | Notes |
|---|---|---|
| Design skills installed | done | `.claude/skills/` (apple-design, hallmark, impeccable text-only); see `.claude/skills/SOURCES.md` |
| P0 | done (2026-11-30) | Exit criteria met: anonymous access refused on every table/verb (incl. wipe path) and on the inbox bucket; owner signed in on desktop and phone (persistent sessions). Auth = native passkey + email code; owner-only RLS on all 16 tables; account names in `app_settings.account_config`; Windows import retired; hosting = option a (public repo, history squashed to one commit). |
| P1 | done, merged to master (2026-12-01; owner phone check passed) | Data/schema done (see P1 data layer). **UI items 1–5 done** (owner's phone check not recorded): Add tab (category grid + bottom-sheet input), transfers (amount2 across currencies), accounts overview by type with pesos separate, account editor. **Item 6 done** (branch `claude/clever-einstein-q4jbi4`, on top of `claude/zealous-goodall-iiax64`): Settings → Recurring (rules, pause, form), expected entries generated on app start (idempotent, 35-day horizon, `generated_until`), Activity Expected card with Confirm / Skip / Undo, never counted on any tab (see "Item 6 as built"). Tests, all synthetic: `tests/recurring-dates.test.js` (45 cases) and `tests/ui-smoke.js` (178 checks). **Owner: check items 1–6 on the phone (item 6 list in the session summary), then merge to master. Next: P2.** |
| P2 | design done, migration applied (2026-11-30); build in progress. **Sub-task 5 built (balance check), waiting for the owner's check of a real month.** **Sub-task 4 built (matcher run + review queue), waiting for the owner's review of a real month on the desktop.** **Sub-task 3 built (Inbox), waiting for the owner's phone + desktop upload check.** **Sub-task 1 done (CSV parsers, `<csv-pure>` + `tests/csv-parsers.test.js`, 28 cases, synthetic).** **Sub-task 2 done (Settings → Bank accounts): owner's phone check passed; P1 + P2 sub-task 2 merged to `master` (fast-forward, 0aab2ef).** | Branch `claude/great-franklin-k903ou` (on top of `claude/clever-einstein-q4jbi4`). Matcher spec, data model, migration (applied after owner approval, verified live; `tests/db/run.sh` locally), pure matcher + 65 tests, build plan. Build sub-task 0 (apply) **done**. **Owner: send the CSV header rows / formats (unblocks sub-task 1); say whether P1 is merged; later type identifiers and opening balances in the app.** Sub-task 2 **built** (branch `claude/happy-brahmagupta-47uupv`, on top of `claude/great-franklin-k903ou`): Settings → Bank accounts (`renderBankAccounts`, `bk*` helpers): per non-archived account, identifiers (5 kinds, normalised like the DB checks, DB error shown on a duplicate, Delete + Undo) and an opening balance (`balance_anchors` kind `opening`, own currency symbol, edit / delete), plus a collapsed Learned rules list (pin / unpin, delete + Undo; no create form). Tests: `tests/fake-rest.js` has the 3 tables with the migration's CHECK / UNIQUE rules; `ui-smoke.js` step `bankAccounts` (synthetic `TEST01`…, EUR and MXN). **Owner: type the identifiers and opening balances in the app.** Sub-task 1 **built**: formats read from the owner's exports (structure only): both files `;`, quoted, decimal comma, ASCII, CRLF, newest line first (also within a day), balance chain holds in file order. Current account: date `YYYYMMDD`, no currency column (EUR), own-account column = IBAN. Savings: ISO date, Currency column, one file for several accounts told apart by the **Account** column (not "Account name", identical for all) → `file_label`; Settings help text fixed. API: `csvDetect`, `csvParseBank`, `csvResolveAccounts(lines, identifiers, accounts)`, `csvStatements`, `bankRef` / `csvAssignRefs`, `csvForDb` (drops `own_ident`), `csvSha256`, `csvDecode`. Sub-task 3 **built**: new Inbox tab (`renderInbox`, `ib*` helpers). Upload (phone: Choose files; desktop: also drop) → sha256 first (duplicate refused, even under another name) → `inbox_files` row → object to the private `inbox` bucket at `<yyyy>/<id>.<ext>` over the Storage REST endpoint with the session token (a failed upload removes the row again). CSVs: detect → parse → resolve accounts → `bank_statements` + `bank_lines` (`on_conflict=account_id,bank_ref` + ignore-duplicates, so overlapping exports add only new lines; verified on real Postgres in `tests/db/p2-inbox-lines.sql`). Per account: new / already known, period, chain ok. Lines with no account are kept (`account_id` null) and the panel lists the file's own-account text so the owner can add an identifier, then **Re-parse** (deletes only the lines the file owns). Unrecognised CSVs and 1Money exports are refused (nothing stored); PDFs / images are stored as `uploaded` / kind `other` for P4. Delete = two taps, refused while a line is linked through an accepted proposal, removes lines + statements (cascade) and the object. No kind override and no Reconcile button yet (sub-task 4). Tests: ui-smoke step `inbox` (fake storage + the 3 tables in `tests/fake-rest.js`). **Owner: upload one real CSV from the phone and one from the desktop and say whether the counts look right (counts only).** **Sub-task 4 built** (branch `claude/zen-bardeen-56g5gb`, from `master`; no schema change, matcher untouched): Inbox → *Review* (`rq*` helpers). "Reconcile" button + a run after each upload batch / re-parse: loads the data, runs `reconcile()`, writes links (`bank_lines` PATCH, `tx_id=is.null`) and proposals (only new keys; open ones refreshed when the matcher now says something else, superseded ones reopened when their data returns, stale open ones superseded); a re-run with nothing new sends no write. Queue grouped by month and account: reason in words, bank line | entries side by side, the fix as a sentence; Accept = `rpc/recon_apply(p_id)`, Edit = `recon_apply(p_id, p_fix)` (category edit rewrites `learn_rule`), Dismiss = PATCH, alternatives, Undo ~5 s via `recon_undo`; `needs_amount` blocked until typed; stale → "This changed since the last run — reconcile again"; Matched (n) with Unlink (the next run links the pair again). Lines without an account are left out of the run (the Inbox lists them). Nothing is auto-applied. Tests, synthetic: `ui-smoke` steps `reconQueue` (E1–E15 world in `tests/recon-world.js`) and `proposalsNeverCount`, `tests/fake-rest.js` (`recon_proposals`, `rpc/recon_apply` / `recon_undo`), `tests/db/p2-recon-apply.sql` T11–T13. Details and known gaps: `docs/p2-build-plan.md` (section 4, "As built"). **Owner: type the identifiers (and opening balances), upload one current-account CSV and the savings CSV in the Inbox, tap Reconcile on the desktop and review one real month; say what is wrong.** **Sub-task 5 built** (branch `claude/vibrant-wozniak-v3a4qt`, on top of `claude/zen-bardeen-56g5gb`; no schema change): Inbox → *Balance check* (`bc*` helpers): per account with statements (or a typed balance) and per month, `reconBalance()` → bank vs app, difference split into open flags (link filters the Review queue), timing, pending, ignored and the unexplained rest, chip ok / explained / unexplained / no anchor / no bank, each in its own currency, nothing summed across accounts. Results upserted into `balance_checks` (`on_conflict=account_id,month`, only when changed); typed bank balance for accounts without statement balances (`bank_source:'owner'`); Close month (only unexplained = 0, full month) / Reopen with Undo; a closed month is never rewritten. Tests: `ui-smoke` step `balanceCheck` (synthetic E1–E15 world + anchors, 48 checks; whole suite 392), details in `docs/p2-build-plan.md` (section 5, "As built"). **Owner: enter opening balances (or accept the opening-balance suggestions), reconcile one real month, open Balance check and say whether bank / app / the split look right (describe, don't paste numbers).** **Settings merge built** (branch `claude/exciting-pasteur-x3ftzp-accounts`, on top of `claude/vibrant-wozniak-v3a4qt`; no schema change): Settings → Bank accounts and the account editor are one section, **Settings → Accounts**: one row per account (archived included), meta = type · currency · identifiers · opening balance; one panel at a time = account fields, then Bank details (identifiers, opening balance; none for archived accounts); Learned rules stay a collapsed list below. Behaviour unchanged; texts now say "Settings → Accounts". Tests: `ui-smoke` steps `step3` and `bankAccounts` adapted, plus each-account-once, one-panel and draft-survives checks. **Owner: check on the phone that Settings → Accounts shows every account once and each panel opens, edits and saves.** **ABN AMRO account export parser built** (branch `claude/cool-pasteur-bq3hd6`, on top of the Settings merge; **no schema change**): `<csv-pure>` reads the bank's account export saved as **CSV / TSV or the TXT export** (`csvAbnShape`, `csvParseAbn`, `csvAbnDescribe`, `csvAbnCents`): columns `accountNumber, mutationcode (= currency), transactiondate YYYYMMDD, valuedate, startsaldo, endsaldo, amount (signed), description`; tab / `;` / `,`, header optional for tab and `;`, decimal comma or point, BOM, Excel's `123.0` account numbers. `description` → counterparty name + IBAN, remittance (`notifications`), short kind; `ACCOUNT BALANCED` rows get `tx_kind = interest`. Stored as `inbox_files.kind = bank_csv_current` (the CHECK list is unchanged) with `parser = abn_account`. **Accounts:** the account number is the tail of the IBAN, so the existing **`iban_suffix`** identifier (last 4–6 digits) matches it; a full `iban` identifier also matches an 8+ digit bare number by its tail. `file_label` is not needed. **Chain check** per account: each row `startsaldo + amount = endsaldo` and the lines link in file order (either direction); breaks are counted in `chain_breaks`; `opening_balance` = the first row's `startsaldo`. **The binary `.xls` is read too** (owner OK, 2026-11-30): SheetJS `xlsx@0.18.5` `xlsx.core.min.js` from jsDelivr, pinned with an SRI hash, **loaded only when an `.xls` is uploaded** (`ibLoadXlsx`, `IB_XLSX`; no other page load is affected); the first sheet's rows become tab text (`csvFromRows`) and go through the same parser, the original `.xls` is stored (bucket type `application/vnd.ms-excel`) and Re-parse reads it again. `.xlsx` is refused with a hint. Known: npm's 0.18.5 is the last SheetJS release on npm and has published advisories for crafted files (prototype pollution, ReDoS; fixed only in SheetJS's own newer builds, not on jsDelivr); the input here is the owner's own bank download, and the library is loaded on demand only. If that is not acceptable, switch to CSV/TXT exports and remove `IB_XLSX`. `csvRecords` now opens a quote only at the start of a field. Tests (synthetic only): `tests/csv-parsers.test.js` (46), `ui-smoke` step `inboxAbn` (SheetJS is stubbed in `tests/stubs/xlsx.js`; the real library was checked by hand on a synthetic BIFF8 file and on the owner's file, counts only); whole suite green. The BEA / GEA card-line pattern is written from the bank's known layout, not seen in the owner's sample, so it is unverified. **Owner: in Settings → Accounts add an *IBAN ending* (last 4–6 digits) to each ABN account, upload the ABN export (the `.xls` itself works now, CSV / TXT too) from the phone and say whether the account list, periods and "Balances add up" look right (counts only).** Next: P2 wrap-up with the owner's findings, then P3. |
| P3 | built; waiting for the owner's phone checks. **Sub-task 5 done (offline queue for input, on `master`; no schema change, automated tests only):** when a save fails because the database is asleep / there is no connection, the sheet keeps its message (nothing changed, never retried by itself) and now also offers **Keep on this phone, send later** (opt-in, in the sheet footer; not offered for Confirm). Kept entries live in `localStorage` (`fin.outbox`) with their own client-made `id`, so a send that had in fact arrived is harmless (duplicate key = sent). An *N waiting to send* card on the Add tab lists them (Remove with Undo, Send now); they are not in any total until sent. They are sent on app start, when the phone comes back online, when the app returns to the foreground, and on Send now: in order, stopping at the first asleep / not-signed-in answer; a real database error marks that entry *Not accepted* with the reason and it is kept, never retried. Expected-entry confirm, imports and Inbox are not queued. The queue holds the entries on that phone only (cleared with the site data; sign-out leaves it, it sends after the next sign-in). Pure `<outbox-pure>`; `tests/outbox.test.js` (7), `ui-smoke` step `dbAsleep` (keep, no auto retry, already-arrived, send back online). `tests/fake-rest.js` now rejects a duplicate transaction id like Postgres. **Sub-task 3 done (Budget tab: spent vs budget, on `master`; no schema change, automated tests only):** the Budget tab now has a month switcher and shows, per category and per group (Discretionary / Semi-Discretionary / Fixed, kept as is), what was spent this month, what is left or over, and a bar; the header shows budget, spent and left. Spent = confirmed EUR expenses via `txGet` (pesos and expected entries never count; mortgage not in the groups), same thresholds as the Dashboard (>80% yellow, >100% red); pure `<bud-pure>` (`budGroupStats`, `budStatus`). Owner chose: only this; overview left as is; no copy-last-year, no unbudgeted-categories card. Tests: `tests/budget.test.js` (6), `ui-smoke` step `step3`. **Sub-task 2 done (equity on overview + dashboard, on `master`; no schema change, automated tests only):** pure `<equity-pure>` `homeEquity(accts, ccy)` = house value − |mortgage debt|, EUR only, archived ignored; overview Home equity card shows the house, the debt as a minus, and an Equity line (with debt as % of value); dashboard Breakdown *Home Equity* row uses the same helper; Mortgage tab reads it too, so all three agree whatever sign the debt is stored with. Pesos property/mortgage accounts stay in their own currency group. Net worth is unchanged (still the plain sum of EUR balances, so it assumes the debt is stored negative). Tests: `tests/equity.test.js` (10), `ui-smoke` step `step3`. **Sub-task 4 done (error states, merged to `master`, automated tests only).** **Sub-task 1 done in code and merged to `master`; migration applied 2026-12-01 (owner OK); waiting for the owner's check on a real statement.** Order agreed: 1 split, 4 error states, 2 equity on overview/dashboard, 3 budget/overview review, 5 offline queue (each decided one by one). | Branch `claude/p3-mortgage-link` (from `master`). **Sub-task 1:** pure block `<mtg-pure>` in `index.html` (`mtgApplySplits`, `mtgSplitAmounts`, `mtgEventFor`, `mtgLastPayment`) works on the matcher's output and leaves the matcher untouched: a bank debit on the paying account, on the configured days of the month, within ±25% of the expected payment (rate event with a payment, else the last month's total) replaces the matcher's "in the bank, not in the app" proposal with a **`mortgage_split`** proposal: interest = debt × rate ÷ 12 (rate = event on the payment date, else the rate implied by the last month), principal = the rest, in cents, so the parts add up exactly; two `insert_tx` (Mortgage Principal linked to the bank line; Mortgage Interest with `bank_ref` = the line's + `#int`) + one `link`. Several waiting payments chain (the next starts from the debt reduced by the previous principal). Review card: reason in words, Accept / Edit (type the interest, the principal follows) / Add as one entry (the matcher's original fix) / Dismiss; Undo ~5 s. Accept lowers the mortgage account balance by the principal (as an import does), Undo puts it back; "Add as one entry" leaves it. The interest entry is not flagged "in the app, not in the bank" (filtered in the run, matcher untouched). Set-up: Mortgage tab → *Automatic split of payments* (paying account + days, saved in `app_settings.mtg_split`; not set up = nothing changes). Nothing is applied automatically. **Schema:** one migration, `supabase/migrations/20261201130000_p3_mortgage_split_kind.sql` (only adds `mortgage_split` to the `recon_proposals.kind` CHECK; **applied 2026-12-01 after the owner's OK; the live CHECK was read back and lists `mortgage_split`**). Tests (synthetic): `tests/mortgage-split.test.js` (18), `ui-smoke` step `mortgageSplit`, `tests/db/p3-mortgage-split.sql` (real Postgres via `tests/db/run.sh`). A line whose text says hypotheek / mortgage / hipoteca is recognised on any day (the amount is still checked). Known: the debt used is the mortgage account's current balance, so payments older than the last accepted one are approximate; a payment already matched to a recurring entry is left to the matcher. **Owner: in Mortgage → Automatic split pick the paying account (days ~1–10), tap Reconcile in Inbox after uploading the statement, and say whether the split proposal looks right (describe, don't paste numbers).** **Sub-task 4 (branch `claude/amazing-carson-ho608q`, on top of sub-task 1; no schema change):** every Supabase call goes through `dbFetch` / `dbHttpError`; `<db-err-pure>` (`dbErrKind`, `dbMakeError`, `dbErrText`) tells *asleep / no network* (fetch fails, or 502-504 / 520-540 with a non-JSON body, 540 always) from real errors (PostgREST JSON: permission, CHECK, bad data keep their own message; 401 / not signed in stay on the login path). Read screens (Add, Dashboard, Activity, Budget, Balances, Runway, Mortgage) show a card *Database is asleep* (or *No connection* when the phone is offline) with a thumb-sized **Tap to retry**; real errors keep the Error card plus a Retry; Inbox, Review, Balance check, Settings → Accounts and Recurring add Retry to their load-error line. Retry = `switchTab(activeTab)`, only on tap. Writes show *Database is asleep. Nothing was changed; try again in a minute.* in the existing message (sheet error, toast, "Not saved"), never retried automatically. Tests: `tests/db-errors.test.js` (23), `ui-smoke` step `dbAsleep` (fake network down / 540 / 403; failed save not retried). **Merged to `master`; not phone-checked.** Automated tests only (fake network failures). The first real check is the next time Supabase pauses (open the app, expect the *Database is asleep* card, tap Retry once it is awake). |
| P3b | built (2026-12-01); waiting for the owner's phone check | Look and feel pass, see the P3b section. Tests: the whole suite plus `ui-smoke` step `inboxLayout` (sections, Next line, compact cards, older months). Screenshots were taken at phone width with synthetic data only. Pushed to `master` on top of P3 (fast-forward, cosmetics only). Settings → Appearance (Auto / Light / Dark) added afterwards. **Add screen built (owner's answers in `docs/p3b-add-plan.md` §7):** icons inside the circles, entry sheet shows debit accounts and cards only (More… for the rest, transfer grouped), circles sorted by hand-typed use with automatic charges ignored. Tests: `tests/cat-use.test.js`, `ui-smoke` step `addScreen`. **Round 2 (owner's list, 2026-12-01):** transfer From / To are two side-by-side dropdowns grouped by kind; the entry sheet's default account is the one paid with most by hand (credit card first), transfers and recurring rules start from a debit account; tab order is Add, Dashboard, Activity, Budget, Balances, Mortgage, [Runway], Inbox, Settings; **Runway is off by default** (Settings → Appearance switch, kept on the phone only); **the mortgage payment split set-up moved from the Mortgage tab to Settings → Mortgage** (same `app_settings.mtg_split`, same behaviour; it tells Inbox which account pays the mortgage); Settings order: Appearance, Accounts, Recurring, Mortgage, imports, Security (compact), Danger zone; Settings → Accounts is one row "All accounts" that opens a list split by kind (bank details only for accounts that can have statements). Tests: `ui-smoke` steps `tabOrder`, `settingsLayout`, `addScreen`; `tests/cat-use.test.js` (account usage). **Hallmark audit follow-up (owner chose items 2, 4, 5):** the Balance-check "explained" chip is readable in dark mode again; `main` (the scroll area of the app) and `html` / `body` clip sideways overflow, and the "fits the phone" tests now measure element edges (`fitsPhone`) because scrollWidth cannot see overflow any more; stray colours moved into `:root` tokens (`--on-accent`, `--toast-*`, `--scrim`, `--shadow-*`, `--teal`, `--purple`…). Verified by a before / after capture of every element's computed colours on every screen: light mode identical, dark mode changed only on the toast / undo bar (now light on dark), the sheet backdrop and shadows. Not done on purpose: nav emoji, Dashboard table columns, disabled look, Budget bar animation, 4px spacing, small-caps labels. Tests: `ui-smoke` step `pageClip`. **Round 3 (owner's minor list):** Vacaciones icon is an airplane, Transporte a tram; Settings → Accounts: tapping an account opens its own page (back link, the phone's back button works, name · kind · currency · balance on top; Name, Short name, Bank / Lender; Type, Order and Archived under "More"; bank details only for accounts that can have statements; mortgage and property point to the Mortgage tab). No schema change. **Extra account details (credit-card payer, goals, notes, moving the investment and "spendable" settings onto the account) are proposed in `docs/p3b-accounts-plan.md`, waiting for the owner's pick.** Tests: `ui-smoke` step `accountPage`. **Activity month stripe fix (2026-12-01):** the stripe now shows consecutive calendar months ending at the viewed month (it used to skip months with no entries, so Sep–Nov vanished between Ago and Dic); months without entries are dimmed, ‹ still reaches back to the oldest month with data. Test: `ui-smoke` step `expectedUI` (consecutive stripe). |
| P4 | spec done; M1 migration applied + robot user registered (2026-12-07, owner OK, live checks passed); desktop scripts merged to `master` (`desktop/`, 214 + 101 tests); **app part of M1 merged 2026-12-07** (Inbox: Filed / Waiting for the desktop / Waiting to import, desktop bank drops imported when the Inbox opens, Re-parse from OneDrive, Delete leaves OneDrive alone; whole suite green incl. 869 ui-smoke checks and `tests/db/p4-robot.sql`); owner's phone look and first real test pending | Spec `docs/p4-desktop-inbox.md` (owner decided every item): OneDrive `Finanzas` is the archive of every file (type-first layout), Supabase keeps the data plus where each file lives, Supabase storage is only a waiting room; desktop signs in as a narrow "robot" user (migration `p4_desktop_inbox` applied). M1 filing, M2 photo → suggested entry approved with one tap in Activity (statements are always the truth), M3 weekly run Monday 12:00 + *Run now*. Existing OneDrive files sorted once (local only, nothing in the repo). Robot set up on the desktop (2026-12-07: `p4-setup.ps1` run from the scripts branch, sign-in OK; config + DPAPI credentials in `%LOCALAPPDATA%\finanzas-p4`); live dry run of collect: 0 errors, old processed rows skipped. **Next: owner's first real test (one receipt dropped in `_Inbox`, one uploaded from the phone, run started by hand per `desktop/p4-task.md`, scripts now in the repo's `desktop/` folder); then M2 (photo → suggested entry, spec section 9) and M3 (weekly Monday 12:00 scheduled task + Run now, section 10). Review screenshots live on the throwaway branch `claude/p4-app-inbox-shots` (not merged).** **Folder renamed 2026-12-31:** OneDrive `Finanzas` is now `01 Finanzas`; the app tries both names (`OD_ROOTS`), stored paths are unchanged. |
| Finax import (investments) | live (2026-12-14, owner OK): tables + Edge Function `inv-prices` (all 8 funds matched to a EUR listing, median gap ≤0.3 %), card on `master`, history loaded. Gaps filled with calculated values (2025: 4 month-end values; 2026: monthly market-change entries, statement totals kept to the cent). | Spec + gap-filling rule `docs/finax-plan.md`. Future imports: owner sends the text in a chat → `tools/finax/import.js` (dedup by count; split big loads by year) → Refresh prices → propose the month split for the new period. |
