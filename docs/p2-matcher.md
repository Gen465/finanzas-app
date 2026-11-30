# P2 — Matcher spec

Design for the reconciliation matcher. The matcher compares **bank lines** (parsed from statements) with the
app's **transactions** and produces two kinds of output:

- **links**: a bank line is the same event as an app entry and nothing in the app needs to change;
- **proposals**: something in the app should change. Each one carries its recommended fix *as data*, and the
  owner accepts, edits or dismisses it. **Nothing is applied without the owner.**

The matcher is a pure function (`reconcile` in the `<recon-pure>` block of `index.html`, tested by
`tests/recon-matcher.test.js`). It reads no network and no DOM. The caller loads the inputs, runs it and writes the
links and proposals. Every example in this file is **synthetic**.

Related: data model `docs/p2-data-model.md`, migration draft `supabase/migrations/20261201120000_p2_inbox_recon.sql`,
build plan `docs/p2-build-plan.md`.

## 1. Vocabulary

| Term | Meaning |
|---|---|
| **Bank line** | One row of a statement (current-account CSV, savings CSV, later the card PDF), stored in `bank_lines`. `amount` is **signed**: negative = money leaves the account / the balance goes down (also for a credit card: spending is negative). Always in the account's own currency. |
| **Leg** | An app transaction seen from one account. Expense on A → leg (A, −amount). Income on A → (A, +amount). Transfer A→B → leg `from` (A, −amount) and leg `to` (B, +amount), or +amount2 when B's currency differs (unknown amount when amount2 is null). |
| **Coverage** | The date ranges for which the bank's data for an account is complete (`bank_statements.period_from` … `period_to`). The matcher only says "missing in bank" inside coverage. |
| **Own-account resolution** | A line's counterparty (IBAN in the CSV's Counterparty column, or a settlement text) maps to one of the owner's accounts through `account_identifiers`. This is how transfers and the card settlement are recognised. The identifiers live only in the database. |
| **Start date** | Per account, the matcher ignores lines and legs before the account's opening anchor (`balance_anchors`, kind `opening`), or before its first statement when there is no anchor. Older history is not reconciled. |

## 2. Outcomes

| Outcome | When | Recommended fix (data) | Balance effect if accepted |
|---|---|---|---|
| **matched** | Same account, same signed amount, confirmed leg within the date tolerance. | None: a link only (`bank_lines.tx_id`). Shown as "Matched (n)", collapsed, each one can be unlinked. | 0 |
| **recurring_match** | Line matches an **expected** leg: date compared with `recurring_due` (±5 days), amount exact or within the recurring tolerance. | Same as Confirm in P1: patch `status:'confirmed'`, `date` = bank date, `amount` = bank amount when it differs. `recurring_id` / `recurring_due` stay. Link. | the leg (the entry starts to count) |
| **confirm_proposed** | Line matches a **proposed** row (P4 receipt / screenshot). | Patch `status:'confirmed'`; the receipt's date stays. A near match (pass 4) also sets the bank amount, or the bank date when it is 4–10 days away. Link. | the leg |
| **mismatch** | An app entry is clearly this line but one field is off: `amount`, `date`, `account`, or `amount2` (cross-currency transfer). | Patch that one field to the bank's value, with `expect` = the old value (stale-check). Link. | new leg − old leg |
| **transfer_pair** | A line's counterparty is one of the owner's own accounts (or two opposite lines on two own accounts), and the app has no transfer. | Insert one Transfer from → to (`amount2` only from a line in the destination currency, never computed). Link the line(s). | both legs |
| **card_settlement** | A current-account line whose counterparty resolves to a **credit_card** account (settlement text or learned rule). | Insert Transfer current → card for the bank amount. Link. If a current → card transfer already exists with another amount: **mismatch** (amount) instead. | both legs |
| **duplicate** | Two app entries for one bank event: same account, same signed amount, same category / transfer target, dates ≤ 2 days apart, and one of them is linked (or, outside coverage, the same date from two different sources, e.g. `manual` + `1money`). | Delete the unlinked twin (`expect` guards it). | − the twin's leg |
| **missing_in_app** | A line nothing in the app explains. | Insert Expense (negative line) or Income (positive line), `source:'bank_csv'`, `bank_ref` = the line's, category from learned rules (fallback `Otros`, note = cleaned counterparty name). Link. Accepting also teaches the rule (`learn_rule`). | the new leg |
| **missing_in_bank** | A confirmed leg inside coverage (and outside the grace days at the end of coverage) that no line explains; or an **expected** leg whose `recurring_due` + 5 days is inside coverage with no line. | Confirmed: delete (low confidence; alternative "keep", which is just Dismiss). Expected: delete = Skip (the rule's `generated_until` keeps it from coming back). | − the leg (confirmed); 0 (expected, never counted) |
| **unknown_account** | The parser could not map a line's own-account column to exactly one account. | None until the owner adds an identifier (Settings → Bank accounts); then the file is re-parsed. *(As wired in build 4: the run leaves these lines out of `reconcile()`; the Inbox lists them and the Review box counts them. `reconcile()` itself still emits the outcome.)* | n/a |
| **opening_anchor** | An account has no opening anchor and a statement with per-line balances exists. | Insert an anchor: balance before the statement's first line (`balance_after − amount`), dated the day before. | n/a (the check becomes possible) |

Dismissed proposals stay dismissed: each proposal has a `dedupe_key` (kind + line ids + tx ids), and a re-run never
recreates a key that exists in any status. If the underlying data changes, the key changes and the old open proposal
is marked `superseded`.

### Why exact matches are linked without a review

A link changes nothing in `transactions`: no amount, date, account, status or category. It only records "this bank
line is that entry", and it is shown and can be undone. Making the owner tap through dozens of exact matches every
month would recreate the chore P2 is meant to remove. Everything that would change the owner's ledger is a proposal.
*(Decision to challenge: if you want even links to be accepted by hand, the queue gets an "Accept all matches"
button and nothing else changes.)*

## 3. Tolerances

All in one constant (`RECON_TOL`) so they can be tuned without touching logic.

| Rule | Value |
|---|---|
| Account | Same account (same currency by construction). Other accounts only in the "wrong account" pass. |
| Amount (match) | Exact to the cent, signed. |
| Date, confirmed / proposed legs | Bank date vs `date`: ±3 days. |
| Date, expected legs | Bank date vs `recurring_due`: ±5 days. |
| Amount, recurring | Within 10 % of the expected amount, or within the currency's absolute tolerance (EUR 1.00, MXN 20.00), whichever is larger → `recurring_match` with an amount fix. |
| Amount mismatch, ordinary entries | Within 5 % or the absolute tolerance, date ±3, **and** similarity ≥ 0.5. |
| Date mismatch | Exact amount, 4–10 days apart, similarity ≥ 0.5. |
| Transfer amount mismatch | Same from/to accounts (line counterparty resolves to the other account), date ±5, any amount (card bills are often estimated). |
| Wrong account | Exact amount, date ±3, same currency, and similarity ≥ 0.5 or the entry's account has no coverage on that date. A line whose counterparty is an own account only considers transfers to that account. |
| Grace at the end of coverage | Legs dated in the last 3 days of coverage are "pending", not missing in bank (card payments book 1–3 days later). |
| Duplicate window | ±2 days. |

Date differences within tolerance are **not** turned into date fixes: the owner's date is when the money was spent
(that drives the budget month); the bank's booking date is often a day or two later. When a matched pair straddles a
month end, the balance check shows it as **timing**, not as a flag.

## 4. Pass order (deterministic)

The passes run over all accounts at once so a line can find an entry logged on the wrong account. Each pass only
sees what earlier passes left unmatched. Within a pass, candidate pairs are sorted by
(date distance, −similarity, status rank confirmed < proposed < expected, line date, entry date, ids) and taken
greedily one-to-one. For identical amounts on nearby days this pairs them in date order (the minimum total distance).

1. **Exact**: same account, same signed amount, date window by status. confirmed → link; proposed →
   `confirm_proposed`; expected → `recurring_match`. Exception: a confirmed **transfer** leg whose line names (by
   identifier) a different own account than the transfer's other side → `mismatch(account)` on that other side
   (e.g. logged from SAV2, the bank says SAV1).
2. **Recurring, near amount**: expected legs vs lines, ±5 days from `recurring_due`, recurring amount tolerance.
3. **Transfers, near**: unmatched transfer legs vs lines whose counterparty resolves to the leg's other account:
   amount differs → `mismatch(amount)`; the `to` leg of a cross-currency transfer with `amount2` null →
   `mismatch(amount2)` filling it from the destination line; known `amount2` ≠ line → `mismatch(amount2)`.
4. **Near mismatch** on the same account: amount within tolerance → `mismatch(amount)`; exact amount 4–10 days away
   → `mismatch(date)`.
5. **Wrong account**: `mismatch(account)` (patch `account_id`, or `to_account_id` for a transfer's `to` leg).
6. **Transfer pairs and card settlement** on the remaining lines (own-account resolution, or a learned rule that
   maps the counterparty to an own account).
7. **Duplicates** on the remaining confirmed legs.
8. **Missing in app** for every line still unmatched.
9. **Missing in bank** for every confirmed / expected leg still unmatched, inside coverage, outside grace.
   Unmatched **proposed** legs are not flagged (they are already waiting for review), and neither is anything on
   an account with no coverage on that date.

## 5. Similarity and learned rules

**Normalising text** (`reconNorm`): Unicode NFD without accents, upper case, every non-letter/digit becomes a space,
tokens that are all digits or contain 4+ digits are dropped (card numbers, references, dates, times), noise tokens
of payment rails are dropped (a short generic list such as `SEPA`, `IDEAL`, `PAS`, `TERMINAL`, `NR`, `REF`, `TRANSACTIE`,
`BV`, `NV`, `CCV`, `EUR`; the parser session extends it with synthetic examples only), single letters dropped.

**Counterparty key** (`reconCpKey`): `IBAN:<normalised counterparty identifier>` when the line has one, else
`NAME:<first three tokens of the normalised name>` (name falls back to the description).

**Similarity** of a line and an entry, 0…1, is the maximum of:
- Jaccard overlap of the line's tokens (name + description) and the entry's tokens (notes + category + sub-category);
- 0.9 when the learned rule for the line's key predicts the entry's category (or its transfer target);
- 0.9 when the line's counterparty resolves to the entry's other account (transfers).

Similarity only breaks ties in pass 1 and gates passes 4–5. Notes are often empty, so learned rules carry most of
the signal over time.

**Learned rules** (`recon_rules`): a counterparty key → type, category, sub-category or transfer target, with a hit
count. They are written:
- when the owner accepts or edits a proposal that sets a category / target for a bank line (`learn_rule` is part of
  the fix, so it is reviewed with it);
- when a line is **linked** to a confirmed entry the owner categorised: this records the owner's own choice and
  changes nothing in the ledger. *(Decision to challenge.)*

The guess for a key is the rule with the most hits; a **pinned** rule (set by the owner in Settings) always wins. A
key whose top two rules tie gives no guess (fallback `Otros`). Rules only ever feed proposals, which are reviewed.

## 6. Recurring entries

- An expected entry is compared by its **`recurring_due`** (the scheduled date), not by `date`. The bank date may be
  up to 5 days either side.
- Exact amount → `recurring_match` with `date` = bank date (and no amount change). Within the recurring tolerance →
  the same plus `amount` = bank amount. The fix is the P1 Confirm (status `expected` → `confirmed`, with
  `status=eq.expected` as the stale-guard), so `recurring_due` stays as the scheduled date.
- A line that matches nothing but would fit a rule whose occurrence was Skipped stays `missing_in_app` (the category
  guess can still come from the learned rule). *(Later: propose re-linking it to the rule.)*
- An already **confirmed** recurring entry is an ordinary confirmed leg (its `date` is what happened).
- Weekly rules: two occurrences can both be inside ±5 days of a line; the greedy order picks the nearest due date.
- Overdue expected entries inside coverage with no line → `missing_in_bank` with Skip as the fix (e.g. a cancelled
  subscription).

## 7. Currencies (pesos) and `amount2`

- A line is only ever compared with legs **in the line's account currency**. Amounts are compared in that currency;
  nothing is converted, ever. Tolerances have a per-currency absolute value (EUR 1.00, MXN 20.00).
- The `to` leg of a cross-currency transfer is worth `amount2` (in the destination currency). If `amount2` is null the
  leg's amount is unknown: pass 1 skips it, pass 3 can match it to a destination line by counterparty / date and
  proposes `amount2` = the line's amount. That fills a missing value from the bank; it is not a conversion.
- A transfer proposed from a EUR line to an MXN account gets `amount2` only from an MXN line on the destination
  account. Otherwise `amount2` stays null (as P1 already allows).
- Balance checks are per account in the account's own currency; their totals are never added across currencies.
- No MXN bank file exists yet; pesos lines will come from P4 (or a later parser) and follow the same rules.

## 8. Credit card flow

- **Current account**: the card is paid by one monthly settlement line. Its counterparty resolves to the card
  account through an identifier of kind `settlement_text` (text that appears in the line, entered by the owner) or a
  learned rule with a transfer target. It is reconciled as a **Transfer current → card**: matched if the app has it
  (±3 days, exact amount), `mismatch(amount)` if the app has one with another amount (±5 days), `card_settlement`
  (insert the transfer) if not. It must never become an Expense: the spending is on the card.
- **Card account**: the detail lines come only from the card's PDF (Dutch), read in P4 into `bank_lines` on the
  card account (a statement like any other, spending negative). The settlement appears there as a positive line and
  matches the transfer's `to` leg. Card purchases match Expenses on the card account through the same passes.
- Until P4 reads card PDFs the card account has **no coverage**: no missing-in-bank flags on it, its balance check is
  `no_bank`, and only the settlement on the current account is reconciled.
- A card purchase logged on the current account by mistake becomes `missing_in_bank` on the current account and,
  once the PDF exists, the wrong-account pass proposes `mismatch(account)`.

## 9. Balance check (per account, per month)

```
app(M)      = anchor balance + Σ confirmed legs dated after the anchor and ≤ M   (account currency)
bank(M)     = balance_after of the last line ≤ M (or a value the owner types)
difference  = bank(M) − app(M)
flags       = Σ effects (dated ≤ M) of the account's open proposals
timing      = Σ linked pairs that straddle M (+line if the bank booked it ≤ M and the entry is later; −leg if the reverse)
pending     = −Σ confirmed legs ≤ M that are neither linked nor in an open proposal (grace days, no coverage yet)
ignored     = Σ lines ≤ M the owner marked "not tracked in the app"
unexplained = difference − flags − timing − pending − ignored  → 0.00 = ok
```

Status: `ok` (difference 0), `explained` (difference ≠ 0, unexplained 0), `unexplained`, `no_anchor`, `no_bank`.
The owner closes a month by signing it off (`closed_at`). Before the opening balances exist, the check shows
`no_anchor`. The `opening_anchor` proposal can supply them for the accounts with CSV statements.

## 10. Worked examples (synthetic)

Accounts (invented): **CUR** debit EUR, **SAV1** savings EUR, **CARD** credit card EUR, **MXS** savings MXN.
Coverage: CUR and SAV1 2026-10-01 … 2026-10-31. CARD and MXS none. Learned rules: `NAME:COFFEE CORNER` → Cafe / Antojos,
`NAME:SUPER DEMO` → Super. Settlement text for CARD: `CARD SETTLEMENT`. A recurring rule "Streamflix" 12.99 on the
6th, on CUR.

| # | Bank line | App | Outcome and fix |
|---|---|---|---|
| E1 | CUR 2026-10-03 −4.50 "COFFEE CORNER 0042" | Expense CUR 2026-10-02 4.50 Cafe / Antojos | **matched** (1 day, exact) |
| E2 | CUR 10-09 −4.50 and 10-10 −4.50, both "COFFEE CORNER" | Expenses CUR 10-09 4.50 and 10-10 4.50 | **matched** ×2 in date order (09↔09, 10↔10) |
| E3 | CUR 10-04 −13.49 "STREAMFLIX" | expected CUR, `recurring_due` 10-06, 12.99 | **recurring_match**: confirm, date 10-04, amount 13.49 |
| E4 | CUR 10-15 −62.40 "SUPER DEMO 123" | Expense CUR 10-15 62.04 Super | **mismatch(amount)**: 62.04 → 62.40 |
| E5 | CUR 10-20 −250.00, counterparty = SAV1 | — | SAV1 10-20 +250.00, counterparty = CUR → **transfer_pair**: Transfer CUR → SAV1 250.00, 2 links |
| E6 | CUR 10-28 −431.17 "CARD SETTLEMENT 09" | Transfer CUR → CARD 10-27 400.00 | **mismatch(amount)** 400.00 → 431.17 |
| E7 | CUR 10-12 −18.00 "PARKING CITY" | — | **missing_in_app**: Expense 18.00, category Otros, note "PARKING CITY" |
| E8 | — | Expense CUR 10-14 35.00 Fiesta | **missing_in_bank**: delete (low), alternative keep |
| E9 | CUR 10-22 −9.90 "COFFEE CORNER" | Expense CUR 10-22 9.90 manual and the same 10-22 9.90 from 1money | **matched** + **duplicate** (delete the unlinked twin) |
| E10 | CUR 10-30 −20.00 | Expense CUR 10-31 20.00 | **matched**; in October's balance check: none; a pair 10-31 / 11-01 would be **timing** |
| E11 | CUR 10-08 −100.00, counterparty = MXS | Transfer CUR → MXS 10-08 100.00, amount2 null | **matched** on CUR; MXS has no coverage → nothing else. With an MXS line +1,980.00 later: **mismatch(amount2)** fill 1,980.00 |
| E12 | — | expected CUR `recurring_due` 10-06 12.99, no line by 10-31 | **missing_in_bank** (expected): Skip |
| E13 | CUR 10-30 — | Expense CUR 10-30 7.00, no line | **pending** (grace), not flagged |
| E14 | CUR 10-05 −15.00 "GYM VIDA" | Expense **SAV1** 10-05 15.00 note "gym vida" | **mismatch(account)**: SAV1 → CUR |
| E15 | CUR 10-01 −75.00 "SUPER DEMO" | Expense CUR 10-09 75.00 Super | **mismatch(date)** 10-09 → 10-01 (8 days, rule agrees) |

The prototype tests run these cases and more (month ends, leap day, year end, ties, weekly rules, Skip, proposed
rows, pinned / tied rules, broken balance chains, re-runs, the balance check): `node tests/recon-matcher.test.js`
(65 cases). A dismissed proposal is matched by `dedupe_key`; the caller inserts with `on_conflict=dedupe_key` and
`ignore-duplicates`, then marks open proposals whose key is no longer produced as `superseded`.
