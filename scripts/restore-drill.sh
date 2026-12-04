#!/usr/bin/env bash
# Restore drill: restores the newest backup into a scratch database, checks it, then drops it.
# Proves backups can actually be restored. Exit code 0 = drill passed.
set -euo pipefail
BACKUP_DIR="${BACKUP_DIR:-./deploy/backups}"
FILE="${1:-$(ls -1t "$BACKUP_DIR"/vectorscale-*.dump 2>/dev/null | head -1)}"
[ -n "$FILE" ] && [ -f "$FILE" ] || { echo "restore drill: no backup found in $BACKUP_DIR" >&2; exit 1; }
DRILL_DB="vectorscale_restore_drill"
SRC_DB="${PGDATABASE:-vectorscale}"
echo "restore drill: $FILE → $DRILL_DB"
psql -d postgres -v ON_ERROR_STOP=1 -q -c "DROP DATABASE IF EXISTS $DRILL_DB" -c "CREATE DATABASE $DRILL_DB"
trap 'psql -d postgres -q -c "DROP DATABASE IF EXISTS '"$DRILL_DB"'" > /dev/null 2>&1 || true' EXIT
pg_restore --no-owner --exit-on-error --dbname="$DRILL_DB" "$FILE"
check() { psql -d "$DRILL_DB" -tA -c "$1"; }
MIGRATIONS=$(check "SELECT count(*) FROM schema_migrations")
BUSINESSES=$(check "SELECT count(*) FROM businesses")
ORDERS=$(check "SELECT count(*) FROM orders")
CUSTOMERS=$(check "SELECT count(*) FROM customers")
RLS=$(check "SELECT count(*) FROM pg_tables WHERE schemaname='public' AND rowsecurity")
echo "restored: migrations=$MIGRATIONS businesses=$BUSINESSES customers=$CUSTOMERS orders=$ORDERS rls_tables=$RLS"
[ "$MIGRATIONS" -ge 1 ] || { echo "restore drill FAILED: no migrations table rows" >&2; exit 1; }
[ "$RLS" -ge 30 ] || { echo "restore drill FAILED: row-level security missing" >&2; exit 1; }
# compare with the live database (rows may have been added since the backup, never fewer businesses)
LIVE_BUSINESSES=$(psql -d "$SRC_DB" -tA -c "SELECT count(*) FROM businesses" 2>/dev/null || echo "$BUSINESSES")
[ "$BUSINESSES" -le "$LIVE_BUSINESSES" ] || { echo "restore drill FAILED: backup has more businesses than live?" >&2; exit 1; }
echo "restore drill PASSED"
