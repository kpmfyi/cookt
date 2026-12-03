#!/usr/bin/env bash
# First-time load of the live Docker volume from a data folder. Refuses to overwrite.
# The source app must be stopped. Usage: scripts/load-volume.sh /path/to/data
set -euo pipefail
SRC="$(cd "$1" && pwd)"
[ ! -s "$SRC/cookt.db-wal" ] || { echo "source has unsaved WAL data; stop its app first"; exit 1; }
docker compose create app >/dev/null
[ -z "$(docker compose ps -q --status running)" ] || { echo "stop the app first: docker compose stop"; exit 1; }
docker run --rm --user root -v cookt-data:/data -v "$SRC":/src:ro cookt:local bash -euc '
  [ ! -e /data/cookt.db ] || { echo "volume already has recipes; refusing"; exit 1; }
  for x in images uploads books imports vapid.pem; do [ ! -e /src/$x ] || cp -a /src/$x /data/; done
  cp /src/cookt.db /data/cookt.db.new
  sqlite3 /data/cookt.db.new "PRAGMA integrity_check" | grep -qx ok
  mv /data/cookt.db.new /data/cookt.db
  chown -R cookt:cookt /data; chmod 600 /data/vapid.pem
  sqlite3 /data/cookt.db "select count(*)||\" recipes\" from recipes; select count(*)||\" images\" from images"'
