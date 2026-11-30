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
- ~8 accounts + 1 pesos account + 1 mortgage.
- The pesos account **stays in pesos** (no conversion; its total is shown separately).
  Confirm the currency code (MXN?) in P0.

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

- P1 inputs needed from owner: pesos currency code (MXN?), and each account's group
  (debit / savings / investments / credit card / mortgage / pesos) and institution.
- Pesos currency code (MXN?). Note: all 11 rows in `accounts` are `EUR` today,
  including the pesos one — fix in P1 when `currency` is used.
- ~~Hosting option a / b / c~~ → decided: a, history squashed (P0 step 6).
- ~~Passkey implementation route~~ → decided (P0 step 2).

## Status

| Phase | State | Notes |
|---|---|---|
| Design skills installed | done | `.claude/skills/` (apple-design, hallmark, impeccable text-only); see `.claude/skills/SOURCES.md` |
| P0 | done (2026-11-30) | Exit criteria met: anonymous access refused on every table/verb (incl. wipe path) and on the inbox bucket; owner signed in on desktop and phone (persistent sessions). Auth = native passkey + email code; owner-only RLS on all 16 tables; account names in `app_settings.account_config`; Windows import retired; hosting = option a (public repo, history squashed to one commit). |
| P1 | not started | |
| P2 | not started | |
| P3 | not started | |
| P4 | not started | |
