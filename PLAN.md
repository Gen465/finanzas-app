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
   Done: `OUT=<dir> node tests/ui-smoke.js [step1 step2 step3 tabs reduced]` serves a test copy of
   `index.html` (SRI attribute removed, supabase-js / Chart.js / MSAL replaced by `tests/stubs/`) and answers
   REST calls from `tests/fake-rest.js` (synthetic data, mirrors the `tx_sync` trigger, flags any write that
   sends `from_account` / `month_year` / `currency`). Extend it for item 6.

Status of the items above (2026-11-30): 1–5 built and tested; 6 not started (Sonnet high, fresh session).
UI notes for item 6: the Add tab's sheet (`openEntrySheet` / `openTransferSheet`, `saveSheet`, `presentSheet`)
and `dbDelete` / `afterMoneyWrite` / `showUndo` are reusable; the account editor only edits existing accounts
(creating one needs a currency, which the UI does not set).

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

### P3 — Mortgage link and polish
- Auto principal/interest split for mortgage payments from the existing schedule.
- Equity on the accounts overview and dashboard.
- Budget and overview tabs reviewed (they replace 1Money's).
- Better error states (e.g. "database asleep, tap to retry"), offline queue for input.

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
- Opening balances for the 5 accounts added in P1 (they start at 0, "never synced").
- Wealth view shows one investment role; the second investment account added in
  P1 is not in it yet (P3 overview review).
- ~~Pesos currency code / account kinds and banks~~ → done in P1 (2026-11-30): MXN;
  no existing account was in pesos, so 3 MXN accounts were added instead of
  converting one; 0 transactions changed currency.
- ~~Hosting option a / b / c~~ → decided: a, history squashed (P0 step 6).
- ~~Passkey implementation route~~ → decided (P0 step 2).

## Status

| Phase | State | Notes |
|---|---|---|
| Design skills installed | done | `.claude/skills/` (apple-design, hallmark, impeccable text-only); see `.claude/skills/SOURCES.md` |
| P0 | done (2026-11-30) | Exit criteria met: anonymous access refused on every table/verb (incl. wipe path) and on the inbox bucket; owner signed in on desktop and phone (persistent sessions). Auth = native passkey + email code; owner-only RLS on all 16 tables; account names in `app_settings.account_config`; Windows import retired; hosting = option a (public repo, history squashed to one commit). |
| P1 | in progress (2026-11-30) | Data/schema part done (see P1 data layer). **UI items 1–5 done** (branch `claude/zealous-goodall-iiax64`): Add tab (category grid + bottom-sheet input, keypad, last-used account, sub-category, date, note, Undo), transfers (amount2 across currencies), accounts overview by type with pesos separate, account editor in Settings. Synthetic Playwright smoke test `tests/ui-smoke.js` (61 checks, all tabs). Owner to check on the phone, then merge. **Next: item 6 (recurring rules) on Sonnet high in a fresh session.** |
| P2 | not started | |
| P3 | not started | |
| P4 | not started | |
