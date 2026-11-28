# Sheriff Pixel — DogeOS mainnet launch checklist

DogeOS mainnet is **not live yet**. This repo is prepared so a mainnet cutover is a config-and-checklist job, not a rewrite. Until every item below is done, keep shipping **testnet only**.

**Do not** deploy a contract to any mainnet, **do not** move real funds, and **do not** point the live GitHub Pages site at mainnet, until this list is complete and you have explicitly decided to cut over.

The live site today is DogeOS **Chikyu testnet** (chain `6281971` / `0x5fdaf3`). `NETWORK` defaults to `testnet`. Rebuilding with that default must stay functionally identical to the current pages.

## What's already wired

- A single profile lives in `src/network.js`: `testnet` (current production values) and `mainnet` (placeholders marked TBD).
- Select it at build and at server start: `NETWORK=testnet` (default) or `NETWORK=mainnet`.
  - Pages: `NETWORK=… scripts/build-pages.sh` (and `scripts/build-dapp-page.py`).
  - Reward server: `NETWORK=…` in the environment (`scripts/run-server.sh` exports `NETWORK=${NETWORK:-testnet}`).
- The reward server **refuses to start** in mainnet mode unless every required value is set and a **separate** prize-wallet key path is provided. It will not fall back to `.secrets/dogeos-wallet.json` (the testnet hot wallet), and it will refuse if the file path or address is the testnet wallet.
- Per-payout and daily caps (`perPayoutMaxDoge`, `perAddressDailyDoge`, `globalDailyDoge`, plus arcade run caps) are per-network and overridable with env vars.
- Contract `--deploy` scripts refuse to run when `NETWORK` is not `testnet`, so a mainnet deploy cannot happen by accident.
- A mainnet page build also refuses until the public fields are filled (`requireWalletFile: false` — the page does not need the key).

## 1. Values to fill in

Set these on the **mainnet** profile (env vars are the preferred way; do not commit secrets). Leave the testnet profile alone.

| Setting | Env var | Testnet (already set) | Mainnet |
|---|---|---|---|
| Chain ID | `DOGEOS_CHAIN_ID` | `6281971` (`0x5fdaf3`) | **TBD** — official DogeOS mainnet chain id |
| RPC | `DOGEOS_RPC_URL` | `https://rpc.testnet.dogeos.com/` | **TBD** — production RPC |
| Explorer | `DOGEOS_EXPLORER` | `https://blockscout.testnet.dogeos.com` | **TBD** |
| Alt explorer | `DOGEOS_ALT_EXPLORER` | `https://dogeos-testnet.l2scan.co` | **TBD** |
| SheriffArcade address | `ARCADE_ADDRESS` | `0x861051870A41d444831E3964a51B7e6b573E29E0` (v5; v4 `0xf24E…E49a` and v3 paused and drained) | **TBD** — *new* v5 mainnet deploy; never reuse the testnet contract |
| Arcade version | `ARCADE_VERSION` | `5` | `5` |
| Owner (v5) | `ARCADE_OWNER_ADDRESS` | `0xd36D…5a6E` (box key, temporary) | **TBD** — hardware wallet or Safe, never a box key |
| Pause guardian (v5) | `PAUSE_GUARDIAN_ADDRESS` | `0x92d2…0866` | **TBD** — new key (e.g. Eric's phone wallet) |
| Resolver (v5) | `RESOLVER_ADDRESS` + `RESOLVER_KEY_FILE` | `0x9A09…aB09` / `.secrets/dogeos-v5-resolver.json` | **TBD** — new key file; server refuses testnet files/addresses |
| Voucher signer (v5) | `VOUCHER_SIGNER_ADDRESS` + `VOUCHER_KEY_FILE` | `0xAa1F…03B1` / `.secrets/dogeos-v5-voucher.json` | **TBD** — new key file, separate from the resolver |
| Daily payout ceiling (v5) | `DAILY_CAP_DOGE` | `20` | **TBD** |
| RewardPool address (if used) | `REWARD_POOL_ADDRESS` | `0x18518D55E095D2A57E32a9cAC799a57cd0367EB1` | **TBD** — only if that path is used |
| Prize wallet address | `PRIZE_WALLET_ADDRESS` | `0x443d46F05622590890b89866817B10Db6d233a2E` | **TBD** — a **new** mainnet wallet |
| Prize wallet key file | `DOGEOS_MAINNET_WALLET_FILE` or `PRIZE_WALLET_FILE` | `.secrets/dogeos-wallet.json` | **Required** — a different path, e.g. `.secrets/dogeos-mainnet-wallet.json` |
| DogeOS client ID | `DOGEOS_CLIENT_ID` | current public testnet client id | **TBD** — production client id from console.dogeos.com |
| Entry fee (DOGE) | `ENTRY_FEE_DOGE` | `1` | **TBD** |
| Reward cap (x1 formula) | `REWARD_CAP_DOGE` | `2` | **TBD** |
| Per-payout max (net, after tier x fee) | `PER_PAYOUT_MAX_DOGE` | `10` (top tier max net is 9.9; tiers above the cap are not offered) | **TBD** |
| Daily cap per address | `PER_ADDRESS_DAILY_DOGE` | `1` | **TBD** |
| Global daily cap | `GLOBAL_DAILY_DOGE` | `20` | **TBD** |
| Arcade runs / address / day | `ARCADE_RUNS_PER_ADDRESS_DAILY` | `10` | **TBD** |
| Arcade runs / day (global) | `ARCADE_RUNS_GLOBAL_DAILY` | `60` | **TBD** |
| Entry tiers | `ARCADE_TIERS` (JSON array `[{name, feeDoge, mult, enemySpeed, aggro, drawWindow, fakeOut}]`) | Deputy 1 (x1), Sheriff 2 (x2, bandits 1.25x, draw window 88%), Marshal 5 (x5, bandits 1.5x, draw window 76%) | **TBD** — size so the pool covers several open top-tier runs (each reserves `cap x mult`) |
| Highest tier offered (responsible-play cap) | `ARCADE_MAX_TIER` | `2` | **TBD** — start low (e.g. `0` or `1`) |
| House fee on winnings | `HOUSE_FEE_BPS` | `100` (1%); contract ceiling 500 | `100` unless legal review says otherwise |
| Fee recipient | `FEE_RECIPIENT` | hot wallet `0x443d…3a2E` | **TBD** — a separate mainnet fee wallet; the server refuses the testnet hot wallet |
| Daily paid entries per wallet | `ARCADE_ENTRIES_PER_ADDRESS_DAILY` | `20` (0 = off) | **TBD** |
| Region blocking mode | `GEO_MODE` (`off`/`monitor`/`enforce`) | `monitor` (report only) | **must be `enforce`** — the server refuses mainnet otherwise |
| Location source | `GEO_LOOKUP` (`none`/`ipwho`), `GEO_COUNTRY_HEADERS` | `ipwho` (free ipwho.is lookup), no trusted headers | Prefer a CDN country/region header (e.g. Cloudflare `cf-ipcountry` + `cf-region-code`) set in `GEO_COUNTRY_HEADERS`; keep `ipwho` as fallback or use a paid geo-IP with an SLA |
| Blocked lists | `GEO_BLOCKED_COUNTRIES`, `GEO_BLOCKED_REGIONS` (`US-WA`, …) | defaults in `src/geo.js` | **Attorney must approve** (see COMPLIANCE.md) |
| Unknown location | `GEO_FAIL_CLOSED` | off in monitor, on in enforce | on |
| Terms version | `TERMS_VERSION` in `src/network.js` | `2026-11-26` | bump on any material change to `terms.html` so players re-accept |

Optional arcade formula (must match the deployed contract): `BASE_REWARD_DOGE`, `PER_ORB_DOGE`, `MAX_TIME_BONUS_DOGE`, `HIT_PENALTY_DOGE`.

### v4 tiers and fee (what changed)

- `enter(uint8 tier)` takes the tier; `msg.value` must equal that tier's fee exactly. Each run stores its tier, fee and **reserve** (`cap x mult`); a payout can never exceed its own reserve, so changing config or tiers with open runs is safe.
- Winnings = formula x tier multiplier. House fee = `houseFeeBps` of winnings (1%). The player signs `acceptReward(..., net)`; the fee is booked to `feesAccrued` and `sweepFees()` (anyone may call) sends it to `feeRecipient`. `available()` excludes reserved runs and unswept fees, so the owner can't withdraw them.
- Failed runs: entry fee stays in the pool; no house fee.
- `refund(runId)` (resolver/owner) returns the entry of an OPEN run — use it for entries from blocked regions, cap hits, or server faults. Admin endpoint: `POST /admin/refund {runId}` (Bearer `ADMIN_TOKEN`).
- Server: `GET /eligibility?player=` (pre-payment check: region, terms version, entry limit, tiers under the per-payout cap / daily budget / pool cover). `/session` re-checks region, requires `{termsVersion, ageConfirmed:true}`, verifies the paid amount matches the on-chain tier, and counts the entry. `/claim` enforces the per-payout cap on the net amount and records daily payouts and fees.
- `scripts/arcade-contract.js` builds the constructor args from the **testnet** profile. A mainnet deploy must build `Config`, `Tier[]` and `feeTo` from the filled mainnet profile in its own reviewed script.
- Deploy cost note: deploying the ~15 KB contract cost ~3.1 test DOGE on Chikyu (mostly rollup data fee); budget for it on mainnet.

Compliance items (age gate, terms, region blocking, responsible play) are tracked in **[COMPLIANCE.md](COMPLIANCE.md)** — an attorney review is required before mainnet.

## 2. Prize wallet (do this first, off the testnet key)

1. Generate a **new** key. Do not copy, derive, or reuse `.secrets/dogeos-wallet.json`.
2. Store it as `.secrets/dogeos-mainnet-wallet.json` (mode `0600`, already gitignored). Put the public address in `PRIZE_WALLET_ADDRESS` and in a public `DOGEOS_MAINNET_ADDRESS.txt` if you want a non-secret record.
3. Prefer a hardware-backed or KMS key once real value is involved; keep only a small hot-wallet float, with the rest in cold storage, plus alerts on low balance and unexpected outflow.
4. The server will exit if this file is missing, if its path is the testnet file, or if the address matches the testnet hot wallet.

## 2b. v5 roles and owner handoff (required before mainnet)

On testnet the v5 owner is a key on the box (`.secrets/dogeos-v5-owner.json`) — acceptable only for test DOGE. Before mainnet (and ideally soon on testnet):
1. Pick the owner: a hardware wallet (Ledger/Trezor through MetaMask) or a Safe multisig if Safe is available on DogeOS (e.g. 2-of-3).
2. From the current owner: `transferOwnership(<new owner>)`; from the new owner: `acceptOwnership()` (two-step; nothing changes until accepted).
3. Check `owner()` on the explorer, then securely delete `.secrets/dogeos-v5-owner.json` (it no longer holds any role).
4. Guardian drill: guardian `pause()`, owner `unpause()`. Resolver rotation drill: owner `setRoles(...)` with a new resolver key, update `RESOLVER_KEY_FILE`.
5. Mainnet: all four role keys must be new (the server refuses testnet key files/addresses and a shared resolver/voucher key); timelock ≥ 24 h.

## 3. Contract deploy steps (only after mainnet RPC exists)

Do **not** run these until DogeOS mainnet is live, the chain id and RPC are confirmed, and the prize wallet is funded with a carefully limited amount.

1. Legal/compliance review (section 4 and COMPLIANCE.md) must already have a written go-ahead from an attorney.
2. Confirm `NETWORK=mainnet` plus every row in the table above, including the official chain id and RPC.
3. Update the on-chain testnet guards in `contracts/SheriffArcade.sol` and `contracts/RewardPool.sol` (they currently require chain id `6281971`) so a mainnet deploy uses the official mainnet chain id. Review and test that change on a throwaway local chain first. **Do not** redeploy or overwrite the live testnet contracts.
4. The repo's `--deploy` scripts deliberately refuse `NETWORK=mainnet`. A mainnet deploy should be a reviewed, one-shot command (or a dedicated script) that:
   - uses the **mainnet** prize wallet, not the testnet key;
   - targets the official RPC;
   - writes a *new* deployment file (for example `contracts/build/arcade-deployment-mainnet.json`), never overwriting the testnet `arcade-deployment.json`;
   - verifies `eth_chainId` matches the official mainnet id **before** sending;
   - records the tx hash and the explorer URL.
5. Set `ARCADE_ADDRESS` (and `REWARD_POOL_ADDRESS` if used) to the new addresses.
6. Fund the arcade pool with a limited float; confirm `available()` covers reserved rewards.
7. Run a dry end-to-end play on mainnet with a tiny entry fee (or a staging fee) before any public listing.

## 4. Security review

- Legal: paying real DOGE for game results can be gambling, a sweepstakes, or money transmission depending on jurisdiction. Get advice. Add ToS, age gating, and tax/KYC handling if required.
- Anti-cheat: current checks are plausibility, not proof. Before real value, add stronger verification (replay, authoritative server, device/IP reputation, captcha).
- Persistence: `data/state-*.json` is a local file. Use durable, atomic storage (Postgres/Redis) so used tokens and caps survive restarts.
- Key custody: separate mainnet prize wallet, limited float, monitoring, a kill switch (`paused()` on the contract, `PAYOUT_MODE=manual`, or stop the server).
- Start mainnet payouts in `PAYOUT_MODE=manual` or with conservative caps; raise them only after the first days look clean.
- CORS, admin token, and session secret must be production-grade. Do not reuse testnet `SESSION_SECRET` / `ADMIN_TOKEN`.
- Re-run unit + e2e tests, plus a mainnet-staging pass, after filling the profile.

## 5. Stable hosting and domain

- Replace the ephemeral Pinggy tunnel with a stable origin (a reserved domain or a durable host such as a small VM / Render / Fly) over HTTPS.
- Point `REWARDS_API` / the `rewards-api` branch at that origin. Do not rely on a URL that changes hourly.
- Put the dApp on a stable HTTPS origin as well (GitHub Pages is fine if you accept its limits; a custom domain is better for wallet-origin allowlists).
- Update DogeOS / MyDoge origin allowlists for the production origin before traffic moves.

## 6. Listing update

- When MyDoge / DogeOS dApp listing is opened for mainnet, submit the **mainnet** origin, chain id, and contract address — not the testnet ones.
- Keep the testnet listing clearly labeled testnet until you retire it.
- Confirm the in-app wallet injects on that origin (per-origin injection).

## 7. Cutover (when you are actually ready)

1. Fill every TBD (env or a reviewed edit of the mainnet profile).
2. `NETWORK=mainnet npm test` and a staging e2e pass against the official RPC (small amounts).
3. `NETWORK=mainnet scripts/build-pages.sh` — confirm the banner, chain id, RPC, and arcade address on the built page before publishing.
4. Start the reward server with `NETWORK=mainnet`, the separate prize-wallet path, and a dedicated state file (`state-dogeos-mainnet.json`; the testnet `state-dogeos.json` is left untouched).
5. Publish pages only after the server is healthy and `/health` reports the mainnet network name.
6. Watch the first payouts on the explorer. Keep a kill switch handy.

## 8. Rollback plan

If anything looks wrong after a mainnet publish:

1. **Pause immediately:** call `paused()` on the arcade (owner), and/or stop the reward server, and/or set `PAYOUT_MODE=manual`.
2. **Point the site back at testnet:** rebuild with `NETWORK=testnet` (default) and the last known-good testnet `ARCADE_ADDRESS` / client id, restore the previous `REWARDS_API` if you changed it, and push that known-good Pages commit (or revert the cutover commit).
3. **Do not** drain or migrate mainnet funds in a hurry. Leave the mainnet contract paused, keep the prize-wallet key offline, and review txs before any further movement.
4. The testnet hot wallet, testnet contracts, and `data/state-dogeos.json` should still be intact; testnet can come back up independently of mainnet state.

Until official DogeOS mainnet parameters exist, the only supported mode remains **testnet**.
