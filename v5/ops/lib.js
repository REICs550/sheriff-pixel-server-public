// Shared helpers for v5 TESTNET operations. Keys are read from .secrets and never printed. Refuses anything but chain 6281971.
const fs = require('fs'); const path = require('path'); const { ethers } = require('../../node_modules/ethers');
const ROOT = path.join(__dirname, '..', '..'); const RPC = 'https://rpc.testnet.dogeos.com/'; const CHAIN = 6281971n;
const provider = new ethers.JsonRpcProvider(RPC, 6281971, { staticNetwork: true });
async function assertTestnet() { const id = BigInt(await provider.send('eth_chainId', [])); if (id !== CHAIN) throw new Error('refusing: chain ' + id + ' is not DogeOS Chikyu testnet'); }
const keyFile = n => path.join(ROOT, '.secrets', n === 'hot' ? 'dogeos-wallet.json' : `dogeos-${n}.json`);
const wallet = n => new ethers.Wallet(JSON.parse(fs.readFileSync(keyFile(n), 'utf8')).privateKey, provider);
const addr = n => JSON.parse(fs.readFileSync(keyFile(n), 'utf8')).address;
const LOG = path.join(ROOT, 'v5', 'ops', 'txlog.md');
function logTx(what, hash, extra = '') { const line = `| ${new Date().toISOString()} | ${what} | ${hash} | ${extra} |\n`; if (!fs.existsSync(LOG)) fs.writeFileSync(LOG, '| time (UTC) | action | tx | note |\n|---|---|---|---|\n'); fs.appendFileSync(LOG, line); console.log(what, hash, extra); }
const fmt = v => ethers.formatEther(v);
module.exports = { ethers, provider, assertTestnet, wallet, addr, logTx, fmt, ROOT };
