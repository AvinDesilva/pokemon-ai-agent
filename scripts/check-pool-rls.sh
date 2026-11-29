#!/usr/bin/env bash
# Checks the training pool's access rules (supabase/tests/pool_rls.sql) against the local Supabase database, with
# every migration applied. Needs Docker and the Supabase CLI. Only the database container is needed:
#   supabase db start          # the first time, or after `supabase stop`
#   scripts/check-pool-rls.sh
# It runs in a transaction that is rolled back, so the local database is left as it was. Exits non-zero on the first
# failed check, printing "FAILED: <what>".
set -euo pipefail
cd "$(dirname "$0")/.."

container="supabase_db_$(basename "$PWD")"
if ! docker ps --format '{{.Names}}' | grep -qx "$container"; then
  echo "The local database isn't running. Start it with: supabase db start" >&2
  exit 1
fi
docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 -q -X < supabase/tests/pool_rls.sql
