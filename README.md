# Sheriff Pixel — TESTNET reward prototype

**Default is DogeOS Chikyu TESTNET only. tDOGE has no value.** The live site (REICs550/sheriff-pixel) stays on testnet until a deliberate, reviewed cutover. Network profiles live in `src/network.js` (`NETWORK=testnet|mainnet`). Mainnet values are TBD and the server/page build will refuse to run in mainnet mode until they are filled — see **[MAINNET.md](MAINNET.md)**. Do not deploy contracts or move mainnet funds until that checklist is complete.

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

## Mainnet
Prepared but not live. Fill in the placeholders, use a separate prize wallet, and follow the checklist in **[MAINNET.md](MAINNET.md)**. `NETWORK` defaults to `testnet`.

## DogeOS Chikyu TESTNET backend (EVM zk-rollup) — TESTNET ONLY

Select with `PAYOUT_BACKEND=dogeos` (default stays `l1` = Dogecoin L1 testnet).

| | |
|---|---|
| Chain ID | 6281971 (every send checks `eth_chainId`; any other chain is refused) |
| RPC | https://rpc.testnet.dogeos.com/ (`DOGEOS_RPC_URL`) |
| Gas token | DOGE, 18 decimals (internal amounts stay in 1e-8 units, ×1e10 → wei) |
| Explorers | https://blockscout.testnet.dogeos.com (tx links) · https://dogeos-testnet.l2scan.co |

- Hot wallet: `.secrets/dogeos-wallet.json` (0600, gitignored). Public address in `DOGEOS_HOT_ADDRESS.txt`. Test recipient: `.secrets/dogeos-recipient.json`.
- Player addresses must be `0x` + 40 hex (EIP-55 checksum enforced when mixed case); stored checksummed so caps can't be dodged via case.
- immediate/batch/manual modes unchanged; batch sends one native transfer per address, sequentially, with locally managed nonces (payouts serialized). Each claim gets its own tx hash + Blockscout link.
- `npm run start:dogeos` · `npm run wallet:dogeos` · `npm run payout:test:dogeos [0.1]` (no-op if unfunded) · `DRY_RUN=1` supported.
- Optional contract: `contracts/RewardPool.sol` (owner-only payout, per-address daily cap, constructor rejects chainid ≠ 6281971). `npm run contract:dogeos` compiles via solc-js; `-- --deploy` deploys only if the hot wallet is funded.
- Game: address field accepts 0x addresses; tx links open Blockscout.
- Tests: `npm test` (22 unit), `npm run test:e2e` (manual mode, dogeos backend by default; `E2E_BACKEND=l1` for the old one).
- Fund via the DogeOS testnet faucet, then `npm run wallet:dogeos`.

## Pay-to-play dApp (SheriffArcade, DogeOS Chikyu TESTNET)
- Contract `contracts/SheriffArcade.sol` — compile/deploy: `node scripts/arcade-contract.js [--deploy]` (deployment in contracts/build/arcade-deployment.json).
- Settings: entry fee 1 test DOGE; reward 1.5 + 0.1/star (max 3 stars), capped at 2; run TTL 30 min; each entry reserves 2 DOGE (entry refused if pool can't cover).
- Backend: `/session {runId, player}` checks the run on-chain; `/claim` validates score and calls `complete(runId, stars)`. Caps: 10 runs/address/day, 60/day global.
- Page: `scripts/build-dapp-page.py URL out.html` after `python3 game/build_single.py dapp-client.js sheriff_pixel_dapp_single.html`.
- Tests: `npm test` (includes ganache contract + backend tests); live: `node e2e/live-dapp.js`, `node e2e/dapp-edge.js`.

## SheriffArcade v2 rules (DogeOS Chikyu TESTNET, 0x6193B2e056C6d6cd8A344a47908926390C78374C)
- Entry fee 1 test DOGE. Reward ONLY for finishing the whole level: 0.5 + 0.05 per ball (orb; 30 in the level), capped at 2.0.
- Die / quit / fail: fee forfeited to the pool. The player signs `acknowledgeForfeit(runId)` in the dApp after a clear warning;
  unsigned runs forfeit automatically after 30 min (`expire(runId)`, callable by anyone). No refunds.
- Each entry reserves 2.0 so the pool always covers every open run. Old arcade 0x26e3…77E1 paused and drained into v2.

## SheriffArcade v4 (paused + drained 2026-11-28; superseded by v5): entry tiers + 1% fee on winnings + compliance (DogeOS Chikyu TESTNET, 0xf24E5251ad3DcB4bB66C1d669d9c6E5191CFE49a)
- Tiers (src/network.js `tiers`): Deputy 1 test DOGE (x1, normal), Sheriff 2 (x2, bandits 1.25x, draw window 88%), Marshal 5 (x5, bandits 1.5x, draw window 76%). `enter(tier)` needs the exact fee.
- Reward = formula (unchanged: 0.5 + 0.03/orb + time bonus - 0.2/hit, 0.5..2) x tier, minus a 1% house fee on winnings (booked on-chain, `sweepFees()` -> fee recipient = hot wallet on testnet). Failed runs: entry stays in the pool.
- Page: 18+ and Terms gate before the first paid game (localStorage), tier picker, fee in the result card, footer links to terms.html (Terms, Official Rules, privacy, responsible play), "Set my daily limit".
- Server: `GET /eligibility`, region check (`src/geo.js`, GEO_MODE monitor on testnet), daily entry limit, per-payout cap 10, `POST /admin/refund`. See MAINNET.md and COMPLIANCE.md.
- Tests: test/tiers.fee.test.js; live: `node e2e/live-tiers.js` (spends test DOGE from the test player).
- v3 0x5F86…04A4 paused and drained into v4 (scripts/arcade-v3-withdraw.js). Deploying v4 cost ~3.1 test DOGE.

## SheriffArcade v5 (LIVE on DogeOS Chikyu TESTNET since 2026-11-28, 0x861051870A41d444831E3964a51B7e6b573E29E0)
- Contract `v5/contracts/SheriffArcadeV5.sol` (tests: `node --test v5/test/*.test.js`, ganache/shanghai; deployed build: osaka). v4 is paused and drained.
- Split roles, separate keys in `.secrets/` (never printed): owner `dogeos-v5-owner.json` (temporary, hand over to a hardware wallet/Safe before
  mainnet — MAINNET.md §2b), guardian `dogeos-v5-guardian.json` (pause only), resolver `dogeos-v5-resolver.json` (the server signs results/losses/
  expiries with this one; `RESOLVER_KEY_FILE`), voucher signer `dogeos-v5-voucher.json` (EIP-712 entry passes; `VOUCHER_KEY_FILE`), fee wallet
  `dogeos-v5-fees.json` (receives `sweepFees`, anyone can trigger it).
- Entry: `POST /voucher {player, tier, ageConfirmed, termsVersion}` → server runs the eligibility checks and signs `Entry(player,tier,flags,region,
  expiry,nonce)`; the dApp calls `enter(tier, flags, region, expiry, sig)`. Player protections: `settle(runId)` pays a posted win to the player after
  1 day; `refundUnresolved(runId)` returns the fee if a run was never resolved after runTtl + 3 days; failed pushes are kept in `owed` → `withdrawOwed()`.
- Daily payout ceiling 20 DOGE (on-chain); `setConfig/setTiers/setDailyCap/setTimelockDelay/withdraw` only via `schedule` → `execute` after 1 h.
- Server: `ARCADE_VERSION` follows `src/network.js` (`arcadeVersion: 5`); stale open runs are expired as losses every `SWEEP_INTERVAL_MS`
  (default 5 min; `SWEEP=0` disables). Ops scripts: `v5/ops/01-fund.js`, `02-deploy.js [--verify-only]`, `03-migrate.js`; tx log `v5/ops/txlog.md`.

## Builds, reward-server URL, deploy churn (Nov 2026)
- `scripts/build-pages.sh` rebuilds both Pages files (index.html free game, play-dapp.html) from source into /workspace/sheriff-pixel-pages. `game/game.js` is the one game source (copied to /workspace/sheriffpixel-game for the free build).
- Tunnel URL: `scripts/publish-api-url.sh` now commits rewards-api.json to the **rewards-api** branch (dedicated clone /workspace/sheriff-pixel-api), not to main, so a tunnel change no longer triggers a GitHub Pages build. play-dapp.html reads `window.REWARDS_API_SOURCES` = raw.githubusercontent.com/REICs550/sheriff-pixel/rewards-api/rewards-api.json (CORS *, cache-busted) + same-origin rewards-api.json (stale fallback); newest `updated` wins.
- Tests: `npm test` (now a glob; Node 22+ no longer accepts a bare directory). devDeps ganache/playwright may need `npm install`.
