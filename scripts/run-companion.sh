#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")/.."
export PIXELCOMPANION_PROVIDER="${PIXELCOMPANION_PROVIDER:-youtube-music-bridge}"
export PIXELCOMPANION_BIND="${PIXELCOMPANION_BIND:-127.0.0.1}"
export PIXELCOMPANION_PORT="${PIXELCOMPANION_PORT:-7123}"
exec ./mvnw -pl companion spring-boot:run
