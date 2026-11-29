#!/usr/bin/env bash
# Pushes supabase/config.toml to the hosted project, but only when every secret it reads from the environment is set.
# Without one, `supabase config push` would overwrite the live value: Google sign-in or the SES sign-in emails would
# break for everyone. See docs/hosting-aws.md, steps 4 and 7.
#
# Usage (from anywhere in the repo):
#   export SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET='GOCSPX-...'
#   export SUPABASE_AUTH_EMAIL_SMTP_USER='AKIA...'
#   export SUPABASE_AUTH_EMAIL_SMTP_PASS='...'
#   scripts/supabase-config-push.sh
#
# Extra arguments go to `supabase config push`. It still shows the diff and asks before changing anything: read it.
set -euo pipefail

required=(
  SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET  # Google Cloud → the OAuth client's page
  SUPABASE_AUTH_EMAIL_SMTP_USER         # SES SMTP credentials .csv: "SMTP user name"
  SUPABASE_AUTH_EMAIL_SMTP_PASS         # SES SMTP credentials .csv: "SMTP password"
)

missing=()
for name in "${required[@]}"; do
  if [[ -z "${!name:-}" ]]; then missing+=("$name"); fi
done

if (( ${#missing[@]} )); then
  echo "Not pushing: these aren't set in this shell, so the push would overwrite the live values:" >&2
  printf '  %s\n' "${missing[@]}" >&2
  echo "Export them first (see the top of $0)." >&2
  exit 1
fi

cd "$(dirname "$0")/.."
exec supabase config push "$@"
