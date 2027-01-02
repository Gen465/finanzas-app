# Round 5: a Look setting (five skins)

Owner's decision, 2027-01-01. The owner picks the look of the app in Settings. **Look and feel only.** The design mockups
(`docs/design-exploration/`, branch `claude/tender-heisenberg-x25h5h`) are the reference for colours, type and shapes, NOT for layout:
no opening sentences, no new order, no More menu, no changed figures. Synthetic data only. No schema change, no change to live Supabase.

## A. The setting

- Settings → Appearance: under Auto / Light / Dark, a group **Look** with five choices, one per row, at least 44 px high, each with a small
  swatch (background, text and accent colour of that look): `Current`, `Quiet`, `Control room`, `The Monthly`, `Combined`. Same pressed-state
  pattern (`aria-pressed`) and keyboard behaviour as the existing buttons. One line of help: `Changes colours and type only. Saved on this device.`
- Ids: `current`, `a`, `b`, `c`, `d`. Saved in localStorage next to the theme key, with the same helpers. Missing or unknown value = `current`.
- Applied as `data-look` on `<html>` (no attribute for `current`), **before first paint**, the same way as the theme, so there is no flash.
  Choosing one repaints at once, open charts included. Works with Auto / Light / Dark. `<meta name="theme-color">` follows the header colour.

## B. What a look may change

Colours, fonts, letter spacing and weight, borders, shadows, corners, card fill, header fill, button and chip style, chart colours, menu icons, and
padding inside a card. **Never:** HTML order, texts, which elements show, figures, formats, queries, navigation, or any function that computes.

- **`Current` must look exactly as today**, light and dark (see Tests).
- Every look is a block of variables, `:root[data-look="x"]`, with a light and a dark version, plus a short list of overrides for shape.
  Avoid repeating the dark values: use one mechanism (for example `light-dark()`, already used in the app).
- Move the colours written directly in the code (about 54 hex and 26 rgba in the JS/HTML, 7 in the CSS) to variables, and the chart colours too
  (`chartTheme` and the seven `new Chart`). `Current` keeps the same values. Bank or category colours that carry identity may stay per entity but must be
  readable on every look.
- **Split the meaning of red and green.** Today `--red` / `--green` are used for "over budget / warning" and also for ordinary spending and income.
  Add role variables (for example `--spend`, `--income`, `--over`, `--ok`) that equal today's colours in `current`. In `a` and `d`, ordinary spending
  and income use the text colour, and only over / error / delete is red. In `b` and `c` the same, except income may keep a quiet accent.
- Menu: `current` keeps the emoji. The four looks show line icons: take the paths from `NAV_IC` in the playground's `kit.js`. Both are in the page
  and CSS shows one, so that the button's accessible name does not change.

## C. The looks

Exact values: the `:root` blocks at the top of `docs/design-exploration/playground/concept-a.html` … `concept-d.html` (light and dark).

| id | Name | Character |
|---|---|---|
| a | Quiet | White, black ink, font Hanken Grotesk. Cards without box or shadow: only a hairline between blocks. Header white with ink text. 4 px corners. |
| b | Control room | Font Geist. Petrol header, pale grey-green page, white cards, 12 px corners. Group colours orange / teal / violet only as small markers. |
| c | The Monthly | Pale tint page, aubergine ink and header, wine accent. Titles and amounts in Source Serif 4, the rest in Libre Franklin. Square corners, strong 3 px rule over each card, no box. |
| d | Combined | White, petrol only for things you can press and for charts, font Geist. Cards without box: a dark 1 px rule on top. Header white. 9 px corners. |

The net-worth card (a filled blue block today) follows the look: filled petrol in `b`, filled aubergine in `c`, plain with a rule in `a` and `d`. Its text and the
eye button must stay readable. Amounts use tabular figures. Text on every surface has a contrast of at least 4.5:1.

## D. Fonts

- Self-hosted, no new outside host: copy `fonts-a.css`, `fonts-b.css`, `fonts-c.css` from the playground to `fonts/`. They hold the fonts as data URIs (SIL OFL).
  Load a file only when its look is chosen (`b` and `d` share one). `Current` loads none. System font as fallback, `font-display: swap`.
- `sw.js`: these three files are cached the first time they are used (cache first), not at install. Bump `CACHE`. Update `tests/sw.test.js`.

## E. Tests

- New step `looks` in `tests/ui-smoke.js`: each look can be chosen, is kept after a reload, survives a theme change, applies before the first paint, and an unknown stored
  value falls back to `current`. On each look × light / dark, at 390 px and 1440 px, all nine tabs plus Year, Wealth, Budget Year, the entry sheet and the edit sheet:
  no script error, no text under 4.5:1, nothing wider than it is in `current`, buttons not smaller than in `current`. Charts repaint on a change.
- **Same content:** for every screen, the visible text in each look equals the text in `current`.
- **`Current` unchanged:** compare full-page screenshots before and after the change (master vs the branch), light and dark, all screens, same fixed clock: zero different pixels, or explain
  each difference in the report.
- The whole suite passes. Run independent parts at the same time.

## Out of scope

The opening sentence, a new order of blocks, a More menu, measuring "left" to the bank-file date, wider desktop layout, and the Balances column widths.
