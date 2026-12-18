#!/bin/zsh
set -euo pipefail
cd "$(dirname "$0")"
PORT="${PIXELCOMPANION_PORT:-7123}"
URL="http://127.0.0.1:${PORT}/studio/"
LABEL="com.pixelcompanion.studio"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
if [[ -f "$PLIST" ]]; then
  if ! launchctl print "gui/$(id -u)/$LABEL" >/dev/null 2>&1; then
    launchctl bootstrap "gui/$(id -u)" "$PLIST" >/dev/null 2>&1 || true
  fi
  launchctl kickstart -k "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
  for attempt in {1..30}; do
    if curl -fsS "$URL" >/dev/null 2>&1; then break; fi
    sleep 1
  done
  open "$URL" >/dev/null 2>&1 || true
  echo "Pixel Pod started in the background. Studio: $URL"
  exit 0
fi
echo "Starting Pixel Pod in this Terminal."
echo "For no-terminal startup: ./scripts/install-macos-launchagent.sh"
( sleep 4; open "$URL" >/dev/null 2>&1 || true ) &
exec ./scripts/run-companion.sh
