# Round 4: budget forecast and small fixes (decided with the owner, 2026-12-31)

Source: `docs/review-2027-01.md` (branch `claude/app-review-2027-01`). Built after round 3 is merged. No schema change.

## No choice needed

- **M6** Year forecast: for the current month count the larger of spent and planned, per line (today the month counts as finished from its first day).
- **L1** Wealth "This year" shows "—" until there is a value dated this year. **L2** Budget of a future year starts at 1 January of that year (no bills of the year before).
- **L3** January Dashboard "No budgets set" links to Budget. **L4** Net worth "as of" = the oldest account that holds money; the house and the mortgage are left out (a house value stays good for months).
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
| 3 | Runway: also subtract what is still to pay this month (M8; changes the headline)? | **Yes, by due date** (2026-12-31): a payment whose day has passed counts as paid, one still to come is subtracted. See *Runway: the rest of this month*. |

## Runway: the rest of this month

Owner: "mortgage is due on the 1st, so if it is 15 January you assume the mortgage was paid; similar for recurring expenses."

- **Which day counts:** the date of the bank balance, not today, because the money shown is the money of that day. `ref` = `last_updated` of the account
  that paid the last mortgage (none: the debit account updated last), never after today. What fell due up to `ref` is already out of the balance; what
  falls due after it, up to the last day of the current month, is subtracted from the starting cash. So a balance of 15 January leaves the
  January mortgage out, and one of 31 December subtracts it, also when today is 15 January. A `ref` in an earlier month covers the months in between too.
- **Mortgage:** per month in the window, the last complete month's payment, once. Paid when that month has a mortgage entry dated up to `ref`; with no entry, when
  `ref` has reached the latest day of the month it was booked on in the last 6 months (it is due on the 1st but books on the 1st to 3rd around weekends).
- **Recurring expenses** (weekly and monthly rules): each due date after `ref`, full amount. **Yearly bills:** the same, as `rwBills` does for later months. Bills of unknown amount stay listed only.
- **Everyday spending:** (monthly target or pace, minus the weekly and monthly recurring amounts of a month, not below 0) x days left after `ref` / days in the month.
  The recurring part is inside the target, so it must not count twice.
- **Paid early:** something due after `ref` but already booked up to `ref` is out of the balance, so it is not subtracted again (yearly bills by `plLinked`, others by rule and due date).
- **Card payments** are not subtracted: what is owed on cards is already taken off the cash. **Income that continues:** rules by due date, the flat average by days left.
- Applies to all four runs and the pace tiles, each with its own spending. "Money lasts" still counts full months from next month. "Today" and the NOW row keep the real balance.
- One muted line under "Today: bank ...": `Still to pay in January: ~1,250 € (mortgage already paid)` or `(mortgage included)`; the bracket is left out without a mortgage.
  With a window over two months: `Still to pay until 31 January: ...`. Nothing left to pay: no line.
- Pure functions inside `<runway-pure>`.

## Tests

- Unit, Runway: balance on the 1st with and without the entry, on the 3rd, on the 15th, on the last day (nothing left), in the previous month, over the year border, 28-day month;
  a recurring expense before and after `ref`; a yearly bill inside the window; no double count with the target; no mortgage; cash that falls below the need.
- Unit: M6 per line (spent less and more than planned, yearly lines unchanged), the dots against the Budget tab's Month result, M9 dates, axis labels never repeated.
- `tests/ui-smoke.js`: the Runway line and headline, the dots, no Wipe All card, the year menu, January texts. Whole suite on today's date and with the clock on 2 January 2027.
