// Server-side v5 wiring against the real SheriffArcadeV5 on local ganache: src/arcade-v5.js adapter, POST /voucher (src/voucher.js),
// /session + /claim through the v5 adapter, the stale-run sweeper, and the refund path. Nothing touches a real chain.
const test = require('node:test'); const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { start, E, ethers } = require('./_harness');
const { createArcadeV5Chain, ARCADE_V5_ABI } = require('../../src/arcade-v5'); const { createVoucherSigner } = require('../../src/voucher');
const { createRewards } = require('../../src/rewards'); const { createApp } = require('../../src/server'); const d = require('../../src/dogeos'); const netmod = require('../../src/network');
let h, C, A, srv, base, t, rewards, dir; const TV = netmod.TERMS_VERSION;
const post = (u, b) => fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json() }));
const net = { ...netmod.loadNetwork(), arcadeVersion: 5 };
test.before(async () => {
  h = await start(18571); C = await h.deploy5({ delay: 3600 });
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v5srv-')); const vf = path.join(dir, 'voucher.json');
  fs.writeFileSync(vf, JSON.stringify({ address: h.signer.address, privateKey: h.signerWallet.privateKey }), { mode: 0o600 });
  A = createArcadeV5Chain({ provider: h.p, contract: new ethers.Contract(C.target, ARCADE_V5_ABI, h.resolver), net });
  const voucher = createVoucherSigner({ keyFile: vf, arcadeAddress: C.target, nonceOf: p => A.voucherNonce(p), chainId: 6281971, now: () => Number(t / 1000) | 0 });
  t = (await h.now()) * 1000;
  rewards = createRewards({ secret: 's', now: () => t, validateAddress: d.isEvmAddress, normalizeAddress: d.normalize, termsVersion: TV, houseFeeBps: 100, ...netmod.rewardsOpts(net) });
  srv = createApp({ rewards, arcade: A, voucher, network: 'test' }).listen(0); base = 'http://127.0.0.1:' + srv.address().port;
});
test.after(async () => { srv.close(); await h.g.close(); fs.rmSync(dir, { recursive: true, force: true }); });
const warp = async s => { await h.warp(s); t += s * 1000; };
async function enterVia(w, tier = 0) {
  const v = (await post('/voucher', { player: w.address, tier, ageConfirmed: true, termsVersion: TV })).j; assert.equal(v.ok, true, JSON.stringify(v));
  const fee = (await C.tierInfo(tier)).fee; const rc = await (await C.connect(w).enter(v.tier, v.flags, v.region, v.expiry, v.sig, { value: fee })).wait();
  return C.interface.parseLog(rc.logs.find(l => l.address === C.target)).args.runId.toString();
}
test('health reports v5; /voucher checks terms, address, tier and pause; voucher is accepted on-chain once', async () => {
  const hz = await fetch(base + '/health').then(r => r.json()); assert.equal(hz.arcadeVersion, 5); assert.equal(hz.arcade, C.target);
  const w = h.players[0];
  assert.equal((await post('/voucher', { player: 'x', tier: 0 })).j.error, 'bad_address');
  assert.equal((await post('/voucher', { player: w.address, tier: 9 })).j.error, 'bad_tier');
  assert.equal((await post('/voucher', { player: w.address, tier: 0, ageConfirmed: false, termsVersion: TV })).j.error, 'terms_required');
  assert.equal((await post('/voucher', { player: w.address, tier: 0, ageConfirmed: true, termsVersion: 'old' })).j.error, 'terms_required');
  const v = (await post('/voucher', { player: w.address, tier: 0, ageConfirmed: true, termsVersion: TV })).j; assert.equal(v.ok, true); assert.equal(v.flags, 3); assert.equal(v.arcade, C.target);
  const fee = (await C.tierInfo(0)).fee; const rc = await (await C.connect(w).enter(v.tier, v.flags, v.region, v.expiry, v.sig, { value: fee })).wait(); assert.equal(rc.status, 1);
  await assert.rejects(C.connect(w).enter(v.tier, v.flags, v.region, v.expiry, v.sig, { value: fee })); // nonce consumed: replay fails
  const id = (await C.nextRunId()) - 1n; await (await A.submitLoss(id.toString())).wait?.();
  await (await C.connect(h.guardian).pause()).wait();
  assert.equal((await post('/voucher', { player: w.address, tier: 0, ageConfirmed: true, termsVersion: TV })).j.error, 'paused');
  await (await C.connect(h.owner).unpause()).wait();
});
test('session + claim through the v5 adapter: resolver posts, player accepts, fee accrues to feeRecipient', async () => {
  const w = h.players[1]; const id = await enterVia(w, 1);
  const s = (await post('/session', { runId: id, player: w.address, ageConfirmed: true, termsVersion: TV })).j; assert.equal(s.ok, true, JSON.stringify(s));
  await warp(170);
  const c = (await post('/claim', { token: s.token, completed: true, bossDefeated: true, balls: 20, hits: 1, colors: 30, timeMs: 170000 })).j; assert.equal(c.ok, true, JSON.stringify(c));
  const r = await C.getRun(id); assert.equal(r.status, 2n); assert.ok(r.reward > 0n);
  const pd = await A.pending(w.address); assert.equal(pd.status, 'awaiting_signature'); assert.equal(String(pd.runId), id);
  const fa0 = await C.feesAccrued(), b0 = await h.p.getBalance(w.address);
  const rc = await (await C.connect(w).acceptReward(id, r.orbs, r.timeSec, r.hits, r.reward)).wait();
  assert.equal(await C.feesAccrued() - fa0, r.houseFee); assert.equal(await h.p.getBalance(w.address) - b0 + rc.gasUsed * rc.gasPrice, r.reward);
  const f0 = await h.p.getBalance(h.feeTo.address); await (await C.connect(h.feeTo).sweepFees()).wait().catch(() => {});
});
test('stale-run sweeper expires abandoned runs as losses; refund path when never resolved', async () => {
  const w = h.players[2]; const id = Number(await enterVia(w, 0));
  let sw = await A.sweepStale(1); assert.equal(sw.next, id); assert.equal(sw.closed.length, 0); // still within runTtl
  await warp(1801); sw = await A.sweepStale(sw.next); assert.deepEqual(sw.closed.map(x => x.runId), [id]); assert.equal((await C.getRun(id)).status, 4n);
  const w2 = h.players[3]; const id2 = await enterVia(w2, 0);
  await (await C.connect(h.guardian).pause()).wait(); // paused: resolver can't close it; player waits out ttl + grace
  await warp(1801 + 3 * 86400 + 5); assert.equal((await A.pending(w2.address)).refundable, true);
  const fee = (await C.tierInfo(0)).fee, b0 = await h.p.getBalance(w2.address);
  const rc = await (await C.connect(w2).refundUnresolved(id2)).wait(); assert.equal(await h.p.getBalance(w2.address) - b0 + rc.gasUsed * rc.gasPrice, fee);
  await (await C.connect(h.owner).unpause()).wait();
});
