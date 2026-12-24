#!/usr/bin/env bash
# Runs the browser test in e2e/: the site, built against the local Supabase, with real accounts and the real access
# rules. Needs Docker, the Supabase CLI and Playwright's browser (npx playwright install chromium). Start the services it uses first:
#   supabase start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,mailpit,postgres-meta,storage-api,realtime
#   scripts/e2e.sh
# It adds its own accounts and turns, and removes them. It refuses any address but the local one. Extra arguments go to Playwright.
set -euo pipefail
cd "$(dirname "$0")/.."

# The local project's address and keys. The keys are the same defaults on every machine.
status=$(supabase status -o env 2>/dev/null) || { echo "The local Supabase isn't running. Start it as the top of this file says." >&2; exit 1; }
for name in API_URL ANON_KEY SERVICE_ROLE_KEY; do
  value=$(sed -n "s/^${name}=\"\(.*\)\"$/\1/p" <<< "$status")
  [ -n "$value" ] || { echo "supabase status gave no ${name}. Is the whole local Supabase running, not only its database?" >&2; exit 1; }
  export "${name}=${value}"
done
npx playwright test "$@"
