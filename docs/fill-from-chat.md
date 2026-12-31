# Filling the app from a chat

Owner's decision, 2026-12-31. **This is the main way data gets into the app.** The owner drops files (bank CSV / XLS / PDF, card statements, receipt
photos, investment text) into a chat; Claude reads them and fills the database. The app records and shows; it holds no category logic of its own.
Inbox upload, Review and the desktop filing are a backup: they stay as they are and get no new features.

No real names, amounts, IBANs or file contents in this file, in commits or in test fixtures. Files the owner drops stay in the session scratchpad.

## Who decides what

1. **The bank is always right** (owner, 2026-12-31) on amount, date and account. A typed entry that differs is corrected to the bank's figures without asking;
   the summary lists what was corrected.
2. **The owner's word wins on category and note.** What the owner typed or corrected there is never overwritten.
3. **Claude decides the other categories**, with judgment: the file's text, how earlier entries of the same shop were booked, and `recon_rules`
   (the shared memory: data in the database, not code). A shop where the owner buys different things is not forced into one category.
4. **The app never competes**: no category rules in its code, nothing changed by itself.

## Typing as you go is optional (owner, 2026-12-31)

The owner may type everything, some things or nothing, and it may change from week to week. Every load must work for all three; never assume
that typed entries are complete, and never ask the owner to be consistent.

| Situation | What Claude does |
|---|---|
| Typed and in the bank file | One entry: links them. Category and note stay as typed. |
| In the bank file, not typed | Creates the entry. |
| Typed, amount or date a little different (tip, typo, booked days later) | One entry with the bank's amount and date; category and note stay as typed. Asks only when it is unclear that the two are the same purchase. |
| One bank line, several typed entries (a split bill), or the reverse | Proposes the grouping, never guesses. |
| Typed, not in the file | Too recent for the file, or on an account without a file: leaves it alone. Otherwise lists it as a question. Never deletes it by itself. |

## Steps for each load

1. Read this file and the current state: accounts and identifiers, the last bank line per account, open expected entries, entries typed by hand since then.
2. Parse. Use the app's own parsers (`<csv-pure>` in `index.html`) where the format is known, so `bank_ref` and the duplicate check are the same as in the app;
   read PDFs and photos directly. Check that balances join the previous file and that totals match the file's own totals.
3. Match against what is there: entries typed by hand, expected entries, transfers between own accounts (one entry, two bank lines), mortgage payment split.
   A match links to the existing entry and never creates a second one.
4. **Show the owner before writing:** per account the period, number of new / matched / already known lines, whether the balance joins, and a short list of only the
   doubtful ones (new shop, unclear category, odd amount). No full dump.
5. Write **after the owner's OK**, in one transaction that can be run twice without doubling anything: `inbox_files`, `bank_statements`, `bank_lines`, `transactions`
   and the links between them. Also update account balances from the statements (`accounts.balance`, `last_updated`), after showing them. `last_updated` = the day the balance is of, not the day of the load (Runway relies on it).
6. Check afterwards: the Balance check of each account and month (`reconBalance`) must be ok or explained. Report the result.
7. Remember what was learned: new or changed shops go to `recon_rules`, and so do the owner's own corrections since the last load (`owner_edited_at`, round 3).
8. Set `app_settings.bank_loaded_until` to the last day that the files of all everyday accounts (debit and cards) cover (round 3).

## Still to design

- Repeatable tooling in `tools/` for steps 2, 5 and 6: build it while loading the first real month (December 2026), with synthetic tests.
