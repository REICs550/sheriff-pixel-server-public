// Compile contracts/SheriffArcade.sol; `--deploy` deploys to DogeOS Chikyu TESTNET only (chain 6281971).
const fs = require('fs'); const path = require('path'); const solc = require('solc'); const { ethers } = require('ethers');
const B = path.join(__dirname, '..', 'contracts', 'build');
function compile() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'contracts', 'SheriffArcade.sol'), 'utf8');
  const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'SheriffArcade.sol': { content: src } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
  const errs = (out.errors || []).filter(e => e.severity === 'error'); if (errs.length) throw new Error(errs.map(e => e.formattedMessage).join('\n'));
  const c = out.contracts['SheriffArcade.sol'].SheriffArcade; return { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object };
}
const CONFIG = { fee: ethers.parseEther('1'), reward: ethers.parseEther('1.5'), starBonus: ethers.parseEther('0.1'), cap: ethers.parseEther('2'), ttl: 1800 };
module.exports = { compile, CONFIG };
if (require.main === module) (async () => {
  const c = compile(); fs.mkdirSync(B, { recursive: true }); fs.writeFileSync(path.join(B, 'SheriffArcade.json'), JSON.stringify(c, null, 1));
  console.log('compiled SheriffArcade, bytes:', (c.bytecode.length - 2) / 2);
  if (!process.argv.includes('--deploy')) return;
  const d = require('../src/dogeos'); const p = new ethers.JsonRpcProvider(d.RPC); await d.assertChain(p);
  const w = new ethers.Wallet(JSON.parse(fs.readFileSync(d.WALLET_FILE, 'utf8')).privateKey, p);
  const k = await new ethers.ContractFactory(c.abi, c.bytecode, w).deploy(CONFIG.fee, CONFIG.reward, CONFIG.starBonus, CONFIG.cap, CONFIG.ttl);
  await k.waitForDeployment(); const dt = k.deploymentTransaction(); const address = await k.getAddress();
  fs.writeFileSync(path.join(B, 'arcade-deployment.json'), JSON.stringify({ chainId: 6281971, address, deployTx: dt.hash, config: Object.fromEntries(Object.entries(CONFIG).map(([k, v]) => [k, v.toString()])), at: new Date().toISOString() }, null, 1));
  console.log('deploy tx', dt.hash); console.log('deployed', address, d.EXPLORER + '/address/' + address);
})().catch(e => { console.error(e.message); process.exit(1); });
