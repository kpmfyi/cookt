#!/usr/bin/env bash
# Is everything up? Run after a restart.
. "$(dirname "$0")/../ports.env"
bad=0
ok() { if curl -fs --max-time 5 "$2" >/dev/null; then echo "ok    $1"; else echo "DOWN  $1"; bad=1; fi; }
ok "cookt app" "http://127.0.0.1:$COOKT_LIVE_PORT/api/health"
ok "photo and text model" "http://127.0.0.1:$COOKT_CHAT_PORT/health"
ok "search model" "http://127.0.0.1:$COOKT_EMBED_PORT/health"
exit $bad
