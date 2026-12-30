# Deploy the Sheriff Pixel tournament server (TESTNET)

This moves the tournament/reward server off the box + free Pinggy tunnel onto an always-on host with one permanent HTTPS URL.
Everything here is **DogeOS Chikyu testnet (chain 6281971)**. Nothing is deployed until you choose a host and do it yourself.

The server needs only **4 secrets**. Never upload the owner, pause-guardian, fee or legacy hot-wallet keys.

| Variable | What it is |
|---|---|
| `RESOLVER_PRIVATE_KEY` | resolver role key: finalizes ended Daily/Weekly rounds |
| `VOUCHER_SIGNER_PRIVATE_KEY` | voucher signer role key: signs entry vouchers |
| `SESSION_SECRET` | long random string for game session tokens |
| `ADMIN_TOKEN` | long random string protecting `/admin/*` |

Common settings (already in the config files): `NETWORK=testnet`, `PAYOUT_BACKEND=dogeos`, `DATA_DIR=/data`, `TRUST_PROXY=1`, `SERVE_GAME=0`,
`CORS_ORIGINS=https://reics550.github.io,http://localhost:8787,http://127.0.0.1:8787`. Keep **one instance only** (the JSON state has a single writer).

The host needs this repo in a Git provider it can read. Pushing it anywhere is your call; check first that `.secrets/`, `data/` and `logs/` are not included
(`git ls-files | grep -E 'secrets|\.env$|^data/|^logs/'` should print nothing).

## Railway
1. New Project -> Deploy from repo. `railway.json` selects the Dockerfile.
2. Add a **Volume** mounted at `/data`.
3. Variables: set `DATA_DIR=/data`, `TRUST_PROXY=1`, `NETWORK=testnet`, `PAYOUT_BACKEND=dogeos`, `SERVE_GAME=0`, plus the 4 secrets above.
4. Settings -> Networking -> Generate Domain to get the permanent `https://...up.railway.app` URL.

## Render
1. In the Render dashboard, open Account Settings -> Git Deployment Credentials -> Add credential -> GitHub. Grant access only to the private `REICs550/sheriff-pixel-server` repository. Keep the repository and container image private.
2. New -> **Blueprint**, pick the repo. `render.yaml` creates a **Free** web service with health check `/health` and no disk. Confirm the plan is **Free**.
3. When asked, paste the 4 server secrets plus STATE_GITHUB_TOKEN (`sync: false` means they are never stored in git). Reuse the existing `SESSION_SECRET` so in-progress session tokens remain valid.
4. Use the URL shown by Render, such as `https://sheriff-pixel-tournament.onrender.com`.

Free instances sleep after 15 minutes without inbound traffic and wake on the next request. The round finalizer pauses while asleep.
Render local files are lost on sleep, restart, and redeploy. Tournament scores, finalized rounds, and bug reports/bounties are restored from the private repository's state-testnet branch before the server starts, and saved back whenever they change. Remote feedback.json maps to the server's local bug-reports.json.
Set STATE_GITHUB_TOKEN in Render to a fine-grained GitHub token with Contents read and write access to only REICs550/sheriff-pixel-server. Never commit or log this token.

## Fly.io
```
fly launch --no-deploy --copy-config
fly volumes create sheriff_data --region dfw --size 1
fly secrets set RESOLVER_PRIVATE_KEY=... VOUCHER_SIGNER_PRIVATE_KEY=... SESSION_SECRET=... ADMIN_TOKEN=...
fly deploy
fly scale count 1
```
`fly.toml` uses region `dfw`, mounts `sheriff_data` at `/data`, and keeps the machine always running (`auto_stop_machines = "off"`, `min_machines_running = 1`).
URL: `https://sheriff-pixel-tournament.fly.dev`.

## Keeping existing scores (optional)
The cloud server starts with fresh state and re-reads every entry from the chain, but leaderboard **scores** live in `tournament-v6.json`.
To carry them over: stop writes briefly, copy `data/tournament-v6.json` and `data/state-dogeos.json` from the box into `/data` on the host
(Render shell / `fly ssh sftp` / Railway volume), then restart. Do not copy anything from `.secrets/`.

## Verify
```
curl https://<your-url>/health          # {"ok":true,...,"tournamentVersion":6,...}
curl https://<your-url>/api/tournaments # Daily + Weekly pots
```

## Point the game at the new URL (only after /health is OK)
1. In the `rewards-api` branch of `REICs550/sheriff-pixel`, set `rewards-api.json` to `{"api":"https://<your-url>","updated":"<UTC time>"}` and push.
   (`play-dapp.html` reads it from raw.githubusercontent.com; the same-origin copy on GitHub Pages is only a fallback.)
2. Load https://reics550.github.io/sheriff-pixel/play-dapp.html, hard refresh, and confirm the pots load.
3. Pause the local Pinggy tunnel/watchdog on the box. To avoid two finalizers racing, stop the local server too, or start it with `FINALIZER=0`.
   Keep the box copy as a backup until the cloud host has run cleanly for a few days.
