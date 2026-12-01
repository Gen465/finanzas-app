# Account details: what is there, what could be added (proposal, nothing built yet)

Written 2026-12-01 at the owner's request ("not sure all the relevant details are there, and some have too many items").
Settings → Accounts is now a list; tapping an account opens its own page (built, no schema change).
This note is about **which details each kind of account should have**. Anything marked *new data* needs a column or a
setting that does not exist today, so it needs the owner's OK and, for columns, a migration on the live database.

## What the page shows today (no change to data)

| Kind | On the page |
|---|---|
| Debit, credit card, savings, investment | Name · Short name · Bank · More (Type, Order, Archived) · Bank details (identifiers, opening balance) |
| Mortgage, property | Name · Short name · Lender · More · a pointer to the Mortgage tab (value, balance and rate history live there) |
| Header (all) | Name, kind, currency, current balance |

Removed from the main view because they are rarely changed: Type, Order (sort) and Archived (now under "More");
Currency (read-only, now in the header). Bank details are hidden for mortgage and property (they have no statements).

## Possible additions, by kind (owner to pick)

| Kind | Detail | Why it could help | Needs |
|---|---|---|---|
| Credit card | Which account pays the card bill | The matcher's "card settlement" check could name the account instead of relying on text | new data |
| Credit card | Statement day / payment day | A reminder, and a better guess for which month a charge belongs to | new data |
| Credit card | Credit limit | Shows how much is used | new data |
| Savings | Interest rate | Today one rate lives in a hidden setting for one account; this would make it per account | new data (a setting exists for one account) |
| Savings | Goal (name, amount) | For "apartados" with a purpose (holiday, taxes) | new data |
| Investment | Cost basis and expected return | Today these two numbers are saved in settings and edited elsewhere; they could sit on the account | exists as settings, only moving them |
| All | Notes | Free text (account number nickname, who to call) | new data |
| All | "Counts as spendable money" | Today a list of names inside a hidden setting decides which accounts count as liquid; this would be a switch on the account | exists as settings, only moving it |
| Debit | Overdraft limit | Probably not needed | new data |

## Suggested minimum
Move the two settings that already exist onto the account page (investment cost basis and return; the "spendable" switch), and add
**Notes** and **which account pays the card** (the last one only if you want the matcher to use it). Everything else waits until you miss it.

## Rules kept
No change to saved data until the owner says which items. Any new column goes in a migration the owner approves before it touches the live database.
Names, identifiers and balances stay in the database, never in the repo.

## Owner feedback, 2026-12-01 (to act on after the owner decides)
- Structure wanted: one **Accounts** button in Settings → a new window with **one block per kind** (Debit, Credit cards, Savings, Investment, Mortgage, Property, Archived last); tap an account → its page. No list of 16 unfolding inside Settings.
- Does not like **three names** per account (Name, Short name, Bank). Explained to the owner: Name is the real key (1Money import and the hidden `account_config` settings find accounts by it), Short name is only a display label for tight places, Bank is a free note shown under the name on Balances. Options: keep Name, make the short label automatic (or optional and tucked away), drop or hide Bank. Waiting for the owner's choice.
- Finds the account page **too big and not useful** (too much scrolling). The length is the bank-details block (identifier and opening-balance forms with help text). To shrink: a compact summary with the forms behind one tap.
- "Order" number: replace with up / down arrows inside each block (if kept at all).
