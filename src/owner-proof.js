// Wallet re-verification ("prove it's your wallet") before every money-moving tx in the Sheriff Pixel dApp.
// Shared by the browser page (inlined; uses window.ethers.verifyMessage) and the Node backend/tests.
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.SheriffOwnerProof = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  const ACTIONS = { enter: 'paying the entry fee', acceptReward: 'acceptReward', acknowledgeForfeit: 'acknowledgeForfeit' };
  const MAX_AGE_MS = 5 * 60 * 1000;
  const lc = a => String(a || '').toLowerCase();
  const toHexUtf8 = s => '0x' + Array.from(new TextEncoder().encode(s), b => b.toString(16).padStart(2, '0')).join('');
  const randNonce = () => { const b = new Uint8Array(12); (globalThis.crypto || require('crypto').webcrypto).getRandomValues(b); return Array.from(b, x => x.toString(16).padStart(2, '0')).join(''); };
  function buildMessage({ address, action, runId, nonce, ts }) {
    if (!ACTIONS[action]) throw new Error('unknown action ' + action);
    const what = runId != null ? `for run #${runId}` : 'for a new run';
    return `Sheriff Pixel: I confirm I own wallet ${lc(address)} and approve ${ACTIONS[action]} ${what}. Nonce ${nonce} ${new Date(ts).toISOString()}\n(DogeOS Chikyu testnet, chain 6281971. Signing is free and sends no transaction.)`;
  }
  function parseMessage(msg) {
    const m = /^Sheriff Pixel: I confirm I own wallet (0x[0-9a-f]{40}) and approve (.+?) for (?:run #(\d+)|a new run)\. Nonce ([0-9a-f]+) (\S+)\n/.exec(String(msg));
    if (!m) return null; const action = Object.keys(ACTIONS).find(k => ACTIONS[k] === m[2]); if (!action) return null;
    return { address: m[1], action, runId: m[3] || null, nonce: m[4], ts: Date.parse(m[5]) };
  }
  function err(code, message) { const e = new Error(message); e.ownerProof = code; return e; }
  // request: EIP-1193 request fn; verifyMessage: ethers.verifyMessage; expectedPlayer: on-chain run player (or payer for enter)
  async function prove({ request, verifyMessage, account, action, runId = null, expectedPlayer, now = Date.now, nonce = randNonce() }) {
    if (!account) throw err('no_account', 'No wallet connected.');
    const message = buildMessage({ address: account, action, runId, nonce, ts: now() });
    let signature;
    try { signature = await request({ method: 'personal_sign', params: [toHexUtf8(message), account] }); }
    catch (e) { throw err('cancelled', 'Wallet check cancelled — nothing was sent. Confirm the signature (your wallet may ask for your password / Face ID) to continue.'); }
    if (typeof signature !== 'string' || !/^0x[0-9a-fA-F]{130}$/.test(signature)) throw err('bad_signature', 'Wallet returned no valid signature — blocked.');
    let recovered; try { recovered = verifyMessage(message, signature); } catch { throw err('bad_signature', 'Signature could not be verified — blocked.'); }
    if (lc(recovered) !== lc(account)) throw err('mismatch', `Signature came from ${recovered}, not the connected wallet ${account} — blocked.`);
    if (lc(recovered) !== lc(expectedPlayer)) throw err('player_mismatch', `This ${runId != null ? 'run belongs to ' + expectedPlayer : 'payment must come from ' + expectedPlayer}, but the wallet that signed is ${recovered} — blocked.`);
    return { message, signature, recovered };
  }
  // server side: re-verify a proof; getPlayer(runId) -> on-chain player address
  async function verifyServer({ message, signature, runId, action }, { verifyMessage, getPlayer, now = Date.now, seen }) {
    const p = parseMessage(message); if (!p) throw err('bad_message', 'bad message');
    if (action && p.action !== action) throw err('wrong_action', 'wrong action');
    if (String(p.runId) !== String(runId)) throw err('wrong_run', 'wrong run');
    if (!(Math.abs(now() - p.ts) <= MAX_AGE_MS)) throw err('stale', 'stale proof');
    if (seen) { if (seen.has(p.nonce)) throw err('replay', 'nonce reused'); seen.add(p.nonce); }
    let rec; try { rec = verifyMessage(message, signature); } catch { throw err('bad_signature', 'bad signature'); }
    if (lc(rec) !== p.address) throw err('mismatch', 'signer is not the wallet named in the message');
    const player = await getPlayer(runId); if (lc(player) !== lc(rec)) throw err('player_mismatch', 'signer is not the run player');
    return { ok: true, address: rec, action: p.action, runId: p.runId };
  }
  return { buildMessage, parseMessage, prove, verifyServer, toHexUtf8, MAX_AGE_MS };
});
