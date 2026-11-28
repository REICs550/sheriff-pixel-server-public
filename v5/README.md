# SheriffArcade v5 — LOCAL ONLY (not deployed)
- `contracts/SheriffArcadeV5.sol` — the contract (header comment lists every change vs v4).
- `npm test` (from this folder) — core + attack-simulation + drafts tests on in-process ganache (attack suite takes ~5 min).
- `npm run gas` — v4 vs v5 gas table (GAS.md). `npm run compile:osaka` — osaka compile check with solc 0.8.39.
- `drafts/` — server/dApp changes for v5 (not wired into the live game). `MIGRATION.md` — deploy/migration plan + decisions for Eric.
