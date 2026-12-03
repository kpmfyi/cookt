#!/usr/bin/env bash
# Start cookt's two local model servers at login, and restart them if they stop.
# Usage: deploy/macos/install.sh            write the login services and start them
#        deploy/macos/install.sh --print    only write them to $OUT (default: a temp folder)
# Machine-specific commands can be set in deploy/macos/settings.local (git ignores it).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
. "$ROOT/deploy/ports.env"
[ ! -f "$ROOT/deploy/macos/settings.local" ] || . "$ROOT/deploy/macos/settings.local"
CHAT_CMD="${COOKT_CHAT_CMD:-}"
EMBED_BIN="${COOKT_EMBED_BIN:-/opt/homebrew/bin/llama-server}"
EMBED_MODEL="${COOKT_EMBED_MODEL:-$ROOT/data/models/Qwen3-Embedding-4B-Q8_0.gguf}"
[ -x "$CHAT_CMD" ] || { echo "set COOKT_CHAT_CMD in deploy/macos/settings.local"; exit 1; }
[ -x "$EMBED_BIN" ] || { echo "missing $EMBED_BIN"; exit 1; }
[ -s "$EMBED_MODEL" ] || { echo "missing $EMBED_MODEL"; exit 1; }
PRINT=0
DEST="$HOME/Library/LaunchAgents"
if [ "${1:-}" = --print ]; then PRINT=1; DEST="${OUT:-$(mktemp -d)}"; fi
LOGS="$HOME/Library/Logs/cookt"
[ "$PRINT" = 1 ] || mkdir -p "$LOGS"
mkdir -p "$DEST"

write() { # label, then the command
  local label="$1" file="$DEST/$1.plist" arg; shift
  {
    echo '<?xml version="1.0" encoding="UTF-8"?>'
    echo '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">'
    echo "<plist version=\"1.0\"><dict><key>Label</key><string>$label</string><key>ProgramArguments</key><array>"
    for arg in "$@"; do echo "<string>$arg</string>"; done
    echo "</array><key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>30</integer>"
    echo "<key>StandardOutPath</key><string>$LOGS/$label.log</string><key>StandardErrorPath</key><string>$LOGS/$label.log</string>"
    echo "</dict></plist>"
  } > "$file"
  plutil -lint "$file"
}
write cookt.chat "$CHAT_CMD"
write cookt.embed "$EMBED_BIN" -m "$EMBED_MODEL" --embeddings --pooling last \
  -c 8192 -b 8192 -ub 8192 -np 1 --host 127.0.0.1 --port "$COOKT_EMBED_PORT"
[ "$PRINT" = 0 ] || { echo "wrote $DEST"; exit 0; }

for port in "$COOKT_CHAT_PORT" "$COOKT_EMBED_PORT"; do
  if lsof -nP -iTCP:$port -sTCP:LISTEN >/dev/null 2>&1 \
     && ! launchctl print "gui/$(id -u)/cookt.chat" >/dev/null 2>&1; then
    echo "port $port is in use: close that model tab (Ctrl-C), then run this again"; exit 1
  fi
done
for label in cookt.chat cookt.embed; do
  launchctl bootout "gui/$(id -u)/$label" 2>/dev/null || true
  launchctl bootstrap "gui/$(id -u)" "$DEST/$label.plist"
done
echo "started; logs are in $LOGS"
