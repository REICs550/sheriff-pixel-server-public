# SheriffArcade v4 → v5 migration plan (TESTNET)

## EXECUTED 2026-11-28 on DogeOS Chikyu TESTNET (Eric approved 15:28 CST)
- v5 = `0x861051870A41d444831E3964a51B7e6b573E29E0` (osaka, solc 0.8.39, bytecode + config verified on-chain by `v5/ops/02-deploy.js --verify-only`).
- Roles (all keys on the box in `.secrets/`, mode 600, never printed): owner `0xd36D70C0FACE3657417154bFE80139D8c9885a6E` (`dogeos-v5-owner.json`),
  pause guardian `0x92d2670f3adC230C4037b576B1E680a4A71C0866` (`dogeos-v5-guardian.json`), resolver `0x9A09a665582b690481a149D99335eD350126aB09`
  (`dogeos-v5-resolver.json`), voucher signer `0xAa1F183ED17b102D5947197AC19d90f06e1E03B1` (`dogeos-v5-voucher.json`), fee recipient
  `0x5496e08d5e1DccC38Bcb67356aE46299Ab008DD6` (`dogeos-v5-fees.json`).
- Numbers: daily payout ceiling 20 DOGE, timelock 1 h, settleDelay 1 day, refundGrace 3 days, tiers 1/2/5 x1/x2/x5, 1% fee.
- Funding: RewardPool `withdraw(9.5)` → owner/resolver/guardian gas. v4 had **no open runs** (`reserved = 0`), then `setPaused(true)`, `sweepFees`,
  `withdraw(27.14)` and 28.90 test DOGE sent to v5 (`v5/ops/03-migrate.js`, aborts if any v4 run is open). Every tx hash: `v5/ops/txlog.md`.
- Server + dApp switched (`src/arcade-v5.js`, `src/voucher.js`, `POST /voucher`, sweeper), terms `2026-11-28b`, Pages rebuilt; live e2e passed.
- **Still open:** owner handoff to a hardware wallet / Safe (section 4) before any mainnet; guardian drill; resolver rotation drill.

The original plan follows for reference.

## 0. Before anything
- Decide the role addresses (below). Owner should NOT be the box hot wallet: use a hardware wallet (Ledger/Trezor via MetaMask) or a Safe multisig
  if Safe is available on DogeOS; otherwise a hardware wallet now and Safe later via `transferOwnership` → `acceptOwnership` (two-step).
- Generate two new hot keys on the box (never printed): `.secrets/resolver-v5.json` (posts results, needs ~1 test DOGE for gas) and
  `.secrets/voucher-v5.json` (signs vouchers, needs no funds).
- Fund the deployer with ~6 test DOGE (deploy ≈ 5.5–6 DOGE of L1 data fee). The faucet is reCAPTCHA-gated (1 claim/24 h) so Eric has to claim by hand,
  or free up DOGE already on testnet (below).

## 1. Deploy v5 (from the deployer = future owner, or from the box and hand over with two-step ownership)
Constructor: `chainId = 6281971`, config = v4 numbers + `settleDelay = 1 day`, `refundGrace = 3 days`, tiers 1/2/5 DOGE x1/x2/x5,
roles `{resolver, voucherSigner, pauseGuardian, feeRecipient}`, `dailyCap = 20 DOGE` (matches today's server payout budget), `timelockDelay`
(testnet: 1 h; mainnet: ≥ 24 h). Verify on Blockscout; record in `contracts/build/arcade-v5-deployment.json`.

## 2. Pause v4 and drain it safely
1. `v4.setPaused(true)` (hot wallet = v4 owner) → no new entries. Players with open runs can still finish: the server keeps resolving v4 runs
   (pause in v4 only blocks `enter`).
2. Wait ≥ 30 min (v4 runTtl) and run `expire` on stale runs; ask/wait for players to sign any posted results (v4 has no settle — a never-signed
   result keeps its reserve; refund those via `refund()` only if still Open, otherwise wait or accept they stay reserved).
3. `v4.sweepFees()` then `v4.withdraw(v4.available())` to the owner. Today: v4 balance 27.19 test DOGE (minus whatever is reserved).
4. Optional (needs Eric's OK): the retired RewardPool still holds 9.5 test DOGE, owned by the hot wallet → `withdraw` returns it.

## 3. Fund v5 + switch the server (staged)
1. Fund v5 with the drained pool (send to the contract / `fund()`).
2. Server: apply `drafts/` (voucher endpoint, v5 adapter, sweeper), `ARCADE_ADDRESS=<v5>`, new key files; keep v4 adapter running read-only for late v4 runs.
3. dApp: rebuild with the v5 selectors/decoders (`SERVER-AND-DAPP-CHANGES.md`), bump `TERMS_VERSION` (new settle/refund wording), run the
   e2e suite against a local debug build, then publish.
4. Live smoke test with one Deputy run (voucher → enter → win → accept) and one forfeit, like phase 1.

## 4. After
- Owner → hardware wallet / Safe via two-step transfer if deployed from the box. Remove the old v4 owner key's privileges by leaving v4 paused.
- Guardian drill: pause + unpause once. Rotate the resolver key once with `setRoles` to prove the runbook.
- Timelocked changes appear as `OpScheduled` events: the dApp/terms page can show "pending rule changes" so players get the full delay as notice.

## Rollback
v5 can be paused by the guardian at any time; refunds still work while paused. v4 can be unpaused (its funds would need to be sent back).

## Decisions needed from Eric
1. **Owner**: hardware wallet address (which device?) or Safe (signers + threshold)? Until then: deploy from the box and transfer later?
2. **Pause guardian**: which address (e.g. Eric's phone wallet)? It can only pause.
3. **Fee recipient**: which address gets the 1% house fee?
4. **Resolver / voucher signer**: OK to create two new box hot keys (separate from today's hot wallet)?
5. **Numbers**: daily cap (20 DOGE?), timelock delay (testnet 1 h? mainnet 24–48 h), settleDelay (1 day?), refundGrace (3 days?).
6. **Funding**: ~6 test DOGE for deploy — claim from the faucet by hand, or OK to withdraw the 9.5 DOGE from the old RewardPool?
7. **Go/no-go** for step 1 (deploy to testnet) — nothing is deployed until you say so.
