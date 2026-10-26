// Compile contracts/SheriffArcade.sol; `--deploy` deploys to DogeOS Chikyu TESTNET only (chain 6281971).
const fs = require('fs'); const path = require('path'); const solc = require('solc'); const { ethers } = require('ethers');
const B = path.join(__dirname, '..', 'contracts', 'build');
function compile() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'contracts', 'SheriffArcade.sol'), 'utf8');
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'SheriffArcade.sol': { content: src } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
  const errs = (out.errors || []).filter(e => e.severity === 'error'); if (errs.length) throw new Error(errs.map(e => e.formattedMessage).join('\n'));
  const c = out.contracts['SheriffArcade.sol'].SheriffArcade; return { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object };
}
// v2: entry 1, finish reward 0.5 + 0.05 per ball (orb) collected, 30 orbs in the level -> max 2.0 (= cap). Fail/quit = fee forfeited.
const CONFIG = { fee: ethers.parseEther('1'), base: ethers.parseEther('0.5'), perBall: ethers.parseEther('0.05'), maxBalls: 30, cap: ethers.parseEther('2'), ttl: 1800 };
const ARGS = c => [c.fee, c.base, c.perBall, c.maxBalls, c.cap, c.ttl];
module.exports = { compile, CONFIG, ARGS };
if (require.main === module) (async () => {
  const c = compile(); fs.mkdirSync(B, { recursive: true }); fs.writeFileSync(path.join(B, 'SheriffArcade.json'), JSON.stringify(c, null, 1));
  console.log('compiled SheriffArcade, bytes:', (c.bytecode.length - 2) / 2);
  if (!process.argv.includes('--deploy')) return;
  const d = require('../src/dogeos'); const p = new ethers.JsonRpcProvider(d.RPC); await d.assertChain(p);
  const w = new ethers.Wallet(JSON.parse(fs.readFileSync(d.WALLET_FILE, 'utf8')).privateKey, p);
  const k = await new ethers.ContractFactory(c.abi, c.bytecode, w).deploy(...ARGS(CONFIG));
  await k.waitForDeployment(); const dt = k.deploymentTransaction(); const address = await k.getAddress();
  const prev = fs.existsSync(path.join(B, 'arcade-deployment.json')) && JSON.parse(fs.readFileSync(path.join(B, 'arcade-deployment.json'))).address;
  fs.writeFileSync(path.join(B, 'arcade-deployment.json'), JSON.stringify({ chainId: 6281971, version: 2, address, previous: prev || undefined, deployTx: dt.hash, config: Object.fromEntries(Object.entries(CONFIG).map(([k, v]) => [k, v.toString()])), at: new Date().toISOString() }, null, 1));
  console.log('deploy tx', dt.hash); console.log('deployed', address, d.EXPLORER + '/address/' + address);
})().catch(e => { console.error(e.message); process.exit(1); });
