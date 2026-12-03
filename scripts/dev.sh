#!/usr/bin/env bash
# Development API (COOKT_DEV_PORT, 8089) with the copy in ./data (never the live volume).
# Then: cd frontend && npm run dev   -> http://127.0.0.1:5180
cd "$(dirname "$0")/.."
. deploy/ports.env
exec env COOKT_HOST=127.0.0.1 COOKT_PORT="$COOKT_DEV_PORT" COOKT_RUN_WORKER="${COOKT_RUN_WORKER:-0}" .venv/bin/python -m cookt
