#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/.."
export PIXELCOMPANION_PROVIDER="${PIXELCOMPANION_PROVIDER:-youtube-music-bridge}"
export PIXELCOMPANION_BIND="${PIXELCOMPANION_BIND:-127.0.0.1}"
export PIXELCOMPANION_PORT="${PIXELCOMPANION_PORT:-7123}"

echo "Pixel Pod companion starting (provider=$PIXELCOMPANION_PROVIDER, bind=$PIXELCOMPANION_BIND, port=$PIXELCOMPANION_PORT)"
echo "Studio: http://127.0.0.1:${PIXELCOMPANION_PORT}/studio/"
echo "Ctrl+C stops this foreground session; background mode uses the LaunchAgent."
exec ./mvnw -pl companion spring-boot:run
