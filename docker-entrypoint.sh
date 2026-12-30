#!/bin/sh
# Cloud volumes (Railway/Render/Fly) are mounted as root. Make DATA_DIR writable, then run the server as the non-root "node" user.
set -e
DATA="${DATA_DIR:-/app/data}"
if [ "$(id -u)" = "0" ]; then
  if [ "${RENDER:-}" = "true" ] && [ "${NETWORK:-testnet}" = "testnet" ]; then
    if mkdir -p "$DATA" 2>/dev/null; then
      chown -R node:node "$DATA" 2>/dev/null || true
    else
      echo "Render testnet: cannot create $DATA; preparing fallback data directory" >&2
    fi
    if ! setpriv --reuid=node --regid=node --init-groups test -w "$DATA"; then
      mkdir -p /tmp/sheriff-data
      chown node:node /tmp/sheriff-data
      chmod 700 /tmp/sheriff-data
    fi
  else
    mkdir -p "$DATA"
    chown -R node:node "$DATA" 2>/dev/null || true
  fi
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
