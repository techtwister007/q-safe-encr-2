#!/usr/bin/env bash
# REAL restore (disaster recovery). Replaces the database named by PGDATABASE with a backup.
#   scripts/restore.sh deploy/backups/vectorscale-YYYYmmdd-HHMMSS.dump [media-YYYYmmdd-HHMMSS.tar.gz]
# Stop the app first (docker compose stop app). The app re-applies grants for vs_app on start.
set -euo pipefail
FILE="${1:?usage: restore.sh <db.dump> [media.tar.gz]}"
DB="${PGDATABASE:-vectorscale}"
read -r -p "This REPLACES database '$DB' on ${PGHOST:-localhost} with $FILE. Type the database name to continue: " ok
[ "$ok" = "$DB" ] || { echo "aborted"; exit 1; }
psql -d postgres -v ON_ERROR_STOP=1 -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$DB' AND pid <> pg_backend_pid()" > /dev/null
psql -d postgres -v ON_ERROR_STOP=1 -c "DROP DATABASE IF EXISTS $DB" -c "CREATE DATABASE $DB"
pg_restore --no-owner --exit-on-error --dbname="$DB" "$FILE"
if [ -n "${2:-}" ]; then
  : "${MEDIA_DIR:?set MEDIA_DIR to restore media}"
  mkdir -p "$MEDIA_DIR" && tar -xzf "$2" -C "$MEDIA_DIR"
  echo "media restored to $MEDIA_DIR"
fi
echo "restored $FILE into $DB. Start the app: docker compose start app"
