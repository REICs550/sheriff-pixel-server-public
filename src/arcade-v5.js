// SheriffArcade v5 chain adapter (same interface as src/arcade.js, plus submitLoss/expire/voucherNonce/sweep helpers).
// Signer = the v5 RESOLVER key (.secrets/dogeos-v5-resolver.json on testnet), never the owner key. Default network is Chikyu testnet.
const fs = require('fs'); const { ethers } = require('ethers'); const d = require('./dogeos'); const netmod = require('./network');
const CFG_T = 'tuple(uint128 base, uint128 perOrb, uint128 maxTimeBonus, uint128 hitPenalty, uint128 cap, uint32 parTime, uint32 zeroTime, uint32 minTime, uint32 runTtl, uint8 maxOrbs, uint8 maxHits, uint16 houseFeeBps, uint32 settleDelay, uint32 refundGrace)';
const ARCADE_V5_ABI = [
  'function getRun(uint256) view returns (tuple(address player, uint64 startedAt, uint8 status, uint8 orbs, uint8 hits, uint8 tier, uint96 fee, uint96 reserve, uint32 timeSec, uint16 cfgVer, uint16 multX100, uint96 reward, uint96 houseFee, uint48 resolvedAt))',
  `function cfg() view returns (${CFG_T})`, `function configAt(uint16) view returns (${CFG_T})`, 'function cfgVersion() view returns (uint16)',
  'function tierCount() view returns (uint256)', 'function tierInfo(uint8) view returns (uint256 fee, uint256 multX100, bool enabled, uint256 maxGross, uint256 maxNet, uint256 minNet)',
  'function quoteTier(uint8,uint8,uint32,uint8) view returns (uint256 gross, uint256 houseFee, uint256 net)', 'function quoteRun(uint256,uint8,uint32,uint8) view returns (uint256 gross, uint256 houseFee, uint256 net)',
  'function available() view returns (uint256)', 'function reserved() view returns (uint256)', 'function feesAccrued() view returns (uint256)', 'function totalOwed() view returns (uint256)',
  'function paused() view returns (bool)', 'function dailyCap() view returns (uint256)', 'function dailyLeft() view returns (uint256)', 'function voucherNonce(address) view returns (uint64)',
  'function owed(address) view returns (uint256)', 'function activeRun(address) view returns (uint256)', 'function nextRunId() view returns (uint256)',
  'function pendingOf(address) view returns (uint256 runId, uint8 status, uint256 reward, uint8 tier, bool stale, bool settleable, bool refundable)',
  'function resolver() view returns (address)', 'function voucherSigner() view returns (address)', 'function feeRecipient() view returns (address)', 'function owner() view returns (address)', 'function pauseGuardian() view returns (address)',
  'function submitResult(uint256,uint8,uint32,uint8)', 'function submitLoss(uint256)', 'function expire(uint256)', 'function refund(uint256)', 'function sweepFees() returns (uint256)',
  'event RunStarted(uint256 indexed runId, address indexed player, uint256 fee, uint8 tier, uint16 cfgVer, bytes8 region)',
  'event ResultPosted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward, uint256 houseFee)',
  'event RunCompleted(uint256 indexed runId, address indexed player, uint8 orbs, uint32 timeSec, uint8 hits, uint256 reward, uint256 houseFee, bool settledByThirdParty)',
  'event RunForfeited(uint256 indexed runId, address indexed player, uint256 fee, uint8 how)', 'event RunRefunded(uint256 indexed runId, address indexed player, uint256 fee, uint8 why)',
];
const ST = { None: 0, Open: 1, Finished: 2, Completed: 3, Forfeited: 4, Refunded: 5 };
const doge = w => Number(BigInt(w) / 10n ** 12n) / 1e6;
function createArcadeV5Chain({ provider, signer, contract, address, wait = true, net = netmod.loadNetwork() } = {}) {
  provider ||= new ethers.JsonRpcProvider(net.rpcUrl || d.RPC);
  if (!contract) {
    if (!signer) { const f = netmod.resolverKeyPath(net); if (!f || !fs.existsSync(f)) throw new Error('missing v5 resolver key file'); signer = new ethers.Wallet(JSON.parse(fs.readFileSync(f, 'utf8')).privateKey, provider); }
    contract = new ethers.Contract(address || net.arcadeAddress, ARCADE_V5_ABI, signer);
  }
  const cfgs = new Map(); const configAt = async v => { if (!cfgs.has(v)) cfgs.set(v, await contract.configAt(v)); return cfgs.get(v); };
  let q = Promise.resolve(); const serial = fn => (q = q.catch(() => {}).then(fn)); // serialize resolver txs (nonces)
  const send = async (m, ...a) => { await d.assertChain(provider); const tx = await contract[m](...a); let rc = null;
    if (wait) { rc = await tx.wait(1, 120000); if (rc && rc.status !== 1) throw new Error('tx reverted ' + tx.hash); } return { tx, rc, txid: tx.hash, url: d.txUrl(tx.hash) }; };
  const api = {
    version: 5, contract, address: () => contract.target,
    async getRun(runId) {
      await d.assertChain(provider);
      const [r, blk] = await Promise.all([contract.getRun(BigInt(runId)), provider.getBlock('latest')]);
      const s = Number(r.status); const c = s === ST.None ? null : await configAt(Number(r.cfgVer)); const startedAt = Number(r.startedAt) * 1000;
      return { player: r.player, startedAt, status: s, tier: Number(r.tier), feeWei: r.fee.toString(), reserveWei: r.reserve.toString(), settled: s !== ST.Open, finished: s === ST.Finished,
        forfeited: s === ST.Forfeited, expiresAt: c ? startedAt + Number(c.runTtl) * 1000 : 0, chainNow: blk.timestamp * 1000, multX100: Number(r.multX100), cfgVer: Number(r.cfgVer),
        orbs: Number(r.orbs), hits: Number(r.hits), timeSec: Number(r.timeSec), rewardWei: r.reward.toString(), houseFeeWei: r.houseFee.toString(), resolvedAt: Number(r.resolvedAt) * 1000 };
    },
    async quote(orbs, timeSec, hits, tier = 0) { // same shape as v4: breakdown scaled by the tier multiplier; total = net to the player
      const [c, t, f] = await Promise.all([contract.cfg(), contract.tierInfo(tier), contract.quoteTier(tier, orbs, timeSec, hits)]);
      const m = t.multX100, sc = v => doge(v * m / 100n);
      const tb = timeSec <= Number(c.parTime) ? c.maxTimeBonus : timeSec < Number(c.zeroTime) ? c.maxTimeBonus * BigInt(Number(c.zeroTime) - timeSec) / BigInt(Number(c.zeroTime) - Number(c.parTime)) : 0n;
      let total = c.base + c.perOrb * BigInt(orbs) + tb; const pen = c.hitPenalty * BigInt(hits); total = total > pen ? total - pen : 0n; if (total < c.base) total = c.base; if (total > c.cap) total = c.cap;
      return { totalWei: f.net.toString(), total: doge(f.net), grossWei: f.gross.toString(), gross: doge(f.gross), houseFeeWei: f.houseFee.toString(), houseFee: doge(f.houseFee),
        tier: Number(tier), mult: Number(m) / 100, unscaled: doge(total), base: sc(c.base), orbBonus: sc(c.perOrb * BigInt(orbs)), timeBonus: sc(tb), damagePenalty: sc(pen) };
    },
    async tiers() { const n = Number(await contract.tierCount()); const out = [];
      for (let i = 0; i < n; i++) { const t = await contract.tierInfo(i); out.push({ index: i, feeWei: t.fee.toString(), fee: doge(t.fee), mult: Number(t.multX100) / 100, enabled: t.enabled, maxGross: doge(t.maxGross), maxNet: doge(t.maxNet), minNet: doge(t.minNet) }); }
      return out; },
    async pool() { const [a, r, f, c, p, dl, ow] = await Promise.all([contract.available(), contract.reserved(), contract.feesAccrued(), contract.cfg(), contract.paused(), contract.dailyLeft(), contract.totalOwed()]);
      return { available: doge(a), availableWei: a.toString(), reserved: doge(r), feesAccrued: doge(f), houseFeeBps: Number(c.houseFeeBps), paused: p, dailyLeft: doge(dl), dailyLeftWei: dl.toString(), owed: doge(ow) }; },
    async pending(player) { const r = await contract.pendingOf(player); const run = r.runId > 0n ? await api.getRun(r.runId) : null; const ow = await contract.owed(player);
      return { runId: r.runId.toString(), status: ['none', 'open', 'awaiting_signature', 'completed', 'forfeited', 'refunded'][Number(r.status)], rewardWei: r.reward.toString(), reward: doge(r.reward),
        orbs: run ? run.orbs : 0, timeSec: run ? run.timeSec : 0, hits: run ? run.hits : 0, expired: r.stale, tier: Number(r.tier), houseFeeWei: run ? run.houseFeeWei : '0',
        settleable: r.settleable, refundable: r.refundable, owedWei: ow.toString(), owed: doge(ow) }; },
    voucherNonce: player => contract.voucherNonce(player),
    dailyLeft: () => contract.dailyLeft(),
    submitResult: (runId, orbs, timeSec, hits) => serial(async () => {
      const { rc, txid, url } = await send('submitResult', BigInt(runId), orbs, timeSec, hits); let rewardWei = null, houseFeeWei = null;
      for (const l of rc?.logs || []) { try { const e = contract.interface.parseLog(l); if (e?.name === 'ResultPosted') { rewardWei = e.args.reward.toString(); houseFeeWei = e.args.houseFee.toString(); } } catch {} }
      return { txid, url, rewardWei, houseFeeWei }; }),
    submitLoss: runId => serial(async () => { const { txid, url } = await send('submitLoss', BigInt(runId)); return { txid, url }; }),
    expire: runId => serial(async () => { const { txid, url } = await send('expire', BigInt(runId)); return { txid, url }; }),
    refund: runId => serial(async () => { const { txid, url } = await send('refund', BigInt(runId)); return { txid, url }; }),
    /** Close every open run past its runTtl (counts as a loss) so nobody waits out refundGrace and pool capacity is released.
     * Scans run ids from `fromId` (cheap: one getRun per id); returns the next id to start from (first still-open run). */
    async sweepStale(fromId = 1, log = () => {}) {
      const next = Number(await contract.nextRunId()); let firstOpen = null, closed = [];
      for (let id = fromId; id < next; id++) { const r = await api.getRun(id);
        if (r.status !== ST.Open) continue;
        if (r.chainNow > r.expiresAt) { try { const x = await api.expire(id); closed.push({ runId: id, txid: x.txid }); log('expired stale run ' + id + ' ' + x.txid); } catch (e) { log('expire ' + id + ' failed: ' + (e.shortMessage || e.message)); firstOpen ??= id; } }
        else firstOpen ??= id; }
      return { next: firstOpen ?? next, closed }; },
  };
  return api;
}
module.exports = { ARCADE_V5_ABI, ST, createArcadeV5Chain };
