#!/bin/bash
# Start server/tunnel loops if not running. Tunnel = Pinggy (run-tunnel-pinggy.sh); old localhost.run loop is retired.
cd "$(dirname "$0")/.."
pkill -f "scripts/run-tunnel.sh" 2>/dev/null; pkill -f "nokey@localhost.run" 2>/dev/null
pgrep -f "scripts/run-server.sh" >/dev/null || setsid nohup bash scripts/run-server.sh >/dev/null 2>&1 < /dev/null &
pgrep -f "scripts/run-tunnel-pinggy.sh" >/dev/null || setsid nohup bash scripts/run-tunnel-pinggy.sh >/dev/null 2>&1 < /dev/null &
