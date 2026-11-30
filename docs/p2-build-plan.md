# P2 — Build plan (sessions after the design)

Design: `docs/p2-matcher.md`, `docs/p2-data-model.md`, migration draft
`supabase/migrations/20261201120000_p2_inbox_recon.sql`, matcher `<recon-pure>` in `index.html`
(`node tests/recon-matcher.test.js`), DB checks `tests/db/run.sh`.

Rules for every session below: read `CLAUDE.md` and `PLAN.md` first; one sub-task per session; branch from
`master` once P1 is merged (until then from `claude/great-franklin-k903ou`); synthetic data only in code, tests and
output; never read row data from the real database; nothing is auto-applied; don't change P1 behaviour
(`txGet` / `txGetAllCcy`, expected / Confirm); end by updating PLAN.md's Status table and pushing the branch.

## Order and dependencies

| # | Sub-task | Model / effort | Needs from the owner | Can start |
|---|---|---|---|---|
| 0 | Apply the P2 migration | Opus, high (short) | Approval of the draft | **done 2026-11-30** |
| 1 | CSV parsers (current account + savings), pure, with tests | Sonnet, medium | Header rows and value formats (below) | **now** (pure code) |
| 2 | Settings → Bank accounts: identifiers, opening balances, learned rules | Sonnet, medium | Nothing to build; afterwards: type the identifiers and opening balances in the app | **now** |
| 3 | Inbox: upload, parse, store | Sonnet, medium | One real upload from the phone and one from the desktop to check | after 0 and 1 |
| 4 | Matcher run + review queue (accept / edit / dismiss / undo) | **Sonnet, high** | Review the first real month on the desktop | **built 2026-12-01** (owner review pending) |
| 5 | Balance check screen + month sign-off | Sonnet, medium | Opening balances (or accept the `opening_anchor` proposals) | after 4 |
| later | Card PDF → `bank_lines` on the card account; receipts → `proposed` | P4 | | |

Sessions 2 and 1 can run in parallel. 4 is the risky one (writes to the ledger through `recon_apply`, idempotent
re-runs, supersede logic), hence **Sonnet high**.

---

### 0 — Apply the migration (Opus, high, ~15 min) — done 2026-11-30

**Needs:** the owner's explicit approval of `20261201120000_p2_inbox_recon.sql`.

Prompt:
> Apply the approved P2 migration `supabase/migrations/20261201120000_p2_inbox_recon.sql` to the Supabase project
> with `apply_migration` (name `p2_inbox_recon`). Before: run `tests/db/run.sh` locally; it must pass. After: run
> the security and performance advisors, then check that anon is refused on the 8 new tables and on `rpc/recon_apply`
> (an anonymous REST call per table, which must return 401 / permission denied), and that the owner-only policy
> exists on each one. Report row counts only (all 0). Don't read any row data. Update PLAN.md Status and push.

### 1 — CSV parsers (Sonnet, medium)

**Needs from the owner (no personal data; copy the text, not a file):**
1. The exact **header row** of the current-account CSV and of the savings CSV (column names only).
2. The values of the Debit/credit column (e.g. `Debit` / `Credit` or `Af` / `Bij`) and of the currency column in the
   savings file.
3. Date format (ISO `2026-10-03`, or `20261003`?), decimal separator, thousands separator (if any), file encoding
   (UTF-8 or Windows-1252), line endings, and whether there is a BOM or a title line above the header.
4. Whether the export is newest-first or oldest-first.

Prompt:
> Build the P2 CSV parsers as pure functions in a `<csv-pure>` block in `index.html` (same pattern as
> `<recurring-pure>` / `<recon-pure>`), with `tests/csv-parsers.test.js` and **synthetic** fixture text inside the test
> file. Spec: `docs/p2-data-model.md` (`bank_lines`, `bank_statements`, `bank_ref`) and PLAN.md "Data sources". Header
> rows and value formats: <paste the owner's answers>.
> - `csvDetect(text)` → `bank_csv_current` / `bank_csv_savings` / `onemoney_csv` / null, from the header row.
> - `csvParseBank(text, kind)` → `{ lines: [...], errors: [...] }`; each line has date, signed amount (Debit = negative),
>   currency, balance_after, counterparty_name, counterparty_ident, description, code, tx_kind, notifications, tag,
>   line_no, and `own_ident` (the own-account column, normalised, used only to resolve the account; never stored).
>   `;` separator, quotes with escaped quotes, decimal comma, empty trailing lines, BOM.
> - `csvResolveAccounts(lines, identifiers)` → sets `account_id` per line (`iban` equal, `iban_suffix` endsWith,
>   `file_label` equal, after upper-casing and single spaces, for the savings file's **Account** column); 0 or 2+ matches → `account_id: null`.
> - `csvStatements(lines)` → one statement per account: period_from / period_to, opening_balance (first
>   `balance_after − amount`), closing_balance, line_count, `chain_ok` / `chain_breaks` (previous balance + amount =
>   balance_after, in file order, either sort direction).
> - `bankRef(line)` → `'b1:' + sha256(account_id|date|cents|balance_after cents)` (async, `crypto.subtle`; in node use
>   `require('crypto').webcrypto`); without balance_after: hash of date|cents|normalised description|occurrence number.
> Test cases to list before writing code: both formats, Debit/Credit sign, thousands separator, quoted `;` inside a
> description, BOM, newest-first file, chain break, two identical lines on one day (different balances → different
> refs), overlapping exports giving identical refs, unknown and ambiguous account, MXN rejected if the account is EUR.
> No UI, no network. Don't touch the 1Money importer.

**Addendum — ABN AMRO account export (no schema change).** `csvParseBank(text, 'bank_csv_current')` also accepts the ABN AMRO
account export: eight columns `accountNumber, mutationcode, transactiondate, valuedate, startsaldo, endsaldo, amount, description`
(`mutationcode` holds the currency; amount is signed; dates `YYYYMMDD`), as CSV, TSV or the header-less TXT. `parsed.format` is
`abn_account` (stored in `inbox_files.parser`; `inbox_files.kind` stays `bank_csv_current`, because its CHECK list cannot take a new
value without a migration). One file holds several accounts, told apart by `accountNumber`, which is the tail of the IBAN: an
`iban_suffix` identifier matches it. Lines carry `start_balance` in memory only (never stored); `csvStatements` uses it for the row-level
chain test and for `opening_balance`. The binary `.xls` is read in the browser with SheetJS (`xlsx.core.min.js`, pinned + SRI, loaded on demand); its first sheet is turned into tab text by `csvFromRows` and parsed as above. `.xlsx` is not accepted.

### 2 — Settings → Bank accounts (Sonnet, medium)

> **Later change:** the Bank accounts section was merged into Settings → Accounts (one row per account; bank details inside the account's panel). Names below are the original ones.

**Needs:** migration applied. After the build, the owner types the identifiers and opening balances.

Prompt:
> Build Settings → Bank accounts in `index.html` (desktop and phone; impeccable Operate mode). Spec:
> `docs/p2-data-model.md` (`account_identifiers`, `balance_anchors`, `recon_rules`).
> - Per account (from `ACCOUNTS`, not archived): its identifiers (add / delete; kinds iban_suffix, iban, card_suffix,
>   settlement_text, file_label; normalised to upper case without spaces except settlement_text) and its opening
>   balance (`balance_anchors` kind `opening`: date + amount in the account's currency, shown with the currency
>   symbol; never converted). Explain in one line that a suffix (last 4–6 characters) is enough.
> - Learned rules: list (key, prediction, hits), pin / unpin, delete.
> - Data via `dbGet` / `dbPost` / `dbPatch` / `dbDelete`; extend `tests/fake-rest.js` with the new tables (owner-only,
>   unique (kind, value), unique (account_id, as_of)) and add UI smoke steps. Synthetic identifiers only (`TEST01`).
> - Never print identifiers to the console or logs.

### 3 — Inbox (Sonnet, medium)

**Needs:** 0 and 1 done. Afterwards the owner uploads one real file from the phone and one from the desktop and
says whether the counts look right (counts only, no content in the chat).

Prompt:
> Build the Inbox tab in `index.html` (phone: upload button; desktop: drop zone + list). Spec: `docs/p2-data-model.md`
> (`inbox_files`, `bank_statements`, `bank_lines`) and the parsers in `<csv-pure>`.
> - Upload: sha256 of the file first (refuse a duplicate with a toast), `inbox_files` row, then the object to the
>   private `inbox` bucket at `<yyyy>/<id>.<ext>` (never the original file name in the path), with the signed-in
>   session (supabase-js storage). Allowed types: the bucket's list; 25 MB max.
> - CSV: detect, parse, resolve accounts with `account_identifiers`, compute `bank_ref`s, insert `bank_statements` and
>   `bank_lines` in batches (`on_conflict=account_id,bank_ref` + `ignore-duplicates`, so overlapping exports add only
>   new lines); set `status` `parsed` / `failed` with a readable error; show per account: lines new / already known,
>   period, chain ok. Unknown-account lines: show "Add an identifier in Settings → Accounts", then "Re-parse".
> - Images / PDFs: stored with `status:'uploaded'` for P4; nothing else.
> - List: newest first, kind, status, counts; delete (row + object; its lines go with it via cascade, but refuse when
>   one of its lines is linked through an accepted proposal, and say so).
> - Extend `tests/fake-rest.js` (new tables + a fake storage endpoint) and `tests/ui-smoke.js`; synthetic CSV text only.

### 4 — Matcher run + review queue (Sonnet, **high**)

**Needs:** 2 and 3 done; the owner reviews the first real month on the desktop.

Prompt:
> Wire the matcher and build the review queue (desktop-first, works on the phone). Spec: `docs/p2-matcher.md`,
> `docs/p2-data-model.md`; the matcher is `reconcile()` in `<recon-pure>` (do not change its behaviour without
> updating its tests and the spec).
> - **Run** (button "Reconcile" in the Inbox and after each parse): load accounts, identifiers, rules, statements,
>   anchors, the open bank lines and the transactions in the covered period ±10 days (all statuses), run `reconcile`.
>   Write links with PATCH `bank_lines?id=eq.X&tx_id=is.null` (`tx_id`, `tx_leg`, `link_kind:'matched'`); insert
>   proposals with `on_conflict=dedupe_key` + `ignore-duplicates`; mark `open` proposals whose key was not produced
>   (for the same accounts and months) as `superseded`. Re-running must change nothing.
> - **Queue**: grouped by month and account; one card per proposal with the reason in plain words, the bank line(s)
>   and the entry side by side, and the recommended fix described as a sentence ("Change the amount 62.04 → 62.40").
>   Accept = `rpc/recon_apply` with the proposal id; **Edit** = change the category / sub-category / note / date /
>   amount / account in the fix, then `rpc/recon_apply(p_id, p_fix)` (an edited category also rewrites the
>   `learn_rule` op); Dismiss = PATCH `status:'dismissed'`; alternatives (keep, keep both, delete) as secondary buttons.
>   Undo for ~5 s = `rpc/recon_undo` (reuse `showUndo`). `needs_amount` proposals cannot be accepted until the owner
>   types the amount. A "Matched (n)" section lists links, each with Unlink.
> - After each accept / undo: `afterMoneyWrite()`.
> - Errors from `recon_apply` (stale, conflict) show "This changed since the last run — reconcile again".
> - Tests: extend `tests/fake-rest.js` with the new tables and `rpc/recon_apply` / `rpc/recon_undo` mirroring the SQL
>   whitelist (the SQL itself is covered by `tests/db/run.sh`, run it too); UI smoke for each proposal kind with the
>   synthetic E1–E15 world from `tests/recon-matcher.test.js`; `neverCounted` must still pass (open proposals change no
>   total).

**As built (2026-12-01, branch `claude/zen-bardeen-56g5gb`):** Inbox tab: *Review* section between Upload and Files
(`rq*` helpers in `index.html`, tests in `ui-smoke` steps `reconQueue` and `proposalsNeverCount`, synthetic world in
`tests/recon-world.js`). Decisions an incoming session should not re-derive:
- **Run** (`rqRun`): button "Reconcile" and once after each upload batch / re-parse. Reads accounts, identifiers, rules,
  statements, anchors, the bank lines inside the statements' overall period and every entry (all statuses, all currencies)
  in that period ±10 days; pages of 1000. Lines **with no account are not given to the matcher** (so no `unknown_account`
  proposals are ever written): the Inbox lists them ("Needs account") and the Review box shows how many are left out.
- **Writes:** links = `PATCH bank_lines?id=eq.X&tx_id=is.null` (link_kind `matched`, 6 at a time); proposals are inserted
  **only for keys that do not exist in any status** (`on_conflict=dedupe_key` + ignore-duplicates stays as the safety net),
  so a re-run with nothing new sends **no write request at all** (tested). An *open* proposal whose key is produced again
  but whose content differs is **refreshed in place** (its stale-check `expect` values, reason, effects; otherwise an
  edited entry could never be accepted); a *superseded* proposal whose key is produced again is **reopened** (the data came
  back); an *open* one that is no longer produced, in the statements' months and on an examined account, is **superseded**.
  Accepted and dismissed proposals are never touched. Deleting or re-parsing a file supersedes the open proposals that point
  at its lines (they would otherwise reference rows that no longer exist).
- **Queue:** grouped by month (newest open) and account; card = kind, reason in words, bank line(s) | entries side by side,
  the fix as a sentence, Accept / Edit / alternatives / Dismiss. An alternative with an empty fix (keep, keep both) is
  the Dismiss button's label; an alternative with a fix (delete) is its own button and calls `recon_apply(p_id, alt.fix)`.
  A proposal with an empty primary fix (`transfer_half`) has no Accept, only "Keep as is". Edit rebuilds the fix from the
  form (insert: date, amount, received amount, category, sub-category, note; the account is fixed while a line is linked to
  it; patch: only fields that differ from the entry go into `set`, with their old value in `expect`); an edited category /
  sub-category rewrites the `learn_rule` op. `needs_amount`: an inline amount field, Accept disabled until it is > 0.
  Errors with code 40001 / 23505 / 23514 / 55000 / P0002 → "This changed since the last run — reconcile again."
  (cleared when the owner reconciles). Undo (~5 s) = `recon_undo` for accept, a PATCH back to `open` for dismiss and a
  re-link for Unlink. After accept / undo: `afterMoneyWrite()`.
- **Matched (n):** `link_kind = matched` with a leg, newest 100, lazy-loaded; Unlink frees the line only. **The next run links
  the same pair again** (nothing remembers an unlink; the page says so): change the entry first.
- **Not built / known:** no list of dismissed proposals and no reopen button; the learn-rule-on-link of matcher spec §5 is not
  written by the run; inbox_files stay `parsed` (the `processed` status is not set); an entry deleted *after* its proposal
  was accepted frees the line but the accepted key blocks a new proposal for it (use Undo, or Unlink + edit); no batch accept.
- **Tests:** `tests/fake-rest.js` has `recon_proposals` (CHECKs, unique `dedupe_key`), `offset`, the bank-line link CHECK and
  `rpc/recon_apply` / `rpc/recon_undo` mirroring `private.recon_exec` (whitelist, stale checks, error codes, atomic with
  in-place rollback). `tests/db/p2-recon-apply.sql` T11–T13 (+T5) check on real Postgres the operations the UI uses and the
  fake assumes: two-leg transfer, typed amount, account patch + link, anchor, FK set-null keeping leg and kind.

### 5 — Balance check (Sonnet, medium)

**Needs:** 4 done; opening balances entered (or the `opening_anchor` proposals accepted).

Prompt:
> Build the balance check (desktop-first): per account with statements and per month, run `reconBalance()` from
> `<recon-pure>` and show bank vs app, then the difference split into open flags (link to the queue filtered on that
> account / month), timing, pending and ignored, and the unexplained rest. Status chip: ok / explained / unexplained /
> no anchor / no bank. Upsert the result into `balance_checks` (unique account + month); "Close month" sets
> `closed_at` (only when unexplained = 0; reopening clears it). The owner can type a bank balance for an account
> without statements (`bank_source:'owner'`). Each currency stays in its own currency; never add across currencies.
> Synthetic tests in `tests/ui-smoke.js`.

**As built (2026-12-01, branch `claude/vibrant-wozniak-v3a4qt`, on top of `claude/zen-bardeen-56g5gb`; no schema change, matcher untouched):**
Inbox → *Balance check* section above Review (`bc*` helpers in `index.html`, test step `balanceCheck` in `ui-smoke`, `balance_checks` in
`tests/fake-rest.js`). Decisions an incoming session should not re-derive:
- **What is shown:** a month selector (months with statements or stored checks, plus the last six calendar months; the option names how
  many accounts are unexplained) and one block per account that has statements in that month or a stored check: status chip, bank balance,
  app balance, difference (bank − app), then open flags (+ a "n to review" link), timing, pending, ignored and the unexplained rest, all in
  the account's own currency. Nothing is ever summed across accounts (counts of statuses only).
- **Inputs of `reconBalance`:** the latest anchor on or before the month's end (any kind); confirmed entries and bank lines after the oldest
  anchor; open proposals. A statement that stops mid-month makes the check "as of" its last day (`partial`), and such a month cannot be closed.
- **Flags link:** open proposals with an effect on that account dated after the anchor and up to the month's end, i.e. exactly what feeds
  `flags_sum`. It filters the Review queue (`RQ.filter`, bar "Showing n of m · Show all"), so earlier months' open flags that still move
  this month's balance are included.
- **Store:** after every load the computed rows are upserted into `balance_checks` with `?on_conflict=account_id,month` (`dbPost` got an
  optional `onConflict`), only when something differs from the stored row, so a refresh with nothing new sends no write. `closed_at` is never
  in the payload. Derived rows whose statements are gone (not typed, not closed) are deleted. The refresh runs after every `rqLoad` (Reconcile,
  accept, undo, dismiss, unlink, file delete), one at a time; Reconcile waits for it.
- **Typed bank balance:** whenever there is no statement balance for the month (no statements at all, or statements without balances); stored with
  `bank_source:'owner'` and used as `bankBalance`. A statement balance always wins and replaces it. "Remove" deletes the row (no statements) or
  clears the value. The form for an account without a row sits under the list and shows that account's currency symbol.
- **Close / Reopen:** Close month is enabled only for ok / explained, a fully covered month and a stored current row; the PATCH itself carries
  `closed_at=is.null&unexplained=eq.0&status=in.(ok,explained)`. Reopen clears `closed_at`. Both show Undo. A closed row is never rewritten: if
  the numbers move afterwards the block says "The numbers changed since you closed it" (live numbers shown) until it is reopened.
- **No anchor:** the chip says so and points to Settings → Accounts / the opening-balance suggestion; the bank balance of such a month is not
  shown (the matcher spec returns `no_anchor` before it looks at the bank).
- **Not built / known:** no "ignored" marking UI (the sum is 0 until a line is marked in the database); no list of all months as a grid; the
  anchor used is the latest one only (no chaining through intermediate statements); the bank balance is the last line's balance on or before
  the month's end, so a month with lines but no balance column reads "No bank".

---

## What is blocked on the owner

| Item | Blocks |
|---|---|
| ~~Approve the migration draft~~ (done, applied 2026-11-30) | — |
| Header rows / formats of the two CSVs | 1 |
| Whether P1 is merged | the base branch of every build session |
| Identifiers per account (typed in the app after 2) | real parsing in 3 (lines stay `unknown_account` until then) |
| Opening balances for the accounts added in P1 (typed after 2, or accepted from the first statement) | the status of 5 (`no_anchor` until then); matching works without them |
