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
- Month keys are `Ene-26` style (`MONTHS_ES`); dates ISO.
- Money: EUR accounts plus one pesos account kept in its own currency — never convert silently.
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

- One phase or sub-task per session. Opus/high for security, schema and matcher
  design; Sonnet/medium for UI and well-specified builds.
- Work on a branch; don't push to `master` without the owner's OK.
