// SheriffArcade (DogeOS Chikyu TESTNET) chain adapter: verify a paid run, resolve it on-chain.
const fs = require('fs'); const path = require('path'); const { ethers } = require('ethers'); const d = require('./dogeos');
const ARCADE_ABI = [
  'function runs(uint256) view returns (address player, uint64 startedAt, uint8 status, uint8 balls, uint128 fee)',
  'function runTtl() view returns (uint256)', 'function rewardFor(uint8) view returns (uint256)',
  'function entryFee() view returns (uint256)', 'function paused() view returns (bool)', 'function available() view returns (uint256)',
  'function complete(uint256 runId, uint8 balls)', 'function maxBalls() view returns (uint8)', 'function acknowledgeForfeit(uint256 runId)', 'function expire(uint256 runId)', 'function enter() payable returns (uint256)',
  'event RunStarted(uint256 indexed runId, address indexed player, uint256 fee)',
  'event RunCompleted(uint256 indexed runId, address indexed player, uint8 balls, uint256 reward)',
  'event RunForfeited(uint256 indexed runId, address indexed player, uint256 fee, bool signedByPlayer)',
];
const loadArcadeDeployment = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contracts', 'build', 'arcade-deployment.json'), 'utf8'));
/** {getRun(runId) -> {player, startedAt(ms), settled, expiresAt(ms), chainNow(ms)}, complete(runId, stars) -> {txid,url,rewardWei}} */
function createArcadeChain({ provider, signer, contract, address, wait = true } = {}) {
  provider ||= new ethers.JsonRpcProvider(d.RPC);
  if (!contract) { signer ||= new ethers.Wallet(JSON.parse(fs.readFileSync(d.WALLET_FILE, 'utf8')).privateKey, provider);
    contract = new ethers.Contract(address || process.env.ARCADE_ADDRESS || loadArcadeDeployment().address, ARCADE_ABI, signer); }
  let ttl = null, q = Promise.resolve();
  return {
    address: () => contract.target,
    async getRun(runId) {
      await d.assertChain(provider);
      const [r, t, blk] = await Promise.all([contract.runs(BigInt(runId)), ttl ?? contract.runTtl(), provider.getBlock('latest')]);
      ttl = t; const startedAt = Number(r.startedAt) * 1000;
      return { player: r.player, startedAt, settled: Number(r.status) !== 1, forfeited: Number(r.status) === 3, expiresAt: startedAt + Number(t) * 1000, chainNow: Number(blk.timestamp) * 1000 };
    },
    complete: (runId, balls) => (q = q.catch(() => {}).then(async () => { // serialize resolver txs (nonces)
      await d.assertChain(provider);
      const tx = await contract.complete(BigInt(runId), balls); let rewardWei = null;
      if (wait) { const rc = await tx.wait(1, 120000); if (rc && rc.status !== 1) throw new Error('tx reverted ' + tx.hash);
        for (const l of rc?.logs || []) { try { const e = contract.interface.parseLog(l); if (e?.name === 'RunCompleted') rewardWei = e.args.reward.toString(); } catch {} } }
      return { txid: tx.hash, url: d.txUrl(tx.hash), rewardWei };
    })),
  };
}
module.exports = { ARCADE_ABI, createArcadeChain, loadArcadeDeployment };
