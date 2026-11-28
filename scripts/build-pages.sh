#!/bin/bash
# Rebuild both GitHub Pages files from source into the Pages checkout (/workspace/sheriff-pixel-pages); commit/push separately.
#   index.html     = free game  : /workspace/sheriffpixel-game (index.html shell + game.js, synced from game/game.js here)
#   play-dapp.html = pay-to-play: game/dapp-client.js + game/game.js + ethers + owner-proof (scripts/build-dapp-page.py)
# game/game.js is the single source of the game; its reward hooks are no-ops on the free page.
# Debug/cheat hooks (window.__game) are stripped from every published file; SHERIFF_DEBUG=1 builds keep them (local tests only, never publish).
set -e; cd "$(dirname "$0")/.."; PAGES=${PAGES:-/workspace/sheriff-pixel-pages}; FREE=/workspace/sheriffpixel-game
if [ "$SHERIFF_DEBUG" = 1 ]; then echo "build-pages.sh builds published files only; for a debug build use scripts/build-debug-local.sh" >&2; exit 1; fi
export NETWORK=${NETWORK:-testnet} # testnet (default, current live behavior) | mainnet (refuses until MAINNET.md values are filled)
# Client id and the rest of the network profile come from src/network.js (env overlays still win).
export DOGEOS_CLIENT_ID=${DOGEOS_CLIENT_ID:-$(node -e "process.stdout.write(String(require('./src/network').loadNetwork().dogeosClientId||''))")}
if [ "$NETWORK" = mainnet ]; then node -e "require('./src/network').assertNetworkReady(require('./src/network').loadNetwork(),{requireWalletFile:false})"; fi
python3 scripts/strip_debug.py game/game.js $FREE/game.js && (cd $FREE && python3 build_single.py >/dev/null) && cp $FREE/sheriff_pixel_single.html $PAGES/index.html
python3 game/build_single.py dapp-client.js sheriff_pixel_dapp_single.html >/dev/null
python3 scripts/build-dapp-page.py "$(cat logs/tunnel-url.txt 2>/dev/null || echo https://localhost)" $PAGES/play-dapp.html
# Terms of Use & Official Rules + privacy note (linked from the dApp start screen and footer)
node scripts/build-terms.js $PAGES/terms.html >/dev/null
# play-rewards.html is a static redirect to play-dapp.html (not rebuilt). Final guard: no published file may carry debug hooks.
if grep -l 'debugBeatBoss\|debugGive\|window.__game' $PAGES/*.html $PAGES/*.js 2>/dev/null; then echo "refusing: debug hooks in the files above" >&2; exit 1; fi
ls -l $PAGES/index.html $PAGES/play-dapp.html $PAGES/terms.html
