# Round 4: budget forecast and small fixes (planning, 2026-12-31; not a finished spec)

Source: `docs/review-2027-01.md` (branch `claude/app-review-2027-01`). Built after round 3 is merged. No schema change.

## No choice needed

- **M6** Year forecast: for the current month count the larger of spent and planned, per line (today the month counts as finished from its first day).
- **L1** Wealth "This year" shows "—" until there is a value dated this year. **L2** Budget of a future year starts at 1 January of that year (no bills of the year before).
- **L3** January Dashboard "No budgets set" links to Budget. **L4** Net worth "as of" = the oldest account that is updated by hand.
- **L6, L8** texts that point to places that no longer exist. **L7** the "Counts in my net worth" tick survives a redraw. **L9** year menu = current year ± 3; Runway history = last 12 months.
- **M7** Runway "request by" a date already past → "request now".
- **M9** a back-dated house value no longer replaces today's value; the date is checked.
- Chart scales never repeat a label ("€2k €2k", "€104k €104k"): use one decimal when the steps need it.

## Left out

- M1, M2, L10 (Inbox / Review is only a backup now). M5 (no category of the owner is outside the groups; Claude keeps it so when loading files).
- Mortgage sheet instead of prompts (batch G): the owner can tell a new rate or house value in a chat.

## The owner's choices, one by one

| # | Question | Answer |
|---|---|---|
| 1 | Budget Adherence dots (Dashboard, Year): remove or repair (L5)? | **Keep and repair** (2026-12-31): a month is judged by the same rule as Budget → Month (group caps, monthly lines only); per category the amount in force at that month's end, and today's amount when there is no history for it. Look unchanged. |
| 2 | Wipe All Transactions: remove? | **Remove** (2026-12-31): the card, `wipeTransactions()` and its tests. A fresh start is asked for in a chat, with a backup first. |
| 3 | Runway: also subtract what is still to pay this month (M8; changes the headline)? | open. Proposal: subtract this month's spending, mortgage and bills that are not in the balances yet, i.e. everything after `bank_loaded_until` (round 3); when the files stop before this month, the whole month. |
