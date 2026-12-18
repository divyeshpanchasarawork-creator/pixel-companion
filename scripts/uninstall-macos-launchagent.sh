#!/bin/zsh
set -euo pipefail
LABEL="com.pixelcompanion.studio"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOGDIR="$HOME/Library/Logs/PixelCompanion"
launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
rm -f "$PLIST"
echo "Removed $LABEL"
echo "Logs kept at $LOGDIR"
