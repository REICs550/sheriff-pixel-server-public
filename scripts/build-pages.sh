#!/bin/bash
# Rebuild both GitHub Pages files from source into the Pages checkout (/workspace/sheriff-pixel-pages); commit/push separately.
#   index.html     = free game  : /workspace/sheriffpixel-game (index.html shell + game.js, synced from game/game.js here)
#   play-dapp.html = pay-to-play: game/dapp-client.js + game/game.js + ethers + owner-proof (scripts/build-dapp-page.py)
# game/game.js is the single source of the game; its reward hooks are no-ops on the free page.
set -e; cd "$(dirname "$0")/.."; PAGES=${PAGES:-/workspace/sheriff-pixel-pages}; FREE=/workspace/sheriffpixel-game
export DOGEOS_CLIENT_ID=${DOGEOS_CLIENT_ID:-7Nr07afT6bwKEdGR39mfz5YN7UH2d7TEPsam10cgG23V6yxmcFrQCHLd6lvTrSWNoO6xqenWL70NuRPjl6hLUTDJ} # public client id
cp game/game.js $FREE/game.js && (cd $FREE && python3 build_single.py >/dev/null) && cp $FREE/sheriff_pixel_single.html $PAGES/index.html
python3 game/build_single.py dapp-client.js sheriff_pixel_dapp_single.html >/dev/null
python3 scripts/build-dapp-page.py "$(cat logs/tunnel-url.txt 2>/dev/null || echo https://localhost)" $PAGES/play-dapp.html
ls -l $PAGES/index.html $PAGES/play-dapp.html
