# Batch 6: the app opens offline; the outbox never loses an entry; "today" is local

Source: `docs/review-2026-12.md` §2 B3, B5, and §4 "no service worker" (batch 6 of §9). Planning session, 2026-12-07.
**Build:** one session, Sonnet / medium, branch `claude/offline-outbox` from `master` (`761de66` or later).
**No schema change, no layout change.** Do not edit `PLAN.md`, do not push to `master`, never touch the live Supabase,
synthetic data only. Runs in parallel with batch 4 (Balance check) and batch 11 (CI). Stay in the PWA shell, the outbox,
the Add screen's start-up and the date lines listed in C.

## Why

- **Offline open:** the app works offline only while it is already open. Opened with no signal (metro, plane), the phone
  shows the browser's offline page, so the outbox, built for exactly this, can't be reached.
- **Outbox race:** `outboxSend` reads the list, awaits the network for each entry, then writes back `r.left`. An entry
  queued (`queueSheet`) or removed (`outboxRemove`) while the send runs is overwritten.
- **UTC dates:** a few places take "today" from `new Date().toISOString()`, which is UTC. Between 00:00 and 01:00 in winter
  (02:00 in summer) that gives yesterday's date.

## A. Service worker (new file `sw.js` at the repo root)

**Registration:** at the end of start-up, `if ('serviceWorker' in navigator && location.protocol === 'https:')
navigator.serviceWorker.register('sw.js')`. Use a relative path: GitHub Pages serves the app under `/finanzas-app/`.
Registration errors are ignored, with a single `console.warn`.

**What it handles: GET only, on an allowlist. Everything else is not intercepted** (no `respondWith`, so the browser
does what it does today).

| Request | Strategy |
|---|---|
| Navigation, and same-origin `./`, `index.html` | **Network first**, 4 s timeout, then the cached copy. A successful network answer (status 200) replaces the cached copy. |
| Same-origin `manifest.json`, `icon-192.png`, `icon-512.png`, `apple-touch-icon.png` | Cache first, refreshed in the background. |
| The pinned jsDelivr URLs in `index.html` (supabase-js, Chart.js, SheetJS, MSAL): the exact URLs, listed in `sw.js` | Cache first. They are versioned and the page's `integrity` still checks the bytes. Only cache `response.ok` with `type` `cors` or `basic`, never opaque. |
| Supabase (`/rest/`, `/auth/`, `/storage/`, realtime), Microsoft Graph / login / OneDrive hosts, anything else | **Never touched, never cached.** Financial data must not land in Cache Storage. |

- **Install:** pre-cache the shell (`./`, `index.html`, manifest, icons) and the always-loaded CDN scripts (supabase-js,
  Chart.js). SheetJS and MSAL are cached when first used.
- **Activate:** delete caches whose name is not the current `CACHE` (e.g. `fin-shell-v1`). Then `clients.claim()`.
  `skipWaiting()` on install is fine, because the page itself is network first.
- **Routing:** keep the decision in one pure function, `swRoute(url, method, mode)` →
  `'page' | 'shell' | 'cdn' | 'pass'`, so it can be unit-tested in Node.
- **Comment at the top of `sw.js`:**
  - Bump `CACHE` whenever the CDN list changes.
  - How to retire the worker: ship an `sw.js` that unregisters itself and deletes its caches.
- **CSP:** `worker-src 'self' blob:` already allows it. Don't change the CSP unless a test proves it necessary.

## B. Opening offline is useful (Add screen)

When the database can't be reached at start-up, the owner must still be able to add an entry and keep it on the phone.

1. **Last-known lists:** after each successful `loadAccounts()` / `loadCategoryMeta()`, save to `localStorage` key
   `fin.offlineMeta`:
   - the accounts with only `id, name, short_name, type, currency, archived, in_net_worth, sort`. **No `balance`, no
     amounts.**
   - the category rows (`category, sub_category`);
   - the category-use order the Add grid uses.
2. **Start-up offline:** when those loads fail, fall back to `fin.offlineMeta` if present.
   - The Add grid renders without month totals, with one line: "Offline · totals will show when you're back online."
   - If `txGetAllCcy` for the month fails, render the grid anyway; don't leave the spinner.
3. **Saving offline:** saving an entry keeps using the existing failed-save message, with its "keep on this phone" button.
   Do not queue silently: the outbox stays opt-in.
4. **Messages:**
   - When `navigator.onLine === false`, the start-up toast says **"No internet connection"** instead of "Cannot connect to
     database".
   - The failed-save message says "No internet connection. Nothing was saved." instead of the database-asleep wording.
     Keep every other wording.
5. **Back online:** `window.addEventListener('online', …)` calls `outboxSend(false)`, and reloads the current tab's data
   if start-up had failed.
6. Guard `sb.auth.passkey.list()` at the end of `startApp` with `try/catch`, so it can't throw offline.
7. **Sign-in offline:** a stored session must still open the app. The test stub can't prove what real supabase-js does
   with an expired token offline, so this is the owner's phone check in E.

## C. Outbox race (B3) and local dates (B5)

1. **Pure merge, inside `<outbox-pure>`:** add `outboxMerge(before, left, current)`, which returns the list to store
   after a send.
   - `before` is the list as read when the send started, `left` what `outboxFlush` kept, `current` the list stored now.
   - Keep each entry of `left` only if its `body.id` is still in `current`: one removed during the send stays removed.
   - Add every entry of `current` whose `body.id` was not in `before` (queued during the send), in its order.
   - The result has no duplicate `body.id`.
   - `outboxSend` re-reads the stored list after the flush and stores `outboxMerge(list, r.left, outboxGet())`.
2. **Local dates:** replace every "today" taken from `new Date().toISOString()` with `isoLocal(new Date())`. The review
   found these sites on `master`:
   - account balance `last_updated` ×4 (value update, 1Money import ×2, mortgage debt move);
   - the budget / plan `today` values (3 sites in one block);
   - the mortgage event date default in `prompt()`.

   Sweep the file for any other `toISOString()` used as a local day.
   - Don't change dates built with `Date.UTC(…)` and then formatted: those are date arithmetic, already correct.
   - Don't change `created_at` / `queued` timestamps, which are real instants.

## D. Tests (all synthetic)

1. **`tests/outbox.test.js`:** cases for `outboxMerge`:
   - an entry queued mid-send survives;
   - an entry removed mid-send stays removed;
   - a rejected entry is kept;
   - nothing is duplicated;
   - the order is kept.
2. **New `tests/sw.test.js`:**
   - Evaluate `sw.js` in Node with a stubbed `self` / `caches`.
   - `swRoute` gives the right answer for each row of the table in A, including a Supabase REST URL, an auth URL, a POST,
     and a Graph URL (all `'pass'`).
   - Every `https://cdn.jsdelivr.net/…` URL found in `index.html` is in `sw.js`'s CDN list, so a library bump can't be
     forgotten.
3. **`tests/ui-smoke.js`:**
   - **Existing steps** must not be changed by the worker: create their contexts with `serviceWorkers: 'block'`.
   - **New step `offlineShell`**, in a context that allows service workers, with `context.route` so the worker's own
     fetches are served too:
     1. Start the app online. Wait until `navigator.serviceWorker.controller` is set.
     2. Make the origin, jsDelivr and the REST routes fail (abort), then reload.
     3. The app shell renders. The Add grid shows the categories from `fin.offlineMeta` and the offline line. The start-up
        toast says "No internet connection".
     4. Add an entry: the failed-save message appears. Keep it on the phone: the outbox card shows 1 waiting.
     5. Restore the routes and dispatch `online`. Exactly one POST of that entry, and the outbox is empty.
     6. Cache Storage holds no URL containing `/rest/`, `/auth/` or `/storage/`.
     7. `fin.offlineMeta` contains no `balance` key and no amount.
   - **Outbox race (UI):** start a send whose POST is held back (a deferred route), queue a second entry meanwhile, then
     release. The second entry is still in the outbox, and is sent on the next `outboxSend`.
   - **Local date:** with the clock fixed at `2026-03-01T00:30:00+01:00` (UTC still 28 Feb), a value update stores
     `last_updated` `2026-03-01`.
   - The new checks must fail on `master` where they test a fix (race, date, offline open). Run them once there and say so.
4. **Whole suite green:**
   - `for f in tests/*.test.js; do node $f; done`
   - `OUT=<dir> node tests/ui-smoke.js` (every step)
   - `tests/db/run.sh`

## E. Deliverable

- Branch `claude/offline-outbox`, pushed. No PR, no `master`, no `PLAN.md`.
- **A summary with:**
  - the `sw.js` routing table as built;
  - the cache contents after a session;
  - every date site changed;
  - test counts;
  - which new checks fail on `master`.
- **Phone-width screenshots** (390×844, synthetic), not committed:
  - the Add screen opened offline;
  - the outbox card with one waiting entry.
- **Owner phone check, written in the summary so the planner can pass it on:**
  1. Open the app once online.
  2. Turn on airplane mode and close the app fully.
  3. Open it: the Add screen appears. Add an entry, keep it on the phone.
  4. Turn airplane mode off: the entry is sent once.
