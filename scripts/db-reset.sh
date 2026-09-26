#!/usr/bin/env bash
# Recreate a disposable local test database and apply every migration in order.
# LOCAL/CI ONLY: refuses to run against anything that is not a local test database.
#
# Usage: TEST_DATABASE_URL=postgresql://postgres@localhost:54322/quickreach_test npm run db:reset
set -euo pipefail

TEST_DATABASE_URL="${TEST_DATABASE_URL:-postgresql://postgres@localhost:54322/quickreach_test}"
DB_NAME="$(basename "${TEST_DATABASE_URL%%\?*}")"
ADMIN_URL="${TEST_DATABASE_URL%/*}/postgres"

case "$TEST_DATABASE_URL" in
  *localhost*|*127.0.0.1*|*%2Fvar%2Ftmp*|*host=/*) ;;
  *) echo "Refusing to reset a non-local database: $TEST_DATABASE_URL" >&2; exit 1 ;;
esac
case "$DB_NAME" in
  *_test) ;;
  *) echo "Refusing: database name must end in _test (got $DB_NAME)" >&2; exit 1 ;;
esac

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PSQL=(psql -v ON_ERROR_STOP=1 -q -X)

"${PSQL[@]}" "$ADMIN_URL" -c "drop database if exists \"$DB_NAME\" with (force)"
"${PSQL[@]}" "$ADMIN_URL" -c "create database \"$DB_NAME\""

"${PSQL[@]}" "$TEST_DATABASE_URL" -f "$ROOT/supabase/tests/00_supabase_shim.sql"
for migration in "$ROOT"/supabase/migrations/*.sql; do
  echo "applying $(basename "$migration")"
  "${PSQL[@]}" "$TEST_DATABASE_URL" -f "$migration"
done
echo "database $DB_NAME ready"
