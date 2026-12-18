#!/bin/zsh
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
LABEL="com.pixelcompanion.studio"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOGDIR="$HOME/Library/Logs/PixelCompanion"
PORT="${PIXELCOMPANION_PORT:-7123}"
BIND="${PIXELCOMPANION_BIND:-127.0.0.1}"
PROVIDER="${PIXELCOMPANION_PROVIDER:-youtube-music-bridge}"
mkdir -p "$HOME/Library/LaunchAgents" "$LOGDIR"
cat > "$PLIST" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array>
    <string>$ROOT/scripts/run-companion.sh</string>
  </array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PIXELCOMPANION_PROVIDER</key><string>$PROVIDER</string>
    <key>PIXELCOMPANION_BIND</key><string>$BIND</string>
    <key>PIXELCOMPANION_PORT</key><string>$PORT</string>
  </dict>
  <key>WorkingDirectory</key><string>$ROOT</string>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$LOGDIR/companion.out.log</string>
  <key>StandardErrorPath</key><string>$LOGDIR/companion.err.log</string>
</dict>
</plist>
PLIST
launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
launchctl bootstrap "gui/$(id -u)" "$PLIST"
launchctl enable "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
launchctl kickstart -k "gui/$(id -u)/$LABEL"
ready=0
for attempt in {1..30}; do
  if curl -fsS "http://127.0.0.1:${PORT}/studio/" >/dev/null 2>&1; then
    ready=1
    break
  fi
  sleep 1
done
if [[ "$ready" -ne 1 ]]; then
  echo "Companion did not become ready. Recent errors:" >&2
  tail -n 40 "$LOGDIR/companion.err.log" 2>/dev/null || true
  exit 1
fi
echo "Installed and started $LABEL"
echo "Status: ready"
echo "Studio: http://127.0.0.1:${PORT}/studio/"
echo "Logs: $LOGDIR/companion.out.log"
echo "Errors: $LOGDIR/companion.err.log"
echo "Stop: launchctl bootout gui/\$(id -u)/$LABEL"
