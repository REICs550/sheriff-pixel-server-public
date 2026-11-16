// Compile contracts/RewardPool.sol with solc-js; `--deploy` deploys ONLY if hot wallet is funded and chain is 6281971.
const fs = require('fs'); const path = require('path'); const solc = require('solc'); const { ethers } = require('ethers');
const d = require('../src/dogeos');
const src = fs.readFileSync(path.join(__dirname, '..', 'contracts', 'RewardPool.sol'), 'utf8');
const out = JSON.parse(solc.compile(JSON.stringify({ language: 'Solidity', sources: { 'RewardPool.sol': { content: src } }, settings: { evmVersion: 'paris', outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object'] } } } })));
const errs = (out.errors || []).filter(e => e.severity === 'error'); if (errs.length) { console.error(errs.map(e => e.formattedMessage).join('\n')); process.exit(1); }
const c = out.contracts['RewardPool.sol'].RewardPool;
fs.mkdirSync(path.join(__dirname, '..', 'contracts', 'build'), { recursive: true });
fs.writeFileSync(path.join(__dirname, '..', 'contracts', 'build', 'RewardPool.json'), JSON.stringify({ abi: c.abi, bytecode: '0x' + c.evm.bytecode.object }, null, 1));
console.log('compiled RewardPool, bytecode bytes:', c.evm.bytecode.object.length / 2);
if (!process.argv.includes('--deploy')) process.exit(0);
(async () => {
  const netmod = require('../src/network'); const net = netmod.loadNetwork();
  if (net.id !== 'testnet') { console.error('Refusing to deploy: NETWORK=' + net.id + ' is not testnet. Mainnet deploy is a deliberate future step (see MAINNET.md).'); process.exit(1); }
  const p = new ethers.JsonRpcProvider(d.RPC); await d.assertChain(p);
  const w = new ethers.Wallet(JSON.parse(fs.readFileSync(d.WALLET_FILE, 'utf8')).privateKey, p);
  if ((await p.getBalance(w.address)) === 0n) { console.log('hot wallet unfunded; skipping deploy'); return; }
  const k = await new ethers.ContractFactory(c.abi, '0x' + c.evm.bytecode.object, w).deploy(ethers.parseEther('1'));
  await k.waitForDeployment(); const dt = k.deploymentTransaction();
  fs.writeFileSync(path.join(__dirname, '..', 'contracts', 'build', 'deployment.json'), JSON.stringify({ chainId: Number(d.CHAIN_ID), address: await k.getAddress(), deployTx: dt.hash, dailyCapDoge: '1', at: new Date().toISOString() }, null, 1));
  console.log('deploy tx', dt.hash); console.log('deployed', await k.getAddress(), d.EXPLORER + '/address/' + await k.getAddress());
})().catch(e => { console.error(e.message); process.exit(1); });
