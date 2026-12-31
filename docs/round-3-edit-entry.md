# Round 3: edit or delete a saved entry (decisions so far; not a finished spec)

Discussed with the owner one by one, from 2026-12-31. Nothing is built yet.

| # | Decision | Owner |
|---|---|---|
| 1 | Tapping an entry in Activity opens the same sheet as Add, with Save and Delete. | agreed 2026-12-31 |
| 2 | An entry **not** linked to a bank line can be changed freely or deleted. | agreed 2026-12-31 |
| 3 | An entry **linked to a bank line**: category (and sub-category) and note can be changed. Amount, date and account are locked, and it cannot be deleted; unlink it first. | agreed 2026-12-31 |
| 4 | A corrected category is remembered, but **not as logic in the app**: Claude decides, the app must not compete with it (see below). | agreed 2026-12-31 |

## Claude is the brain (owner, 2026-12-31)

The owner's way of working: drop the files in a chat, Claude reads them and fills the app. Rules inside the app would compete with that:
two places deciding the category, each overriding the other.

- The app records and shows. It holds no category rules in its code and never changes a category by itself.
- An entry the owner corrected is the owner's: Claude never overwrites it, and reads the corrections before filling the next file.
- `recon_rules` (data, not code) is the shared memory. How a correction is recorded so Claude can tell it from its own guess: to be designed in this round.
- Consequence for the plan, to agree with the owner: loading files in a chat becomes the main way; Inbox upload + Review is a backup and gets no
  new features; photo entries and balances from files are done by Claude in the chat instead of being built into the app.
