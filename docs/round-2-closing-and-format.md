# Round 2: number format, closing a month, dismissed lines

Owner's decisions, 2026-12-31. Source: findings H2 and M1 of `docs/review-2027-01.md` (branch `claude/app-review-2027-01`).
No schema change, no change to the live database. Synthetic data only.

## A. Numbers: comma for thousands, dot for cents

The owner wants `1,234.56 €` everywhere instead of `1.234,56 €`. The symbol stays where it is (after the number, same space); only the two
separators swap. Same rounding, same number of decimals, thousands grouped from 1,000 up.

- **One formatter.** Every number shown to the owner goes through one small helper (`fmt`, `rwN`, the rate in the mortgage confirm, the Finax
  shares and weights, chart ticks and tooltips, `amtText` on the Add sheet, the hints and error texts, placeholders `0.00`). No `de-DE` output,
  no `.replace('.', ',')` for display may remain. Percentages use a dot too (most already do). Dates do not change.
- **Prefilled fields** (`rqAmtText`, `numToAmt`, budget, opening balance, Update value, recurring amount) show a dot for cents and no thousands separator.
- **The Add keypad**: its decimal key becomes `.`; a hardware keyboard may type `.` or `,` for cents. Same digits limit as today.
- **Not touched:** everything that reads files: bank CSV / TXT / XLS, 1Money, the Finax paste, `tools/`, `desktop/`. Those formats belong to the files.

**Typed amounts** (`bkParseAmount`, the only parser). Spaces and `€` ignored, optional minus:

| Typed | Result | Why |
|---|---|---|
| `1200`, `1200.5`, `1200.50` | 1200, 1200.5, 1200.5 | |
| `1,200`, `350,000`, `1,234,567`, `-1,200` | 1200, 350000, 1234567, −1200 | comma before groups of exactly three digits, no leading zero = thousands |
| `1,234.56` | 1234.56 | |
| `12,5`, `1200,50` | 12.5, 1200.5 | many phone keypads only offer a comma; one or two digits after it can only be cents |
| `1.234,56` | 1234.56 | both separators present, the last one is the decimal: no doubt possible |
| `1.200`, `350.000`, `1.234.567` | refused | could be the old way of writing thousands: never guessed |
| `0,500`, `1,2345`, `12,34.5`, `1,23,456`, `abc`, empty | refused | |

Error text: `Use a number like 1,234.56 (up to 2 decimals).`

## B. A month can be closed once the next file is in

**Problem.** A statement's period runs from its first to its last booking. If December's last booking is on the 29th, December stays "the
statements stop on 29 Dec" for ever, even after January's file is uploaded.

**Rule** (in `bcCompute`, using the existing `reconGaps`; put the decision in a small pure function next to it):
- When the statements touching month M stop before its last day **and** the account has a later statement (it starts after M), the check runs
  to the **last day of M**, not to the last booking. The month is then no longer partial.
- `reconGaps` still decides whether the files join. If they don't (balances differ, or a hole longer than allowed), the month is a **gap** as
  today and cannot be closed. If they join, the normal result applies (ok / explained / unexplained) and *Close month* works as today.
- With no later statement nothing changes: the newest month stays open. **No "Nothing more was booked" button** (owner's decision: it stays
  open until the next file is uploaded). Its text becomes: `The file stops on 29 Dec 2026. You can close December when the next file is in.`
  This is information, not a warning: no amber or red, and the Inbox *Next* line does not ask the owner to do anything about it.
- Entries dated after the last booking and up to the month's end are now part of the check (pending or flagged like any other).
- A closed month is still never rewritten. Months already checked are recomputed on open, as today.

## C. Dismissed lines can come back — DROPPED 2026-12-31, do not build

(Review is only a backup now: files are loaded by Claude in a chat, `docs/fill-from-chat.md`.)

**Problem.** Dismiss on an "in the bank, not in the app" card leaves the month unexplained, and there is no list to undo it later.

- In Inbox → Review, at the bottom, a folded row **Dismissed (n)**, only shown when n > 0, closed by default. One compact line per proposal:
  date, account, the card's reason in words, amount; and a **Bring back** button (44 px high).
- *Bring back* sets that proposal to open again (status `open`, `resolved_at` null, only if it is still `dismissed`), shows a toast with Undo,
  redraws Review and the Balance check. Nothing is applied to the entries.
- Leave out dismissed proposals that no longer matter (their bank line is linked meanwhile, or their entry is gone).
- In the Balance check, an **unexplained** month with dismissed proposals of that account and month shows `n dismissed` with a link that opens the
  fold (same pattern as "n to review").
- Nothing comes back by itself; the matcher keeps not re-proposing a dismissed one.

## Tests

- Unit: every row of the table in A; the formatter (0, 999, 1,000, 1,234.56, negatives, −0, pesos); the pure rule of B (no later file; later file that
  joins; balances that don't join; a file without balances with a short and a long hole; an account with few movements; December to January).
- `tests/ui-smoke.js`: a sweep over all nine tabs plus Year, Wealth, Budget Year and the entry sheet that finds **no** number in the old format
  (`\d\.\d{3}(,|\s*€)` or `,\d{2}\s*€`); the Add keypad types 12.50 and saves 12.5; December ending on the 29th: not closable, then January is uploaded and
  *Close month* works; files that don't join: still a gap; dismiss → unexplained → link → Bring back → card is open again → Undo.
- Expected texts in existing tests change where they contain an amount: only the format, never the value. Any other changed check: list it in the report.
- The whole suite passes on today's date and with the clock on 2 January 2027.
