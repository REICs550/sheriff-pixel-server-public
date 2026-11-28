#!/bin/bash
# Self-healing restart loop for an accountless Pinggy SSH tunnel (SSH over TLS to a.pinggy.io:443).
# Prefer a direct TLS connection: the box CONNECT proxy can drop long-lived tunnels after 10-20 minutes.
# Fall back to the proxy if direct connect fails twice in a row. Free tunnels expire after 60 min.
# Current URL -> logs/tunnel-url.txt; scripts/publish-api-url.sh pushes it to rewards-api.json.
# Each attempt: ssh output goes to a file (not a pipe, so a leftover openssl can't block EOF); the attempt is
# killed if no URL appears within 90 s or if the URL stops answering; openssl/ssh children are always cleaned up.
#
# Public-URL health: a 000 / TLS EOF from this box is often an egress flake, not a dead tunnel (SSH
# counters have still been incrementing at kill time). Only restart on a real HTTP error (404/5xx), a
# dead ssh process, or just before the 60-minute free expiry.
cd "$(dirname "$0")/.."
exec 9>logs/.tunnel.lock; flock -n 9 || { echo "$(date '+%F %T') another tunnel loop holds the lock, exiting" >> logs/tunnel.log; exit 0; }
P=${SAND_EGRESS_TUNNEL_PROXY_ADDR:-127.0.0.1:8791}; OUT=logs/.tunnel-attempt.out; fails=0
log(){ echo "$(date '+%F %T') $*" >> logs/tunnel.log; }
cleanup(){ [ -n "$SP" ] && kill "$SP" 2>/dev/null; pkill -f "openssl s_client .*a.pinggy.io" 2>/dev/null; pkill -f "ssh .*a.pinggy.io" 2>/dev/null; }
trap 'cleanup; exit 0' TERM INT
# prints "CODE ERRMSG" — CODE is 000 when the TCP/TLS handshake fails
probe(){ curl -sS -o /dev/null -m 15 -w '%{http_code} %{errormsg}' -H 'X-Pinggy-No-Screen: 1' "$1/health" 2>/dev/null || echo "000 curl-failed"; }
while true; do
  cleanup; sleep 1
  if [ $fails -ge 2 ] && [ $((fails % 2)) -eq 0 ]; then PX="-proxy $P"; log "trying TLS via egress proxy"; else PX=""; log "trying direct TLS"; fi
  : > "$OUT"
  setsid ssh -T -p 443 -o StrictHostKeyChecking=no -o UserKnownHostsFile=/dev/null -o LogLevel=ERROR -o ServerAliveInterval=20 \
    -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -o ConnectTimeout=30 \
    -o "ProxyCommand=openssl s_client -quiet -verify_quiet $PX -connect %h:%p -servername %h" \
    -R0:localhost:8787 a.pinggy.io x:passpreflight >"$OUT" 2>&1 < /dev/null &
  SP=$!; start=$(date +%s); url=""; bad=0
  while kill -0 $SP 2>/dev/null; do
    sleep 5
    if [ -z "$url" ]; then
      url=$(grep -ao 'https://[a-z0-9-]*\.free\.pinggy\.net' "$OUT" | head -1)
      if [ -n "$url" ]; then fails=0; log "tunnel up: $url"
        if [ "$url" != "$(cat logs/tunnel-url.txt 2>/dev/null)" ]; then echo "$url" > logs/tunnel-url.txt; scripts/publish-api-url.sh "$url" >> logs/tunnel.log 2>&1 & fi
      elif [ $(( $(date +%s) - start )) -ge 90 ]; then log "no URL within 90 s, restarting"; break; fi
    elif [ $(( $(date +%s) % 60 )) -lt 5 ]; then
      age=$(( $(date +%s) - start ))
      if [ $age -ge 3000 ]; then log "refreshing tunnel before 60-min free expiry (${age}s)"; break; fi
      localc=$(curl -s -o /dev/null -m 5 -w '%{http_code}' http://127.0.0.1:8787/health || echo 000)
      if [ "$localc" != 200 ]; then log "local server health -> $localc, waiting"; sleep 3; continue; fi
      res=$(probe "$url"); c=${res%% *}; err=${res#* }
      if [ "$c" != 200 ]; then sleep 3; res=$(probe "$url"); c=${res%% *}; err=${res#* }; fi
      if [ "$c" = 200 ]; then
        bad=0
      elif [ "$c" = 000 ] || [ -z "$c" ]; then
        # Transport failure from this box (often TLS unexpected EOF on egress). SSH is still up.
        log "public health $url -> $c ($err); ssh still up, not restarting"
      else
        bad=$((bad+1))
        log "health check $url -> $c ($err) ($bad)"
        [ $bad -ge 2 ] && { log "URL stopped answering, restarting"; break; }
      fi
    fi
  done
  tail -c 600 "$OUT" | tr -d '\r' | tr '\n' ' ' | sed "s/^/$(date '+%F %T') ssh: /" >> logs/tunnel.log; echo >> logs/tunnel.log
  [ -z "$url" ] && fails=$((fails+1))
  log "pinggy tunnel exited, restarting"; sleep 5
done
