# P4 milestone 1: files filed into OneDrive by the desktop

Status: **spec, waiting for the owner's OK.** Nothing here is built or applied.
Written 2026-12-07 with the owner, one decision at a time. No real names, amounts or identifiers in this file.

## 1. What the owner decided

| # | Decision |
|---|---|
| 1 | **OneDrive `Finanzas` is the home of every file.** Nothing is thrown away. Supabase keeps only what was read from the files, plus where each file lives. |
| 2 | **Supabase storage is a waiting room.** A file uploaded from the phone stays there only until the desktop has a checked copy in OneDrive; then it is removed from Supabase storage. |
| 3 | **Two ways in:** drop into `Finanzas\_Inbox` on the desktop, or upload in the app's Inbox (phone or desktop) as today. |
| 4 | **Layout is type first, then year** (table in section 2). The year and month are the document's own date, not the day it was dropped. |
| 5 | **Bank files are imported by the app, never by the desktop.** A bank file dropped on the desktop waits in the app's Inbox and is imported the next time the owner opens the Inbox. |
| 6 | **The desktop signs in as a separate "robot" user** that can only handle Inbox records and Inbox files. It cannot read or change entries, accounts, balances or bank lines. No service-role key, no Supabase connector. |
| 7 | **Filing happens on its own** (it only moves files around in OneDrive). Anything not clearly classified goes to `_Inbox\_Unsorted`. Nothing is deleted from OneDrive, except exact duplicates (decision 12). |
| 12 | **Duplicates are not kept** (owner, 2026-12-07): a file byte-identical (sha256) to one already filed goes to the Windows Recycle Bin, after checking the filed copy is there and identical. |
| 7b | **Folder name (2026-12-31):** the OneDrive folder is now `01 Finanzas`; where this document says `Finanzas\` or `Finanzas/` read `01 Finanzas`. The app tries the new name, then the old one (`OD_ROOTS`); `onedrive_path` is relative to the folder, so no row changed. |
| 8 | `Finanzas\OneMoneyApp` is untouched: the app's 1Money pull reads that exact path. |
| 9 | **Investment platform reports get their own folder** (`Investment statements`), added after the one-off sort of the existing files showed they are the largest group. |
| 10 | **Every statement goes with its account, yearly ones included** (owner, 2026-12-07): a platform's or bank's yearly / tax statement goes to that account's folder (`Investment statements/<platform>/` or `Bank statements/<bank>/`), not to `Documents/Tax`. `Documents/Tax` is only for papers from the tax office (returns, assessments). |
| 11 | **Bank and card statements are always the truth** (owner, 2026-12-07). When a receipt, a screenshot or a typed entry disagrees with a statement line (amount, date), the statement wins. A receipt never overrides a bank or card line; it can only add detail (shop, note, the photo). This already matches the P2 matcher (a near match takes the bank amount / date) and governs milestone 2. |

Not in milestone 1: suggested entries from receipts (milestone 2, section 9), the evening check and the "process now" button
(milestone 3, section 10), email, reading card statements into bank lines. In milestone 1 the run is started by hand.

## 2. Folder layout

```
Finanzas/
  _Inbox/                     desktop drop folder
    _Unsorted/                not clearly classified; name kept
    _Importing/               desktop bank drops waiting for the app to import them (script-managed)
  OneMoneyApp/                unchanged
  Receipts/YYYY/MM/           YYYY-MM-DD Receipt - <Shop>.<ext>
                              YYYY-MM-DD Screenshot - <Shop>.<ext>   (bank-app screenshot of a payment)
  Bank statements/<account>/YYYY/   YYYY-MM <account>.<ext>       (several months: YYYY-MM to YYYY-MM <account>)
  Bank statements/Several accounts/YYYY/   YYYY-MM <account> + <account>.<ext>
  Card statements/<card>/YYYY/      YYYY-MM <card>.pdf
  Investment statements/<platform>/YYYY/   YYYY-MM <platform> monthly report.pdf
                                           YYYY-MM to YYYY-MM <platform> quarterly statement.pdf
  Documents/Payslips/YYYY/          YYYY-MM <description>.<ext>
  Documents/Tax/YYYY/               only papers from the tax office (returns, assessments)
  Documents/House/YYYY/             mortgage, deeds, valuations, community fees
  Documents/Insurance/YYYY/
  Documents/Other/YYYY/             contracts and other paperwork
```

Names:
- `<account>` = the account's short name in the app (else its name), from the bank file's statements (section 5).
- `<card>` = what the statement prints: card name and the last 4 digits (`…1234`). Never a full card number or IBAN.
- `<platform>` = the investment platform's name. Its yearly and tax statements go here too: `YYYY-12 <platform> annual statement.pdf`.
  The same holds for a bank's yearly summary under `Bank statements/<bank>/` (decision 10).
- A file spanning two years goes in the folder of its **last** year.
- `<Shop>` / `<description>`: at most 40 characters, letters, digits, spaces and `- & . '` only. A run of 5 or more digits is removed
  (no card numbers, IBANs or amounts in names). No amounts in any name.
- Name taken → ` (2)`, ` (3)` …
- Bank-file month = the statement's last day (`period_to`).

## 3. The flow

### 3a. Phone (or desktop browser) upload in the app: unchanged until the desktop run
1. The app stores the file in Supabase storage and adds an `inbox_files` row, exactly as today. Bank CSV / TXT / `.xls` are imported at once, as today.
2. Desktop run: downloads the file, gets it classified (section 4), copies it into OneDrive, checks the copy (same sha256),
   records `onedrive_path`, `doc_date`, `filed_at`, removes the object from Supabase storage, then clears `storage_path`.
3. A bank file is filed only when it was imported cleanly (`status = parsed` and no lines without an account).
   With lines that still need an account it waits (the owner adds the identifier and taps Re-parse). A bank file that failed to import
   is filed to `_Inbox\_Unsorted`.

### 3b. Desktop drop into `_Inbox`
1. Desktop run: computes sha256. **Duplicates are not kept** (owner, 2026-12-07): when the sha256 is already known
   (`inbox_files.sha256`) **and** the recorded copy is found at its `onedrive_path` with the same sha256, the dropped file goes to the
   Windows Recycle Bin (never a hard delete) and the log counts it; nothing is recorded. If the recorded copy is missing or differs,
   the dropped file is filed as normal in its place instead. (Phone uploads of a known file are already refused by the app.)
2. Not a bank file → classified, moved to its folder, checked, one `inbox_files` row with `origin = desktop`, `storage_path` null,
   `onedrive_path`, `doc_date`, `filed_at`, the kind.
3. Bank file (`.csv`, `.txt`, `.tsv`, `.xls`) → uploaded to Supabase storage at `desktop/<id>.<ext>`, row with `origin = desktop`,
   `kind = other`, `status = uploaded`; the local file moves to `_Inbox\_Importing\<id>.<ext>`.
4. The owner opens the app's Inbox → the app imports it (section 6, A2) exactly as an upload would.
5. Next desktop run: files it from `_Importing` by account and period (3a.3 rules), removes the Supabase copy.

### 3c. What the run never does
- never deletes a file in OneDrive, except a dropped exact duplicate of a file it has checked is already filed, which goes to the
  Recycle Bin (it otherwise only moves files out of `_Inbox`);
- never touches `OneMoneyApp`, entries, accounts, balances or bank lines;
- never removes a Supabase copy before the OneDrive copy has been checked;
- never prints amounts, IBANs, card numbers or file contents. Its summary is counts only.

## 4. Who does what on the desktop

Reading and writing are split so that Claude never needs the robot's password.

| Piece | Where | Does |
|---|---|---|
| `desktop/p4-setup.ps1` | repo, no secrets | One time, run by the owner in their own terminal: asks for the robot's email and password, stores them encrypted with Windows DPAPI (`ConvertFrom-SecureString`, readable only by this Windows user) in `%LOCALAPPDATA%\finanzas-p4\robot.cred`, tests the sign-in, creates the folder skeleton. |
| `desktop/p4-collect.ps1` | repo | Signs in as the robot, handles desktop drops (3b.1–3), downloads phone uploads that need classifying to `%LOCALAPPDATA%\finanzas-p4\work\`, writes `work\pending.json` (id, local path, origin). Bank files need no Claude: their names come from the database (section 5). |
| Claude | the run | Reads each file in `pending.json` and writes `work\decisions.json` (format below). Nothing else: no network, no Supabase connector. |
| `desktop/p4-file.ps1` | repo | Validates every decision, builds the path, moves / copies into OneDrive, checks sha256, writes the rows, removes Supabase copies, files ready bank files, empties `work\`. `-DryRun` prints the plan and changes nothing. Ends with counts per folder. |
| `desktop/p4-lib.ps1` | repo | Pure helpers (name cleaning, path building, decision validation) shared by the scripts and their tests. |
| `desktop/p4-task.md` | repo | The exact prompt for a run (collect → classify → file). In milestone 1 it is pasted by hand; milestone 3 schedules it. |

Config: `desktop/p4-config.example.json` in the repo (Supabase URL, the public anon key, the OneDrive folder);
the real one lives in `%LOCALAPPDATA%\finanzas-p4\config.json`. Logs (counts only) in `%LOCALAPPDATA%\finanzas-p4\log\`.
No file of the owner's is ever copied into the repo folder.

`decisions.json`, one object per file:

```json
{ "id": "…", "kind": "receipt | screenshot | card_pdf | investment | document",
  "topic": "Payslips | Tax | House | Insurance | Other",
  "date": "YYYY-MM-DD", "date_to": "YYYY-MM-DD (only for a statement covering several months)",
  "label": "Shop, short description, card name + last 4, or platform",
  "confidence": "high | low" }
```

`p4-file.ps1` sends a file to `_Inbox\_Unsorted` (name kept) when: confidence is low, the kind or topic is not in the list, the date is
missing, in the future or before 2000, or the label is empty after cleaning. `topic` is required only for `document`.
A phone upload sent to `_Unsorted` is still recorded with its `onedrive_path` and removed from Supabase storage.

## 5. Database changes (draft for the owner's review: NOT applied)

One migration, `supabase/migrations/20261207120000_p4_desktop_inbox.sql`, **applied 2026-12-07 with the owner's OK** (live version
`p4_desktop_inbox`); robot user created by the owner and registered in `private.robot`. It is the source of truth when it differs from the
draft below: it also limits a robot-added row's `storage_path` to `desktop/…`.
Live checks (as the robot, rolled back): 0 rows in transactions, accounts, bank lines, statements, proposals, rules, app_settings; Inbox rows
and storage objects visible; insert into transactions refused (42501); delete on `inbox_files` 0 rows; sha256 / status / new `storage_path`
refused by the guard; `error` update allowed; insert outside `desktop/` refused, inside allowed; `p4_file_accounts` answers. As anon:
everything refused, the functions too. No test leftovers. Advisors: only the expected "security definer callable by authenticated" note
for `p4_file_accounts` (it returns null for anyone but the owner and the robot), plus two older notes. Live names were checked read-only on
2026-12-07 and match. The bucket does not accept `text/tab-separated-values`: the scripts upload `.tsv` as `text/plain`.

```sql
-- P4 milestone 1: files filed into OneDrive by the desktop, and the robot user.
-- No identifiers in this file: the robot's user id is inserted live, by hand (like the owner's row in P0).

-- 1. inbox_files: where a file lives ----------------------------------------
alter table public.inbox_files alter column storage_path drop not null;     -- null = no longer in Supabase storage
alter table public.inbox_files
  add column if not exists origin        text not null default 'app' check (origin in ('app','desktop')),
  add column if not exists onedrive_path text,                              -- relative to the Finanzas folder, '/' separated
  add column if not exists doc_date      date,                              -- the document's own date
  add column if not exists filed_at      timestamptz;
alter table public.inbox_files
  add constraint inbox_files_onedrive_path_ok check (onedrive_path is null or
    (onedrive_path !~ '^/' and onedrive_path !~ '(^|/)\.\.(/|$)' and onedrive_path !~* '^OneMoneyApp/' and length(onedrive_path) <= 400)),
  add constraint inbox_files_somewhere check (storage_path is not null or onedrive_path is not null);
create unique index if not exists inbox_files_onedrive_uniq on public.inbox_files (onedrive_path) where onedrive_path is not null;
alter table public.inbox_files drop constraint if exists inbox_files_kind_check;
alter table public.inbox_files add constraint inbox_files_kind_check check (kind in
  ('bank_csv_current','bank_csv_savings','card_pdf','onemoney_csv','receipt','screenshot','investment','document','other'));

-- 2. the robot user ---------------------------------------------------------
create table if not exists private.robot (
  user_id   uuid primary key references auth.users(id) on delete cascade,
  singleton boolean not null default true unique check (singleton)          -- at most one robot
);
revoke all on private.robot from public, anon, authenticated;

create or replace function private.is_robot()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from private.robot r where r.user_id = (select auth.uid()));
$$;
revoke all on function private.is_robot() from public, anon;
grant execute on function private.is_robot() to authenticated;

-- 3. inbox_files: the robot reads, adds and files; never deletes --------------
create policy robot_select on public.inbox_files for select to authenticated
  using ((select private.is_robot()));
create policy robot_insert on public.inbox_files for insert to authenticated
  with check ((select private.is_robot()) and origin = 'desktop' and status = 'uploaded'
              and kind in ('other','receipt','screenshot','card_pdf','investment','document'));
create policy robot_update on public.inbox_files for update to authenticated
  using ((select private.is_robot())) with check ((select private.is_robot()));

-- the robot may only change where a file is filed (and classify a non-bank file)
create or replace function private.inbox_robot_guard()
returns trigger language plpgsql set search_path = '' as $$
declare
  free constant text[] := array['storage_path','onedrive_path','doc_date','filed_at','kind','error'];
begin
  if (select private.is_robot()) then
    if (to_jsonb(new) - free) is distinct from (to_jsonb(old) - free) then
      raise exception 'The desktop can only record where a file is filed' using errcode = '42501';
    end if;
    if new.storage_path is not null and new.storage_path is distinct from old.storage_path then
      raise exception 'The desktop can only clear storage_path' using errcode = '42501';
    end if;
    if new.kind is distinct from old.kind and
       (old.kind <> 'other' or new.kind not in ('receipt','screenshot','card_pdf','investment','document')) then
      raise exception 'The desktop cannot change the kind of a bank file' using errcode = '42501';
    end if;
  end if;
  return new;
end $$;
revoke all on function private.inbox_robot_guard() from public, anon;
drop trigger if exists inbox_robot_guard on public.inbox_files;
create trigger inbox_robot_guard before update on public.inbox_files
  for each row execute function private.inbox_robot_guard();

-- 4. Supabase storage: the robot reads, uploads desktop bank drops, and removes only filed files
create policy inbox_robot_select on storage.objects for select to authenticated
  using (bucket_id = 'inbox' and (select private.is_robot()));
create policy inbox_robot_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'inbox' and (select private.is_robot()) and (storage.foldername(name))[1] = 'desktop');
create policy inbox_robot_delete on storage.objects for delete to authenticated
  using (bucket_id = 'inbox' and (select private.is_robot()) and exists (
    select 1 from public.inbox_files f where f.storage_path = storage.objects.name and f.onedrive_path is not null));

-- 5. names for filing bank files, without reading accounts --------------------
-- Returns only the account labels and periods of one file's statements, and how many lines still need an account.
create or replace function public.p4_file_accounts(p_file uuid)
returns jsonb language sql stable security definer set search_path = '' as $$
  select case when not ((select private.is_robot()) or (select private.is_owner())) then null else jsonb_build_object(
    'accounts', coalesce((select jsonb_agg(jsonb_build_object('label', coalesce(a.short_name, a.name),
                                   'from', s.period_from, 'to', s.period_to) order by s.period_from)
                          from public.bank_statements s join public.accounts a on a.id = s.account_id
                          where s.file_id = p_file), '[]'::jsonb),
    'unknown_lines', (select count(*) from public.bank_lines l where l.file_id = p_file and l.account_id is null)) end;
$$;
revoke all on function public.p4_file_accounts(uuid) from public, anon;
grant execute on function public.p4_file_accounts(uuid) to authenticated;
```

Every other table keeps its owner-only policy, so the robot gets nothing there (no new grants are needed: `authenticated`
already has the table privileges and RLS decides). `private.is_owner()` and the robot are different users, so the owner's
access is unchanged and the guard trigger never fires for the owner.

Undo (if milestone 1 is abandoned): drop the policies, trigger, `p4_file_accounts`, `private.is_robot`, `private.robot`, and delete the
robot user in the dashboard. The new columns can stay (they are empty without the desktop).

### Live steps, in order (each only after the owner's OK)
1. **Owner, in the Supabase dashboard:** Authentication → Users → Add user → *Create new user*: an email address you control
   (an alias of yours is fine), a long random password from your password manager, *Auto confirm* on. Sign-ups stay disabled.
   Email sign-in is already on (the email codes use it), so the password works for this user. Copy the new user's UID.
   Claude never sees or types the password.
2. **Planning session:** apply the migration; read back the policies, the trigger and the kind CHECK.
3. **Planning session:** `insert into private.robot (user_id) values ('<UID>');` run live, not committed.
4. **Checks, live:** signed in as the robot: `inbox_files` readable, `transactions` / `accounts` / `bank_lines` return 0 rows, an insert into
   `transactions` is refused, deleting an `inbox_files` row affects 0 rows, changing `sha256` or `status` is refused; anon still gets nothing;
   advisors show nothing new.
5. **Owner, on the desktop, in their own terminal:** `desktop\p4-setup.ps1` (types the robot's email and password).

## 6. App changes (Sonnet / medium build, branch `claude/p4-desktop-inbox`, after the runway branch is merged)

- **A1 Files list:** the select adds `origin, onedrive_path, doc_date, filed_at`. Row meta shows *Filed*, *Waiting for the desktop*
  (not filed yet), or *Waiting to import* (desktop bank drop not imported yet). The panel shows `In OneDrive: <onedrive_path>`.
  Kind labels gain *Investment statement* and *Document*.
- **A2 Import desktop bank drops:** when the Inbox opens (owner signed in), each row with `origin = desktop`, `status = uploaded`,
  `kind = other` and a `.csv / .txt / .tsv / .xls` `storage_path` goes through the same steps as an upload: download (`ibStorageGet`) →
  `csvDetect` → a 1Money export or an unknown header → `status = failed` with the same message as an upload refusal (the file is kept,
  the desktop files it to `_Unsorted`); otherwise set `kind` and `ibParseStore`. One file at a time, `IB.busy` respected, one `rqRun()`
  after the batch, a note per file like an upload.
- **A3 Re-parse from OneDrive:** when `storage_path` is null, Re-parse reads `Finanzas/<onedrive_path>` through Microsoft Graph with the
  existing MSAL sign-in (`getODToken`, scope `Files.Read`, same as the 1Money pull). No OneDrive sign-in on this device → toast
  *Connect OneDrive under Settings → imports to re-read this file*. `.xls` bytes go through `ibXlsText` as today.
- **A4 Delete:** when `storage_path` is null, skip the storage delete; toast *Removed from the app. The file stays in OneDrive.*
- **A5 Texts:** the Upload help says PDFs and photos are filed into OneDrive by the desktop; the empty-list text stays.
- No change to the matcher, Review, Balance check or any total.

## 7. Tests (synthetic only)

- **DB, `tests/db/p4-robot.sql` via `tests/db/run.sh`:** `stub.sql` gains a minimal `storage` schema (`buckets`, `objects`, `foldername`)
  so `p0_inbox_bucket.sql` and the P4 migration apply locally. Cases: robot reads / inserts / files rows; guard refuses `sha256`, `status`,
  `uploaded_at` changes, setting a new `storage_path`, re-kinding a bank file; robot delete on `inbox_files` affects 0 rows; robot sees 0 rows
  in `transactions`, `accounts`, `bank_lines`, `recon_proposals`, and an insert into `transactions` fails; storage delete refused while
  `onedrive_path` is null, allowed after; upload outside `desktop/` refused; `p4_file_accounts` gives labels for owner and robot, null for
  another signed-in user; the owner can still update every column; anon gets nothing.
- **App, `tests/ui-smoke.js` + `tests/fake-rest.js`:** step `inboxFiled` (meta texts for filed / waiting / waiting-to-import), step `inboxDesktopImport`
  (a desktop bank drop is imported once on Inbox open, a 1Money or unknown file fails with the upload's message, a second open sends no write),
  step `inboxReparseOneDrive` (Graph stubbed; no token → the toast), delete of a filed row leaves storage alone. The whole suite stays green.
- **Desktop, `desktop/tests/p4-lib.tests.ps1`** (Windows PowerShell 5.1, plain asserts, no extra modules): name cleaning (long digit runs
  removed, path characters removed, 40-character cap), path building for every kind, ` (2)` on collisions, decision validation → `_Unsorted`,
  `OneMoneyApp` never a target.
- **Dry run before the real run:** `p4-file.ps1 -DryRun` on a synthetic set (generated receipt image, fake statement PDF, synthetic CSV) in a
  temporary folder that stands in for `Finanzas`.

## 8. Owner's check (milestone 1 exit)

1. Drop one receipt photo into `_Inbox` on the desktop, and upload another from the phone in the app's Inbox.
2. Start the run by hand (`desktop/p4-task.md`).
3. Say whether: both photos are in `Receipts/YYYY/MM/` with sensible names; the app's Inbox shows both as *Filed*; the phone upload
   is gone from Supabase storage (the planning session checks the count); nothing else in `Finanzas` moved.
4. Optional: drop a bank CSV in `_Inbox`, open the app's Inbox (it imports), run again, and check it lands under `Bank statements/<account>/`.

## 9. Milestone 2: receipts and screenshots become entries (being decided)

Decided with the owner, 2026-12-07:
- **A photo is a quick way of typing an entry.** The desktop reads it and prepares one entry (amount, date, shop as the note,
  a category and card guess). It is a `proposed` entry: **not counted until the owner taps Approve** (or edits, then approves).
  After approval it is an ordinary confirmed entry, exactly like one typed by hand.
- **The statement decides later** (decision 11): when the bank / card statement arrives, the existing matcher links it (exact)
  or proposes a fix where the statement's amount / date wins. A suggestion still waiting when its statement line arrives shows
  up as the existing *Suggested entry confirmed* card, with the statement's amount and date.
- **Already typed by hand:** when an entry with the same amount exists within ±3 days, the suggestion says so and offers
  *Keep mine, attach the photo* (no second entry) next to *Add as new*.
- Card purchases are matched only once card statements are read (card PDFs and card CSV exports): a later step.

- **The desktop guesses the category and the card** (owner, 2026-12-07, option A). The robot gets one narrow read, through a
  function (no table access): the accounts that can pay (id, short name, card digits from `account_identifiers`), the category
  names, the learned shop → category rules (`recon_rules`), and the account paid with most by hand. No balances, no entries.
  No card digits on the photo → that most-used account. Everything is editable before Approve; a changed category teaches the rule.
- The robot's write in milestone 2: insert into `transactions` only with `status = 'proposed'` (and a receipt / screenshot source),
  linked to its `inbox_files` row. Never update, confirm or delete an entry.

- **Approval lives in Activity, next to the Expected card** (owner, 2026-12-07, option B): a *From photos (n)* card, one row per
  suggestion (date, shop, amount, guessed category and card, photo thumbnail; tap = full photo). Row actions: **Approve** (counts at once,
  Undo ~5 s), **Edit** (the usual entry sheet, filled in), **Delete**. A row that looks like an entry already typed (same amount, ±3 days)
  says *Looks like your entry on <date>* and offers **Keep mine, attach the photo** in place of Approve. Nothing on the card counts anywhere.

### Milestone 2 technical outline (SQL drafted in full before it is applied; owner's OK needed)
- `transactions.inbox_file_id` (nullable, references `inbox_files`, unique where not null: one photo, one entry). *Keep mine* moves the
  link to the existing entry and deletes the suggestion.
- `transactions.source` gains `receipt`.
- Robot policy on `transactions`: **insert only**, with `status = 'proposed'`, source `receipt` / `screenshot` / `pdf`, `inbox_file_id`
  set. No select, update or delete (inserts use `Prefer: return=minimal` and a client-made id).
- `public.p4_guess_context()` (security definer, robot only): payable accounts (`debit`, `credit_card`; not archived) with id, short name,
  currency and `card_suffix` identifiers; category names; `recon_rules` with a `NAME:` key (key, category, sub-category); the account with
  the most hand-typed expenses in the last 90 days. Nothing else.
- Robot guard on `inbox_files` gains: `status` may go from `uploaded` to `processed` (entry written) or `failed` (unreadable).
- Desktop: `decisions.json` gains, for receipts and screenshots, `amount`, `currency`, `shop`, `card_digits` (last 4, if printed);
  `p4-file.ps1` maps shop → category through the rules (same normalisation as the matcher's `NAME:` keys) and digits → account,
  and refuses an amount that is missing, zero or not a number (→ the file is still filed, no entry, error recorded).
- App: Activity *From photos* card (`status = proposed` with `inbox_file_id`), Approve = PATCH `status: confirmed`, Edit = entry sheet,
  Delete with Undo; a category changed on a photo entry adds / bumps the `NAME:` rule as Review does. The thumbnail and full photo come
  from OneDrive through the existing MSAL sign-in (Graph thumbnails, `Files.Read`); without it, the row says *Connect OneDrive to see the photo*.

## 10. Milestone 3: when the desktop runs (decided 2026-12-07)

- **Weekly: Monday at 12:00** (owner, 2026-12-07; the app adds up to ~15 min). No daily check. A run missed while the Claude app was
  closed runs at the next launch, so the gap stays about a week. (To confirm before the build: what happens when the PC was asleep
  with the app open at the due time.)
- **On command at the desktop:** *Run now* on the Claude app's scheduled task.
- The scheduled task uses the cheapest model that does the job (Haiku to start; reading receipts moves up only if testing shows misreads).
- The Inbox shows *Last desktop run: <date>* (the robot records it through one security-definer function, so it reads nothing in
  `app_settings`).

## 11. Still open

- Reading card statements (card PDFs and card CSV exports) into bank lines, so card purchases from photos can be matched.
- Which accounts the card CSV exports and one bank `.xls` left in `_Inbox/_Unsorted` belong to (owner to confirm).
- Unrecognised CSVs uploaded in the app are still refused and not stored (unchanged in milestone 1).
- Email as a third way in.
