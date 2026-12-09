#!/bin/bash
# Restart loop for the TESTNET rewards backend (DogeOS, via RewardPool contract).
# TRUST_PROXY=1: exactly one trusted hop (the Pinggy tunnel), which appends the real client IP as the LAST X-Forwarded-For entry,
#   so client-forged entries are ignored (verified 2026-11-28, see test/http.test.js). SERVE_GAME=0: the public API must not serve
#   the raw game/ folder (game.js there still contains the local-only debug hooks); the published game lives on GitHub Pages.
cd "$(dirname "$0")/.."; set -a; . .secrets/server.env; set +a
export NETWORK=${NETWORK:-testnet} PAYOUT_BACKEND=dogeos PAYOUT_MODE=immediate CORS_ORIGIN=https://reics550.github.io TRUST_PROXY=1 SERVE_GAME=0 PORT=8787
# node_modules is gitignored, so a computer refresh can drop it and the server then crash-loops on "Cannot find module 'express'".
ensure_deps() {
  if [ ! -d node_modules/express ]; then
    echo "$(date) dependencies missing, running npm ci" >> logs/server.log
    npm ci --no-audit --no-fund >> logs/server.log 2>&1 || echo "$(date) npm ci failed" >> logs/server.log
  fi
}
ensure_deps
while true; do
  ensure_deps
  node src/server.js >> logs/server.log 2>&1
  echo "$(date) server exited $?, restarting" >> logs/server.log
  sleep 3
done
