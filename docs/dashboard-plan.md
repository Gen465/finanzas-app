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
| 7 | Wealth: every investment and savings account, not only one. | built (Sonnet), reviewed, merged 2026-12-05 |
| 8 | Wealth: gain and return worked out, never typed; "+-€" sign bug; edit box shows saved values. Cost basis moves to the account page (`docs/p3b-accounts-plan.md`). | built: money put in comes from history + transfers, merged 2026-12-05 |
| 9 | Wealth: "money put in" line steps up with each deposit instead of a flat line; chart as money in + growth on top. | built, merged 2026-12-05 |
| 10 | Wealth: interest and market gains as two separate charts; follow the selected year with an "All time" switch; drop the "1Money" hint. | built, merged 2026-12-05 |
| 12 | **Budget: one yearly plan in monthly slices** (owner agreed 2026-12-05). Spec 12a below. | built (Sonnet), reviewed, merged 2026-12-05; follow-up 12b (flexible groups) |
| 12b | **Flexible groups** (owner, 2026-12-05: option B): the group total is the limit, categories are guides shown amber when above, also on the Dashboard; no envelope boxes. Spec 12b below. | built (Sonnet), reviewed, merged 2026-12-05 |
| 15 | **Planned yearly bills + "Coming up"** (owner agreed 2026-12-05). Spec 15 + additions below. Un-parked; fired after 17 is merged. | built (Sonnet), reviewed, merged 2026-12-05; debt trackers listed in `account_config.debt_trackers` |
| 16 | **Unpaid VvE tracked as a debt** (owner, 2026-12-05): account "VvE owed" (credit-card type, opening 0 at end of October), entries for November and December, a monthly recurring entry from January; its balance follows its entries once item 15 is built (until then it is set by hand). Paying it = a transfer into it. | data done; balance rule in item 15 |
| 17 | **Update investment values from the phone + reminder; one Savings box; period returns** (owner agreed 2026-12-05: b + c; a = values sent to Claude stays possible). Spec 17 below; after 12a and 15. | built (Sonnet), reviewed, merged 2026-12-05; returns chained over known value points (month by month where monthly values exist); 12 m / 6 m / 3 y fall back up to 3 months to the latest known value and say so |
| 18 | **Activity tab: tiles like the Dashboard, "Selection" card, filters that follow the type** (owner agreed 2026-12-05). Spec 18 below; build after 15 is merged (15 may touch the Expected card shown in Activity). | built (Sonnet), reviewed, merged 2026-12-05; Selection card notes entries in another currency (not in the total) |
| 19 | **Runway rebuilt: no income, cash first, then monthly withdrawals from the investments; two scenarios** (owner agreed 2026-12-05). Spec 19 below; build after 18. | built (Sonnet), reviewed, merged 2026-12-06; settings in `app_settings.runway_settings`; income falls back to the tax-refund category average |
| 19b | **Runway v3: the old screen's structure (levers on screen, history + projection) on the new engine** (owner agreed 2026-12-07). Spec 19b below. | built (Sonnet, `claude/runway-v3`), reviewed (real Chart.js, phone width), merged 2026-12-07; levers `target` / `paceWin` saved in `app_settings.runway_settings`. Open questions for the owner: the current month is not simulated (projection starts next month); do the monthly Fixed / House budget lines already include the planned yearly bills; withdrawal markers crowd chart 1 |
| 19c | **Runway v3 adjustments: pace as three tiles, money journey from the month after today, Yearly bills column, simpler NOW row** (owner agreed 2026-12-07). Spec 19c below. | built (Sonnet, `claude/runway-19c`), reviewed (real Chart.js, phone width), merged 2026-12-07; owner's tweak at merge: the bills cell is one line (one bill: name + amount; several: "N bills · total", names on long-press) |
| 14 | Known limit, owner's choice (2026-12-05): transfers between euro and pesos accounts are not in table 3 (pesos are transactional, small). House values: every change is logged in the Mortgage tab; the first one is the starting value. | accepted |
| 13 | "Unexplained" row in the net worth table (month-end real balances vs entries). Parked by the owner 2026-12-05: the Inbox Balance check already does this per bank account; revisit after a few months of regular value updates (item 17). History values now live in `account_history`. | parked |
| 11 | **Month view** (owner agreed 2026-12-05). Spec below. Same code as the Wealth build, so it is built after that merge. | built (Sonnet), reviewed, merged 2026-12-05 (owner moved the savings-rate banner under the first tile row; Valuacion / Intereses expenses not spending) |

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

## Spec: items 7–10, Wealth view (draft for the owner's OK)

Owner's decisions (2026-12-05): one card per account (investment accounts and each savings pot) plus a combined card;
a year-end table; the full history with a toggle, built so that 2027 and later simply continue. Dividends count inside
Market. Screen: Dashboard → Wealth only. Replaces the current Wealth view entirely.

### Data
- `account_history` (new table, migration `20261205120000_account_history.sql`, already live): rows before an
  account's entries exist in `transactions`. `kind='flow'`: money in (+) / out (−) on a date; `kind='value'`: what the
  account was worth at the end of that date. Read with `dbGet('account_history', '?select=account_id,date,kind,amount')`.
  An empty table must work (accounts with no history).
- From the app's entries (confirmed EUR via `txGet`): for an account, **money in/out** = Transfers into it (+) and out of
  it (−); **market** = Valuacion income − Valuacion expense on it; **interest** = `incKind` interest on it.
- **Value at the end of a month** (from the first month with app entries on): the account's balance walked back with
  every confirmed entry on that account after that month (the same idea as `nwWalkBack`, per account).
  Before that: the `value` rows of `account_history`, otherwise unknown (shown as —, never guessed).
- **Money put in at a date** = sum of all flows up to that date (history flows + transfers).
- Pure logic in a new `// <wealth-pure>` block (timeline per account, money put in, values per month / year end,
  year-end table rows), unit-tested.

### Cards (always "today" and "since the start", not affected by the year)
- **Combined card** on top: total value of investment + savings accounts (EUR, not archived), money put in (investment
  accounts), growth (value − money put in, investments), interest received this year (all accounts).
- **One card per investment account**: value, as-of date (`last_updated`), money put in, growth, return % (growth ÷
  money put in; never typed). A negative growth shows as "−€…", red.
- **One card per savings account**: value, as-of date, interest received this year and since the app's first entries.
- Values use `nw-blur-val` (the eye button hides them).

### Year-end table (per investment account; one table, a row per year from the first history year to now)
Columns: Year · Money put in (end of year) · Value 31 Dec · Growth · Return that year.
- Value 31 Dec: from `account_history` value rows or the walked-back month-end; the current year shows today's value
  and the label "so far". Missing → "—".
- Return that year = (value end − value start − money in/out during the year) ÷ value start; "—" when either value is missing.
- A short muted note when values are missing: "Add year-end values to fill the gaps."

### Charts, with a toggle **This year | All time** (This year = the dashboard's selected year)
1. **Money put in vs value** per investment account (a small select when there are several): money put in as a stepped
   line, value as a line with points; gaps stay gaps (`spanGaps: false`). This year = month by month; All time = every
   known point since the first flow.
2. **Interest received** (bars): This year = per month; All time = per year.
3. **Market change** (bars, can be negative): This year = per month; All time = per year (from app entries; years before
   the app use value rows where both year ends are known, else nothing).

### Removed
The typed cost basis / return (`editInvestmentSettings`, `invest_cost_basis`, `invest_return_pct` reads), the daily-interest
guess, the "Monthly Passive Income" chart, the "1Money" hint, the single investment / savings role in this view
(`ACCT_ROLES` stays for Runway).

### Tests (synthetic only)
- `tests/wealth.test.js`: money put in from history + transfers; month-end walk back per account; year-end rows with
  missing values; return that year; market from Valuacion income/expense; interest per month / year.
- `tests/fake-rest.js`: add `account_history: []` to the fixtures. `ui-smoke` step `wealthView`: seed a few history rows
  (flows and one value) for the synthetic investment account; check the cards, the table (a missing value shows "—"),
  the toggle switches both charts' data, no "1Money", fits the phone, no JS errors.

### Additions agreed 2026-12-05 (part of the same build)

**History data now in `account_history`** (live): month-end `value` rows since 2020 for the main investment account
and for an account managed for someone else; `flow` rows for money in/out before the app. A value row whose `note`
contains "≈" is an **estimate**: show "≈" before it in the table and in chart tooltips.
- Month-end value rule: if a `value` row exists in that month (latest one in the month), use it; otherwise walk back
  from the balance through the account's confirmed entries; otherwise unknown ("—").
- Year-end table: Return that year = (value 31 Dec − value 31 Dec of the year before − money in/out during the year) ÷
  value 31 Dec of the year before; for the first year (no previous value) divide by the money put in during that year.
- **All time** chart = one point per quarter end + the latest value; **This year** = month by month.

**Cards:** always "today" and "since the start"; they do not follow the year (owner agreed).

**Accounts managed for someone else** (new column `accounts.in_net_worth`, default true, live; migration
`20261205130000_account_in_net_worth.sql`):
- Add `in_net_worth` to `ACCT_SELECT`. An account with `in_net_worth = false` is **never in any total**: net worth hero,
  Breakdown, Year tables (`isCapitalAcct` etc.), Balances totals, Runway (liquid pool), the Wealth combined card. It is not
  offered in the Add sheet / transfer pickers.
- Settings → Appearance: switch **"Show accounts I manage for others"** (off by default, kept on the phone like the
  Runway switch, `localStorage 'fin.showManaged'`). When on: Balances shows them in their own card "Managed for others"
  (own total, after Pesos); the Wealth view shows each as its own card (label "Managed for others") and in the chart /
  table account select. Never in the combined card. When off: not shown anywhere.
- Settings → Accounts → account page → More: a switch "Counts in my net worth" (PATCH `in_net_worth`).
- Tests: fixtures get `in_net_worth: true` on every account plus one synthetic managed account (`in_net_worth: false`,
  with a balance): net worth / Balances totals / Runway / Year tables unchanged by it; hidden by default; shown with the
  switch on; never in the combined card.

**After the merge (done by the reviewing session, not the build):** the managed account is un-archived and given its
current balance.

## Spec: item 11, Month view

Screen: Dashboard → Month only. Numbers use the same helpers as the Year view (`incSplit` / `incKind`, `savingsRate`,
`nwMonthFlow`), so Month and Year can never disagree. No schema change.

1. **Banner** right under the month switcher, one card split in two (stacks on very narrow screens only if it cannot fit):
   - **Left:** "Savings rate" label + the rate, big (green ≥ 0, red < 0, "—" without cash income). Rule: `savingsRate(cash,
     spending + mortgage)` as everywhere.
   - **Right:** "Over budget in:" + the categories whose spending is above their budget this month, each as
     "Name +€X" (X = spent − budget), largest first, at most 3 then "+N more"; each name opens Activity filtered on that
     category and month. None over → "All within budget ✓" (green). No budgets set → "No budgets set" (muted).
     Same budget numbers and thresholds as the Category Summary (category budget; groups as now).
2. **Tiles** (replace the six): row 1 **Cash income · Spent · vs Budget**, where **Spent** shows spending **without** the
   mortgage as the big number (the same base as vs Budget and the Category Summary) and a small muted line under it
   "€X with mortgage" (spending + mortgage; owner's choice 2026-12-05, option 2; no extra tile); row 2 **Interest · Market**
   (two tiles, same width as above, or stretched; whichever fits the phone without wrapping). Market red when negative.
   Interest = `incKind` interest; Market = Valuacion income − Valuacion expense (as table 3 of the Year view).
3. **Top 10 biggest expenses** and **"Otros" Deep Dive** start **folded**: one row with the title and a summary
   ("Top 10 · largest €X", "Otros · €X in N entries"), tap to open / close (state on screen only, reset on month change).
   Use the same folding row style as the Inbox (`ibFold`) if it fits; otherwise a `<details>`.
4. **Category Summary** and **Daily Spending** chart unchanged.

Tests (synthetic): ui-smoke step `monthView`: banner shows the rate equal to `savingsRate`; a seeded over-budget category
appears with the right "+€X" and tapping it opens Activity filtered on it; with nothing over, "All within budget";
tiles: five, Spent big = without mortgage and its small line = with mortgage, Interest and Market from seeded Intereses / Valuacion rows; Top 10 and Otros folded by default and open on tap;
fits the phone; no JS errors. Whole suite passes.

## Owner's budget decisions (2026-12-05; amounts live only in the app)

- One yearly plan, cut into monthly slices. Each budget line is **monthly** (checked each month) or **yearly** (checked
  on the year so far). Monthly: Comida Fuera, Cafe / Antojos, Fiesta, Dates, Otros, Super, Transporte, Suscripciones,
  Gym, Fixed Expenses, House Expenses. Yearly: Hobbies, Vacaciones, Ropa/Zapatos.
- Fixed and House Expenses are monthly for their regular part; their big once-a-year bills (income tax, municipal tax,
  water, the energy settlement) are **planned yearly bills** (item 15), told apart by **sub-category** (2026-12-05: every House /
  Fixed entry has one; sub-categories Fixed: Health Insurance, Internet, Phone, Financial Services, Income Tax; House: Gas &
  Electricity, Home Insurance, Municipal Taxes, Water, VvE; import rules fill them in). No new
  top-level categories (owner: more categories = more work, no insight).
- Groups stay as they are in code; the owner asks for changes.
- The 2027 budget is in the app (2026-12-05). The same plan also applies to 2026 from 1 November (owner), old group envelopes
  removed; Vacaciones stays over for 2026 on purpose (an exceptional year).

## Spec: item 12a, Budget periods, Month | Year, new-year carry-over

Migration (written, tested locally, applied by the reviewing session after the owner's OK):
`supabase/migrations/20261205140000_budget_period.sql` adds `budget_targets.period` ('month' default | 'year'). For a
yearly line `monthly_budget` holds the **yearly** amount. Do not write migrations.

Pure logic in a new `// <budget-pure>` block, unit-tested (`tests/budget-plan.test.js`), reused by the Budget tab and the
Dashboard so they never disagree:
- `budLines(rows)` → monthly and yearly lines; group totals = sum of their monthly lines (a `_grp_` envelope counts only
  when the group has no category lines, as today).
- `budMonthCheck(lines, spentByCat)` → monthly lines only: spent / budget / left / status (same thresholds as now).
- `budYearPlan(lines, spentByCatMonth, monthsElapsed)` → plan to date (monthly × months elapsed; yearly = full amount),
  spent to date, left; **forecast to year end** = spent + monthly × remaining months + for each yearly line
  max(target, spent); per line and per group.

**Budget tab:** a **Month | Year** switch at the top (Month = default).
- Month: as today, but only monthly lines; under it a section **"Yearly budgets"**: each yearly line as "€X of €Y used
  this year" with a bar.
- Year: plan to date vs spent to date per group and line, and the forecast to year end ("≈ €X under / over plan").
- Editing a line lets you choose **Monthly / Yearly** (saved in `period`, logged in `budget_history` as now).
- **New year:** when the selected year has no budget lines and the year before has, show a card "Start <year> from
  <year−1>'s budget" → copies the lines (with their period) after a confirm; nothing is copied without the tap.

**Dashboard:** Month view "vs Budget" tile, the over-budget banner (item 11) and the Category Summary use **monthly
lines only**; a yearly line appears in the banner only when its **year so far** is over. Year view Budget adherence dots:
monthly lines only.

Tests: unit tests for the pure block (monthly vs yearly, envelope fallback, forecast, carry-over copy); ui-smoke step
`budgetPlan` (switch Month | Year, yearly section, edit a line to yearly, carry-over card copies after confirm, the
Dashboard banner ignores a yearly line until its year is over). Whole suite + `tests/db/run.sh`.

## Spec: item 15, Planned yearly bills and "Coming up" (after 12a)

Uses the existing recurring rules (`freq = 'yearly'` already exists); no schema change.
- A yearly recurring **Expense** rule is a **planned bill** (e.g. income tax in July: Fixed Expenses / "Income Tax"; House Expenses / "Municipal Taxes", "Water",
  "Gas & Electricity" for the yearly energy settlement). An entry linked to it (`recurring_id`, set when its expected entry is confirmed or matched)
  or, failing that, with the same category + sub-category within ±20 days of its date, is **planned**: it is left out of
  that month's monthly check and shown in the Budget tab Month view as "Planned this month: <name> €X (yearly)".
- Budget Year view forecast adds the planned bills still to come this year.
- Dashboard: a one-line **"Coming up"** under the Month banner: planned bills (and yearly income rules) in the next 90
  days, "Tax (Jul) ~€X · Water (Aug) ~€Y". An amount can be unknown (energy settlement: refund or charge): show "amount
  unknown".
- A yearly **Income** rule (e.g. the house tax refund) shows as expected income in the forecast.
- Proposals (later, P4-style, never applied automatically): suggest yearly bills from big one-off entries in Fixed / House
  / Suscripciones; the owner accepts or dismisses.
- **Accounts whose balance follows their entries** (owner, 2026-12-05): an account with **no bank statements and no
  account identifiers** that is a debt tracker (today one: a credit-card-type account "VvE owed" holding an unpaid
  monthly contribution, opening anchor 0, one monthly recurring Expense House Expenses / VvE). For such an account the
  app moves `accounts.balance` itself: confirming or adding an entry on it lowers it by the amount, deleting / undoing
  raises it back, a transfer **into** it raises it (paying the debt), all with Undo; it is not offered as the default
  account in the Add sheet. Every other account keeps today's behaviour (balances from statements / typed).
Tests: unit + ui-smoke step `plannedBills` (incl. confirm on the debt account moves its balance; undo restores it).

## Spec: item 17, "Update value" for investments + 6-week reminder

Owner's choice (2026-12-05): an in-app update (b) plus a reminder (c); sending the values to Claude (a) stays possible.
Finax statements arrive quarterly: in-between updates come from the provider's app; a quarterly statement later trues the
quarter up (Claude, on upload). No schema change (uses `transactions`, `accounts`, `account_history`).

- **Wealth view, each investment card (own and managed): button "Update value".** A sheet: value today (EUR, required),
  date (default today). Preview in words: "Market change since <last value date>: +€X" where
  X = new value − previous value − money in + money out between the two dates (money in/out = transfers into / out of the
  account; the previous value is the account balance at its `last_updated`, or the latest `account_history` value).
- **Confirm (own account, `in_net_worth`):** one `Valuacion` entry on the account dated with the date (Income if X ≥ 0,
  Expense if X < 0, amount |X|, note "Value update"), `accounts.balance` = new value, `last_updated` = date, and an
  `account_history` `value` row for that date (replacing one on the same day). Undo (~5 s) removes all three and restores
  the balance and date. X = 0 → no entry, only the balance / history row.
- **Confirm (managed account, `in_net_worth = false`):** no transaction (it must never reach a total); only the balance,
  `last_updated` and the `account_history` value row. Same Undo.
- **Reminder (c):** an investment whose `last_updated` is more than **6 weeks** old shows its card's as-of date in amber
  with "Update value" emphasised; the Dashboard (all views, under the hero) shows one muted line "Investment values last
  updated <n> weeks ago · Update" that opens the Wealth view. Managed accounts only remind when "Show accounts I manage for
  others" is on.
- Pure logic in `<wealth-pure>` (`whUpdatePreview(...)` → {x, prevValue, prevDate, flows}), unit-tested: gain, loss,
  a transfer in between, same-day replacement, managed account (no entry).
- Tests: ui-smoke step `valueUpdate`: the preview text, confirm creates the entry + balance + history row, Undo restores,
  a managed account gets no transaction, the 6-week reminder appears and disappears after an update, fits the phone.

### Item 17 additions (owner agreed 2026-12-05)

**One Savings box.** Replace the one-card-per-savings-account cards with a single card "Savings": total value (EUR,
counting accounts only) and interest received this year; tap (whole card, `aria-expanded`) opens the list underneath,
one row per savings account: name, balance, interest this year, as-of date; tap again closes (screen state only, closed
by default). Investment accounts keep one card each. Managed savings accounts (switch on) are listed in their own
"Managed for others" box, never in the Savings total.

**Returns per period instead of the all-time %.** The investment card's "Return" (growth ÷ money put in, e.g. "113%")
is replaced by:
- On the card: **This year** and **Last 12 months**.
- Tap the card's returns row to open: **6 months**, **3 years** and **Since the start, per year** (annualised).
- Method (simple, explainable, the same everywhere incl. the year-end table's "Return that year"): return over a period =
  market change in the period ÷ (value at the start of the period + half of the net money moved in during it)
  (Modified Dietz with the midpoint). Market change = value end − value start − net money in. Annualised since the start
  = (1 + total period return computed by chaining the yearly returns)^(1/years) − 1. A period whose start value is unknown
  shows "—" (never guessed). A footnote under the card: "as of <last value date>".
- The € lines stay: Money put in, Value, Growth (value − money put in).
- Pure functions in `<wealth-pure>` (`whPeriodReturn(b, fromDate, toDate)`, `whAnnualised(b)`), unit-tested with a deposit in
  the middle of a period, a withdrawal, a loss, an unknown start, and agreement with the year-end table.

## Spec: item 12b, Flexible groups (categories are guides, the group is the limit)

Owner's choice (2026-12-05, option B): moving money between categories of the same group is fine while the group holds.
Budget tab and Dashboard, shared logic in `<budget-pure>`. No schema change.
- **Group limit** = sum of its monthly category lines (yearly lines are not part of the monthly group limit). A `_grp_`
  envelope counts only when the group has no monthly category lines (kept for old data); the envelope box / "Set
  envelope" button is **hidden** when the group has monthly category lines.
- **Status:** group over its limit → **red** (over). A category above its line while its group is within → **amber**
  ("above guide, covered by the group"). Category above its line and group over → red. Thresholds for "nearly" (>80%)
  stay as today for the group only.
- **Month view banner (Dashboard):** right side lists **red** groups first ("Discretionary +€X", tap opens Activity on the
  month filtered to that group's categories if Activity can filter several categories, otherwise to the month with
  type Expense), then **amber** lines "Above guide: <Category> +€X (covered)" (tap opens Activity on that category and
  month); at most 3 rows + "+N more". No red group → first line "✓ All groups within budget" (green); with no budgets "No
  budgets set". A yearly line appears (red) only when its year so far is over, as in 12a.
- **Category Summary (Dashboard Month view)** and the **Budget tab Month view**: category rows use the same red / amber /
  green; group header rows red / green.
- **vs Budget tile**: unchanged (total monthly spending ÷ total monthly lines).
- Unit tests (`tests/budget-plan.test.js`): amber when covered, red when the group is over, envelope only without category
  lines, yearly categories outside the group limit. ui-smoke: extend `budgetPlan` / `monthView` (amber line on the banner,
  red group, no envelope box when lines exist). Whole suite passes.

### Item 15 additions (owner, 2026-12-05)

- **"Coming up" stays visible:** every planned bill whose date is within the next **90 days** is shown on the Dashboard
  **every time** (it is a window, not a one-time notice) until its payment is matched; a bill whose date has passed and is
  not paid yet **stays**, marked "due", until it is. No colour escalation.
- **Line format:** the **2 biggest** bills by name ("Income tax (Jul) ~€X · Water (Aug) ~€Y"), then the rest summarised
  ("+4 more, ~€Z"). An unknown amount shows "amount unknown" and does not count in the summary total.
- **"Every N months" is not needed** (the twice-a-year supplement order is not a planned bill; it stays in Gym and the
  flexible groups cover it).
- **The owner's bills** (data, added by the reviewing session after the build as yearly recurring rules; amounts are 2026
  estimates the owner can edit): income tax (Jul), municipal taxes (Mar), water (Aug), energy settlement (Jul/Aug, amount
  unknown, refund or charge), NFL Game Pass (Aug), Schiphol Privium (Aug), Microsoft 365 (Aug), Cookidoo (Nov). Not bills:
  the supplement orders, the KvK fee (one-off).

## Spec: item 18, Activity tab consistency and filters

Owner (2026-12-05): the Activity tab had two "Net"s that disagreed (top tiles = whole month with the Dashboard rule;
bottom card = filtered rows, all income − all expenses), "Val & Interest" mixed two things, four tiles were cramped on
the phone, and the category filter listed every category whatever the type. Screen: Activity only. No schema change.

**A. Top tiles = the month's overview, exactly like the Dashboard Month view** (same helpers: `nwMonthFlow`,
`savingsRate`; they count **all** confirmed EUR entries of the viewed month(s), **whatever the filters**, and update when
an entry is added / edited / deleted):
- One row of three: **Cash income · Spent · Net**. Spent = spending **without** the mortgage, big, with a small line
  "€X with mortgage" (as the Dashboard tile). Net = cash income − spending − mortgage (= the Cash flow Net).
- Under it, one small muted line "Interest €X · Market €Y" only when either is non-zero (Market red when negative).
- Multi-month selection: the same over the selected months.

**B. Bottom card → "Selection"** (only the rows the filters show): header "N entries · <context>"; lines only for what is
present: Spending (expenses that are not Valuacion / Intereses), Mortgage, Income (cash), Interest, Market (signed),
Transfers (amount moved, neutral); a **Net** line only when the selection has both income and spending (cash income −
spending − mortgage, the same rule as A). One currency per card as today.

**C. Category filter follows the type pills:**
- Only **Income** selected → income categories only (those seen on Income entries).
- Only **Expense** selected → expense categories only, grouped by `CAT_GROUPS` (Discretionary / Semi-Discretionary /
  Fixed), then other expense categories (e.g. mortgage, Valuacion) under "Other".
- Only **Transfer** selected → the category select is hidden (the account select stays).
- None or several types → all categories under two headings (`<optgroup>`) "Expenses" and "Income".
- When the type changes and the selected category does not belong to it any more, the category filter is cleared.

Tests: ui-smoke step `activityTab`: tiles equal the Dashboard Month tiles for the same month and do not change when a
filter is set; adding an entry moves them; the Selection card for a category filter shows its total and no Net; with income
+ expenses selected it shows Net by the A rule; a Valuacion expense is Market, not Spending; the category options for
Income / Expense / Transfer / none; switching type clears a category that does not fit; fits the phone; no JS errors.

## Spec: item 19, Runway rebuilt (living from cash, then from the investments)

Owner's situation and choices (2026-12-05): no salary until a new job; the only regular income is the monthly
mortgage-interest tax refund. Cash is spent first; after that the owner withdraws from the investments every month
whatever the month needs. The question Runway answers: **"With no income, how many months can I live on my money?"**
Money managed for others is never counted. Screen: Runway tab only (still off by default in Settings; the owner turns it
on). Replaces the current Runway logic and its old settings (`rw_income`, `rw_incomeUntil`, `rw_target`, `rw_pace`,
`account_config.liquid_pool`): keep reading nothing from them. No schema change (settings in `app_settings`).

**Money (today):**
- **Cash** = EUR balances of debit and savings accounts that count (`in_net_worth`), **minus** what is owed on credit
  cards and debt trackers (credit-card-type balances, e.g. "VvE owed").
- **Investments** = EUR investment accounts that count (`in_net_worth`).

**Each month, from next month on (a pure month-by-month simulation in a `<runway-pure>` block, unit-tested):**
- **Out** = spending + mortgage payment + the planned yearly bills due that month (item 15 rules) − nothing else.
  Two spending lines, shown side by side:
  - **Plan:** the budget's monthly lines + yearly lines ÷ 12 (item 12a) + the mortgage payment (the last month's
    Mortgage Principal + Interest) + planned bills in their month.
  - **Pace:** actual average of the **last 3 complete months** (spending + mortgage, the Cash flow rule) + planned
    bills in their month.
- **In** = regular income that continues: by default the yearly / monthly recurring **Income** rules (e.g. the tax refund);
  a setting "Monthly income while not working" (default: the average of the last 3 months of the tax-refund category,
  editable) — no salary, no interest.
- **Cash need** each month = next month's fixed payments (mortgage on the 1st, cards on the 6th and 15th: take
  last month's card payments as the estimate) + a buffer (**€300**, editable). While cash covers the month and keeps that
  need, cash pays. Otherwise **withdraw** from the investments exactly the shortfall.
- **Withdrawal timing:** request **10 working days** before the 1st of the month it is needed (editable); show the date
  ("request by Fri 15 Jan").
- **Investments** grow monthly at the scenario rate ((1 + r)^(1/12) − 1) before that month's withdrawal.
- **Scenarios:** **Base** = investments at full value, **5%** a year; **Cautious** = investments **−15%** at the start,
  **3%** a year (both editable in a small settings sheet).
- Money **lasts** until the month the investments cannot cover the shortfall; the result is capped at 120 months ("10+ years").

**Screen:**
- Top card: a 2 × 2 grid "Money lasts": Base / Cautious × Plan / Pace, in months and "until <Mon YYYY>".
- Line: "Cash runs out: <Mon YYYY>" and "Next withdrawal: ~€X, request by <date>" (Base · Pace), or "No withdrawal needed
  yet" while cash covers.
- Chart: cash and investments month by month for the selected scenario (toggle Base / Cautious, Plan / Pace).
- A muted "Assumptions" line listing: no salary, income €X/month, spending basis, growth, haircut, buffer, 10 working days.
- Settings sheet (gear): growth Base / Cautious, haircut, buffer, monthly income, working days.
Tests: unit tests for the simulation (cash first then withdrawals, buffer + fixed payments, planned bill months,
growth before withdrawal, haircut, cap, managed accounts excluded, card / debt balances subtracted, request date with
10 working days skipping weekends); ui-smoke step `runwayV2` (the 2 × 2 grid, next withdrawal line, toggles, fits the
phone, no JS errors).

### Item 15 data (2026-12-05, owner OK, live database)
The owner's 8 planned bills are yearly recurring rules (amounts = 2026 estimates, editable in Settings → Recurring), each
with its own sub-category so a payment is recognised: Fixed / Income Tax; House / Municipal Taxes, Water, Energy Settlement
("amount unknown"; its own sub-category so the monthly energy payment is not taken for it); Suscripciones / NFL Game Pass,
Privium, Microsoft 365, Cookidoo (the matching 2026 entries got the same sub-categories). Start dates are their 2027 dates
(no back-filled expected entries). "VvE owed" is listed in `account_config.debt_trackers`.

## Spec: item 19b, Runway v3 (old structure, new engine)

Owner (2026-12-07): the rebuilt Runway (19) is not useful enough: Plan and Pace give the same answer, "cash runs out" says
"now", there is no "what if" on screen, and the mortgage (more than half of the outflow) is invisible. The old Runway was
more useful (levers on screen, history + projection, spend vs target). Keep the 19 engine (`<runway-pure>`: cash first,
then monthly withdrawals from the investments, 10 working days, growth, haircut, managed money never counted, debt trackers
and cards subtracted); rebuild the screen around the old structure. **No income lever** (the owner expects no income; the
next job should cover expenses): the only income is the automatic tax-refund average already in 19, shown in Assumptions.
Runway tab only; no schema change; settings stay in `app_settings.runway_settings`.

1. **Big number (hero card), coloured** (red < 6 months, amber < 12, otherwise the normal hero colour): "Money lasts
   **N months**" + "until <Mon YYYY> · at your target"; under it "At recent pace: M months (until …)". A small
   **Base | Cautious** switch on the card (default Base) changes every number and chart on the screen. The 2 × 2 grid goes.
2. **Levers on the screen** (one card, saved on change to `runway_settings`, the numbers update immediately):
   - **Target spend €/month, mortgage excluded** — default: the budget plan per month (monthly lines + yearly ÷ 12, item
     12a); the owner can type any figure; a "Reset to budget" link.
   - **Mortgage €/month** shown as a fixed, read-only line next to it ("+ mortgage ~€X/month, fixed": last complete
     month's Mortgage Principal + Interest), and the total "= €Y/month going out".
   - **Pace window 1 / 3 / 6 months** (pills): "recent pace" = average spending (mortgage excluded, the Cash flow rule) of
     the last 1 / 3 / 6 complete months; the mortgage is added on top as above.
   - Planned yearly bills (item 15) are added in their month in both runs; the pace excludes them (no double count).
3. **Next withdrawal** line (as 19): "Next withdrawal from the investments: ~€X, request by <weekday d Mon>" (10 working
   days before the 1st), or "No withdrawal needed yet (first one <Mon YYYY>)".
4. **Chart 1, money journey:** past months (from April 2026, or the first month with entries) = cash + investments at
   month end (cash walked back from today's balances with the entries; investments from `account_history` values /
   the Wealth month-end values), then the future at target and at pace (two lines), withdrawals as small markers.
5. **Chart 2, spend vs target:** bars of each past month's spending (mortgage excluded) and a target line; future months
   as faded bars at target; the mortgage as a separate stacked block at the bottom of each bar (darker), so its weight is
   visible.
6. **History + NOW + projection table** (as the old one): Month · Money (cash + investments) · Spending · Mortgage · vs
   target (spending − target, red when over) · Withdrawal (future months). Past months, a highlighted **NOW** row with
   today's money, then projected months until the money lasts (max 36 rows, "…" after).
7. **Settings sheet (gear)** keeps only: growth Base / Cautious, haircut, buffer, working days. No income field (removed).
8. Assumptions line (muted): no salary; tax refund ~€X/month; growth; haircut; buffer; 10 working days; bills of unknown
   amount not counted.
Tests: update `tests/runway.test.js` (target excluding mortgage + mortgage added, pace window 1/3/6, no income lever,
Base/Cautious switch) and ui-smoke `runwayV2` (hero colour thresholds, the levers update the numbers, mortgage line, pace pills,
table with a NOW row, both charts' data incl. the mortgage block, fits the phone, no JS errors).

## Spec: item 19c, Runway v3 adjustments (owner, 2026-12-07)

Owner's review of 19b: the What if card, the target without the mortgage and the pace are liked; the pace pills, the April
start of the money journey, the "vs target" pluses in future months (read as money coming in) and the NOW row
("cash ... · investments ...") are confusing. Runway tab only; engine (`rwSimulate` / `rwRun`) unchanged; no schema change.
All examples below are made up.

1. **Pace as three tiles, not pills.** Under the target / mortgage / total lines in the What if card, a row of three tiles
   **1 month · 3 months · 6 months** (always all three, side by side on the phone). Each tile: the window ("Last 3 months"),
   the pace €/month without the mortgage, and the result for the current scenario (Base | Cautious): "**N months**" + "until
   <Mon YYYY>", coloured like the hero (red < 6, amber < 12). Nothing to tap: the pills and the `paceWin` setting go (an old
   saved `paceWin` is ignored, not an error). The hero's second line becomes "At recent pace (3 months): M months (until ...)".
   The line "Recent pace: ... + mortgage" goes (the tiles show it). Fewer complete months than the window: the tile uses what
   there is and says "only N months of data"; none: "No data yet".
2. **Money journey starts at the month after today** (January 2027 now). No past line: one "Today" point, then the two lines
   (at target, at recent pace 3 months). **Only the first withdrawal** gets a marker ("First withdrawal"), not every month.
3. **Table, future rows:** "vs target" is replaced for future rows by the **yearly bills** due that month, by name and amount
   (e.g. "Car insurance 450"; several: the names joined and the total), "—" when none. Past rows keep the comparison in words,
   never a bare "+": "over 200" (red) / "under 50" (muted) / "on target". Column header: "vs target / bills". The table foot
   says: "Future months: your target + the mortgage + yearly bills in their month − tax refund." (`rwBills` also returns the
   bill names per month.)
4. **NOW row:** only "NOW" and the total money, other cells empty. The Next-withdrawal card's muted line becomes one plain
   line: "Today: bank €X · owed on cards €Y · investments €Z" (bank = debit + savings; owed = cards and debt trackers). When
   cash is below zero add: "Cards owed are more than the bank: the next withdrawal covers that too."
5. Not changed: the saved `target` lever, Base | Cautious, the Spending vs target chart, the settings sheet, the Assumptions
   line (now "recent pace = last 3 months").
Tests: `tests/runway.test.js` (bill names per month; three pace results); ui-smoke `runwayV2` (three tiles with numbers and no
pills, chart 1 starts at the month after today with one withdrawal marker, a bill name in the future rows, past "over / under"
wording with no bare "+", NOW row total only, the Today line, fits the phone, no JS errors). Synthetic data only.
