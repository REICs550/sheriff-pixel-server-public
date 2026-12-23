#!/bin/sh
# Cloud volumes (Railway/Render/Fly) are mounted as root. Make DATA_DIR writable, then run the server as the non-root "node" user.
set -e
DATA="${DATA_DIR:-/app/data}"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA"
  chown -R node:node "$DATA" 2>/dev/null || true
  exec setpriv --reuid=node --regid=node --init-groups "$@"
fi
exec "$@"
