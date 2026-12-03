#!/usr/bin/env bash
# Backup container: back up and restore-test at start, then nightly at 03:40.
set -uo pipefail
while true; do
  if out="$(/app/scripts/backup.sh /backups)" && /app/scripts/restore-verify.sh "$out"; then
    date > /backups/.last-success
  else
    echo "BACKUP FAILED" >&2
  fi
  now=$(date +%s); next=$(date -d '03:40' +%s)
  [ "$next" -gt "$now" ] || next=$(date -d 'tomorrow 03:40' +%s)
  sleep $((next - now))
done
