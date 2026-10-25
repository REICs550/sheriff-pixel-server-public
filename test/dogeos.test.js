const test = require('node:test'); const assert = require('assert');
const { ethers } = require('ethers');
const d = require('../src/dogeos'); const { createRewards } = require('../src/rewards');
const A = ethers.Wallet.createRandom().address, B = ethers.Wallet.createRandom().address;
function fakeChain(chainId = 6281971n) {
  const sent = []; let n = 7;
  const provider = { getNetwork: async () => ({ chainId }), getTransactionCount: async () => n };
  const signer = { getAddress: async () => A, sendTransaction: async tx => { sent.push(tx); return { hash: '0x' + String(sent.length).padStart(64, '0'), wait: async () => ({ status: 1 }) }; } };
  return { provider, signer, sent };
}
const rej = (p, code) => assert.rejects(p, e => e.code === code);

test('EVM address validation: checksum, lowercase ok; bad checksum / L1 / zero rejected', () => {
  assert.ok(d.isEvmAddress(A)); assert.ok(d.isEvmAddress(A.toLowerCase()));
  const bad = A.slice(0, 2) + [...A.slice(2)].map(c => /[a-f]/.test(c) ? c.toUpperCase() : /[A-F]/.test(c) ? c.toLowerCase() : c).join('');
  if (bad !== A.toLowerCase() && bad !== A.toUpperCase()) assert.ok(!d.isEvmAddress(bad));
  for (const x of ['nnotanaddress', 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L', ethers.ZeroAddress, '0x123', A + '00', null]) assert.ok(!d.isEvmAddress(x), String(x));
});
test('koinu -> wei conversion (0.1 DOGE = 1e17 wei)', () => { assert.equal(d.koinuToWei(0.1e8), 10n ** 17n); });
test('payer sends sequential native txs with managed nonces + explorer links', async () => {
  const c = fakeChain(); const pay = d.createPayer(c);
  const r = await pay([{ address: A, value: 0.4e8 }, { address: B.toLowerCase(), value: 0.1e8 }]);
  assert.deepEqual(c.sent.map(t => t.nonce), [7, 8]); assert.equal(c.sent[0].value, 4n * 10n ** 17n);
  assert.equal(c.sent[1].to, B); assert.equal(c.sent[0].chainId, 6281971n);
  assert.equal(r.txs.length, 2); assert.match(r.txs[1].url, /^https:\/\/blockscout\.testnet\.dogeos\.com\/tx\/0x/);
});
test('payer refuses any other chain (e.g. Ethereum mainnet)', async () => {
  const c = fakeChain(1n); await assert.rejects(d.createPayer(c)([{ address: A, value: 1e7 }]), /wrong chain/); assert.equal(c.sent.length, 0);
});
test('rewards with dogeos backend: 0x validation, normalized caps, per-address tx mapping in batch', async () => {
  let t = 1_800_000_000_000; const c = fakeChain();
  const r = createRewards({ secret: 's', mode: 'batch', now: () => t, validateAddress: d.isEvmAddress, normalizeAddress: d.normalize });
  const play = async address => { const s = r.newSession(); t += 120000; return r.claim({ token: s.token, colors: 45, timeMs: 110000, noDamage: true, address }); };
  await rej(play('nZZZnotevm'), 'bad_address');
  await play(A); await play(A.toLowerCase()); await play(B);
  assert.equal(r.state().days[new Date(t).toISOString().slice(0, 10)].byAddr[A], 0.8e8); // case variants share a cap
  const f = await r.flush(d.createPayer(c));
  assert.equal(c.sent.length, 2); assert.equal(f.filter(i => i.address === A).every(i => i.txid === f[0].txid), true);
  assert.notEqual(f.find(i => i.address === B).txid, f[0].txid);
});
test('contract payer: calls payout(to, wei) per address, refuses wrong chain', async () => {
  const calls = []; const contract = { payout: async (to, amt) => { calls.push([to, amt]); return { hash: '0x' + String(calls.length).padStart(64, 'a'), wait: async () => ({ status: 1 }) }; } };
  const pay = d.createContractPayer({ provider: fakeChain().provider, contract });
  const r = await pay([{ address: B.toLowerCase(), value: 0.1e8 }]);
  assert.deepEqual(calls, [[B, 10n ** 17n]]); assert.match(r.url, /blockscout\.testnet\.dogeos\.com\/tx\/0x/);
  await assert.rejects(d.createContractPayer({ provider: fakeChain(5n).provider, contract })([{ address: A, value: 1 }]), /wrong chain/); assert.equal(calls.length, 1);
});
test('contract payer: revert surfaces as failed claim item', async () => {
  const contract = { payout: async () => { throw new Error('execution reverted: daily cap'); } };
  let t = 1_800_000_000_000; const r = createRewards({ secret: 's', mode: 'immediate', now: () => t, validateAddress: d.isEvmAddress, normalizeAddress: d.normalize });
  const s = r.newSession(); t += 120000;
  const out = await r.claim({ token: s.token, colors: 45, timeMs: 110000, noDamage: true, address: A }, d.createContractPayer({ provider: fakeChain().provider, contract }));
  assert.equal(out.status, 'failed'); assert.match(out.error, /daily cap/);
});
