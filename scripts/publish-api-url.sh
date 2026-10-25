#!/bin/bash
# Push {"api": URL} to REICs550/sheriff-pixel as rewards-api.json (only that file).
set -e; U="$1"; R=/workspace/sheriff-pixel-pages; [ -d $R/.git ] || exit 0
cd $R && git pull -q --rebase && printf '{"api":"%s","updated":"%s"}\n' "$U" "$(date -u +%FT%TZ)" > rewards-api.json &&
git add rewards-api.json && git commit -qm "rewards: tunnel URL update" && git push -q && echo "published $U"
