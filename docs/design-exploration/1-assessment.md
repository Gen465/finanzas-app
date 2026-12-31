# Finanzas: UI/UX assessment

31 December 2026 · Phase 1 of 4 · Written before any design work. The app was not changed.

**How it was inspected.** The real `index.html` was run with an invented household (one year of made-up entries, 11 accounts) on a phone (390 × 844) and a desktop (1440 × 900). Every tab was opened, in light mode and partly in dark mode. No real data was used. Sizes and contrast below were measured in the running app, not estimated.

**What this cannot tell you.** Nobody was observed using it, and you know it far better than a first-time user does. Priorities reflect how often a problem gets in the way, not how it looks.

## 1. Executive summary

**The app is functionally strong and more honest than most commercial finance apps. Its presentation has not kept up with its content.** It shows a lot of correct, well-thought-out information in one uniform style, so it leaves you to work out what matters.

| Dimension | Verdict |
|---|---|
| User friendliness | **Good for entering, fair for reading.** Adding an expense is excellent. Reading a month takes 2.6 screens of scrolling. |
| Visual design | **Fair.** Tidy and consistent in its tokens, but generic: same box, same small capitals, same blue. |
| Information hierarchy | **Weak.** The Dashboard opens with the figures that change least. The month starts 583 px down an 844 px screen. |
| Data visualisation | **Fair.** Right data, but the main chart uses two scales and the budget has no sense of time. |
| Overall polish | **Fair.** Emoji navigation, cut-off figures and mixed formats make it feel home-made. The logic underneath does not. |

**The three changes that would matter most:** put the month's answer first (F1), make colour mean one thing (F2), and never cut off a balance (F3). None needs new features or data.

## 2. Strengths to preserve

- **The Add tab.** One tap on a category, a keypad, account, note, save. Large targets (72 px), your most-used categories first, month totals in place. This is the best screen in the app.
- **Drawn category icons and three stable group colours** on Add. They already form a small visual language that the rest of the app does not use.
- **Honest labels.** "Bank files loaded until 15 November", "not in net worth", "Past months are an estimate". Any redesign must keep these.
- **The group is the limit, the category is a guide.** A considered budget rule, applied the same way on Dashboard and Budget.
- **Pesos are never converted silently.**
- **Runway answers its question first:** "19 months", then the reasoning. It is the model for the other tabs.
- **Technical basics:** aligned numerals, a real dark mode, sticky first columns, visible keyboard focus, phone safe areas.
- **The Inbox** with folding sections and one-line summaries keeps a complex job calm.

## 3. Findings

### High priority

#### F1. The Dashboard answers the wrong question first
**What.** Month, Year and Wealth all open with the same Net Worth and Breakdown blocks. On the phone, the first figure about the month appears at 583 px of 844, and the bottom bar covers everything after 787 px.

**Why it matters.** You choose "Month" to ask "how is this month going?" The answer sits below figures that barely move from day to day, and they repeat in each view.

**Impact.** Every visit starts with a scroll. The daily question gets the least prominent place.
![The first phone screen today. The month starts two thirds of the way down.](playground/current/evidence-first-screen.webp)

**Worth exploring.** Lead with the month. Keep net worth present but compact, with its breakdown beside or below it.

#### F2. Colour has too many jobs, so warnings lose their force
**What.**
- *Red* marks an overspent budget, and also every ordinary expense in Activity, the normal "Spent" tile, and mortgage interest.
- *Amber* starts at a fixed 80%, whatever the day. Fixed costs at 94% look like a warning, though the phone bill is meant to use its budget. In the same table, a category at 98.5% is green and its group at 94% is amber.
- *Purple* means transfers, home equity, fixed costs and the net worth line. *Blue* means cash, buttons, links and the header.

**Why it matters.** Colour only alerts you if it is rare. When 28 ordinary rows are red, the one real problem looks like the rest.

**Impact.** You must read each number to learn whether a colour matters, which is the work colour should save.

**Worth exploring.** Neutral ink for normal spending, one alert colour for "over", one colour for "tap here". Keep group colours only for groups.

#### F3. Balances are cut off on the phone
**What.** In Balances, tables with five-digit amounts are 32 px wider than their card. "Now", the column that matters most, is the one cut: `31,240.55 €` runs off the edge. The Dashboard's "% Tot" column is cut in the same way.

**Why it matters.** A clipped number in a finance app is a trust problem, not a cosmetic one.

**Impact.** You scroll sideways inside a card to read a current balance.
![Balances on the phone: the current figures run off the right edge.](playground/current/evidence-clipped.webp)

**Worth exploring.** Put "Now" directly beside the name and let the history scroll, or show history as a second line.

#### F4. Three of eight sections are out of sight
**What.** The bottom bar holds eight items (nine with Runway) and shows five. Mortgage, Inbox and Settings need a sideways swipe on a bar that only hints at it with a fade. Icons are emoji, which are drawn differently on each device, cannot take the active colour, and compete with the content.

**Why it matters.** Out of sight is out of mind, and the Inbox is where work waits. Emoji are the strongest single "home-made" signal in the app.

**Impact.** Two gestures instead of one, and a scroll position to remember.

**Worth exploring.** Drawn icons in the style already used on Add, and all sections visible or one clear "More".

#### F5. The desktop is a stretched phone
**What.** At 1440 px the app is a 720 px column with a bottom tab bar. Half the screen is empty while the Dashboard is still 2,100 px tall. The Year tables scroll sideways inside a column with 360 px of blank space on each side.

**Why it matters.** The project's own rule is phone first for input, desktop first for review. Review is where comparing side by side helps.

**Impact.** Summary, categories and chart never appear together, so you compare from memory.

**Worth exploring.** Side navigation and two or three columns from about 1000 px. The phone layout stays.

### Medium priority

#### F6. Everything has the same visual weight
**What.** The Month view has 12 bordered boxes with the same radius and border. About 62% of its text is 12 px or smaller. Card titles are 11 px grey capitals, smaller than the text they introduce. "Spent" (1,071 €) is 13 px, the same size as a table cell.

**Why it matters.** Size and space tell the eye where to start. Here they say "everything is equal".

**Impact.** Slower scanning, and a flat, generic look.

**Worth exploring.** Fewer boxes, three or four clearly different text sizes, titles in normal case at reading size.

#### F7. The budget has no sense of time
**What.** "Vs budget 82.7%" appears without saying that the month is 60% gone (day 18 of 30).

**Why it matters.** 83% is worrying on day 18 and excellent on day 29. The figure alone cannot tell you which.

**Impact.** You do the comparison in your head on each visit.

**Worth exploring.** Show the day of the month beside the figure, mark "today" on the bar, and lead with euros left (already shown on the Budget tab).

#### F8. The daily chart needs two scales
**What.** Bars read against the left axis and lines against the right, with nothing to say which is which. The budget is a flat line, so the gap to it means little until month-end. The chart comes last on the page.

**Why it matters.** With two scales, the point where line and bars cross looks meaningful but is an accident of the scales.

**Impact.** The one chart that shows how the month unfolded is easy to misread and rarely reached.

**Worth exploring.** One scale for running total against budget, daily amounts in their own strip below, higher on the page.

#### F9. The category table reads like a spreadsheet
**What.** 24 rows by 5 columns, with percentages to one decimal (`254.3%`) and no graphic. Finding the two categories over their guide means reading a whole column.

**Why it matters.** Percentages of small budgets mislead: 254% sounds dramatic, "62 € over" is the actual size of it.

**Impact.** The most useful detail on the screen is the slowest to read.

**Worth exploring.** A small bar per row, whole percentages, exceptions emphasised. Keep the grouping and the order.

#### F10. "Spent" means two things
**What.** In the same month, Add says 2,511.22 € "spent" (with mortgage) and the Dashboard, Activity and Budget say 1,071 € (without). Each is correct. The Dashboard explains its figure, Add does not.

**Why it matters.** Two numbers under one word invite doubt about both.

**Worth exploring.** A label only: "spent, mortgage included". No calculation changes.

#### F11. Small text and colours are below the readable contrast level
**What.** The usual minimum for small text is 4.5 to 1. Measured in light mode: teal 2.4, amber 3.2, green 3.8, grey on the page background 4.3. All are used on text of 11 to 13 px.

**Why it matters.** This app is used outdoors, with one hand, for a few seconds.

**Worth exploring.** Darker status colours for text, lighter ones for fills only.

### Low priority

| # | Finding | Why it matters | Worth exploring |
|---|---|---|---|
| F12 | **Mixed formats.** `€1.2k` on charts but `1,200 €` in text. `2026-11-15` above `15 November`. `Nov-26`, `November 2026`, and `Jan 26` in Runway against `Ene` elsewhere. | Each switch costs a moment and looks careless. | One style for dates and one for money on screen. Month keys in the data stay as they are. |
| F13 | **Same control, different shapes.** Month arrows are 36 px circles on Dashboard and 44 px rounded squares on Add. Two different switch styles. | Small inconsistencies add up to "unfinished". | One month switcher and one segmented control. |
| F14 | **Small touch targets.** View switches 34 px high, Edit 39 × 36, the hide-balances button 25 × 28. | The usual minimum is 44 px. | Enlarge the touch area, not the drawing. |
| F15 | **Empty tiles.** Interest and Market take a full row to show "—" in most months. | Space above the fold for no information. | One quiet line when empty. |
| F16 | **The hide-balances button is nearly invisible** in light mode: a dark emoji at 60% on dark blue. | A privacy control should be findable. | A drawn icon in white. |
| F17 | **Budget repeats a seven-line explanation** on every visit. | You wrote the rule and know it. | Behind a small "How this works". |

## 4. What is not a problem

- **The amount of information.** You review your own finances in depth. The issue is order and emphasis, not quantity.
- **Spanish category names in an English interface.** Consistent and deliberate.
- **The Add grid.** A redesign may restyle it but should not rearrange it.
- **Folding rows** for Top 10 and Otros. The right amount of detail, on request.
- **Dark mode.** Properly built. Any new direction must include one.

## 5. Recommendations

Independent of which look you prefer:

1. **Month first** on the Dashboard, net worth compact (F1, F15).
2. **One meaning per colour**: neutral, alert, action (F2, F11).
3. **Never clip a current balance** (F3).
4. **Drawn navigation icons, everything reachable** (F4, F16).
5. **A real desktop layout** for reading (F5).
6. **Budget with a day marker, euros before percentages** (F7, F9).
7. **One-scale spending chart**, higher up (F8).
8. **Fewer boxes, bigger differences in size** (F6).
9. **One format** for dates, money, arrows and switches (F12, F13, F14).

F3, F10, F12, F14, F16 and F17 are small enough to fix in the current design, even if you choose no new direction.

## 6. What the concepts will be tested against

Each concept uses the same two screens with the same figures: **Dashboard (Month)**, on phone and desktop, because it shows most of the problems above, and **Add**, because it is the screen you use most and the one with the most to lose. F3 (Balances) and F17 (Budget) live on other tabs, so the concepts can only hint at them.
