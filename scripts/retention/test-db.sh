#!/bin/bash
# Disposable Unix-socket only cluster. Never use a linked project's database.
set -euo pipefail
cd "$(dirname "$0")/../.."
if [[ ${1:-} == --docker ]]; then
  # Pass only the SQL fixture and migrations, never project secrets or a db volume.
  tar -cf - scripts/retention/monitor.sql supabase/tests/error_retention.sql supabase/migrations/{20261104120000_preserve_item_history_on_borrower_purge,20270102010000_error_retention,20270102030500_retention_export_attestation,20270102031000_retention_monitor_health}.sql scripts/retention/test-db.sh |
    docker run --rm --pull=never --network none -i --user postgres --entrypoint bash \
      public.ecr.aws/supabase/postgres:17.11.0.004 -ec 'cd "$(mktemp -d)"; tar -xf -; bash scripts/retention/test-db.sh'
  exit
fi
unset PGHOST PGHOSTADDR PGSERVICE PGDATABASE PGPORT PGUSER PGOPTIONS PGSSLMODE
base=$(mktemp -d /private/tmp/itx-retention.XXXXXX 2>/dev/null || mktemp -d /tmp/itx-retention.XXXXXX)
trap 'pg_ctl -D "$base/db" -m immediate stop >/dev/null 2>&1 || true; rm -rf -- "$base"' EXIT
initdb -D "$base/db" -U postgres -A trust --no-locale -E UTF8 >/dev/null
pg_ctl -D "$base/db" -o "-k $base -c listen_addresses='' -c fsync=off" -l "$base/server.log" start >/dev/null
export PGHOST="$base" PGUSER=postgres PGDATABASE=postgres
cd supabase/tests
sed '/^-- include monitor.sql$/r ../../scripts/retention/monitor.sql' error_retention.sql |
  psql -Xq -v ON_ERROR_STOP=1
