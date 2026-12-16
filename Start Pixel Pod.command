#!/bin/zsh
set -e
cd "$(dirname "$0")"
export PIXELCOMPANION_PROVIDER="${PIXELCOMPANION_PROVIDER:-youtube-music-bridge}"
export PIXELCOMPANION_BIND="${PIXELCOMPANION_BIND:-127.0.0.1}"
PORT="${PIXELCOMPANION_PORT:-7123}"
URL="http://127.0.0.1:${PORT}/studio/"

echo ""
echo "Pixel Pod"
echo "Starting Studio at ${URL}"
echo "Leave this window open while using Pixel Pod."
echo ""

( sleep 4; open "$URL" >/dev/null 2>&1 || true ) &
exec ./mvnw -pl companion spring-boot:run
