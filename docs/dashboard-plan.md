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
| 3 | Year view Net row uses the same income and expenses as the rows above it. | to do |
| 4 | Year view net worth line: stop counting principal as a loss; for past years start from that year's end, not today. | to do |
| 5 | Income bars and Cumulative chart: cash income only, or stacked (work / interest / market). | to do |
| 6 | "Where did my net worth change come from" card for the year (saved from income + interest + market + principal = change). | idea, owner to decide |
| 7 | Wealth: every investment and savings account, not only one. | to do |
| 8 | Wealth: gain and return worked out, never typed; "+-€" sign bug; edit box shows saved values. Cost basis moves to the account page (`docs/p3b-accounts-plan.md`). | to do |
| 9 | Wealth: "money put in" line steps up with each deposit instead of a flat line; chart as money in + growth on top. | to do |
| 10 | Wealth: interest and market gains as two separate charts; follow the selected year with an "All time" switch; drop the "1Money" hint. | to do |
| 11 | Month view: split the "Val & Interest" tile; fold "Otros" by default; "over budget in…" line. | to do |
