#!/bin/bash
# Restart loop for an accountless localhost.run SSH tunnel (via the box's CONNECT egress proxy; Cloudflare quick
# tunnels can't reach port 7844 from this box). URL changes on reconnect; current URL -> logs/tunnel-url.txt,
# and scripts/publish-api-url.sh pushes it to the Pages repo as rewards-api.json so play-rewards.html follows it.
cd "$(dirname "$0")/.."
while true; do
  ssh -T -o StrictHostKeyChecking=no -o ServerAliveInterval=20 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes \
    -o "ProxyCommand=node $PWD/scripts/connect-proxy.js %h %p" -R 80:localhost:8787 nokey@localhost.run 2>&1 |
  while read -r l; do echo "$(date '+%F %T') $l" >> logs/tunnel.log
    u=$(echo "$l" | grep -o 'https://[a-z0-9]*\.lhr\.life' | head -1)
    if [ -n "$u" ] && [ "$u" != "$(cat logs/tunnel-url.txt 2>/dev/null)" ]; then echo "$u" > logs/tunnel-url.txt; scripts/publish-api-url.sh "$u" >> logs/tunnel.log 2>&1 & fi
  done
  echo "$(date '+%F %T') tunnel exited, restarting" >> logs/tunnel.log; sleep 5
done
