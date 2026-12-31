# Finanzas app — instructions for Claude

Personal finance PWA for one owner. Read `PLAN.md` first: it holds every decision,
the phases and the current status. Update its **Status** table before you finish.

## Privacy rules (non-negotiable)

- Never commit or print real financial data: statements, CSV/PDF exports,
  screenshots, account names, IBANs, balances. Test fixtures must be synthetic.
- Never print or log Supabase keys or tokens. Don't add new secrets to the repo.
- Real data goes into the app only after P0 (auth + RLS) is complete and verified.
- Files the owner shares for format reference are read for structure only and
  are not copied into the repo.

## Architecture

- `index.html`: the whole app (vanilla JS, Chart.js from jsDelivr, MSAL for the
  OneDrive pull). Tabs: dashboard, transactions, budget, balances, mortgage,
  runway, settings. Data access via `dbGet` / `dbPost` / `dbPatch` (Supabase REST).
- Supabase project (eu-west-1). It pauses after inactivity on the free tier:
  "Failed to fetch" on the dashboard usually means it is paused.
- Hosted on GitHub Pages from this **public** repo (decided in P0). Data is protected
  by login + owner-only RLS; the anon key is public by design.
- Account names/groups/roles: `app_settings.account_config` in the DB, never in code.
- Legacy Windows import (`import-1money.ps1` / `import.bat`) was removed in P0; use the in-app import.

## Conventions

- UI language: Spanish category names, English UI labels are fine (current app mixes both; keep consistent per screen).
- Numbers shown and typed (owner, 2026-12-31): comma for thousands, dot for cents (`1,234.56 €`). Bank files keep their own format.
- Month keys are `Ene-26` style (`MONTHS_ES`); dates ISO.
- Money: EUR accounts plus one pesos account kept in its own currency — never convert silently.
- **Data gets in through a chat** (owner, 2026-12-31): the owner drops files, Claude fills the app after the owner's OK. Follow `docs/fill-from-chat.md`.
  Claude decides categories; the app holds no category logic. The bank is always right on amount, date and account; the owner's category and note are never overwritten.
- Reconciliation and any automated change produce *proposals*; the owner reviews
  every one. Never auto-apply fixes.
- Phone-first input (one thumb), desktop-first for reconciliation and review.

## Skills in this repo

- `impeccable`: app UI / dashboards (Operate mode). Text-only install: its engine
  and hooks are intentionally absent; it falls back to reading project context.
- `apple-design`: motion, gestures, materials, typography.
- `hallmark`: new pages only; use on existing screens only when the owner names it.
- Do not install hooks, engines or extra packages for these skills without the owner's approval.

## Working style

Decided 2026-12-01: the app is a **rebuild**; the owner's data can be re-uploaded, so mistakes are cheap.

- **Model choice (owner, 2026-12-07):** planning and reviewing run on Opus at low or medium effort.
  Every session the planner starts (build, fix, research) uses the **cheapest model and lowest effort
  that can do that task**: Haiku/low for mechanical or well-specified edits, Sonnet/medium for UI and
  normal builds; Opus only when nothing cheaper can (security, schema, matcher design). If the review
  finds the task failed, retry one step up (higher effort, then a stronger model) and tell the owner why.
- **Build flow (owner, 2026-12-05):** the planning session (Opus) discusses each item with the owner one
  by one, in plain English, and writes its spec in `docs/` (no real amounts). When the owner says so, it
  starts a build session (cheapest model that can do it, see *Model choice*) that builds on its own `claude/<topic>` branch (never `master`,
  never `PLAN.md` / the plan doc). The planning session then reviews the diff against the spec, runs the
  whole suite, shows the owner phone-width screenshots (synthetic data; charts drawn with the real Chart.js,
  animation off), and merges to `master` only after the owner's OK. Small fixes found in review go back to
  the same build session (or one step up if it failed); a fix of a few lines is done directly by the reviewing session.
- Changes the reviewing session makes itself (tiny fixes, docs): push straight to `master` once the whole
  test suite passes, and tell the owner what was pushed. (The phone only gets `master`; don't ask the owner
  to test branches.)
- Write a short plan first, but stop for the owner's OK only on choices that are theirs:
  what a screen shows, layout, schema changes. Be bolder on the rest.
- Still need the owner's OK: any migration or change to the live Supabase, and anything
  that touches the privacy rules. Reconciliation stays proposals-only.
- Keep the privacy rules above: the repo is public, so real statements, IBANs and keys never go in it,
  however disposable the data is.
- Sessions in parallel: only if they touch different areas (e.g. a UI tab vs a parser). All work is in
  one `index.html`, so rebase / merge before pushing and re-run the tests; never run two sessions on
  the same screen or the same migration.
