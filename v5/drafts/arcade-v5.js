// DRAFT (v5): chain adapter with the same shape as src/arcade.js, for SheriffArcadeV5. Not used by the live server.
const { ethers } = require('ethers');
const ABI = [
  'function getRun(uint256) view returns (tuple(address player, uint64 startedAt, uint8 status, uint8 orbs, uint8 hits, uint8 tier, uint96 fee, uint96 reserve, uint32 timeSec, uint16 cfgVer, uint16 multX100, uint96 reward, uint96 houseFee, uint48 resolvedAt))',
  'function cfg() view returns (tuple(uint128 base, uint128 perOrb, uint128 maxTimeBonus, uint128 hitPenalty, uint128 cap, uint32 parTime, uint32 zeroTime, uint32 minTime, uint32 runTtl, uint8 maxOrbs, uint8 maxHits, uint16 houseFeeBps, uint32 settleDelay, uint32 refundGrace))',
  'function configAt(uint16) view returns (tuple(uint128 base, uint128 perOrb, uint128 maxTimeBonus, uint128 hitPenalty, uint128 cap, uint32 parTime, uint32 zeroTime, uint32 minTime, uint32 runTtl, uint8 maxOrbs, uint8 maxHits, uint16 houseFeeBps, uint32 settleDelay, uint32 refundGrace))',
  'function tierCount() view returns (uint256)', 'function tierInfo(uint8) view returns (uint256 fee, uint256 multX100, bool enabled, uint256 maxGross, uint256 maxNet, uint256 minNet)',
  'function quoteTier(uint8,uint8,uint32,uint8) view returns (uint256 gross, uint256 houseFee, uint256 net)', 'function quoteRun(uint256,uint8,uint32,uint8) view returns (uint256 gross, uint256 houseFee, uint256 net)',
  'function available() view returns (uint256)', 'function reserved() view returns (uint256)', 'function feesAccrued() view returns (uint256)', 'function totalOwed() view returns (uint256)',
  'function paused() view returns (bool)', 'function dailyCap() view returns (uint256)', 'function dailyLeft() view returns (uint256)', 'function voucherNonce(address) view returns (uint64)', 'function owed(address) view returns (uint256)',
  'function pendingOf(address) view returns (uint256 runId, uint8 status, uint256 reward, uint8 tier, bool stale, bool settleable, bool refundable)',
  'function submitResult(uint256,uint8,uint32,uint8)', 'function submitLoss(uint256)', 'function expire(uint256)', 'function refund(uint256)',
  'event RunStarted(uint256 indexed runId, address indexed player, uint256 fee, uint8 tier, uint16 cfgVer, bytes8 region)',
  'event ResultPosted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward, uint256 houseFee)',
];
const ST = { None: 0, Open: 1, Finished: 2, Completed: 3, Forfeited: 4, Refunded: 5 };
function createArcadeV5({ address, signer, provider, wait = true }) {
  const c = new ethers.Contract(address, ABI, signer || provider); let q = Promise.resolve();
  const serial = fn => (q = q.catch(() => {}).then(fn)); // one resolver tx at a time (nonces)
  const send = async (m, ...a) => { const tx = await c[m](...a); if (wait) { const rc = await tx.wait(1, 120000); if (rc.status !== 1) throw new Error('reverted ' + tx.hash); } return { txid: tx.hash }; };
  return {
    contract: c, address: () => c.target,
    async getRun(runId) { const [r, blk] = await Promise.all([c.getRun(BigInt(runId)), (signer?.provider || provider).getBlock('latest')]); const cf = await c.configAt(r.cfgVer);
      const s = Number(r.status); return { player: r.player, status: s, tier: Number(r.tier), settled: s !== ST.Open, finished: s === ST.Finished, forfeited: s === ST.Forfeited,
        startedAt: Number(r.startedAt) * 1000, expiresAt: (Number(r.startedAt) + Number(cf.runTtl)) * 1000, chainNow: blk.timestamp * 1000, multX100: Number(r.multX100), cfgVer: Number(r.cfgVer) }; },
    quoteRun: (id, o, t, h) => c.quoteRun(BigInt(id), o, t, h),
    submitResult: (id, o, t, h) => serial(() => send('submitResult', BigInt(id), o, t, h)),
    submitLoss: id => serial(() => send('submitLoss', BigInt(id))),
    expire: id => serial(() => send('expire', BigInt(id))),
    refund: id => serial(() => send('refund', BigInt(id))),
    dailyLeft: () => c.dailyLeft(),
  };
}
module.exports = { ABI, ST, createArcadeV5 };
