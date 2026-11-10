#!/bin/bash
# Publish {"api": URL} as rewards-api.json on the *rewards-api* branch of REICs550/sheriff-pixel (a dedicated clone in
# /workspace/sheriff-pixel-api). That branch is not the GitHub Pages source, so a tunnel URL change no longer triggers a
# Pages build/deploy (it used to: ~15+ deploys a day, and the odd transient GitHub failure email). play-dapp.html reads it
# from raw.githubusercontent.com (CORS *, cache-busted) with the same-origin rewards-api.json as a fallback; newest "updated" wins.
set -e; U="$1"; R=/workspace/sheriff-pixel-api; B=rewards-api
[[ "$U" =~ ^https://[A-Za-z0-9.-]+$ ]] || { echo "refusing to publish odd URL: $U"; exit 1; }
[ -d $R/.git ] || exit 0
exec 8>/tmp/.sheriff-publish.lock; flock -w 120 8
cd $R && git fetch -q origin $B && git reset -q --hard origin/$B
printf '{"api":"%s","updated":"%s"}\n' "$U" "$(date -u +%FT%TZ)" > rewards-api.json
git add rewards-api.json && git commit -qm "rewards-api: tunnel URL update" && git push -q origin HEAD:$B && echo "published $U (branch $B, no Pages deploy)"
