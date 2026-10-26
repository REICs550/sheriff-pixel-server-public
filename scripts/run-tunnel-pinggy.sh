#!/bin/bash
# Restart loop for an accountless Pinggy SSH tunnel. SSH runs inside TLS to a.pinggy.io:443 via the box's CONNECT
# egress proxy (raw SSH and port 7844 are blocked; localhost.run:22 gets 502). Free tunnels expire after 60 min, so the
# loop reconnects; current URL -> logs/tunnel-url.txt and scripts/publish-api-url.sh pushes it to rewards-api.json.
cd "$(dirname "$0")/.."
P=${SAND_EGRESS_TUNNEL_PROXY_ADDR:-127.0.0.1:8791}
while true; do
  ssh -T -p 443 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o ServerAliveInterval=20 -o ServerAliveCountMax=3 \
    -o ExitOnForwardFailure=yes -o "ProxyCommand=openssl s_client -quiet -verify_quiet -proxy $P -connect %h:%p -servername %h" \
    -R0:localhost:8787 a.pinggy.io x:passpreflight 2>&1 |
  while read -r l; do echo "$(date '+%F %T') $l" >> logs/tunnel.log
    u=$(echo "$l" | grep -o 'https://[a-z0-9-]*\.free\.pinggy\.net' | head -1)
    if [ -n "$u" ] && [ "$u" != "$(cat logs/tunnel-url.txt 2>/dev/null)" ]; then echo "$u" > logs/tunnel-url.txt; scripts/publish-api-url.sh "$u" >> logs/tunnel.log 2>&1 & fi
  done
  echo "$(date '+%F %T') pinggy tunnel exited, restarting" >> logs/tunnel.log; sleep 5
done
