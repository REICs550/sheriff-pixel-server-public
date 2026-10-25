// Hot wallet (TESTNET). WIF lives only in .secrets/wallet.json (0600). Never logged.
const fs = require('fs'); const path = require('path');
const doge = require('./doge'); const providers = require('./providers');
const SECRETS = process.env.SECRETS_DIR || path.join(__dirname, '..', '.secrets');
const WALLET_FILE = path.join(SECRETS, 'wallet.json');
const UTXO_FILE = path.join(__dirname, '..', 'data', 'local-utxos.json');

function ensureWallet() {
  if (!fs.existsSync(WALLET_FILE)) {
    fs.mkdirSync(SECRETS, { recursive: true, mode: 0o700 });
    const kp = doge.newKeyPair();
    fs.writeFileSync(WALLET_FILE, JSON.stringify({ network: 'dogecoin-testnet', address: doge.addressOf(kp), wif: kp.toWIF(), created: new Date().toISOString() }, null, 2), { mode: 0o600 });
    fs.chmodSync(WALLET_FILE, 0o600);
  }
  const w = JSON.parse(fs.readFileSync(WALLET_FILE, 'utf8'));
  if (w.network !== 'dogecoin-testnet') throw new Error('refusing non-testnet wallet');
  const kp = doge.keyFromWif(w.wif);
  return { address: doge.addressOf(kp), _kp: kp };
}

// local UTXO cache (lets us chain change outputs even if the indexer is down)
const loadLocal = () => { try { return JSON.parse(fs.readFileSync(UTXO_FILE, 'utf8')); } catch { return []; } };
const saveLocal = u => { fs.mkdirSync(path.dirname(UTXO_FILE), { recursive: true }); fs.writeFileSync(UTXO_FILE, JSON.stringify(u, null, 1)); };

async function spendable(address) {
  try { const u = await providers.getUtxos(address); saveLocal(u); return u; } catch { return loadLocal(); }
}
async function importFunding(txid) { const w = ensureWallet(); const u = await providers.utxosFromTx(txid, w.address); const cur = loadLocal().filter(x => !(x.txid === txid)); saveLocal(cur.concat(u)); return u; }

/** outputs: [{address, value(koinu)}] -> {txid, url, fee} */
async function pay(outputs, { dryRun = false } = {}) {
  const w = ensureWallet();
  const utxos = await spendable(w.address);
  const tx = doge.buildTx(w._kp, utxos, outputs);
  if (dryRun) return { txid: tx.txid, fee: tx.fee, dryRun: true, hexLen: tx.hex.length };
  const txid = await providers.broadcast(tx.hex);
  const spent = new Set(tx.used.map(u => u.txid + ':' + u.vout));
  const rest = utxos.filter(u => !spent.has(u.txid + ':' + u.vout));
  if (tx.change) rest.push({ txid: tx.txid, vout: tx.changeVout, value: tx.change });
  saveLocal(rest);
  return { txid: txid || tx.txid, url: providers.txUrl(tx.txid), fee: tx.fee };
}
async function balance() { const w = ensureWallet(); const u = await spendable(w.address); return { address: w.address, koinu: u.reduce((s, x) => s + x.value, 0), utxos: u.length }; }
module.exports = { ensureWallet, pay, balance, importFunding, WALLET_FILE };
