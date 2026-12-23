// DogeOS payout backend (EVM zk-rollup, native gas token DOGE, 18 decimals).
// Network (chain, RPC, explorer, wallet path) comes from src/network.js. Default is
// Chikyu testnet (6281971). Every send verifies chainId and refuses anything else.
const fs = require('fs'); const path = require('path');
const { ethers } = require('ethers');
const netmod = require('./network');
const net = netmod.loadNetwork();
const CHAIN_ID = (net.chainId == null || net.chainId === '') ? null : BigInt(net.chainId);
const RPC = net.rpcUrl;
const EXPLORER = net.explorer;
const ALT_EXPLORER = net.altExplorer || EXPLORER;
const WALLET_FILE = netmod.walletPath(net);
const KOINU_TO_WEI = 10n ** 10n; // internal amounts are 1e-8 DOGE units; EVM DOGE is 1e-18

/** Accepts 0x + 40 hex. All-lower/all-upper accepted; mixed case must be a valid EIP-55 checksum. */
function isEvmAddress(a) {
  if (typeof a !== 'string' || !/^0x[0-9a-fA-F]{40}$/.test(a)) return false;
  try { ethers.getAddress(a); return a !== ethers.ZeroAddress; } catch { return false; }
}
const normalize = a => ethers.getAddress(a);
const txUrl = h => `${EXPLORER}/tx/${h}`;
const koinuToWei = k => BigInt(Math.round(k)) * KOINU_TO_WEI;

function loadWallet() {
  if (!fs.existsSync(WALLET_FILE)) throw new Error('missing ' + WALLET_FILE);
  const w = JSON.parse(fs.readFileSync(WALLET_FILE, 'utf8'));
  if (Number(w.chainId) !== Number(net.chainId)) throw new Error('refusing wallet for wrong chain ' + w.chainId + ' (need ' + net.chainId + ')');
  return w;
}
const publicAddress = () => loadWallet().address;

async function assertChain(provider) {
  if (CHAIN_ID == null) throw new Error('DogeOS network is not configured (mainnet values are still TBD; see MAINNET.md)');
  const { chainId } = await provider.getNetwork();
  if (chainId !== CHAIN_ID) throw new Error(`wrong chain ${chainId}; refusing (need ${CHAIN_ID})`);
}
function makeProvider(url = RPC) { return new ethers.JsonRpcProvider(url, undefined, { staticNetwork: false }); }

/** Create a payer: outs [{address, value(koinu)}] -> {txid, url, txs:[{address,txid,url}]}.
 *  Sequential native transfers with locally managed nonces. Injectable signer/provider for tests. */
function createPayer({ provider, signer, wait = true } = {}) {
  provider ||= makeProvider();
  signer ||= new ethers.Wallet(loadWallet().privateKey, provider);
  let chain = Promise.resolve(); // serialize payouts so nonces never collide
  return outs => (chain = chain.catch(() => {}).then(async () => {
    await assertChain(provider);
    for (const o of outs) if (!isEvmAddress(o.address)) throw new Error('bad_address ' + o.address);
    const from = await signer.getAddress();
    let nonce = await provider.getTransactionCount(from, 'pending');
    const txs = [];
    for (const o of outs) {
      const tx = await signer.sendTransaction({ to: normalize(o.address), value: koinuToWei(o.value), nonce, chainId: CHAIN_ID });
      nonce++;
      txs.push({ address: o.address, txid: tx.hash, url: txUrl(tx.hash), _tx: tx });
    }
    if (wait) for (const t of txs) { const r = await t._tx.wait(1, 120000); if (r && r.status !== 1) throw new Error('tx reverted ' + t.txid); }
    txs.forEach(t => delete t._tx);
    return { txid: txs[0]?.txid, url: txs[0]?.url, txs };
  }));
}
/** Contract payer: owner calls RewardPool.payout(to, amount); the contract enforces its per-address daily cap.
 *  `contract` is injectable (needs payout(to, amount, overrides)). */
const POOL_ABI = ['function payout(address to, uint256 amount)', 'function dailyCap() view returns (uint256)', 'function owner() view returns (address)'];
function loadDeployment() { return JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'contracts', 'build', 'deployment.json'), 'utf8')); }
function createContractPayer({ provider, signer, contract, address, wait = true } = {}) {
  provider ||= makeProvider();
  // Legacy RewardPool payer (pre-v5). Built lazily on first payout so a cloud host that only runs v5/v6 tournaments
  // does not need the legacy hot-wallet key file at startup.
  const getContract = () => (contract ||= (() => { signer ||= new ethers.Wallet(loadWallet().privateKey, provider); return new ethers.Contract(address || process.env.REWARD_POOL_ADDRESS || net.rewardPoolAddress || loadDeployment().address, POOL_ABI, signer); })());
  let chain = Promise.resolve();
  return outs => (chain = chain.catch(() => {}).then(async () => {
    await assertChain(provider);
    for (const o of outs) if (!isEvmAddress(o.address)) throw new Error('bad_address ' + o.address);
    const txs = [];
    for (const o of outs) {
      const tx = await getContract().payout(normalize(o.address), koinuToWei(o.value));
      if (wait) { const r = await tx.wait(1, 120000); if (r && r.status !== 1) throw new Error('tx reverted ' + tx.hash); }
      txs.push({ address: o.address, txid: tx.hash, url: txUrl(tx.hash) });
    }
    return { txid: txs[0]?.txid, url: txs[0]?.url, txs };
  }));
}
async function balance(address = publicAddress(), provider = makeProvider()) {
  await assertChain(provider);
  const wei = await provider.getBalance(address);
  return { address, wei: wei.toString(), doge: ethers.formatEther(wei) };
}
module.exports = { createContractPayer, loadDeployment, POOL_ABI, CHAIN_ID, RPC, EXPLORER, ALT_EXPLORER, isEvmAddress, normalize, txUrl, koinuToWei, createPayer, balance, assertChain, publicAddress, WALLET_FILE, net };
