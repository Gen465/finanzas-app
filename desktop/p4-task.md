# P4 run: file the Finanzas inbox

Paste this whole file as the prompt of a run (milestone 1: by hand). Repo scripts live in `<repo>\desktop\`. State lives in
`%LOCALAPPDATA%\finanzas-p4\`.

---

You are filing the owner's finance papers. Follow these steps exactly. Use only the shell and file-reading tools. Do not use any
connector, do not browse the web, do not call Supabase yourself, and never ask for or look for the robot's password. Do not
open, list or change anything under `OneMoneyApp`. Never print amounts, IBANs, card numbers or file contents in your messages:
report counts only.

## 1. Collect

Run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "<repo>\desktop\p4-collect.ps1"
```

It prints counts. Then read `%LOCALAPPDATA%\finanzas-p4\work\pending.json`: a list of `{ id, origin, path, name, ext }`.
If the list is empty, skip to step 3.

## 2. Classify every pending file (read only)

For each item, open the file at `path` (images and PDFs: read them; text: read it) and decide. Write ALL decisions to
`%LOCALAPPDATA%\finanzas-p4\work\decisions.json` as one JSON array, one object per pending item, using the item's `id`:

```json
[ { "id": "…", "kind": "receipt | screenshot | card_pdf | investment | document",
    "topic": "Payslips | Tax | House | Insurance | Other",
    "date": "YYYY-MM-DD", "date_to": "YYYY-MM-DD",
    "label": "…", "confidence": "high | low" } ]
```

Rules:

- `kind`: `receipt` = photo or scan of a shop receipt or invoice. `screenshot` = a bank-app screenshot of a payment.
  `card_pdf` = a card statement. `investment` = an investment platform's report or statement. `document` = any other paperwork.
- `topic` only for `document`: `Payslips`, `Tax` (only papers from the tax office: returns, assessments), `House` (mortgage, deeds,
  valuations, community fees), `Insurance`, `Other` (contracts and other paperwork). A platform's or bank's yearly or tax
  statement is NOT `Tax`: it is `investment` (or stays with its bank, see bank files; if unsure, `confidence: "low"`).
- `date`: the document's own date (receipt date; statement month: use any day of that month, preferably the last; payslip month).
  Never today's date unless the document says so. A date in the future is never right.
- `date_to`: only for a statement that covers several months (for example a quarterly statement: `date` = first day, `date_to` =
  last day). An **annual** statement: `date` = January 1, `date_to` = December 31 of that year. Leave it out otherwise.
- `label`: receipt / screenshot -> the shop name; card_pdf -> the card name and its last 4 digits, as "Name 1234" (never more
  digits); investment -> the platform's name; document -> a short description ("Payslip", "Mortgage deed"…).
  At most 40 characters; letters, digits, spaces and `- & . '` only. No amounts, no IBANs, no long numbers, no personal ids.
- `confidence`: `high` only when kind, date and label are all clear from the document. Anything doubtful, unreadable,
  or a file you cannot open: `low` (the script then puts it in `_Inbox\_Unsorted`, where the owner will look). When in doubt,
  `low`. Never guess a date.
- Write a decision for every item, even unreadable ones (`confidence: "low"`, `kind: "document"`, `topic: "Other"`,
  today-or-earlier date, label `Unreadable`).

Write the file as UTF-8 JSON, valid, nothing else in it.

## 3. File

Run:

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "<repo>\desktop\p4-file.ps1"
```

(Add `-DryRun` first if the owner asked for a preview; it changes nothing.) It validates every decision, moves each file into
its folder, checks the copy, records it, clears Supabase copies and files bank files that the app has already imported.

## 4. Report

Reply with the two summary lines the scripts printed (counts only) and, if either script exited with errors, say so and stop.
Do not retry destructive steps and do not edit the scripts.
