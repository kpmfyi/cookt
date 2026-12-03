#!/usr/bin/env bash
# Control the live app (Docker Compose). Usage: scripts/demo.sh start|stop|restart|status|logs|deploy
set -euo pipefail
cd "$(dirname "$0")/.."
# Ports come from deploy/ports.env; machine-only settings (COOKT_TZ, …) from .env, which wins.
compose() {
  local files=(--env-file deploy/ports.env)
  [ ! -f .env ] || files+=(--env-file .env)
  docker compose "${files[@]}" "$@"
}
case "${1:-status}" in
  start) compose up -d --wait app ;;
  deploy) compose build app && compose up -d --wait app && compose up -d backup ;;
  stop) compose stop ;;
  restart) compose restart app ;;
  status) compose ps ;;
  logs) compose logs --tail 80 app ;;
  *) echo "usage: $0 start|stop|restart|status|logs|deploy"; exit 2 ;;
esac
