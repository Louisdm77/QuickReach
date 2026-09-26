#!/usr/bin/env bash
# Build a fresh local test database from the migrations and run the pgTAP suite.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TEST_DATABASE_URL="${TEST_DATABASE_URL:-postgresql://postgres@localhost:54322/quickreach_test}"
export TEST_DATABASE_URL

bash "$ROOT/scripts/db-reset.sh" >/dev/null
PSQL=(psql -v ON_ERROR_STOP=1 -q -X -t -A "$TEST_DATABASE_URL")
"${PSQL[@]}" -c "create extension if not exists pgtap" >/dev/null
"${PSQL[@]}" -f "$ROOT/supabase/tests/fixtures.sql" >/dev/null

failed=0
for test_file in "$ROOT"/supabase/tests/[0-9][0-9]_*.test.sql; do
  output="$("${PSQL[@]}" -f "$test_file" 2>&1)" || { echo "$output"; failed=1; continue; }
  echo "$output" | grep -E '^(ok|not ok|#)' | sed "s|^|$(basename "$test_file"): |"
  if echo "$output" | grep -qE '^not ok|Looks like you failed|Looks like you planned'; then
    failed=1
  fi
done

if [ "$failed" -ne 0 ]; then
  echo "database tests FAILED" >&2
  exit 1
fi
echo "database tests passed"
