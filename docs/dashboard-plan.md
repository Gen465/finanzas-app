# Dashboard improvements: list to go through one by one

Started 2026-12-05 from the owner's question about the Year and Wealth views.
Each item is discussed with the owner before it is built (what a screen shows is the owner's call).
No real amounts in this file.

## Finding that changes everything below (2026-12-05)

The code treats interest as `sub_category = 'Intereses'`, but in the live data interest is the
**category** `Intereses` (no row has the sub-category). So interest is currently counted as cash
income on the Dashboard (Month and Year), in Activity, and it is missing from the Wealth view's
"passive income" chart. Market gains (`Valuacion`) exist but are rare (a handful of rows, none negative),
so market growth is mostly not booked as entries; it only shows up when the investment balance is updated.

Income categories seen (counts only): Intereses, Otros, Salario, a house tax refund category,
Valuacion, a one-off house adjustment category.

## The list

| # | Item | Status |
|---|---|---|
| 1 | **Year view: income split.** Row "Income YTD came from": *Cash* (salary + other, one tile), *Interest* (category Intereses), *Market* (Valuacion entries, as they are until the investment documents are loaded; entries cannot be negative, so losses do not show yet), then a slim line "Your money earned €X a month · ≈ Y% a year on €Z in savings & investments" (estimate: today's EUR savings + investment balances). Interest test fixed everywhere (Dashboard, Activity). | built 2026-12-05, waiting for the owner's look on the phone |
| 2 | **Savings rate, one rule everywhere** (owner, 2026-12-05): (cash income − all expenses, whole mortgage payment included) ÷ cash income. Interest and market are not income here; principal is **not** counted as saving (not liquid; avoids mental-accounting bias). Year tile, Year table and Month view use `savingsRate`. | built 2026-12-05 |
| 3 | **Year table split in three** (owner agreed 2026-12-05): spending by category / cash flow / net worth change. Spec below. Takes in 4 and 6. | built (Sonnet), reviewed and merged 2026-12-05 |
| 4 | Year view net worth line: principal is not a loss; past years start from that year's end, not today. Part of 3. | in 3 |
| 5 | **Income vs Expenses bars and Cumulative chart compare cash with cash** (owner agreed 2026-12-05). Spec below. Same screen as 3, so built after 3 is merged. | built (Sonnet), reviewed and merged 2026-12-05 |
| 6 | "Where did my net worth change come from": it is table 3 of item 3 (no new card, no new view). | in 3 |
| 7 | Wealth: every investment and savings account, not only one. | to do |
| 8 | Wealth: gain and return worked out, never typed; "+-€" sign bug; edit box shows saved values. Cost basis moves to the account page (`docs/p3b-accounts-plan.md`). | to do |
| 9 | Wealth: "money put in" line steps up with each deposit instead of a flat line; chart as money in + growth on top. | to do |
| 10 | Wealth: interest and market gains as two separate charts; follow the selected year with an "All time" switch; drop the "1Money" hint. | to do |
| 12 | Budget review (groups, targets, how the yearly budget is set). Owner parked it 2026-12-05; discuss after the Year view items. | later |
| 14 | Known limit, owner's choice (2026-12-05): transfers between euro and pesos accounts are not in table 3 (pesos are transactional, small). House values: every change is logged in the Mortgage tab; the first one is the starting value. | accepted |
| 13 | Month-end balance snapshots (schema change, owner's OK needed): makes past net worth exact and allows an "Unexplained" row in table 3. | later |
| 11 | Month view: split the "Val & Interest" tile; fold "Otros" by default; "over budget in…" line. | to do |

## Spec: item 3 (with 4 and 6), Year view tables

Owner's intent: table 1 is the yearly budget view (where the money went; the mortgage is left out on purpose,
it would swamp the categories). Cash flow and net worth are separate questions, so they get their own tables.
Screen: Dashboard → Year only. Nothing else changes (Month view, Wealth view, tiles, Budget adherence dots,
Income vs Expenses bars and Cumulative chart stay as they are; those are item 5). No schema change.

### Table 1: Spending by category (card "Category Breakdown", unchanged)
Groups and categories as today, ending with the row **Total (excl. mtg)**. Remove from this table the rows
Cash Income, Net, Savings Rate, Net Worth (they move to tables 2 and 3).

### Table 2: new card "Cash flow · <year>", same month columns as table 1
| Row | Value per month |
|---|---|
| Cash income | income whose `incKind` is `cash` (already `mIncCash`) |
| − Spending (excl. mortgage) | = table 1's Total (excl. mtg) for that month (`nmTotal`) |
| − Mortgage | expenses with category Mortgage Principal + Mortgage Interest |
| **= Net** | Cash income − Spending − Mortgage |
| Savings rate | `savingsRate(cash, spending + mortgage)` (= Net ÷ Cash income) |

Show the minus rows as positive amounts with a "−" in the label; Net green when ≥ 0, red when < 0.

### Table 3: new card "Net worth change · <year>", same month columns
| Row | Value per month |
|---|---|
| Net (cash left over) | from table 2 |
| + Principal paid | expenses with category Mortgage Principal (the debt went down; not money lost) |
| + Interest | income with `incKind` interest, minus any *expense* rows with category Intereses |
| + Market | income with category Valuacion, minus any *expense* rows with category Valuacion (a way to enter a loss, since amounts must be > 0) |
| + House value | change of the house value in that month, from `mortgage_events` type `house_value` (sorted by `effective_from`; the change is the value minus the previous event's value; the first event ever is the starting value, change 0) |
| **= Change in net worth** | sum of the five rows above |
| **Net worth (end of month)** | see below |

Under the card title, one muted line: "Past months are an estimate: worked back from today's net worth with the rows above. Anything not entered as a transaction (e.g. a balance typed by hand) is not in them."
Values in this table use the `nw-blur-val` class (the eye button hides them, as the Breakdown).

Check of the identity (for the tests): change = all EUR income − all EUR expenses + principal + house change.
Expense rows with category Valuacion / Intereses are not spending (table 1 already leaves them out).

### Net worth (end of month), the walk back (item 4)
- Anchor: `netWorth` = today's EUR net worth (`baseTotal(accounts)`, as the hero).
- Compute the monthly change (table 3's sum) for **every calendar month from January of the viewed year up to the
  current month**, including months after the viewed year (for a past year) and months with no entries.
- End of month m = today's net worth − sum of the changes of all months **after** m up to and including the current month.
  The current month's end = today's net worth. A future year shows nothing (as today).
- So a past year starts from that year's real end, not from today (fixes the current bug), and principal is no longer
  subtracted as a loss.
- Data: one extra read of confirmed EUR transactions from 1 January of the viewed year up to today when the viewed
  year is in the past (`txGet`, same filters as now; select only what is needed: type, amount, category, sub_category, month_year), plus
  `mortgage_events?type=eq.house_value`. Never count expected / proposed entries (always through `txGet`).
- The **Net Worth · <year>** chart uses these end-of-month values (replace `nwByMonth`).

### Code
- Pure logic in a new block `// <nwflow-pure>` … `// </nwflow-pure>` next to `<inc-pure>`, using `incKind` / `savingsRate`:
  e.g. `nwMonthFlow(incomeRows, expenseRows)` → `{cash, spend, mortgage, net, principal, interest, market}` for one month,
  `houseChanges(events)` → `{ 'Mmm-YY': change }`, `nwWalkBack(nwToday, orderedMonthKeys, changeByMonth)` → `{ mk: endOfMonthNW }`.
  Month keys are `Ene-26` style (`MONTHS_ES`, `mkSort`).
- Rendering in `loadDashboard`'s Year branch; reuse the table styles of table 1 (sticky first column, `.hscroll`).
- Pesos never enter any of these numbers (they are not in net worth).

### Tests (synthetic data only)
- `tests/nwflow.test.js`: the pure functions: table 2 adds up; table 3 identity; Valuacion / Intereses expense rows
  are negative market / interest and not spending; house changes (first event 0, later ones the difference, two events in one month);
  walk back: current month = today, a month with no entries carries the same value, a past year anchored through the later months.
- `tests/ui-smoke.js`: extend step `yearSources` (or a new step `yearTables`, added to the suites list): the three cards exist in
  order; table 1 has no Net / Cash Income / Net Worth rows; in each column Cash income − Spending − Mortgage = Net;
  table 3 sum = change; the last column's net worth = the hero net worth; viewing the previous year gives
  December = today's net worth − the changes of the months since; the tables fit the phone; no JS errors.
- Run the whole suite (`for t in tests/*.test.js; do node $t; done` and `node tests/ui-smoke.js`). The inbox step
  "duplicate file refused" is known to be flaky (about 1 in 9 runs): re-run it once before treating it as a failure.

## Spec: item 5, Year view charts

Owner's intent: cash against cash, so the charts agree with table 2 (cash flow) and the Budget adherence dots.
Interest and market appear only in the tiles and table 3. Screen: Dashboard → Year only. No schema change.

### Income vs Expenses · <year> (bar chart, `renderMonthChart`)
- **Green bar:** cash income only (`incKind` cash, = table 2's Cash income).
- **Red bar, stacked:** **Mortgage at the bottom** (Mortgage Principal + Mortgage Interest), **Spending (excl. mortgage)**
  on top (= table 1's Total (excl. mtg); Valuacion / Intereses expense rows are not spending). Two shades of the red,
  the mortgage the darker/steadier one. Bar total = table 2's Spending + Mortgage.
- Green and red side by side per month (Chart.js: income in its own `stack`, the two expense datasets in another).
- Legend: Cash income · Mortgage · Spending. Tooltip shows each part; for the red stack also its total.

### Cumulative · <year> (line chart, `renderCumChart`)
- **Green line:** cumulative cash income (was: all income, interest and market included).
- **Red line:** cumulative Spending + Mortgage (as now in substance; computed from the same numbers as the red bar).
- The gap at any month = the year's Net so far (sum of table 2's Net). Labels: "Cash income so far", "Spent so far (incl. mortgage)".

### Tests (synthetic)
- ui-smoke: read the chart data (the chart stub keeps the config; see how other steps read `:charts`) and check, for a seeded
  month with interest, a Valuacion gain and a mortgage payment: green = cash only; red parts = mortgage and spending;
  last cumulative green − red = sum of table 2's Net. No JS errors. Whole suite passes (inbox "duplicate file refused" is
  known flaky: re-run once).

## Investment entries (2026-12-05, owner's OK, live database)

- Market changes of the investment accounts for 2026 were rebuilt from the provider's statements (one `Valuacion`
  entry per quarter, a loss as an Expense with category Valuacion) and balances set to the owner's latest reading.
  Checked: start of year − withdrawals + entries = balance, to the cent. Details stay out of this public repo.
- Which portfolios count in net worth is the owner's decision and already reflected in the balances.
- Dividends are reinvested, so they count inside Market.
- Each update: add one `Valuacion` entry (new value − previous value − money in + money out) and set the balance.
- Later: split by month when monthly reports arrive; store "money put in" with the Wealth rework (items 7–10).
