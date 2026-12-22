#!/usr/bin/env bash
# Starts the whole SpeakSetu dev stack on macOS in one go:
#   infra (LiveKit, Redis, Postgres) in Docker, then the API, the web app and
#   the captions worker, each in its own Terminal window so you can watch
#   their logs. Anything that's already running is left alone.
#
# Usage, from anywhere:   bash ~/Desktop/SpeakSetu/start-dev.sh
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

port_in_use() { lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1; }

open_terminal() {  # $1 = command to run in a new Terminal window
  osascript - "$1" <<'OSA' >/dev/null
on run argv
  tell application "Terminal"
    do script (item 1 of argv)
    activate
  end tell
end run
OSA
}

echo "== 1/4 Docker: LiveKit, Redis, Postgres"
if ! docker info >/dev/null 2>&1; then
  echo "   Docker isn't running -- starting Docker Desktop..."
  open -a Docker
  for _ in $(seq 1 60); do docker info >/dev/null 2>&1 && break; sleep 2; done
  docker info >/dev/null 2>&1 || { echo "   Docker didn't start within 2 minutes. Open Docker Desktop yourself, then run this again."; exit 1; }
fi
(cd "$ROOT/infra" && docker compose up -d)

echo "== 2/4 API (port 4000)"
if port_in_use 4000; then
  echo "   already running -- skipped"
else
  open_terminal "cd '$ROOT/api' && npm run dev"
fi

echo "== 3/4 Web app (port 5173)"
if port_in_use 5173; then
  echo "   already running -- skipped"
else
  open_terminal "cd '$ROOT/web' && npm run dev"
fi

echo "== 4/4 Captions worker"
if pgrep -f "agent.py (dev|start)" >/dev/null 2>&1; then
  echo "   already running -- skipped (stop it with Ctrl+C in its window and re-run this to restart it)"
else
  open_terminal "cd '$ROOT/captions' && source .venv/bin/activate && python agent.py start"
fi

echo
echo "Waiting for the web app..."
for _ in $(seq 1 30); do port_in_use 5173 && break; sleep 1; done
open "http://localhost:5173"
echo "Done. Each service's logs are in its own Terminal window."
