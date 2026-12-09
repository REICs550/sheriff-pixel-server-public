#!/bin/bash
# Start server/tunnel loops if not running. Tunnel = Pinggy (run-tunnel-pinggy.sh); old localhost.run loop is retired.
cd "$(dirname "$0")/.."
pkill -f "scripts/run-tunnel.sh" 2>/dev/null; pkill -f "nokey@localhost.run" 2>/dev/null
if [ ! -d node_modules/express ]; then
  echo "$(date) dependencies missing, running npm ci" >> logs/server.log
  npm ci --no-audit --no-fund >> logs/server.log 2>&1 || echo "$(date) npm ci failed" >> logs/server.log
fi
pgrep -f "scripts/run-server.sh" >/dev/null || setsid nohup bash scripts/run-server.sh >/dev/null 2>&1 < /dev/null &
flock -n logs/.tunnel.lock true && setsid nohup bash scripts/run-tunnel-pinggy.sh >/dev/null 2>&1 < /dev/null &
