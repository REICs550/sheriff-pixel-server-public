# Sheriff Pixel — TESTNET reward prototype

**Dogecoin TESTNET only. tDOGE has no value. No mainnet code paths exist.** The live site (REICs550/sheriff-pixel) is untouched.

## Layout
- `src/server.js` — Express API: `POST /session`, `POST /claim`, `GET /health`, admin: `GET /admin/queue`, `POST /admin/{approve,reject,flush,mode}` (Bearer `ADMIN_TOKEN`). Also serves `game/` for local play.
- `src/rewards.js` — HMAC session tokens (single use, 1h expiry), plausibility checks, caps, queue (immediate / batch / manual).
- `src/doge.js` — Dogecoin testnet params, address validation (version 0x71 `n…` / 0xc4 `2…`), legacy P2PKH tx build + sign (bitcoinjs-lib + ecpair).
- `src/providers.js` — free keyless testnet APIs: QED Electrs (`doge-electrs-testnet-demo.qed.me`, UTXOs + broadcast) with fallback broadcast via Tatum public RPC (`dogecoin-testnet.gateway.tatum.io`, 5 req/min). Explorer: `doge-testnet-explorer.qed.me`. (BlockCypher has no Doge testnet; SoChain v2 retired/v3 needs key.)
- `src/wallet.js` — hot wallet; WIF only in `.secrets/wallet.json` (0600, gitignored, never printed). Local UTXO cache tracks change when the indexer is down.
- `game/` — copy of the game with `rewards-client.js` (2 one-line hooks in `game.js`: `startGame` → `/session`, `toEnd` → claim panel). `python3 game/build_single.py` → `game/sheriff_pixel_rewards_single.html`.
- `test/` unit + HTTP tests, `e2e/e2e.js` headless Chromium run.

## Rules (defaults in `src/rewards.js`)
Reward = 0.1 tDOGE + 0.1 per star (max 0.4, min 0.01). Stars: all 45 colors / no damage / ≤180 s.
Rejects: bad/tampered/expired/reused token, colors ∉ [0,45], game time < 60 s, game time > server-elapsed + 3 s, non-testnet address, per-address daily cap (1 tDOGE; last claim is trimmed to fit), global daily budget (20 tDOGE). Token is burned before payout I/O (no double-claim race). Per-IP rate limit 30/min/route.
Note: `noDamage` is client-reported and the whole check is plausibility, not proof — a determined cheater can script a client. `inputLog` is accepted (size-checked) for future replay verification.

## Run
```
npm install
npm test                 # unit + HTTP
npm run test:e2e         # headless browser, manual mode (no chain spend)
PAYOUT_MODE=manual ADMIN_TOKEN=... SESSION_SECRET=... npm start   # http://localhost:8787/index.html
npm run wallet           # hot wallet public address + balance
npm run payout:test 0.1  # one real testnet payout to .secrets/recipient.json address
node scripts/import-funding.js <txid>   # if Electrs is down, import faucet UTXOs via RPC
```
Env: `PORT`, `PAYOUT_MODE` (immediate|batch|manual), `BATCH_INTERVAL_MS`, `ADMIN_TOKEN`, `SESSION_SECRET` (set it! else random per boot), `CORS_ORIGIN`, `DRY_RUN=1`, `ELECTRS_URL`, `TATUM_RPC_URL`.
Game backend URL: `?rewards=https://your-backend` query param, or `window.REWARDS_API`, else same origin.

## Funding
Faucet: https://faucet.doge.toys (reCAPTCHA → needs a human). Send to the hot wallet address from `npm run wallet`.

## Deploy
**Render free tier (simplest, works as-is):** push this folder to a *new* repo (never commit `.secrets/`), New → Web Service, build `npm install`, start `npm start`, env vars above. Provide the WIF via a Render *Secret File* mounted at `.secrets/wallet.json` (or set `SECRETS_DIR`). Free instances sleep and have an ephemeral disk → `data/state.json` (used tokens, caps) resets on restart; fine for a prototype, use a real DB (Postgres/Redis) beyond that.
**Cloudflare Worker:** `src/rewards.js` logic is portable; swap `fs` persistence for a Durable Object (needed for atomic single-use tokens/caps) or KV, Express for a `fetch` handler, and keep the WIF in `wrangler secret`. bitcoinjs-lib + tiny-secp256k1 (WASM) need `nodejs_compat`; `@noble/secp256k1` is an easier drop-in.
Then point the game at it with `?rewards=` (only in a test copy).

## What a mainnet switch would require (NOT implemented)
Legal/compliance review (paying money for game results can be gambling/sweepstakes/money-transmission depending on jurisdiction; tax/KYC thresholds; ToS & age gating) · real anti-cheat (server-side replay of the input log or authoritative game server, account/identity, captcha, device/IP reputation) · persistent atomic DB · key custody (HSM/KMS or custodial payout API, small hot-wallet float with alerts, cold reserve) · mainnet params added deliberately (pubKeyHash 0x1e, wif 0x9e) plus a paid, reliable node/API · monitoring, fee management, kill switch, and keeping manual approval on initially.
