// SheriffArcade v3 chain adapter: verify a paid run, post its verified result on-chain. Default network is Chikyu testnet.
const fs = require('fs'); const path = require('path'); const { ethers } = require('ethers'); const d = require('./dogeos');
const ARCADE_ABI = [
  'function runs(uint256) view returns (address player, uint64 startedAt, uint8 status, uint8 orbs, uint8 hits, uint32 timeSec, uint128 fee, uint128 reward)',
  'function runTtl() view returns (uint256)', 'function entryFee() view returns (uint256)', 'function maxReward() view returns (uint256)',
  'function paused() view returns (bool)', 'function available() view returns (uint256)', 'function activeRun(address) view returns (uint256)',
  'function quote(uint8 orbs, uint32 timeSec, uint8 hits) view returns (uint256 total, uint256 base, uint256 orbBonus, uint256 timeBonus, uint256 damagePenalty)',
  'function pendingOf(address) view returns (uint256 runId, uint8 status, uint256 reward, uint8 orbs, uint32 timeSec, uint8 hits, bool expired)',
  'function cfg() view returns (uint128 entryFee, uint128 base, uint128 perOrb, uint128 maxTimeBonus, uint128 hitPenalty, uint128 cap, uint32 parTime, uint32 zeroTime, uint32 minTime, uint32 runTtl, uint8 maxOrbs, uint8 maxHits)',
  'function submitResult(uint256 runId, uint8 orbs, uint32 timeSec, uint8 hits)',
  'function acceptReward(uint256 runId, uint8 orbs, uint32 timeSec, uint8 hits, uint256 amount)',
  'function acknowledgeForfeit(uint256 runId)', 'function expire(uint256 runId)', 'function enter() payable returns (uint256)',
  'event RunStarted(uint256 indexed runId, address indexed player, uint256 fee)',
  'event ResultPosted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward)',
  'event RunCompleted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward)',
  'event RunForfeited(uint256 indexed runId, address indexed player, uint256 fee, bool signedByPlayer)',
];
const ST = { None: 0, Open: 1, Finished: 2, Completed: 3, Forfeited: 4 };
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
      return { player: r.player, startedAt, status: s, settled: s !== ST.Open, finished: s === ST.Finished, forfeited: s === ST.Forfeited, expiresAt: startedAt + Number(t) * 1000, chainNow: Number(blk.timestamp) * 1000 };
    },
    async quote(orbs, timeSec, hits) { const r = await contract.quote(orbs, timeSec, hits);
      return { totalWei: r.total.toString(), total: doge(r.total), base: doge(r.base), orbBonus: doge(r.orbBonus), timeBonus: doge(r.timeBonus), damagePenalty: doge(r.damagePenalty) }; },
    async pending(player) { const r = await contract.pendingOf(player);
      return { runId: r.runId.toString(), status: ['none', 'open', 'awaiting_signature', 'completed', 'forfeited'][Number(r.status)], rewardWei: r.reward.toString(), reward: doge(r.reward), orbs: Number(r.orbs), timeSec: Number(r.timeSec), hits: Number(r.hits), expired: r.expired }; },
    submitResult: (runId, orbs, timeSec, hits) => (q = q.catch(() => {}).then(async () => { // serialize resolver txs (nonces)
      await d.assertChain(provider);
      const tx = await contract.submitResult(BigInt(runId), orbs, timeSec, hits); let rewardWei = null;
      if (wait) { const rc = await tx.wait(1, 120000); if (rc && rc.status !== 1) throw new Error('tx reverted ' + tx.hash);
        for (const l of rc?.logs || []) { try { const e = contract.interface.parseLog(l); if (e?.name === 'ResultPosted') rewardWei = e.args.reward.toString(); } catch {} } }
      return { txid: tx.hash, url: d.txUrl(tx.hash), rewardWei };
    })),
  };
}
module.exports = { ARCADE_ABI, ST, createArcadeChain, loadArcadeDeployment };
