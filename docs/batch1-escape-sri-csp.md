# Batch 1: escape every HTML sink, pin third-party scripts, add a CSP

Source: `docs/review-2026-12.md` §1 S1 and S3 (batch 1 of §9). Planning session, 2026-12-07.
**Build:** one session, Sonnet / medium, on its own branch `claude/escape-sri-csp` from `master`.
**No change to behaviour, data, schema or layout.** Do not edit `PLAN.md` and do not push to `master`
(the planning session reviews and merges). Synthetic test data only. Never touch the live Supabase.

## A. Escape every data value that reaches HTML

**Rule:** any string that is not a literal written in the code is wrapped in `escHtml()` (`index.html`, the helper
near the sign-in code) before it goes into `innerHTML`, `insertAdjacentHTML` or a template string that ends up there.
This covers text and attribute values (`value="…"`, `data-*="…"`, `title="…"`, `aria-label="…"`).

The rule applies to:
- anything read from the database (notes, categories, sub-categories, account names / short names / institutions,
  budget categories, recurring rule fields, mortgage event notes, inbox file names, import log file names, learned
  rule categories, bank line text);
- anything from a file (CSV account names, file names);
- user input and error messages (`err.message`, `e.message`).

**Known unescaped sinks from the review.** Start here, then sweep the whole file:

| Place | What |
|---|---|
| Activity rows | `catLabel`, `subLabel` (category, sub-category, notes, account names of transfers) |
| Dashboard Top 10 | `r.category`, `desc` (notes / sub-category) |
| Dashboard Otros table | `desc` |
| Dashboard / Budget category tables | category names (`${cat}`, `${r.category}`, `${l.cat}`) |
| Mortgage events table | `ev.notes` |
| 1Money import preview | `filename`, account names `b.name`, `err.message` |
| Import log | `l.filename` |
| Settings → Learned rules | rule category / sub-category text |

**How to sweep:**
- `grep -n 'innerHTML\|insertAdjacentHTML' index.html` (68 sites).
- Follow every helper that returns HTML (`*Html`, `*HTML`, `mvFold`, `ibFold`, `rl(`, `tag(`, …) and check each `${…}` inside.
- Numbers from `fmt()` and fixed words are fine.
- **Don't double-escape.** If a helper already returns escaped HTML (e.g. `rqLineHtml`), leave it. If a helper
  returns plain text that is escaped at the call site (e.g. `rqFixText` → `escHtml(rqFixText(…))`), keep it that way.

**Out of scope:** `textContent`, `toast()`, `confirm()` / `prompt()` texts and Chart.js labels (drawn on canvas) are
already safe. Inline `onclick=` handlers stay for now.

## B. Third-party scripts

The `<head>` currently loads three scripts. Hashes below were computed from the npm tarballs (`npm pack`); jsDelivr's
`/npm/` paths serve npm files byte for byte. Check: the existing supabase-js and SheetJS hashes match their npm files.

1. **Chart.js.** Change the URL to `https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.js` (the npm file,
   already minified, 204,948 bytes). The current `chart.umd.min.js` does not exist on npm: jsDelivr generates it, so
   its bytes and hash are not guaranteed to stay the same.
   - Add `integrity="sha384-FcQlsUOd0TJjROrBxhJdUhXTUgNJQxTMcxZe6nHbaEfFL1zjQ+bq/uRoBQxb0KMo" crossorigin="anonymous" defer`.
   - With `defer`, `Chart` is not defined while the inline script first runs. The only start-up use is the guarded
     chart-defaults function (`if (!window.Chart || !Chart.defaults) return;`), which would now skip. Call it again
     on `DOMContentLoaded` (deferred scripts run before it), and make sure no chart can be created before `Chart` exists.
2. **MSAL.** Remove the `<script>` tag from `<head>`. Load it on demand inside `getMSAL()`, the same way `ibLoadXlsx`
   loads SheetJS (one shared promise, script element with `integrity` + `crossorigin`).
   - URL `https://cdn.jsdelivr.net/npm/@azure/msal-browser@2.38.3/lib/msal-browser.min.js` (in npm, 376,006 bytes).
   - SRI `sha384-OJTwghM0Gh3Zc+gmd6l0lz1pFw9KuHHq0mSEZgmQEKgMnuSWWDb3bU9KzuD7w2hU`.
   - MSAL is used only from Settings (`initOneDrive` → `getODToken` → `getMSAL`) and Inbox re-parse from OneDrive, so
     nothing changes for the owner. A load failure must show the existing OneDrive error text, not crash.
3. **supabase-js:** unchanged (it is used at the top level of the inline script, so it must stay blocking). **SheetJS:**
   unchanged.

## C. Content-Security-Policy (meta tag)

Put this as the first element of `<head>` after `<meta charset>`, before any script:

```html
<meta http-equiv="Content-Security-Policy" content="default-src 'self'; script-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' https://amkactcllziblbxocoik.supabase.co wss://amkactcllziblbxocoik.supabase.co https://graph.microsoft.com https://login.microsoftonline.com https://login.live.com https://*.1drv.com https://*.sharepoint.com https://*.livefilestore.com; frame-src https://login.microsoftonline.com https://login.live.com; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'self'">
```

- `'unsafe-inline'` for scripts is needed while the 78 inline handlers exist. The policy still blocks loading scripts
  from, or sending data to, any other host.
- The OneDrive hosts are there because Graph's `/content` download redirects to the file host, and CSP checks every hop.
- Do **not** add `frame-ancestors`: a meta CSP ignores it and logs a warning.
- No library needs `'unsafe-eval'` (checked: no `eval` / `new Function` in Chart.js, MSAL, supabase-js or SheetJS).
- If a real flow needs another host, add exactly that host and say why in the commit.

## D. Tests (all synthetic)

1. **`tests/ui-smoke.js` harness:**
   - The test copy strips SRI with `.replace(/sri: 'sha384-[^']*'/, …)`, which replaces only the first match. Make it
     global (`/g`), because the MSAL loader adds a second one.
   - Keep the CSP in the served copy, so the tests run under it.
   - Collect `securitypolicyviolation` events on every page (`addInitScript` that pushes to `window.__csp`) and fail on any.
2. **New ui-smoke step `xssSweep`.**
   - **Seed** the fake DB with payloads in every text field listed in A: notes, category, sub_category, account
     name / short_name / institution, budget category, recurring rule notes, mortgage event notes, inbox
     `original_name`, import log filename, learned rule category, bank line counterparty / description.
   - **Payloads:** `<img src=x onerror="window.__xss=(window.__xss||0)+1">` and the attribute-breaking
     `"><img src=x onerror="window.__xss=(window.__xss||0)+1">`, plus a `'` variant.
   - **Visit** every tab and open what renders data:
     - Dashboard Month (Top 10 and Otros open), Year and Wealth;
     - Activity; Budget Month and Year; Balances; Mortgage; Runway;
     - Inbox with Files, Review and Balance check open;
     - Settings → Accounts list and one account page; Recurring; Learned rules;
     - the entry sheet.
   - **Assert:** `window.__xss` stays undefined, no `img[src="x"]` exists in the DOM, and the payload text is visible
     as text somewhere (e.g. Activity shows `<img`).
   - Before the fix, this step must fail. Run it once on `master` and say so in the summary.
3. **Chart.js defer:** the existing chart steps (Dashboard, Wealth, Runway) keep passing, and the dark-mode chart
   colour still follows `--muted` after `defer`.
4. **MSAL lazy:** a check that `window.msal` is undefined after start-up and defined after opening Settings (the
   stub `tests/stubs/msal.js` answers).
5. **Whole suite:** `for f in tests/*.test.js; do node $f; done`, `OUT=<dir> node tests/ui-smoke.js`, `tests/db/run.sh`.
   All green.

## E. Deliverable

- Branch `claude/escape-sri-csp`, pushed. No PR, no `master`, no `PLAN.md`.
- A summary listing:
  - every sink changed (file:line);
  - the test counts;
  - `xssSweep` result on `master` (fails) vs the branch (passes);
  - any host added to the CSP beyond the list above.
- Phone-width screenshots (390×844, synthetic) of Activity and Dashboard Month showing the payload as plain text, and
  of Settings with OneDrive loading MSAL. Save them under the session's output folder; do not commit them.
