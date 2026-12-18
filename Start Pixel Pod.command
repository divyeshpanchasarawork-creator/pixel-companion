#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"

PORT="${PIXELCOMPANION_PORT:-7123}"
URL="http://127.0.0.1:${PORT}/studio/"

export PIXELCOMPANION_PROVIDER="${PIXELCOMPANION_PROVIDER:-youtube-music-bridge}"
export PIXELCOMPANION_BIND="${PIXELCOMPANION_BIND:-127.0.0.1}"
export PIXELCOMPANION_PORT="$PORT"

echo "Starting Pixel Pod for local testing..."
echo "Studio: $URL"
echo "Press Ctrl+C to stop."

(
  for attempt in {1..60}; do
    if curl -fsS "$URL" >/dev/null 2>&1; then
      open "$URL" >/dev/null 2>&1 || true
      exit 0
    fi
    sleep 1
  done
) &
OPENER_PID=$!

cleanup() {
  kill "$OPENER_PID" >/dev/null 2>&1 || true
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

./mvnw -pl companion spring-boot:run
