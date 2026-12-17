#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"
PORT="${PIXELCOMPANION_PORT:-7123}"
URL="http://127.0.0.1:${PORT}/studio/"
( sleep 4; open "$URL" >/dev/null 2>&1 || true ) &
exec ./scripts/run-companion.sh
