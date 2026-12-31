# Round 3: edit or delete a saved entry, and the "bank files loaded" line

Decided with the owner one by one, 2026-12-31. Built after round 2 is merged. **Needs one small migration (`owner_edited_at`): owner OK given 2026-12-31, to apply when the build is reviewed, just before it goes live.**

## A. Edit or delete an entry

- In Activity, tapping an entry opens the same sheet as Add, filled in, titled *Edit entry*, with **Save** and **Delete**.
- **Not linked to a bank line:** everything can be changed (amount, date, account, category, note; both accounts and amounts for a transfer), or it can be deleted.
- **Linked to a bank line:** only category (with sub-category) and note. Amount, date and account are shown but locked, with one line of text:
  `Matched to your bank: amount, date and account can't be changed.` No Delete. A linked transfer has no category, so only its note.
  Linked = a `bank_lines` row points to it, or it is a split leg of a linked line (`reconSplitLegs`, mortgage interest).
- Delete: one tap, then Undo (~5 s, the same bar as elsewhere). Undo puts back the same row with the same id. Save has the same Undo.
- An entry in a **closed** month: category and note may change (they don't touch the balance); amount, date, account and Delete are refused with
  `<Month> is closed. Reopen it in the Balance check first.` The same when the new date falls in a closed month.
- Tracked debts move with the change, as for a new entry (`dbtDeltas` before and after); mortgage principal is not a tracked debt and stays out.
- Read the entry again before writing; if it changed or is gone meanwhile, say so and save nothing. No connection: same message as Add; edits are not queued.
- Expected entries keep their own card and buttons. Entries on managed accounts and in pesos work the same, in their own currency.

## B. Claude can see what the owner changed

The app holds no category rules (see *Claude is the brain* in `PLAN.md` and `docs/fill-from-chat.md`). It only records that the owner touched an entry:

- Migration (one nullable column, nothing else): `alter table public.transactions add column owner_edited_at timestamptz;` Existing rows stay null.
- The app sets it to now when the owner changes the category or the note of an entry. Undo restores the old value. Entries typed by hand
  (`source = 'manual'`) are the owner's anyway.
- Claude, at each load: never changes category or note of an entry with `owner_edited_at` set or `source = 'manual'`; reads the ones changed since the last load and updates `recon_rules`.
- The app never writes `recon_rules` from this sheet.

## C. "Bank files loaded until ..."

- Dashboard, Month view, directly under the month name: small, centred, muted text `Bank files loaded until 31 December` (mock-up approved by the owner). Plain text, not tappable.
- The date is **data written by Claude** at the end of each load, not worked out by the app (a file ends at its last booking, so the app cannot know):
  `app_settings` key `bank_loaded_until`, value an ISO date. No schema change.
- Shown only when the viewed month is not complete: its last day is after that date, and the month is not in the future. No key, no line. The year is added when it differs from the viewed one.
- It changes no number.

## Tests

- Unit: which fields are editable (typed, linked, split leg, transfer, closed month); the rule of C (before, inside, after, year border, no key).
- `tests/ui-smoke.js`: edit and delete a typed entry, Undo of both; category of a linked entry; locked fields and no Delete; closed month refused; tracked debt moves and comes back;
  the entry changed meanwhile; `owner_edited_at` set and restored; the line appears and disappears. `tests/db`: the column exists, owner only, anon refused.
- The whole suite on today's date and with the clock on 2 January 2027.
