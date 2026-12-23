#!/usr/bin/env bash
# Checks the access rules in supabase/tests/*.sql (the training pool, saved decks, the hand-check) against the local Supabase database, with
# every migration applied. Needs Docker and the Supabase CLI. Only the database container is needed:
#   supabase db start          # the first time, or after `supabase stop`
#   scripts/check-pool-rls.sh
# It runs in a transaction that is rolled back, so the local database is left as it was. Exits non-zero on the first
# failed check, printing "FAILED: <what>".
set -euo pipefail
cd "$(dirname "$0")/.."

# The CLI names the container from project_id in supabase/config.toml (not the folder, which differs in a clone or worktree).
project_id=$(sed -n 's/^project_id *= *"\(.*\)".*/\1/p' supabase/config.toml | head -n 1)
container="supabase_db_${project_id}"
if ! docker ps --format '{{.Names}}' | grep -qx "$container"; then
  echo "The local database isn't running. Start it with: supabase db start" >&2
  exit 1
fi
for f in supabase/tests/*.sql; do
  docker exec -i "$container" psql -U postgres -v ON_ERROR_STOP=1 -q -X < "$f"
done
