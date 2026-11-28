# SheriffArcade v4 → v5 migration plan (TESTNET; nothing here has been executed)

v5 is **not deployed**. These steps need Eric's go-ahead and the role decisions at the bottom. Mainnet stays off until DogeOS mainnet launches.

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
