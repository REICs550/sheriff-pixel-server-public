// SheriffArcade v4 chain adapter (entry tiers + 1% house fee): verify a paid run, post its verified result on-chain. Default network is Chikyu testnet.
const fs = require('fs'); const path = require('path'); const { ethers } = require('ethers'); const d = require('./dogeos');
const ARCADE_ABI = [
  'function runs(uint256) view returns (address player, uint64 startedAt, uint8 status, uint8 orbs, uint8 hits, uint8 tier, uint32 timeSec, uint128 fee, uint128 reward, uint128 houseFee, uint128 reserve)',
  'function runTtl() view returns (uint256)', 'function entryFee() view returns (uint256)', 'function maxReward() view returns (uint256)', 'function houseFeeBps() view returns (uint256)',
  'function paused() view returns (bool)', 'function available() view returns (uint256)', 'function activeRun(address) view returns (uint256)', 'function reserved() view returns (uint256)',
  'function feesAccrued() view returns (uint256)', 'function feeRecipient() view returns (address)', 'function tierCount() view returns (uint256)',
  'function tierInfo(uint8) view returns (uint256 fee, uint256 multX100, bool enabled, uint256 maxGross, uint256 maxNet)',
  'function quote(uint8 orbs, uint32 timeSec, uint8 hits) view returns (uint256 total, uint256 base, uint256 orbBonus, uint256 timeBonus, uint256 damagePenalty)',
  'function quoteTier(uint8 tier, uint8 orbs, uint32 timeSec, uint8 hits) view returns (uint256 gross, uint256 houseFee, uint256 net)',
  'function pendingOf(address) view returns (uint256 runId, uint8 status, uint256 reward, uint8 orbs, uint32 timeSec, uint8 hits, bool expired, uint8 tier, uint256 houseFee)',
  'function submitResult(uint256 runId, uint8 orbs, uint32 timeSec, uint8 hits)', 'function refund(uint256 runId)', 'function sweepFees() returns (uint256)',
  'function acceptReward(uint256 runId, uint8 orbs, uint32 timeSec, uint8 hits, uint256 amount)',
  'function acknowledgeForfeit(uint256 runId)', 'function expire(uint256 runId)', 'function enter(uint8 tier) payable returns (uint256)',
  'event RunStarted(uint256 indexed runId, address indexed player, uint256 fee, uint8 tier)',
  'event ResultPosted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward, uint256 houseFee)',
  'event RunCompleted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward, uint256 houseFee)',
  'event RunForfeited(uint256 indexed runId, address indexed player, uint256 fee, bool signedByPlayer)',
  'event RunRefunded(uint256 indexed runId, address indexed player, uint256 fee)',
];
const ST = { None: 0, Open: 1, Finished: 2, Completed: 3, Forfeited: 4, Refunded: 5 };
const loadArcadeDeployment = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contracts', 'build', 'arcade-deployment.json'), 'utf8'));
const doge = w => Number(BigInt(w) / 10n ** 12n) / 1e6;
function createArcadeChain({ provider, signer, contract, address, wait = true } = {}) {
  provider ||= new ethers.JsonRpcProvider(d.RPC);
  if (!contract) { signer ||= new ethers.Wallet(JSON.parse(fs.readFileSync(d.WALLET_FILE, 'utf8')).privateKey, provider);
    contract = new ethers.Contract(address || process.env.ARCADE_ADDRESS || d.net?.arcadeAddress || loadArcadeDeployment().address, ARCADE_ABI, signer); }
  let ttl = null, q = Promise.resolve();
  return {
    address: () => contract.target,
    async getRun(runId) {
      await d.assertChain(provider);
      const [r, t, blk] = await Promise.all([contract.runs(BigInt(runId)), ttl ?? contract.runTtl(), provider.getBlock('latest')]);
      ttl = t; const startedAt = Number(r.startedAt) * 1000; const s = Number(r.status);
      return { player: r.player, startedAt, status: s, tier: Number(r.tier), feeWei: r.fee.toString(), reserveWei: r.reserve.toString(), settled: s !== ST.Open, finished: s === ST.Finished, forfeited: s === ST.Forfeited, refunded: s === ST.Refunded, expiresAt: startedAt + Number(t) * 1000, chainNow: Number(blk.timestamp) * 1000 };
    },
    async quote(orbs, timeSec, hits, tier = 0) { // breakdown scaled by the tier multiplier; fee = 1% of gross; total = net to the player
      const [r, t, f] = await Promise.all([contract.quote(orbs, timeSec, hits), contract.tierInfo(tier), contract.quoteTier(tier, orbs, timeSec, hits)]);
      const m = t.multX100, sc = v => doge(v * m / 100n);
      return { totalWei: f.net.toString(), total: doge(f.net), grossWei: f.gross.toString(), gross: doge(f.gross), houseFeeWei: f.houseFee.toString(), houseFee: doge(f.houseFee),
        tier: Number(tier), mult: Number(m) / 100, unscaled: doge(r.total), base: sc(r.base), orbBonus: sc(r.orbBonus), timeBonus: sc(r.timeBonus), damagePenalty: sc(r.damagePenalty) }; },
    async tiers() { const n = Number(await contract.tierCount()); const out = [];
      for (let i = 0; i < n; i++) { const t = await contract.tierInfo(i); out.push({ index: i, feeWei: t.fee.toString(), fee: doge(t.fee), mult: Number(t.multX100) / 100, enabled: t.enabled, maxGross: doge(t.maxGross), maxNet: doge(t.maxNet), maxNetWei: t.maxNet.toString() }); }
      return out; },
    async pool() { const [a, r, f, fb, p] = await Promise.all([contract.available(), contract.reserved(), contract.feesAccrued(), contract.houseFeeBps(), contract.paused()]);
      return { available: doge(a), availableWei: a.toString(), reserved: doge(r), feesAccrued: doge(f), houseFeeBps: Number(fb), paused: p }; },
    refund: runId => (q = q.catch(() => {}).then(async () => { await d.assertChain(provider); const tx = await contract.refund(BigInt(runId)); if (wait) await tx.wait(1, 120000); return { txid: tx.hash, url: d.txUrl(tx.hash) }; })),
    async pending(player) { const r = await contract.pendingOf(player);
      return { runId: r.runId.toString(), status: ['none', 'open', 'awaiting_signature', 'completed', 'forfeited', 'refunded'][Number(r.status)], rewardWei: r.reward.toString(), reward: doge(r.reward), orbs: Number(r.orbs), timeSec: Number(r.timeSec), hits: Number(r.hits), expired: r.expired, tier: Number(r.tier), houseFeeWei: r.houseFee.toString(), houseFee: doge(r.houseFee) }; },
    submitResult: (runId, orbs, timeSec, hits) => (q = q.catch(() => {}).then(async () => { // serialize resolver txs (nonces)
      await d.assertChain(provider);
      const tx = await contract.submitResult(BigInt(runId), orbs, timeSec, hits); let rewardWei = null, houseFeeWei = null;
      if (wait) { const rc = await tx.wait(1, 120000); if (rc && rc.status !== 1) throw new Error('tx reverted ' + tx.hash);
        for (const l of rc?.logs || []) { try { const e = contract.interface.parseLog(l); if (e?.name === 'ResultPosted') { rewardWei = e.args.reward.toString(); houseFeeWei = e.args.houseFee.toString(); } } catch {} } }
      return { txid: tx.hash, url: d.txUrl(tx.hash), rewardWei, houseFeeWei };
    })),
  };
}
module.exports = { ARCADE_ABI, ST, createArcadeChain, loadArcadeDeployment };
