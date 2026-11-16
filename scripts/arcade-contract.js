// Compile contracts/SheriffArcade.sol; `--deploy` deploys to DogeOS Chikyu TESTNET only (chain 6281971).
const fs = require('fs'); const path = require('path'); const solc = require('solc'); const { ethers } = require('ethers');
const B = path.join(__dirname, '..', 'contracts', 'build');
function compile() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'contracts', 'SheriffArcade.sol'), 'utf8');
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'SheriffArcade.sol': { content: src } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
  const errs = (out.errors || []).filter(e => e.severity === 'error'); if (errs.length) throw new Error(errs.map(e => e.formattedMessage).join('\n'));
  const c = out.contracts['SheriffArcade.sol'].SheriffArcade; return { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object };
}
// v3: entry 1. Reward on beating the boss = clamp(0.5 + 0.03/orb (30 orbs) + time bonus (0.6 at <=120s, linear to 0 at 300s)
// - 0.2 per hit taken (max 2 hits; the 3rd hit ends the run), 0.5, 2.0). Min plausible time 60s. Unfinished runs expire after 30 min.
const CONFIG = { entryFee: ethers.parseEther('1'), base: ethers.parseEther('0.5'), perOrb: ethers.parseEther('0.03'), maxTimeBonus: ethers.parseEther('0.6'),
  hitPenalty: ethers.parseEther('0.2'), cap: ethers.parseEther('2'), parTime: 120, zeroTime: 300, minTime: 60, runTtl: 1800, maxOrbs: 30, maxHits: 2 };
CONFIG.fee = CONFIG.entryFee; CONFIG.ttl = CONFIG.runTtl;
const ARGS = c => [{ entryFee: c.entryFee, base: c.base, perOrb: c.perOrb, maxTimeBonus: c.maxTimeBonus, hitPenalty: c.hitPenalty, cap: c.cap, parTime: c.parTime, zeroTime: c.zeroTime, minTime: c.minTime, runTtl: c.runTtl, maxOrbs: c.maxOrbs, maxHits: c.maxHits }];
module.exports = { compile, CONFIG, ARGS };
if (require.main === module) (async () => {
  const c = compile(); fs.mkdirSync(B, { recursive: true }); fs.writeFileSync(path.join(B, 'SheriffArcade.json'), JSON.stringify(c, null, 1));
  console.log('compiled SheriffArcade, bytes:', (c.bytecode.length - 2) / 2);
  if (!process.argv.includes('--deploy')) return;
  const netmod = require('../src/network'); const net = netmod.loadNetwork();
  if (net.id !== 'testnet') { console.error('Refusing to deploy: NETWORK=' + net.id + ' is not testnet. Mainnet deploy is a deliberate future step (see MAINNET.md).'); process.exit(1); }
  const d = require('../src/dogeos'); const p = new ethers.JsonRpcProvider(d.RPC); await d.assertChain(p);
  const w = new ethers.Wallet(JSON.parse(fs.readFileSync(d.WALLET_FILE, 'utf8')).privateKey, p);
  const k = await new ethers.ContractFactory(c.abi, c.bytecode, w).deploy(...ARGS(CONFIG));
  await k.waitForDeployment(); const dt = k.deploymentTransaction(); const address = await k.getAddress();
  const prev = fs.existsSync(path.join(B, 'arcade-deployment.json')) && JSON.parse(fs.readFileSync(path.join(B, 'arcade-deployment.json'))).address;
  fs.writeFileSync(path.join(B, 'arcade-deployment.json'), JSON.stringify({ chainId: Number(d.CHAIN_ID), version: 3, address, previous: prev || undefined, deployTx: dt.hash, config: Object.fromEntries(Object.entries(ARGS(CONFIG)[0]).map(([k, v]) => [k, v.toString()])), at: new Date().toISOString() }, null, 1));
  console.log('deploy tx', dt.hash); console.log('deployed', address, d.EXPLORER + '/address/' + address);
})().catch(e => { console.error(e.message); process.exit(1); });
