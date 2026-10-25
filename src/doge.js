// Dogecoin TESTNET helpers. Mainnet is intentionally NOT defined here.
const bitcoin = require('bitcoinjs-lib');
const { ECPairFactory } = require('ecpair');
const ecc = require('tiny-secp256k1');
const ECPair = ECPairFactory(ecc);

const DOGE_TESTNET = {
  messagePrefix: '\x19Dogecoin Signed Message:\n',
  bech32: 'tdge',
  bip32: { public: 0x043587cf, private: 0x04358394 },
  pubKeyHash: 0x71, // addresses start with 'n'
  scriptHash: 0xc4, // addresses start with '2'
  wif: 0xf1,
};
const KOINU = 100000000;

function isTestnetAddress(addr) {
  if (typeof addr !== 'string' || addr.length < 26 || addr.length > 35) return false;
  try {
    const { version, hash } = bitcoin.address.fromBase58Check(addr);
    return hash.length === 20 && (version === DOGE_TESTNET.pubKeyHash || version === DOGE_TESTNET.scriptHash);
  } catch { return false; }
}

function newKeyPair() { return ECPair.makeRandom({ network: DOGE_TESTNET }); }
function keyFromWif(wif) { return ECPair.fromWIF(wif, DOGE_TESTNET); }
function addressOf(kp) { return bitcoin.payments.p2pkh({ pubkey: Buffer.from(kp.publicKey), network: DOGE_TESTNET }).address; }

// fee: 0.01 DOGE per kB (Dogecoin Core recommended), rounded up per started kB
const FEE_PER_KB = 1000000;
const DUST = 1000000; // 0.01 DOGE
function estSize(nIn, nOut) { return 10 + 148 * nIn + 34 * nOut; }
function feeFor(nIn, nOut) { return Math.ceil(estSize(nIn, nOut) / 1000) * FEE_PER_KB; }

/**
 * Build + sign a legacy P2PKH tx. utxos: [{txid, vout, value(koinu)}], outputs: [{address, value(koinu)}]
 * Returns { hex, txid, fee, change, used }
 */
function buildTx(kp, utxos, outputs) {
  const from = addressOf(kp);
  const need = outputs.reduce((s, o) => s + o.value, 0);
  for (const o of outputs) { if (!isTestnetAddress(o.address)) throw new Error('non-testnet output address'); if (o.value < DUST) throw new Error('output below dust'); }
  const sorted = [...utxos].sort((a, b) => b.value - a.value);
  const used = []; let total = 0;
  for (const u of sorted) { used.push(u); total += u.value; if (total >= need + feeFor(used.length, outputs.length + 1)) break; }
  let fee = feeFor(used.length, outputs.length + 1);
  if (total < need + fee) throw new Error(`insufficient funds: have ${total}, need ${need + fee}`);
  let change = total - need - fee;
  const tx = new bitcoin.Transaction(); tx.version = 1;
  for (const u of used) tx.addInput(Buffer.from(u.txid, 'hex').reverse(), u.vout);
  for (const o of outputs) tx.addOutput(bitcoin.address.toOutputScript(o.address, DOGE_TESTNET), BigInt(o.value));
  if (change >= DUST) tx.addOutput(bitcoin.address.toOutputScript(from, DOGE_TESTNET), BigInt(change));
  else { fee += change; change = 0; }
  const prevScript = bitcoin.address.toOutputScript(from, DOGE_TESTNET);
  for (let i = 0; i < used.length; i++) {
    const h = tx.hashForSignature(i, prevScript, bitcoin.Transaction.SIGHASH_ALL);
    const sig = bitcoin.script.signature.encode(Buffer.from(kp.sign(h)), bitcoin.Transaction.SIGHASH_ALL);
    tx.setInputScript(i, bitcoin.script.compile([sig, Buffer.from(kp.publicKey)]));
  }
  return { hex: tx.toHex(), txid: tx.getId(), fee, change, changeVout: change ? outputs.length : -1, used };
}

module.exports = { DOGE_TESTNET, KOINU, DUST, isTestnetAddress, newKeyPair, keyFromWif, addressOf, buildTx, feeFor };
