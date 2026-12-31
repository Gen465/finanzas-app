# Round 1 fixes (from the review of 2026-12-31)

Owner's OK: 2026-12-31. Source: findings H1, M3 and improvement 3 of `docs/review-2027-01.md` (branch `claude/app-review-2027-01`).
No schema change, no change to the live database, no layout change except part C. Synthetic data only.

## A. One way to read a typed amount

**Problem:** `350.000` typed as a house value is saved as 350. A thousands dot is read as a decimal point.

**Rule.** `bkParseAmount(txt)` (returns `{ n }` or `{ err }`) becomes the single parser for typed money. Spaces and `€` are ignored.

| Typed | Result | Why |
|---|---|---|
| `1200`, `1200.5`, `1200,50`, `12.5` | 1200, 1200.5, 1200.5, 12.5 | as today |
| `1.200`, `350.000`, `1.234.567` | 1200, 350000, 1234567 | groups of exactly three digits after a dot, no leading zero = thousands |
| `1.234,56` | 1234.56 | as today |
| `0.500`, `1.2345`, `350,000`, `1,234.56`, `12.34,5`, `1.2.3`, `abc`, `12abc` | refused | unclear, never guessed |
| empty | refused (the caller decides if empty is allowed) | |
| `-250,75`, `-1.200` | −250.75, −1200 | negatives stay allowed in the parser; each field below says if it accepts them |

The error text must make sense for every field (not only for a bank balance). A refused amount saves nothing.

**Use it in:** budget line (`editBudget`), group envelope (`editGroupBudget`), house value and mortgage payment (`logMortgageEvent`),
Wealth *Update value* (`wealthNum`), Runway target (`rwTargetInput`) and the Runway settings *Buffer*, recurring rule amount (`recRead`),
`editAccountBalance`. All of these refuse a negative except `editAccountBalance`; keep each field's other limits (above zero, maximum).
Percentages, days and the Add keypad (`parseAmt`) stay as they are. The mortgage **rate** is a percentage: not this parser.

- Budget line: an invalid amount shows the toast and saves nothing, as today.
- Runway target: while typing, an unclear value is simply not used yet (as today).
- House value and rate change: before saving, one `confirm()` that repeats what was understood, with the formatted amount and the date,
  for example `House value 350.000 €, from 2026-12-31. Save?` (for a rate: the rate, and the payment when given). Cancel saves nothing.
- Look for any other place where typed money goes through `parseFloat` / `Number` and list it in your report (imports and bank files are not typed money).

## B. A new day while the app is open

**Problem:** the months on screen are set once, when the app starts. A phone keeps the app in memory for days, so after a month end it
still shows the old month and new entries look lost.

**Rule.** Remember the local date (`isoLocal`) the screens were set for. Check it when the app becomes visible (`visibilitychange`), when the
window gets focus, and at the start of `switchTab`. When the date has changed:

1. Every month view that was on the **old current month** moves to the new current month: Add (`addState`), Activity (`txMonth` / `txYear`),
   Dashboard (`dashMonth`), Budget (`budMonth`). A view on any other month stays where it is.
2. Dashboard and Budget share `activeYear`. When the year changes and at least one of the two was on the old current month, `activeYear`
   and the header button go to the new year and **both** go to the new month (same rule as `crossYear`). If neither was, nothing changes.
3. Run `generateExpected()` once (only when the app has started and is connected, as `startApp` does), also when the month is the same.
4. Redraw the open tab only if it is Add, Dashboard, Activity or Budget **and** its month moved. Never redraw Inbox, Settings, Mortgage,
   Wealth forms or anything with typed input; never close or change an open entry sheet or dialog (its date stays what the owner saw).

The check must be cheap and must run once per new day, also when the three triggers fire together. Put the month logic in a small pure
function (`<newday-pure>`) so it can be unit-tested.

## C. The year button only where it works

- The header year button (`#yearWrap`) is visible only on **Dashboard, Budget and Mortgage**; hidden on Add, Activity, Balances, Runway, Inbox
  and Settings, also at start-up (the app opens on Add), without a flash and without the header changing height.
- An open year menu closes when the tab changes. `selectYear` no longer reloads Runway (it never changed anything there).
- Otherwise unchanged: same button, same menu, same years.

## Tests

- Unit: every row of the table in A; the pure function of B (same month; new month; new year; view on another month; Dashboard and Budget on different months).
- `tests/ui-smoke.js`: for A, one check per field that `1.200` (or `350.000`) sends the right number to the fake backend, that an unclear
  amount sends nothing, and that Cancel in the house value confirm sends nothing. For B: open on 31 Dec 2026, move the clock to 1 Jan 2027,
  make the app visible: Add, Dashboard, Budget and Activity show January 2027, an entry saved then is in the list; a view on October stays on October;
  an open entry sheet with a typed amount survives. For C: visible / hidden on each of the nine tabs.
- An existing check may be changed only where this spec changes the behaviour it tests; list each one in the report.
- The whole suite passes on today's date and with the clock on 2 January 2027.
