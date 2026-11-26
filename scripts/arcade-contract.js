// Compile contracts/SheriffArcade.sol; `--deploy` deploys to DogeOS Chikyu TESTNET only (chain 6281971).
const fs = require('fs'); const path = require('path'); const solc = require('solc'); const { ethers } = require('ethers');
const B = path.join(__dirname, '..', 'contracts', 'build');
function compile() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'contracts', 'SheriffArcade.sol'), 'utf8');
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'SheriffArcade.sol': { content: src } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
  const errs = (out.errors || []).filter(e => e.severity === 'error'); if (errs.length) throw new Error(errs.map(e => e.formattedMessage).join('\n'));
  const c = out.contracts['SheriffArcade.sol'].SheriffArcade; return { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object };
}
// v4 (testnet profile in src/network.js): tiers 1/2/5 test DOGE -> reward x1/x2/x5; 1% house fee on winnings.
// Formula (x1): clamp(0.5 + 0.03/orb (30 orbs) + time bonus (0.6 at <=120s, linear to 0 at 300s) - 0.2 per hit (max 2), 0.5, 2.0).
// Min plausible time 60s. Unfinished runs expire after 30 min.
const netmod = require('../src/network'); const NET = netmod.loadNetwork(process.env.NETWORK === 'mainnet' ? 'mainnet' : 'testnet');
const P = NET.id === 'testnet' ? NET : netmod.loadNetwork('testnet'); // contract unit tests always use the testnet numbers
const CONFIG = { base: ethers.parseEther(P.baseRewardDoge), perOrb: ethers.parseEther(P.perOrbDoge), maxTimeBonus: ethers.parseEther(P.maxTimeBonusDoge),
  hitPenalty: ethers.parseEther(P.hitPenaltyDoge), cap: ethers.parseEther(P.rewardCapDoge), parTime: P.parTime, zeroTime: P.zeroTime, minTime: P.minTime,
  runTtl: P.runTtl, maxOrbs: P.maxOrbs, maxHits: P.maxHits, houseFeeBps: P.houseFeeBps };
CONFIG.tiers = P.tiers.map((t, i) => ({ fee: ethers.parseEther(String(t.feeDoge)), multX100: Math.round(t.mult * 100), enabled: i <= P.maxTier }));
CONFIG.fee = CONFIG.tiers[0].fee; CONFIG.entryFee = CONFIG.fee; CONFIG.ttl = CONFIG.runTtl; CONFIG.feeRecipient = P.feeRecipient;
const cfgArg = c => ({ base: c.base, perOrb: c.perOrb, maxTimeBonus: c.maxTimeBonus, hitPenalty: c.hitPenalty, cap: c.cap, parTime: c.parTime, zeroTime: c.zeroTime,
  minTime: c.minTime, runTtl: c.runTtl, maxOrbs: c.maxOrbs, maxHits: c.maxHits, houseFeeBps: c.houseFeeBps });
const ARGS = (c, feeTo) => [cfgArg(c), c.tiers.map(t => ({ fee: t.fee, multX100: t.multX100, enabled: t.enabled })), feeTo || c.feeRecipient || ethers.ZeroAddress];
module.exports = { compile, CONFIG, ARGS, cfgArg };
if (require.main === module) (async () => {
  const c = compile(); fs.mkdirSync(B, { recursive: true }); fs.writeFileSync(path.join(B, 'SheriffArcade.json'), JSON.stringify(c, null, 1));
  console.log('compiled SheriffArcade, bytes:', (c.bytecode.length - 2) / 2);
  if (!process.argv.includes('--deploy')) return;
  const netmod = require('../src/network'); const net = netmod.loadNetwork();
  if (net.id !== 'testnet') { console.error('Refusing to deploy: NETWORK=' + net.id + ' is not testnet. Mainnet deploy is a deliberate future step (see MAINNET.md).'); process.exit(1); }
  const d = require('../src/dogeos'); const p = new ethers.JsonRpcProvider(d.RPC); await d.assertChain(p);
  const w = new ethers.Wallet(JSON.parse(fs.readFileSync(d.WALLET_FILE, 'utf8')).privateKey, p);
  const k = await new ethers.ContractFactory(c.abi, c.bytecode, w).deploy(...ARGS(CONFIG)); // note: needs ~3.2 test DOGE in the hot wallet (rollup data fee for ~15 KB bytecode)
  await k.waitForDeployment(); const dt = k.deploymentTransaction(); const address = await k.getAddress();
  const prev = fs.existsSync(path.join(B, 'arcade-deployment.json')) && JSON.parse(fs.readFileSync(path.join(B, 'arcade-deployment.json'))).address;
  fs.writeFileSync(path.join(B, 'arcade-deployment.json'), JSON.stringify({ chainId: Number(d.CHAIN_ID), version: 4, address, previous: prev || undefined, deployTx: dt.hash, config: Object.fromEntries(Object.entries(cfgArg(CONFIG)).map(([k, v]) => [k, v.toString()])), tiers: CONFIG.tiers.map(t => ({ fee: t.fee.toString(), multX100: t.multX100, enabled: t.enabled })), feeRecipient: CONFIG.feeRecipient, at: new Date().toISOString() }, null, 1));
  console.log('deploy tx', dt.hash); console.log('deployed', address, d.EXPLORER + '/address/' + address);
})().catch(e => { console.error(e.message); process.exit(1); });
