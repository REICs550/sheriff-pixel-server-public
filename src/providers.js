// Free Dogecoin TESTNET chain providers (no API keys).
//  - QED Electrs (esplora-style REST): UTXOs + broadcast. https://doge-electrs-testnet-demo.qed.me
//  - Tatum public JSON-RPC gateway (5 req/min free, no signup): broadcast + getrawtransaction.
const ELECTRS = process.env.ELECTRS_URL || 'https://doge-electrs-testnet-demo.qed.me';
const TATUM = process.env.TATUM_RPC_URL || 'https://dogecoin-testnet.gateway.tatum.io';
const EXPLORER = process.env.EXPLORER_TX_URL || 'https://doge-testnet-explorer.qed.me/tx/';

async function fetchT(url, opts = {}, ms = 15000) {
  const c = new AbortController(); const t = setTimeout(() => c.abort(), ms);
  try { return await fetch(url, { ...opts, signal: c.signal }); } finally { clearTimeout(t); }
}
async function rpc(method, params) {
  const r = await fetchT(TATUM, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json(); if (j.error) throw new Error(`${method}: ${j.error.message}`); return j.result;
}

async function getUtxos(address) {
  const r = await fetchT(`${ELECTRS}/address/${address}/utxo`);
  if (!r.ok) throw new Error('electrs utxo ' + r.status);
  return (await r.json()).map(u => ({ txid: u.txid, vout: u.vout, value: Math.round(u.value) }));
}
// Fallback: discover outputs paying `address` in a known funding txid.
async function utxosFromTx(txid, address) {
  const tx = await rpc('getrawtransaction', [txid, true]);
  return tx.vout.filter(o => (o.scriptPubKey.addresses || [o.scriptPubKey.address]).includes(address))
    .map(o => ({ txid, vout: o.n, value: Math.round(o.value * 1e8) }));
}
async function broadcast(hex) {
  const errs = [];
  try { const r = await fetchT(`${ELECTRS}/tx`, { method: 'POST', body: hex }); const t = await r.text(); if (r.ok) return t.trim(); errs.push('electrs: ' + t); } catch (e) { errs.push('electrs: ' + e.message); }
  try { return await rpc('sendrawtransaction', [hex]); } catch (e) { errs.push('tatum: ' + e.message); }
  throw new Error('broadcast failed: ' + errs.join(' | '));
}
const txUrl = txid => EXPLORER + txid;
module.exports = { getUtxos, utxosFromTx, broadcast, txUrl, rpc };
