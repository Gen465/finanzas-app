# Batch 11: run the whole test suite on GitHub on every push

Source: `docs/review-2026-12.md` §7 "No CI at all" (batch 11 of §9). Planning session, 2026-12-07.
**Build:** one session, Haiku / low, branch `claude/ci` from `master` (`761de66` or later).
Only `.github/` is new. Change a test file only if it does not exit non-zero on failure (A4). Do not edit `index.html`,
`PLAN.md` or `master`. Never touch the live Supabase. No secrets: the tests use synthetic data and stubs only.

## A. Workflow `.github/workflows/tests.yml`

1. **Triggers:** `push` (all branches), `pull_request`, `workflow_dispatch`.
   - `permissions: contents: read`.
   - `concurrency: { group: tests-${{ github.ref }}, cancel-in-progress: true }`.
2. **Jobs** (all on `ubuntu-latest` except `desktop`; each with `timeout-minutes`):

   | Job | Steps |
   |---|---|
   | `unit` (10 min) | checkout; setup-node (Node 20); `for f in tests/*.test.js; do node "$f" \|\| fail=1; done; exit ${fail:-0}` |
   | `ui-smoke` (30 min) | checkout; setup-node; `npm i --no-save playwright@1.63.0`; `npx playwright install --with-deps chromium`; `OUT=$RUNNER_TEMP/ui node tests/ui-smoke.js`. On failure only: upload `$RUNNER_TEMP/ui` as an artifact, `retention-days: 7` (synthetic screenshots only). |
   | `db` (10 min) | checkout; `tests/db/run.sh`. The runner image ships PostgreSQL binaries under `/usr/lib/postgresql/*/bin`; the script finds them. If not, `sudo apt-get install -y postgresql` first. |
   | `desktop` (15 min, `windows-latest`, `shell: powershell`, i.e. Windows PowerShell 5.1) | `desktop/tests/p4-lib.tests.ps1` and `desktop/tests/p4-e2e.tests.ps1`. If the e2e test needs something a runner can't have, leave it out and say why in the summary. Don't weaken it. |

3. **Pinning:** pin every action by full commit SHA, with the version in a comment, e.g.
   `actions/checkout@<sha> # v4`. Look the SHAs up with `gh api repos/actions/checkout/git/ref/tags/v4…`. Don't add
   third-party actions beyond `actions/checkout`, `actions/setup-node` and `actions/upload-artifact`.
4. **Exit codes:** check that each test file exits non-zero when a check fails. Prove it by temporarily breaking one
   assertion locally; never commit that.
   - If a file only prints "FAILED" and exits 0, make it exit non-zero (`process.exitCode = 1`) without changing what
     it tests.
   - List any such file in the summary.
5. **Never:** deploy steps, `secrets.*`, network access to the live Supabase, uploading anything but the ui-smoke
   screenshots on failure.

## B. Prove it works

- Run every job's commands locally first, where possible (unit, ui-smoke, db).
- Push `claude/ci`, then read the run with
  `gh api "repos/gen465/finanzas-app/actions/runs?branch=claude/ci&per_page=5"` and its jobs
  (`…/actions/runs/{id}/jobs`). The first run must be green on every job.
- If a job fails only on the runner (e.g. missing fonts, Postgres path, PowerShell), fix the workflow, not the app.
  Explain the fix in the summary.

## C. Deliverable

- Branch `claude/ci`, pushed. No PR, no `master`, no `PLAN.md`.
- A summary with:
  - the workflow's jobs;
  - the run id and URL of the green run;
  - per-job durations;
  - any test file changed for exit codes;
  - anything left out (e.g. e2e on Windows) and why.
