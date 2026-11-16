#!/bin/bash
# Restart loop for the TESTNET rewards backend (DogeOS, via RewardPool contract).
cd "$(dirname "$0")/.."; set -a; . .secrets/server.env; set +a
export NETWORK=${NETWORK:-testnet} PAYOUT_BACKEND=dogeos PAYOUT_MODE=immediate CORS_ORIGIN=https://reics550.github.io TRUST_PROXY=1 PORT=8787
while true; do node src/server.js >> logs/server.log 2>&1; echo "$(date) server exited $?, restarting" >> logs/server.log; sleep 3; done
