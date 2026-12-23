#!/bin/bash
# Opens the built app with the simulated rack, the way Finder would, and checks
# that its window comes up and that it quits cleanly. macOS only.
set -eu
APP="$(cd "$(dirname "$0")/.." && pwd)/dist/mac-arm64/11R Editor.app"
LOGS="$HOME/Library/Application Support/11r-editor/logs"
open -n "$APP" --args --simulator --logs
for i in $(seq 1 60); do
  grep -qs "revealing main window" "$LOGS"/*.log && break
  sleep 0.5
done
cat "$LOGS"/*.log | grep -E "Session Start|Simulated|Firmware identity|revealing|rror" || true
grep -q "revealing main window" "$LOGS"/*.log
osascript -e 'tell application id "io.github.blaiselnelson.avid-11-rack-editor" to quit'
for i in $(seq 1 20); do pgrep -f "11R Editor.app/Contents/MacOS" >/dev/null || { echo "Opened and quit cleanly"; exit 0; }; sleep 0.5; done
echo "The app is still running after quit"; exit 1
