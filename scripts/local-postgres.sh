#!/usr/bin/env bash
# Start a throwaway local PostgreSQL 16 (with PostGIS and pgTAP installed) on
# port 54322 for `npm run test:db`. Development machines only.
set -euo pipefail
DATA=/var/tmp/qrpg/data
if [ ! -d "$DATA" ]; then
  mkdir -p /var/tmp/qrpg && chown postgres /var/tmp/qrpg
  su postgres -c "/usr/lib/postgresql/16/bin/initdb -D $DATA -A trust -U postgres" >/dev/null
fi
if pg_isready -h localhost -p 54322 >/dev/null 2>&1; then exit 0; fi
# A sandbox restart can leave a dead server's lock file and shared memory behind.
pkill -9 -u postgres -f "$DATA" 2>/dev/null || true
for id in $(ipcs -m 2>/dev/null | awk '$3=="postgres"{print $2}'); do ipcrm -m "$id" 2>/dev/null || true; done
rm -f "$DATA/postmaster.pid"
su postgres -c "/usr/lib/postgresql/16/bin/pg_ctl -D $DATA -o \"-p 54322 -k /var/tmp/qrpg -c listen_addresses=localhost\" -l /var/tmp/qrpg/log start" >/dev/null
for _ in $(seq 1 20); do pg_isready -h localhost -p 54322 >/dev/null 2>&1 && exit 0; sleep 0.5; done
echo "postgres did not start" >&2; exit 1
