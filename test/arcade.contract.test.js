// SheriffArcade unit tests on a local in-process ganache EVM (chainId forced to 6281971 to satisfy the testnet guard).
const test = require('node:test'); const assert = require('assert'); const { ethers } = require('ethers');
const ganache = require('ganache'); const { compile, CONFIG, ARGS } = require('../scripts/arcade-contract');
const E = ethers.parseEther;
let g, p, owner, alice, bob, art, C, A;
async function deploy(fund = E('20')) {
  const k = await new ethers.ContractFactory(art.abi, art.bytecode, owner).deploy(...ARGS(CONFIG));
  await k.waitForDeployment(); if (fund) await (await owner.sendTransaction({ to: await k.getAddress(), value: fund })).wait();
  return k;
}
const runIdOf = async (c, tx) => { const r = await tx.wait(); return r.logs.map(l => { try { return c.interface.parseLog(l); } catch { return null; } }).find(e => e?.name === 'RunStarted').args.runId; };
// ganache returns revert data as an object, so match the reason from the RPC error message
const rev = (pr, re) => assert.rejects(pr, e => re.test((e.info?.error?.message || '') + ' ' + e.message));
const warp = async s => { await p.send('evm_increaseTime', [s]); await p.send('evm_mine', []); };
test.before(async () => {
  art = compile();
  const keys = [1, 2, 3].map(i => '0x' + String(i).padStart(64, '0'));
  g = ganache.server({ chain: { chainId: 6281971 }, logging: { quiet: true }, wallet: { accounts: keys.map(k => ({ secretKey: k, balance: '0x' + E('1000').toString(16) })) } });
  await g.listen(18547); p = new ethers.JsonRpcProvider('http://127.0.0.1:18547', 6281971, { staticNetwork: true, cacheTimeout: -1 });
  [owner, alice, bob] = keys.map(k => new ethers.Wallet(k, p));
  C = await deploy(); A = C.connect(alice);
});
test.after(() => g.close());
const F = (x) => ethers.formatEther(x);
async function finish(c, w, orbs, t, hits) { const id = await runIdOf(c, await c.connect(w).enter(0, { value: E('1') })); await warp(t); await (await c.submitResult(id, orbs, t, hits)).wait(); return id; }
const accept = async (c, w, id) => { const r = await c.runs(id); return (await c.connect(w).acceptReward(id, r.orbs, r.timeSec, r.hits, r.reward)).wait(); };
test('quote: transparent formula with floor and cap', async () => {
  const q = async (o, t, h) => F((await C.quote(o, t, h)).total);
  assert.equal(await q(30, 100, 0), '2.0');           // 0.5+0.9+0.6 = 2.0 (cap)
  assert.equal(await q(20, 180, 1), '1.3');           // 0.5+0.6+0.4-0.2
  assert.equal(await q(10, 120, 0), '1.4');           // 0.5+0.3+0.6
  assert.equal(await q(15, 210, 2), '0.85');          // 0.5+0.45+0.3-0.4
  assert.equal(await q(0, 400, 2), '0.5');            // floor at base
  assert.equal(await q(30, 300, 0), '1.4');           // time bonus fully decayed
  const b = await C.quote(20, 180, 1); assert.deepEqual([b.base, b.orbBonus, b.timeBonus, b.damagePenalty].map(F), ['0.5', '0.6', '0.4', '0.2']);
  assert.equal(await C.entryFee(), E('1')); assert.equal(await C.maxReward(), E('2'));
});
test('enter requires exact fee, emits RunStarted, sets activeRun', async () => {
  await rev(A.enter(0, { value: E('0.5') }), /wrong fee/);
  const id = await runIdOf(C, await A.enter(0, { value: E('1') })); const r = await C.runs(id);
  assert.equal(r.player, alice.address); assert.equal(r.status, 1n); assert.equal(await C.activeRun(alice.address), id);
  await rev(A.enter(0, { value: E('1') }), /pending run/);            // one unsigned run per wallet
  await (await A.acknowledgeForfeit(id)).wait(); assert.equal(await C.activeRun(alice.address), 0n);
});
test('result posted -> no payout until player signs acceptReward with matching terms; then wallet unblocked', async () => {
  const id = await finish(C, alice, 20, 180, 1); const r = await C.runs(id);
  assert.equal(r.status, 2n); assert.equal(r.reward, E('1.287')); assert.equal(r.houseFee, E('0.013')); // 1% house fee on winnings
  await rev(A.enter(0, { value: E('1') }), /pending run/);            // blocked while result unsigned
  await rev(A.acknowledgeForfeit(id), /no open run/);               // can't forfeit a finished run
  await rev(C.connect(bob).acceptReward(id, 20, 180, 1, E('1.287')), /not player/);
  await rev(A.acceptReward(id, 20, 180, 1, E('1.3')), /terms mismatch/); await rev(A.acceptReward(id, 21, 180, 1, E('1.287')), /terms mismatch/);
  const pd = await C.pendingOf(alice.address); assert.equal(pd.runId, id); assert.equal(pd.status, 2n); assert.equal(pd.reward, E('1.287'));
  const b0 = await p.getBalance(alice.address); const rc = await (await A.acceptReward(id, 20, 180, 1, E('1.287'))).wait();
  assert.equal(await p.getBalance(alice.address) - b0 + rc.fee, E('1.287')); assert.equal((await C.runs(id)).status, 3n);
  assert.ok(rc.logs.some(l => C.interface.parseLog(l)?.name === 'RunCompleted'));
  await rev(A.acceptReward(id, 20, 180, 1, E('1.287')), /no result/); assert.equal(await C.activeRun(alice.address), 0n);
  await (await A.acknowledgeForfeit(await runIdOf(C, await A.enter(0, { value: E('1') })))).wait();
});
test('submitResult: resolver only + on-chain sanity checks (orbs, hits, min time, clock)', async () => {
  const id = await runIdOf(C, await A.enter(0, { value: E('1') }));
  await rev(A.submitResult(id, 1, 100, 0), /not resolver/); await rev(C.connect(bob).submitResult(id, 1, 100, 0), /not resolver/);
  await rev(C.submitResult(id, 31, 100, 0), /bad orbs/); await rev(C.submitResult(id, 1, 100, 3), /bad hits/);
  await rev(C.submitResult(id, 1, 59, 0), /too fast/); await rev(C.submitResult(id, 1, 900, 0), /time mismatch/);
  await rev(C.submitResult(999, 1, 100, 0), /no run/);
  await warp(100); await (await C.submitResult(id, 1, 100, 0)).wait(); await rev(C.submitResult(id, 1, 100, 0), /settled/);
  await accept(C, alice, id);
});
test('payout goes to the player only', async () => {
  const bobB = await p.getBalance(bob.address); const id = await finish(C, alice, 0, 400, 0); await accept(C, alice, id);
  assert.equal(await p.getBalance(bob.address), bobB); assert.equal((await C.runs(id)).reward, E('0.495'));
});
test('expiry: unfinished run auto-forfeits after ttl, cannot be resolved; stale run does not block enter', async () => {
  const id = await runIdOf(C, await A.enter(0, { value: E('1') })); const res = await C.reserved();
  await rev(C.expire(id), /not expired/); await warp(CONFIG.ttl + 5); await rev(C.submitResult(id, 3, 100, 0), /expired/);
  assert.equal((await C.pendingOf(alice.address)).expired, true);
  const rc = await (await C.expire(id)).wait(); assert.equal(await C.reserved(), res - E('2')); await rev(C.expire(id), /no open run/);
  const ev = rc.logs.map(l => C.interface.parseLog(l)).find(e => e?.name === 'RunForfeited'); assert.equal(ev.args.signedByPlayer, false);
  const id2 = await runIdOf(C, await A.enter(0, { value: E('1') })); await warp(CONFIG.ttl + 5);
  const id3 = await runIdOf(C, await A.enter(0, { value: E('1') })); // enter() auto-forfeits the stale one
  assert.equal((await C.runs(id2)).status, 4n); assert.equal(await C.activeRun(alice.address), id3); await (await A.acknowledgeForfeit(id3)).wait();
});
test('finished-but-unsigned result never expires and keeps blocking enter', async () => {
  const id = await finish(C, alice, 5, 150, 0); await warp(CONFIG.ttl + 100);
  await rev(C.expire(id), /no open run/); await rev(A.enter(0, { value: E('1') }), /pending run/); await accept(C, alice, id);
});
test('acknowledgeForfeit: only the player signs; fee stays in pool, reserve released', async () => {
  const id = await runIdOf(C, await A.enter(0, { value: E('1') })); const res = await C.reserved(), bal = await p.getBalance(C.target);
  await rev(C.connect(bob).acknowledgeForfeit(id), /not player/); await rev(C.acknowledgeForfeit(id), /not player/);
  const rc = await (await A.acknowledgeForfeit(id)).wait();
  const ev = rc.logs.map(l => C.interface.parseLog(l)).find(e => e?.name === 'RunForfeited');
  assert.equal(ev.args.runId, id); assert.equal(ev.args.fee, E('1')); assert.equal(ev.args.signedByPlayer, true);
  assert.equal(await p.getBalance(C.target), bal); assert.equal(await C.reserved(), res - E('2'));
  await rev(C.submitResult(id, 3, 100, 0), /settled/); await rev(A.acknowledgeForfeit(id), /no open run/);
});
test('pause blocks entry (owner only); unpause restores', async () => {
  await rev(A.setPaused(true), /not owner/);
  await (await C.setPaused(true)).wait(); await rev(A.enter(0, { value: E('1') }), /paused/);
  await (await C.setPaused(false)).wait(); const id = await runIdOf(C, await A.enter(0, { value: E('1') })); await (await A.acknowledgeForfeit(id)).wait();
});
test('insufficient pool: entry refused when pool cannot cover max reward; withdraw cannot touch reserve', async () => {
  const k = await deploy(0n); await rev(k.connect(alice).enter(0, { value: E('1') }), /pool low/);
  await (await owner.sendTransaction({ to: await k.getAddress(), value: E('1') })).wait();
  await (await k.connect(alice).enter(0, { value: E('1') })).wait();
  await rev(k.connect(bob).enter(0, { value: E('1') }), /pool low/);
  await rev(k.withdraw(1n), /reserved/); assert.equal(await k.available(), 0n);
});
test('owner: setConfig/withdraw/setResolver guarded', async () => {
  const c = ARGS(CONFIG)[0];
  await rev(A.setConfig(c), /not owner/); await rev(A.withdraw(1n), /not owner/);
  await rev(C.setConfig({ ...c, cap: 0n }), /bad config/); await rev(C.setConfig({ ...c, parTime: 400 }), /bad config/);
  const avail = await C.available(); await (await C.withdraw(E('1'))).wait(); assert.equal(await C.available(), avail - E('1'));
  await (await C.setResolver(bob.address)).wait(); const id = await runIdOf(C, await A.enter(0, { value: E('1') })); await warp(70);
  await (await C.connect(bob).submitResult(id, 1, 70, 0)).wait(); await accept(C, alice, id); await (await C.setResolver(owner.address)).wait();
});
