const test = require('node:test'); const assert = require('assert'); const { Wallet, verifyMessage, getBytes, toUtf8String } = require('ethers');
const op = require('../src/owner-proof'); const { createApp } = require('../src/server');
const A = Wallet.createRandom(), B = Wallet.createRandom();
const signer = w => async ({ method, params }) => { assert.equal(method, 'personal_sign'); return w.signMessage(toUtf8String(getBytes(params[0]))); };
test('matching signature proceeds', async () => {
  const p = await op.prove({ request: signer(A), verifyMessage, account: A.address, action: 'acceptReward', runId: '7', expectedPlayer: A.address });
  assert.equal(p.recovered, A.address); assert.match(p.message, /approve acceptReward for run #7\. Nonce [0-9a-f]+ /);
  assert.equal(op.parseMessage(p.message).runId, '7');
});
test('signer != connected account is blocked', async () => {
  await assert.rejects(op.prove({ request: signer(B), verifyMessage, account: A.address, action: 'enter', expectedPlayer: A.address }), e => e.ownerProof === 'mismatch');
});
test('connected account != on-chain run player is blocked', async () => {
  await assert.rejects(op.prove({ request: signer(A), verifyMessage, account: A.address, action: 'acknowledgeForfeit', runId: 3, expectedPlayer: B.address }), e => e.ownerProof === 'player_mismatch');
});
test('cancelled / garbage signature is blocked', async () => {
  await assert.rejects(op.prove({ request: async () => { throw Object.assign(new Error('User rejected'), { code: 4001 }); }, verifyMessage, account: A.address, action: 'enter', expectedPlayer: A.address }), e => e.ownerProof === 'cancelled');
  await assert.rejects(op.prove({ request: async () => '0x', verifyMessage, account: A.address, action: 'enter', expectedPlayer: A.address }), e => e.ownerProof === 'bad_signature');
});
test('server /verify-owner: ok, wrong player, stale, replay', async () => {
  const players = { 5: A.address, 6: B.address };
  const srv = createApp({ rewards: { cfg: {} }, arcade: { address: () => '0x', getRun: async id => ({ player: players[id] }) } }).listen(0);
  const post = b => fetch(`http://127.0.0.1:${srv.address().port}/verify-owner`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(r => r.json());
  const p = await op.prove({ request: signer(A), verifyMessage, account: A.address, action: 'acceptReward', runId: 5, expectedPlayer: A.address });
  assert.equal((await post({ ...p, runId: '5', action: 'acceptReward' })).ok, true);
  assert.equal((await post({ ...p, runId: '5', action: 'acceptReward' })).error, 'replay');
  const msg = op.buildMessage({ address: A.address, action: 'acceptReward', runId: 6, nonce: 'ab', ts: Date.now() });
  assert.equal((await post({ message: msg, signature: await A.signMessage(msg), runId: '6' })).error, 'player_mismatch');
  const old = op.buildMessage({ address: A.address, action: 'acceptReward', runId: 5, nonce: 'cd', ts: Date.now() - 10 * 60000 });
  assert.equal((await post({ message: old, signature: await A.signMessage(old), runId: '5' })).error, 'stale');
  srv.close();
});
