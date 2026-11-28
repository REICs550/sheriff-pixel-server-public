# Gas: SheriffArcade v4 vs v5 (local ganache, shanghai, optimizer 200 runs) — `node scripts/gas-compare.js`

| Operation | v4 gas | v5 gas | change |
|---|---:|---:|---:|
| deploy | 3,158,498 | 5,445,932 | 72.4% |
| enter (first run of a wallet) | 156,972 | 171,111 | 9.0% |
| submitResult (first) | 78,632 | 99,489 | 26.5% |
| acceptReward (first) | 70,454 | 71,327 | 1.2% |
| enter (repeat run of a wallet) | 156,972 | 153,994 | -1.9% |
| submitResult (repeat) | 78,632 | 82,389 | 4.8% |
| acceptReward (repeat) | 53,354 | 54,227 | 1.6% |
| acknowledgeForfeit | 35,143 | 33,631 | -4.3% |
| refund (operator) | 48,381 | 47,144 | -2.6% |
| expire (stale run) | 37,005 | 39,188 | 5.9% |
| settle (v5 only, third party) | — | 57,740 | new |
| refundUnresolved (v5 only) | — | 49,229 | new |
| submitLoss (v5 only) | — | 36,929 | new |

- "first" = a wallet's first run (fresh storage slots); "repeat" = steady state. v5 runs use 3 storage slots (v4: 4), which pays for most of the
  voucher's ecrecover (~6–8k gas) and the extra daily-cap write in submitResult (first resolve of a day costs ~17k more; later ones ~+4k).
- On DogeOS execution gas is almost free at testnet prices (0.01568 gwei → 200k gas ≈ 0.000003 DOGE). The real cost per tx is the L1 data fee
  (~0.03 test DOGE per v4 tx). v5's enter carries a 65-byte voucher plus 3 words more calldata, so expect a slightly higher L1 fee on enter only.
- Deploy: v4 3.16M gas / 15 KB cost 3.1 test DOGE on Chikyu (almost all L1 data). v5 initcode is 27.2 KB (runtime 22.6 KB, under the 24 KB
  EIP-170 limit) → budget **~5.5–6 test DOGE** for the deploy.
- Compiled for osaka with solc 0.8.39 (`npm run compile:osaka`): builds clean, 0 warnings, runtime 22,616 bytes; uses PUSH0/MCOPY (supported on DogeOS);
  no SELFDESTRUCT, PREVRANDAO, blob or BLS opcodes/precompiles; only ecrecover. Tests run the shanghai build because ganache 7.9 can't execute cancun/osaka.
