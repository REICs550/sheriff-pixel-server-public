# v5 server + dApp changes (DRAFT — not applied to the live game)

Everything here targets SheriffArcadeV5 and lives only in `v5/drafts/`. The live server (`src/`) and the published page keep using v4
until Eric approves the migration (see `../MIGRATION.md`).

## Server (`src/server.js`, `src/rewards.js`)
1. **New `POST /voucher`** `{ player, tier, ageConfirmed, termsVersion }` →
   run the existing `/eligibility` logic (geo region, entry/payout caps, pool state, self-limits) → `voucher.issue()` (drafts/voucher.js) →
   `{ tier, flags, region, expiry, nonce, sig }`. Rate-limited per IP and per wallet like `/session`. Logs region + terms version (no key).
2. **Keys** (each its own file under `.secrets/`, never printed): `RESOLVER_KEY_FILE` (hot, posts results/losses/expire, holds only gas),
   `VOUCHER_KEY_FILE` (hot, signs vouchers, holds nothing). Owner = hardware wallet or Safe (not on the box). Guardian = a second key Eric keeps on his phone wallet.
3. **Adapter**: swap `src/arcade.js` for `drafts/arcade-v5.js` (`getRun()` tuple instead of `runs()`, expiry from the run's own config version).
4. **Resolve losses explicitly**: when the client reports death/quit, the server calls `submitLoss(runId)` if the player didn't sign the forfeit within
   a few minutes; `drafts/sweeper.js` expires every stale open run. Otherwise players could collect `refundUnresolved` after runTtl + refundGrace.
5. **Daily cap awareness**: read `dailyLeft()` before resolving; if a result would exceed it, keep the claim queued and resolve after 00:00 UTC
   (contract would revert `daily cap`). Show it on `/eligibility` so the page can pause entries before the cap is hit.
6. `/claim` unchanged otherwise (still verifies the run on-chain first; M3 dedupe + atomic state already shipped in phase 1).

## dApp (`game/dapp-client.js`)
1. Pay flow: `POST /voucher` → `enter(tier, flags, region, expiry, sig)` with `value = tier fee` (new selector; the old `enter(uint8)` disappears).
   Voucher errors map to friendly copy (region, terms, caps). No voucher → no transaction prompt.
2. `pendingOf()` now returns `(runId, status, reward, tier, stale, settleable, refundable)`:
   - `settleable` → show "Collect reward" (calls `settle(runId)`; anyone may call it, it always pays the player).
   - `refundable` → show "Get my entry back" (`refundUnresolved(runId)`).
   - `owed(account) > 0` → show "Withdraw X test DOGE" (`withdrawOwed()`), for wallets that rejected a push payment.
3. Rules/terms copy: read `cfg()` (adds `settleDelay`, `refundGrace`) and `tierInfo()` (adds `minNet`) — the page already renders min–max from
   config and verifies on-chain (phase 1), so only the selector/decoder changes. Add: "If the operator never resolves your run, you can reclaim the entry after N days."
4. Paused copy: "Paused by the operator: entries and payouts are on hold; refunds still work."
