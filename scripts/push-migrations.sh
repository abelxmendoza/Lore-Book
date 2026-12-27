#!/bin/bash
# Apply all migrations to a Supabase database supplied by the operator.
# Uses psql with ON_ERROR_STOP=off so it continues past dependency errors
# and applies as many tables as possible in one pass.
#
# SECURITY: no database host or password is stored in this repo. Supply the
# connection string at run time only, e.g.:
#   SUPABASE_DB_URL='postgres://postgres:<password>@db.<ref>.supabase.co:5432/postgres?sslmode=require' \
#     ./scripts/push-migrations.sh
# Get it from Supabase Dashboard -> Project -> Settings -> Database.
# Never commit a real connection string. If one was ever committed, rotate
# that project's database password (see docs/supabase-disk-io-and-rotation.md).

set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
cd "$ROOT_DIR"

if [ -z "${SUPABASE_DB_URL:-}" ]; then
  echo "SUPABASE_DB_URL is not set." >&2
  echo "Set it at run time from Supabase Dashboard -> Settings -> Database." >&2
  echo "Do not paste a real connection string into this file or commit it." >&2
  exit 1
fi

DB_URL="$SUPABASE_DB_URL"
MIGRATION_DIR="supabase/migrations"

echo "Applying migrations to the Supabase database in SUPABASE_DB_URL..."
echo ""

pass=1
for f in $(ls "$MIGRATION_DIR"/*.sql | sort); do
  name=$(basename "$f")
  printf "  [%d] %-70s" "$pass" "$name"
  result=$(psql "$DB_URL" \
    -v ON_ERROR_STOP=off \
    -q \
    -f "$f" 2>&1)
  if echo "$result" | grep -q "^ERROR"; then
    err=$(echo "$result" | grep "^ERROR" | head -1 | cut -c1-80)
    echo "⚠  $err"
  else
    echo "✓"
  fi
  pass=$((pass+1))
done

echo ""
echo "✅ Done. Check above for any ⚠ warnings."
echo "   Most 'already exists' notices are safe to ignore."
