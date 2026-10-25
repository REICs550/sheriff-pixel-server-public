// SheriffArcade unit tests on a local in-process ganache EVM (chainId forced to 6281971 to satisfy the testnet guard).
const test = require('node:test'); const assert = require('assert'); const { ethers } = require('ethers');
const ganache = require('ganache'); const { compile, CONFIG } = require('../scripts/arcade-contract');
const E = ethers.parseEther;
let g, p, owner, alice, bob, art, C, A;
async function deploy(fund = E('20')) {
  const k = await new ethers.ContractFactory(art.abi, art.bytecode, owner).deploy(CONFIG.fee, CONFIG.reward, CONFIG.starBonus, CONFIG.cap, CONFIG.ttl);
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
test('constructor config + rewardFor caps', async () => {
  assert.equal(await C.entryFee(), E('1')); assert.equal(await C.resolver(), await owner.getAddress());
  assert.equal(await C.rewardFor(0), E('1.5')); assert.equal(await C.rewardFor(3), E('1.8'));
});
test('enter requires exact fee, emits RunStarted tied to sender', async () => {
  await rev(A.enter({ value: E('0.5') }), /wrong fee/); await rev(A.enter({ value: E('2') }), /wrong fee/);
  const id = await runIdOf(C, await A.enter({ value: E('1') })); const r = await C.runs(id);
  assert.equal(r.player, await alice.getAddress()); assert.equal(r.settled, false); assert.ok(await C.isOpen(id));
});
test('complete pays reward straight to player; double-complete reverts; non-resolver rejected', async () => {
  const id = await runIdOf(C, await A.enter({ value: E('1') }));
  await rev(C.connect(bob).complete(id, 3), /not resolver/);
  await rev(A.complete(id, 3), /not resolver/);
  await rev(C.complete(id, 4), /bad stars/);
  const before = await p.getBalance(await alice.getAddress());
  const rc = await (await C.complete(id, 2)).wait();
  assert.equal(await p.getBalance(await alice.getAddress()) - before, E('1.7'));
  assert.ok(rc.logs.some(l => C.interface.parseLog(l)?.name === 'RunCompleted'));
  await rev(C.complete(id, 2), /settled/); assert.equal(await C.isOpen(id), false);
  await rev(C.complete(999, 1), /no run/);
});
test('run belongs to the entering wallet only (payout goes to player, not caller/others)', async () => {
  const id = await runIdOf(C, await A.enter({ value: E('1') })); const bobB = await p.getBalance(await bob.getAddress());
  await (await C.complete(id, 0)).wait(); assert.equal(await p.getBalance(await bob.getAddress()), bobB);
  assert.equal((await C.runs(id)).player, await alice.getAddress());
});
test('expiry: cannot complete after ttl; expire() releases reserve', async () => {
  const id = await runIdOf(C, await A.enter({ value: E('1') })); const res = await C.reserved();
  await rev(C.expire(id), /not expired/);
  await warp(CONFIG.ttl + 5); await rev(C.complete(id, 3), /expired/);
  await (await C.expire(id)).wait(); assert.equal(await C.reserved(), res - E('2')); await rev(C.expire(id), /no open run/);
});
test('pause blocks entry (owner only); unpause restores', async () => {
  await rev(A.setPaused(true), /not owner/);
  await (await C.setPaused(true)).wait(); await rev(A.enter({ value: E('1') }), /paused/);
  await (await C.setPaused(false)).wait(); await (await A.enter({ value: E('1') })).wait();
});
test('insufficient pool: entry refused when pool cannot cover max reward; withdraw cannot touch reserve', async () => {
  const k = await deploy(0n); await rev(k.connect(alice).enter({ value: E('1') }), /pool low/);
  await (await owner.sendTransaction({ to: await k.getAddress(), value: E('1') })).wait(); // 1 + fee 1 = 2 = cap -> ok once
  await (await k.connect(alice).enter({ value: E('1') })).wait();
  await rev(k.connect(alice).enter({ value: E('1') }), /pool low/);
  await rev(k.withdraw(1n), /reserved/); assert.equal(await k.available(), 0n);
});
test('owner: setConfig/withdraw/setResolver guarded; withdraw of free balance works', async () => {
  await rev(A.setConfig(1n, 1n, 0n, 1n, 600), /not owner/); await rev(A.withdraw(1n), /not owner/);
  await rev(C.setConfig(0n, 1n, 0n, E('2'), 600), /bad config/); await rev(C.setConfig(1n, 1n, 0n, 1n, 600), /keep cap/);
  const avail = await C.available(); assert.ok(avail > 0n); await (await C.withdraw(E('1'))).wait(); assert.equal(await C.available(), avail - E('1'));
  await (await C.setResolver(await bob.getAddress())).wait(); const id = await runIdOf(C, await A.enter({ value: E('1') }));
  await (await C.connect(bob).complete(id, 1)).wait(); await (await C.setResolver(await owner.getAddress())).wait();
});
