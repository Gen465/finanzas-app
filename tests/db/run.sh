#!/usr/bin/env bash
# Local-only check of the migrations on a throwaway Postgres (synthetic data, never the real project).
# Usage: tests/db/run.sh   (needs PostgreSQL 15+ binaries; run as root it uses the 'postgres' user)
set -euo pipefail
BIN=${PGBIN:-$(ls -d /usr/lib/postgresql/*/bin 2>/dev/null | sort -V | tail -1)}
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
TMP=$(mktemp -d); chmod 755 "$TMP"
RUN=""; [ "$(id -u)" = 0 ] && { chown postgres "$TMP"; RUN="su postgres -c"; }
sh_() { if [ -n "$RUN" ]; then $RUN "$1"; else sh -c "$1"; fi; }
sh_ "$BIN/initdb -D $TMP/data -A trust >/dev/null && $BIN/pg_ctl -D $TMP/data -o '-p 54339 -k $TMP' -l $TMP/log -w start >/dev/null"
trap 'sh_ "$BIN/pg_ctl -D $TMP/data -m fast stop >/dev/null"; rm -rf "$TMP"' EXIT
P="psql -h $TMP -p 54339 -U postgres -v ON_ERROR_STOP=1 -q"
$P -f "$ROOT/tests/db/stub.sql"
$P -f "$ROOT/supabase/migrations/20261130120000_p0_owner_rls.sql"
$P -f "$ROOT/supabase/migrations/20261130120100_p0_inbox_bucket.sql"
$P -f "$ROOT/supabase/migrations/20261130130000_p1_accounts_transactions.sql" 2>/dev/null
$P -c "update public.accounts set type = 'debit'"
$P -f "$ROOT/supabase/migrations/20261130140000_p1_account_type_required.sql"
$P -1 -f "$ROOT/supabase/migrations/20261201120000_p2_inbox_recon.sql" 2>/dev/null
$P -1 -f "$ROOT/supabase/migrations/20261201130000_p3_mortgage_split_kind.sql"
$P -1 -f "$ROOT/supabase/migrations/20261205120000_account_history.sql"
$P -1 -f "$ROOT/supabase/migrations/20261205130000_account_in_net_worth.sql"
$P -1 -f "$ROOT/supabase/migrations/20261205140000_budget_period.sql"
$P -1 -f "$ROOT/supabase/migrations/20261207120000_p4_desktop_inbox.sql"
$P -1 -f "$ROOT/supabase/migrations/20261207150000_p4_robot_guard.sql"
$P -1 -f "$ROOT/supabase/migrations/20261214120000_finax.sql"
$P -1 -f "$ROOT/supabase/migrations/20261229120000_keepalive_ping.sql"
$P -1 -f "$ROOT/supabase/migrations/20261231120000_round3_owner_edited_at.sql"
$P -f "$ROOT/tests/db/p2-recon-apply.sql" 2>&1 | sed -n 's/.*NOTICE:  //p;/ERROR/p'
$P -f "$ROOT/tests/db/p2-inbox-lines.sql" 2>&1 | sed -n 's/.*NOTICE:  //p;/ERROR/p'
$P -f "$ROOT/tests/db/p3-mortgage-split.sql" 2>&1 | sed -n 's/.*NOTICE:  //p;/ERROR/p'
$P -f "$ROOT/tests/db/p4-robot.sql" 2>&1 | sed -n 's/.*NOTICE:  //p;/ERROR/p'
$P -f "$ROOT/tests/db/account-history.sql" 2>&1 | sed -n 's/.*NOTICE:  //p;/ERROR/p;/account_history/p;/in_net_worth/p;/budget_targets/p'
$P -f "$ROOT/tests/db/finax.sql" 2>&1 | sed -n 's/.*NOTICE:  //p;/ERROR/p'
$P -f "$ROOT/tests/db/keepalive.sql" 2>&1 | sed -n 's/.*NOTICE:  //p;/ERROR/p'
$P -f "$ROOT/tests/db/round3.sql" 2>&1 | sed -n 's/.*NOTICE:  //p;/ERROR/p'
echo "migrations P0 → P4 applied locally; all checks above passed"
