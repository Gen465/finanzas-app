# Design 4: the combined design

A mockup of every screen, with invented data. The app is unchanged.

## What it takes from each concept

- **From B, the structure.** The month fits one computer screen, sections are grouped in columns, and the phone bar has five places: Dashboard, Activity, Add, Budget and More.
- **From A, the calm.** White ground, no boxes. The line under each category is its budget bar. Red means "over" and nothing else. B's three group colours are gone.
- **From C, one opening sentence.** Each screen except Settings starts with its answer: "You had 332 € left on 15 November". There is one sentence, not a story.

## The rule about dates

"Left" and the pace stop at the last day the bank files reach.

- In the sample, today is 18 November and the files stop on the 15th. The app today shows 1,071 € spent; design 4 shows **963 €**, with 332 € left.
- The 4 entries typed after the 15th (108 €) are named under the sentence. They count when their files arrive.
- Pace compares spending with an even share of the budget on that same day: 648 € on the 15th.
- Activity, Add and Year still show everything that was typed, and Activity separates the entries after the files.
- Expected bills are not in "left". They keep their own list in Activity.

## Special cases

| Case | What the design does |
|---|---|
| No files yet for December | Opens on November, the last complete month, and says why. December itself says there is nothing to measure yet and lists what you typed. |
| Files only to the 15th, today the 28th | Same figures as on the 18th. Only the count of later entries grows: 14 entries, 441 €. |
| Over budget | The sentence says by how much, in red, and names the group that caused it. |
| Long account names | The name wraps. The balance keeps its own space and is never cut. |
| Many accounts | The same list, longer. The entry sheet shows a few accounts and puts the rest under More. |

## What moved or changed compared with the app today

- **Net worth** comes after the month on the phone Dashboard, not before it.
- **Balances on the phone** show the change since October instead of the September and October columns. The computer keeps all three columns.
- **Year on the phone** shows a small bar per month for each category. The full table is one tap away, and on the computer it is always open.
- **Share of spending (% of total)** and the "vs budget" percentage are not shown on Month. The bars and "over" amounts do that job.
- **Interest and market** are left out of Month when they are empty.
- **Long explanations** in Budget are behind one line, "How limits and guides work".
- **More** holds Balances, Mortgage, Runway, Inbox and Settings: two taps instead of a sideways scroll.

## Limits of these mockups

- Menus and screens can be opened with "Open as app"; nothing can be typed or saved. Fold-out rows ("10 more suggestions", "Every month as a table") are drawn closed.
- Inbox shows 5 of the 15 suggestions of the sample.
- They were checked in Chromium at 390 and 1440 pixels wide, not on a real phone.
