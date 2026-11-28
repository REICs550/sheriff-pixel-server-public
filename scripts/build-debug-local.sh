#!/bin/bash
# LOCAL TEST BUILD ONLY (never publish): play-dapp.html WITH window.__game debug hooks, for the e2e scripts.
# Output: ${OUT:-/workspace/sheriff-debug-build}/play-dapp.html (+ terms, dogeos-connect, icons). Serve it with e.g.
#   (cd /workspace/sheriff-debug-build && python3 -m http.server 8790)  and run  PAGE_URL=http://localhost:8790/play-dapp.html node e2e/live-tiers.js
set -e; cd "$(dirname "$0")/.."; OUT=${OUT:-/workspace/sheriff-debug-build}; PAGES=/workspace/sheriff-pixel-pages
case "$(realpath -m "$OUT")" in "$(realpath -m "$PAGES")"*) echo "refusing to write a debug build into the Pages checkout" >&2; exit 1;; esac
mkdir -p "$OUT"; export NETWORK=testnet
SHERIFF_DEBUG=1 python3 game/build_single.py dapp-client.js sheriff_pixel_dapp_single.html >/dev/null
python3 scripts/build-dapp-page.py "$(cat logs/tunnel-url.txt 2>/dev/null || echo https://localhost)" "$OUT/play-dapp.html"
node scripts/build-terms.js "$OUT/terms.html" >/dev/null
cp $PAGES/dogeos-connect.js $PAGES/dogeos-connect.css $PAGES/icon-192.png $PAGES/rewards-api.json "$OUT/" 2>/dev/null || true
python3 game/build_single.py dapp-client.js sheriff_pixel_dapp_single.html >/dev/null   # restore the stripped intermediate
echo "debug build (NOT for publishing): $OUT/play-dapp.html"
