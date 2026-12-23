# Sheriff Pixel tournament server (DogeOS Chikyu TESTNET). Works on Railway, Render and Fly.io.
FROM node:22-slim
ENV NODE_ENV=production PORT=8787
WORKDIR /app
COPY package.json package-lock.json ./
# --force: package-lock.json marks the darwin-only optional fsevents (ganache dev dep) as required, which makes plain npm ci fail on Linux (EBADPLATFORM).
RUN npm ci --omit=dev --force --no-audit --no-fund && npm cache clean --force
COPY src ./src
# v6 tournament ABI + public deployment record (address, deploy block). No keys live here.
COPY v6/build/SheriffTournamentV6.json ./v6/build/SheriffTournamentV6.json
COPY v6/ops/tournament-v6-deployment.json ./v6/ops/tournament-v6-deployment.json
COPY docker-entrypoint.sh /usr/local/bin/docker-entrypoint.sh
RUN chmod +x /usr/local/bin/docker-entrypoint.sh && mkdir -p /data && chown node:node /data
EXPOSE 8787
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||8787)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
# Entrypoint makes the data volume writable, then drops to the non-root "node" user.
ENTRYPOINT ["docker-entrypoint.sh"]
CMD ["node", "src/server.js"]
