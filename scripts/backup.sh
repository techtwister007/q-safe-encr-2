#!/usr/bin/env bash
# Database + media backup. Uses the standard PG* variables (PGHOST, PGUSER, PGPASSWORD, PGDATABASE).
#   BACKUP_DIR        where to write (default ./deploy/backups)
#   MEDIA_DIR         uploaded images to include (optional)
#   BACKUP_KEEP_DAYS  delete local backups older than this (default 14)
#   RCLONE_REMOTE     optional off-site copy, e.g. "s3mumbai:vectorscale-backups" (needs rclone + its config)
set -euo pipefail
BACKUP_DIR="${BACKUP_DIR:-./deploy/backups}"
KEEP="${BACKUP_KEEP_DAYS:-14}"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"
DB_FILE="$BACKUP_DIR/vectorscale-$STAMP.dump"

pg_dump --format=custom --compress=6 --no-owner --file="$DB_FILE.partial"
pg_restore --list "$DB_FILE.partial" > /dev/null   # fails if the dump is unreadable
mv "$DB_FILE.partial" "$DB_FILE"
echo "database backup: $DB_FILE ($(du -h "$DB_FILE" | cut -f1))"

if [ -n "${MEDIA_DIR:-}" ] && [ -d "$MEDIA_DIR" ]; then
  MEDIA_FILE="$BACKUP_DIR/media-$STAMP.tar.gz"
  tar -czf "$MEDIA_FILE" -C "$MEDIA_DIR" .
  echo "media backup: $MEDIA_FILE ($(du -h "$MEDIA_FILE" | cut -f1))"
fi

find "$BACKUP_DIR" -maxdepth 1 -type f \( -name 'vectorscale-*.dump' -o -name 'media-*.tar.gz' \) -mtime +"$KEEP" -print -delete

if [ -n "${RCLONE_REMOTE:-}" ]; then
  if command -v rclone > /dev/null; then
    rclone copy "$BACKUP_DIR" "$RCLONE_REMOTE" --include "*-$STAMP.*"
    echo "copied off-site to $RCLONE_REMOTE"
  else
    echo "WARNING: RCLONE_REMOTE is set but rclone is not installed; off-site copy skipped" >&2
    exit 2
  fi
fi
