#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"

PORT_RAW="${PIXELCOMPANION_PORT:-7123}"
BIND_RAW="${PIXELCOMPANION_BIND:-127.0.0.1}"
PROVIDER_RAW="${PIXELCOMPANION_PROVIDER:-youtube-music-bridge}"

if [[ ! "$PORT_RAW" =~ ^[0-9]+$ ]] || (( PORT_RAW < 1 || PORT_RAW > 65535 )); then
  echo "Invalid PIXELCOMPANION_PORT: $PORT_RAW" >&2
  exit 1
fi
PORT="$PORT_RAW"

case "$BIND_RAW" in
  127.0.0.1|localhost) BIND="127.0.0.1" ;;
  ::1) BIND="::1" ;;
  *)
    echo "Refusing PIXELCOMPANION_BIND=$BIND_RAW (allowed: 127.0.0.1, localhost, ::1)" >&2
    exit 1
    ;;
esac

case "$PROVIDER_RAW" in
  youtube-music-bridge|youtube|ytmusic|youtube-music|bridge|simulated) PROVIDER="$PROVIDER_RAW" ;;
  *)
    echo "Invalid PIXELCOMPANION_PROVIDER: $PROVIDER_RAW" >&2
    exit 1
    ;;
esac

HOST_FOR_URL="$BIND"
if [[ "$BIND" == "::1" ]]; then HOST_FOR_URL="[::1]"; fi
URL="http://${HOST_FOR_URL}:${PORT}/studio/"

export PIXELCOMPANION_PROVIDER="$PROVIDER"
export PIXELCOMPANION_BIND="$BIND"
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
