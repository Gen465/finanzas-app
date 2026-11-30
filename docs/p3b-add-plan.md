# P3b follow-up: Add screen (built 2026-12-01)

Written 2026-12-01 at the owner's request. Needs the owner's answers (section 5) before any build, because
it changes what the Add screen shows. No schema change, no change to what is saved.

## 1. What the owner asked for

1. Icons on the category circles, like the ones in 1Money.
2. The entry sheet lists **every** account; it should work the way the owner pays: with the credit card or from
   the debit account (money for those comes in by transfer). The row is cramped.
3. Reshuffle the circles: some categories are used much more than others.
4. Explain the colour code of the circles.

## 2. Colour code today (from the code, `catTone` in `index.html`)

| Circle | Meaning |
|---|---|
| Orange | Discretionary group: Comida Fuera, Cafe / Antojos, Dates, Fiesta, Hobbies, Ropa/Zapatos, Vacaciones, Otros |
| Teal | Semi-discretionary: Super, Transporte, Suscripciones |
| Purple | Fixed: House Expenses, Fixed Expenses, Gym |
| Grey | Anything outside those groups (e.g. Mortgage Principal / Interest, a category the groups don't know) |
| Green | Income categories (when the Income tab is on) |
| Solid circle with an amount | Something was spent (or received) in the month shown; the amount is the month total |
| Pale circle with a dash | Nothing yet this month |

The groups are the same ones as on the Budget and Dashboard tabs, so colours mean the same on every screen.
The colour is only a group label; it does not say "good" or "bad" and it does not show budget status.

## 3. Proposed design

### 3a. Account choice in the entry sheet (Expense / Income)
- Show only the accounts you pay with: **debit accounts and credit cards** (including the pesos card, tagged MXN).
  Two or three big buttons instead of a sideways-scrolling row of every account.
- Everything else (savings, investments, house, mortgage) is behind one **More…** button, so nothing is
  unreachable (for example a one-off payment from savings).
- The last account used stays preselected (already the case).
- **Transfer** keeps all accounts, because that is where savings and investments are used, but grouped by type
  (Debit, Cards, Savings, Investments, Pesos) with the group name above each row, and the From account hides itself from To.

### 3b. Order of the circles
- A **Frequent** block first: the 8 categories you used most over the last 6 months (counted from your confirmed
  entries; no new data is stored). It is worked out once when the app starts, so circles never jump under your thumb
  while you are entering things.
- Below it, **All categories**, in the usual group order (so colours sit together).
- A category you have never used yet stays in All categories.
- Alternative (needs your choice): you pick and order the favourites yourself, saved on the phone only.

### 3c. Icons
- One small drawn icon per category, same stroke and weight everywhere, inside the circle. Spent amount moves
  to a small label under the name (or on the circle's corner) so the icon and the amount both fit.
- Own drawings (inline SVG, no package, works offline). 1Money's own artwork is not copied.
- Covers today's categories; a category without a drawing gets a neutral generic icon, never a blank.
- Works in light and dark mode (icon colour follows the group colour).

## 4. Tests and rules kept
- Saved entries unchanged (same body, same `txGet` rules, same outbox, same Undo).
- Reduced motion respected.
- New `ui-smoke` checks: only debit / cards shown by default, More… reveals the rest, transfer shows all grouped,
  Frequent block order from synthetic entries, icon present for every category in the fixtures, no layout overflow at phone width.

## 5. Questions for the owner
1. **Which accounts do you pay from?** Debit + credit cards (+ the pesos card). Anything else?
2. **Icons:** inside the circle (amount moves below the name), or small next to the name? If you can share a
   screenshot of the 1Money Add screen (structure only, it is read and not copied into the repo), the icon style and
   placement can follow it. Any category should not be in the screenshot with real amounts visible; crop or blur.
3. **Order:** automatic "Frequent" block (recommended), or you pick the favourites?
4. **How many in Frequent:** 8 (two rows of four)?

## 6. Model
Build with Sonnet / medium after the answers: it is UI work with a clear spec. No need for Opus: no schema,
security or matcher work. The only thing that helps more than a stronger model is the 1Money reference screenshot.

## 7. Owner's answers and what was built (2026-12-01)
- Pay-from = **debit accounts and credit cards only** (the pesos card is a credit card, so it shows with an MXN tag).
  "More…" stays as a small dashed button for the rare other case (savings, investments…); the last used account is always shown.
  Transfer keeps every account, grouped by kind, with compact chips so From and To fit together.
- **Icon inside the circle, name below.** Both icon and amount fit inside the 72 px circle: the amount sits under the icon.
  A spent circle is solid with a white icon; an unused one is pale with a coloured icon. Own drawings (`CAT_ICONS`), generic tag for unknown categories.
- **No Frequent block:** one grid, sorted by hand-typed use (`<catuse-pure>`, `tests/cat-use.test.js`). Counted: source `manual` or `1money`, last 6 months.
  **Not counted:** `recurring` and `bank_csv` entries, and anything that looks automatic: a category on one account that appears
  exactly once a month on about the same day (±4) or with the same amount every month (mortgage, gym, subscriptions). Those keep their normal place.
  The order is worked out once per app start, so circles never jump while you enter things. Ties and unused categories keep the old group order.
  Assumption to confirm: the sort runs across the whole grid (colours still show the group). Sorting inside each group instead is a one-line change.
