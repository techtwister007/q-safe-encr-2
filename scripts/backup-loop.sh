#!/usr/bin/env bash
# Runs in the "backup" container: a backup every day at BACKUP_HOUR_UTC (default 21 = 02:30 IST),
# and a restore drill after the Sunday backup. Failures are posted to ALERT_WEBHOOK_URL if set.
set -uo pipefail
HOUR="${BACKUP_HOUR_UTC:-21}"
alert() {
  echo "$1" >&2
  if [ -n "${ALERT_WEBHOOK_URL:-}" ]; then
    (command -v curl > /dev/null && curl -fsS -m 10 -H 'content-type: application/json' -d "{\"text\":\"$1\",\"content\":\"$1\"}" "$ALERT_WEBHOOK_URL") || true
  fi
}
# the postgres image has no curl/rclone: install them once (needed for alerts and off-site copies)
if command -v apt-get > /dev/null && ! command -v curl > /dev/null; then
  apt-get update -qq > /dev/null 2>&1 && apt-get install -y -qq curl rclone > /dev/null 2>&1 || true
fi
/bin/bash /scripts/backup.sh || alert "⚠️ VectorScale backup FAILED on startup run"
while true; do
  now=$(date -u +%s)
  next=$(date -u -d "today ${HOUR}:00" +%s)
  [ "$next" -le "$now" ] && next=$(date -u -d "tomorrow ${HOUR}:00" +%s)
  sleep $((next - now))
  if /bin/bash /scripts/backup.sh; then
    if [ "$(date -u +%u)" = "7" ]; then /bin/bash /scripts/restore-drill.sh || alert "⚠️ VectorScale weekly restore drill FAILED"; fi
  else
    alert "⚠️ VectorScale nightly backup FAILED"
  fi
done
