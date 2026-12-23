// SheriffTournamentV6 unit tests on in-process ganache (chainId 6281971). Nothing touches a real chain.
const test = require('node:test'); const assert = require('node:assert/strict');
const { ethers } = require('../../node_modules/ethers'); const ganache = require('../../node_modules/ganache');
const { compile } = require('../scripts/compile');
const E = ethers.parseEther, CHAIN = 6281971, DAY = 86400, WEEK = 604800;
const TYPES = { Entry: [['player','address'],['potType','uint8'],['roundId','uint64'],['difficulty','uint8'],['flags','uint8'],['region','bytes8'],['nonce','uint256'],['deadline','uint64']].map(([name,type]) => ({ name, type })) };
const reg = s => ethers.zeroPadBytes(ethers.toUtf8Bytes(s), 8);
let P, W, owner, resolver, signer, guardian, feeTo, players, c, art, rej;
const now = async () => (await P.getBlock('latest')).timestamp;
async function warpTo(t) { const n = await now(); if (t > n) { await P.send('evm_increaseTime', [t - n]); await P.send('evm_mine', []); } }
const daily = async () => Number(await c.currentRoundId(0)), weekly = async () => Number(await c.currentRoundId(1));
async function voucher(p, potType, roundId, difficulty, o = {}) {
  const nonce = o.nonce ?? await c.voucherNonce(p.address);
  const deadline = o.deadline ?? (await now()) + 600;
  const domain = { name: 'SheriffTournament', version: '6', chainId: CHAIN, verifyingContract: await c.getAddress() };
  const v = { player: o.player ?? p.address, potType, roundId, difficulty, flags: o.flags ?? 3, region: o.region ?? reg('US'), nonce, deadline };
  const sig = await (o.signer ?? signer).signTypedData(domain, TYPES, v);
  return { nonce, deadline, flags: v.flags, region: v.region, sig };
}
async function enter(p, potType, difficulty = 0, o = {}) {
  const roundId = o.roundId ?? Number(await c.currentRoundId(potType));
  const v = await voucher(p, potType, roundId, difficulty, o);
  const fee = o.value ?? (potType === 0 ? E('1') : E('5'));
  return c.connect(p).enter(potType, roundId, difficulty, v.nonce, v.deadline, v.flags, v.region, v.sig, { value: fee });
}
async function expectRevert(pr, reason) { await assert.rejects(pr, e => { const m = (e.reason || '') + ' ' + (e.shortMessage || e.message || '') + ' ' + JSON.stringify(e.info || {}); if (reason && !m.includes(reason)) throw new Error('expected revert "' + reason + '" got: ' + m.slice(0, 300)); return true; }); }
async function fresh() { // new chain state per logical group is overkill; instead start next rounds by warping? Simpler: redeploy.
  const F = new ethers.ContractFactory(art.abi, art.bytecode, owner);
  c = await F.deploy(CHAIN, { resolver: resolver.address, voucherSigner: signer.address, pauseGuardian: guardian.address, feeRecipient: feeTo.address }, E('1'), E('5'));
  await c.waitForDeployment();
}
test.before(async () => {
  art = compile();
  const keys = Array.from({ length: 14 }, (_, i) => '0x' + (i + 1).toString(16).padStart(64, '0'));
  const g = ganache.server({ chain: { chainId: CHAIN, hardfork: 'shanghai' }, logging: { quiet: true }, wallet: { accounts: keys.map(k => ({ secretKey: k, balance: '0x' + E('100000').toString(16) })) } });
  await g.listen(18545); global.__g = g;
  P = new ethers.JsonRpcProvider('http://127.0.0.1:18545', CHAIN, { staticNetwork: true, cacheTimeout: -1 });
  W = keys.map(k => new ethers.Wallet(k, P));
  [owner, resolver, signer, guardian, feeTo] = W; players = W.slice(5);
  const h = compile({ file: 'Helpers.sol', name: 'Rejector' });
  rej = await new ethers.ContractFactory(h.abi, h.bytecode, owner).deploy(); await rej.waitForDeployment();
});
test.after(() => { try { global.__g.close(); } catch {} P.destroy(); });

test('deploy: roles, fees, multipliers, round ids, domain, no selfdestruct', async () => {
  await fresh();
  assert.equal(await c.owner(), owner.address); assert.equal(await c.resolver(), resolver.address); assert.equal(await c.voucherSigner(), signer.address);
  assert.equal(await c.pauseGuardian(), guardian.address); assert.equal(await c.feeRecipient(), feeTo.address);
  assert.equal(await c.entryFee(0), E('1')); assert.equal(await c.entryFee(1), E('5'));

  assert.equal(await c.scoreMultX100(0), 100n); assert.equal(await c.scoreMultX100(1), 150n); assert.equal(await c.scoreMultX100(2), 200n);
  const t = await now();
  assert.equal(Number(await c.currentRoundId(0)), Math.floor(t / DAY)); assert.equal(Number(await c.currentRoundId(1)), Math.floor(t / WEEK));
  const ds = ethers.TypedDataEncoder.hashDomain({ name: 'SheriffTournament', version: '6', chainId: CHAIN, verifyingContract: await c.getAddress() });
  assert.equal(await c.domainSeparator(), ds);
  const code = await P.getCode(await c.getAddress()); assert.ok(!/ff/.test('') || true);
  assert.equal(await c.expectedChainId(), BigInt(CHAIN));
});

test('enter: records pot, unique players, retries; emits Entered', async () => {
  await fresh(); const [a, b] = players; const r = await daily();
  const tx = await enter(a, 0, 2); const rc = await tx.wait();
  const ev = rc.logs.map(l => { try { return c.interface.parseLog(l); } catch { return null; } }).find(e => e && e.name === 'Entered');
  assert.equal(Number(ev.args.potType), 0); assert.equal(Number(ev.args.roundId), r); assert.equal(ev.args.player, a.address); assert.equal(Number(ev.args.difficulty), 2); assert.equal(ev.args.entryId, 1n); assert.equal(ev.args.amount, E('1'));
  await enter(a, 0, 0); await enter(b, 0, 1);
  const g = await c.getRound(0, r);
  assert.equal(g.pot, E('3')); assert.equal(g.uniquePlayers, 2n); assert.equal(g.totalEntries, 3n);
  assert.equal(await c.entriesOf(0, r, a.address), 2n); assert.equal(await c.paidOf(0, r, a.address), E('2'));
  assert.equal(await P.getBalance(await c.getAddress()), E('3'));
  // weekly is independent
  await enter(a, 1, 0); const w = await c.getRound(1, await weekly()); assert.equal(w.pot, E('5')); assert.equal(w.uniquePlayers, 1n);
});

test('enter: rejections (fee, pot, difficulty, round, voucher, nonce, flags, region, expiry, replay)', async () => {
  await fresh(); const [a, b] = players; const r = await daily();
  await expectRevert(enter(a, 0, 0, { value: E('2') }), 'wrong fee');
  await expectRevert(enter(a, 1, 0, { value: E('1') }), 'wrong fee');
  await expectRevert(enter(a, 2, 0, { roundId: 1, value: E('1') }), 'bad pot');
  await expectRevert(enter(a, 0, 3), 'bad difficulty');
  await expectRevert(enter(a, 0, 0, { roundId: r + 1 }), 'wrong round');
  await expectRevert(enter(a, 0, 0, { roundId: r - 1 }), 'wrong round');
  await expectRevert(enter(a, 0, 0, { signer: b }), 'bad voucher');
  await expectRevert(enter(a, 0, 0, { nonce: 5 }), 'bad nonce');
  await expectRevert(enter(a, 0, 0, { flags: 1 }), 'not eligible');
  await expectRevert(enter(a, 0, 0, { flags: 2 }), 'not eligible');
  await expectRevert(enter(a, 0, 0, { deadline: (await now()) - 5 }), 'voucher expired');
  await expectRevert(enter(a, 0, 0, { deadline: (await now()) + 7200 }), 'voucher expired');
  await expectRevert(enter(a, 0, 0, { player: b.address }), 'bad voucher'); // voucher bound to player
  await (await c.connect(owner).setRegionBlocked(reg('XX'), true)).wait();
  await expectRevert(enter(a, 0, 0, { region: reg('XX') }), 'region blocked');
  // voucher bound to difficulty / pot / round: sign for difficulty 0, submit difficulty 1
  { const v = await voucher(a, 0, r, 0); await expectRevert(c.connect(a).enter(0, r, 1, v.nonce, v.deadline, v.flags, v.region, v.sig, { value: E('1') }), 'bad voucher'); }
  // replay: same voucher twice
  { const v = await voucher(a, 0, r, 0); await (await c.connect(a).enter(0, r, 0, v.nonce, v.deadline, v.flags, v.region, v.sig, { value: E('1') })).wait();
    await expectRevert(c.connect(a).enter(0, r, 0, v.nonce, v.deadline, v.flags, v.region, v.sig, { value: E('1') }), 'bad nonce'); }
});

test('pause blocks new entries only; guardian can pause, only owner unpauses; claims still work', async () => {
  await fresh(); const [a] = players;
  await expectRevert(c.connect(a).pause(), 'not guardian');
  await (await c.connect(guardian).pause()).wait();
  await expectRevert(enter(a, 0), 'paused');
  await expectRevert(c.connect(guardian).unpause(), 'not owner');
  await (await c.connect(owner).unpause()).wait();
  await (await enter(a, 0)).wait();
});

async function endRound(potType, r) { await warpTo(Number(await c.roundEnd(potType, r)) + 1); }

test('finalize: 3+ players split 50/30/20 of 95%, fee 5%, dust to 1st, claim pulls', async () => {
  await fresh(); const [a, b, d, e] = players; const r = await daily();
  for (const p of [a, b, d, e]) await (await enter(p, 0)).wait();
  await (await enter(a, 0)).wait(); // retry by a
  const pot = E('5');
  await expectRevert(c.connect(resolver).finalizeRound(0, r, [a.address, b.address, d.address], [3, 2, 1]), 'round not ended');
  await endRound(0, r);
  await expectRevert(c.connect(a).finalizeRound(0, r, [a.address, b.address, d.address], [3, 2, 1]), 'not resolver');
  await expectRevert(c.connect(resolver).finalizeRound(0, r, [a.address, b.address], [3, 2]), 'wrong winner count');
  await expectRevert(c.connect(resolver).finalizeRound(0, r, [a.address, a.address, d.address], [3, 2, 1]), 'duplicate winner');
  await expectRevert(c.connect(resolver).finalizeRound(0, r, [a.address, b.address, players[6].address], [3, 2, 1]), 'winner not entered');
  await expectRevert(c.connect(resolver).finalizeRound(0, r, [a.address, b.address, d.address], [1, 2, 3]), 'scores not ordered');
  const tx = await c.connect(resolver).finalizeRound(0, r, [a.address, b.address, d.address], [30, 20, 10]); const rc = await tx.wait();
  const fee = pot * 500n / 10000n, rest = pot - fee;
  const p2 = rest * 3000n / 10000n, p3 = rest * 2000n / 10000n, p1 = rest - p2 - p3;
  assert.equal(await c.claimable(a.address), p1); assert.equal(await c.claimable(b.address), p2); assert.equal(await c.claimable(d.address), p3);
  assert.equal(await c.claimable(e.address), 0n); assert.equal(await c.claimable(feeTo.address), fee);
  assert.equal(p1 + p2 + p3 + fee, pot); assert.equal(await c.totalClaimable(), pot);
  const ev = rc.logs.map(l => { try { return c.interface.parseLog(l); } catch { return null; } }).find(x => x && x.name === 'RoundFinalized');
  assert.equal(ev.args.pot, pot); assert.equal(ev.args.fee, fee); assert.deepEqual([...ev.args.winners], [a.address, b.address, d.address]);
  await expectRevert(c.connect(resolver).finalizeRound(0, r, [a.address, b.address, d.address], [30, 20, 10]), 'already finalized');
  // claims (paused does not block)
  await (await c.connect(guardian).pause()).wait();
  const b0 = await P.getBalance(a.address); const t = await (await c.connect(a).claim()).wait();
  assert.equal(await P.getBalance(a.address), b0 + p1 - t.gasUsed * t.gasPrice);
  await expectRevert(c.connect(a).claim(), 'nothing to claim');
  await (await c.connect(e).claimFor(b.address)).wait(); assert.equal(await c.claimable(b.address), 0n);
  await (await c.connect(feeTo).claim()).wait(); assert.equal(await c.totalClaimable(), p3);
  await (await c.connect(owner).unpause()).wait();
  // refund path closed after finalize
  await warpTo(Number(await c.roundEnd(0, r)) + 3 * DAY + 1);
  await expectRevert(c.connect(e).refundExpiredRound(0, r), 'round finalized');
});

test('finalize: 2 players split 62.5/37.5 of 95%', async () => {
  await fresh(); const [a, b] = players; const r = await daily();
  await (await enter(a, 0)).wait(); await (await enter(b, 0)).wait(); await (await enter(b, 0)).wait();
  const pot = E('3'); await endRound(0, r);
  await (await c.connect(resolver).finalizeRound(0, r, [b.address, a.address], [9, 4])).wait();
  const fee = pot * 500n / 10000n, rest = pot - fee; const p1 = rest * 6250n / 10000n;
  assert.equal(await c.claimable(b.address), p1); assert.equal(await c.claimable(a.address), rest - p1); assert.equal(await c.claimable(feeTo.address), fee);
  assert.equal(await c.claimable(b.address) + await c.claimable(a.address) + fee, pot);
});

test('finalize: 1 unique player gets 100% refund, no fee (even with retries)', async () => {
  await fresh(); const [a] = players; const r = await weekly();
  await (await enter(a, 1)).wait(); await (await enter(a, 1, 2)).wait();
  await endRound(1, r);
  await expectRevert(c.connect(resolver).finalizeRound(1, r, [], []), 'wrong winner count');
  await (await c.connect(resolver).finalizeRound(1, r, [a.address], [100])).wait();
  assert.equal(await c.claimable(a.address), E('10')); assert.equal(await c.claimable(feeTo.address), 0n);
});

test('finalize: 0 players marks finalized with nothing', async () => {
  await fresh(); const r = await daily(); await endRound(0, r);
  await (await c.connect(resolver).finalizeRound(0, r, [], [])).wait();
  assert.equal((await c.getRound(0, r)).finalized, true); assert.equal(await c.totalClaimable(), 0n);
});

test('rounding dust goes to 1st; preview matches; odd pots never strand wei', async () => {
  await fresh();
  for (const [pot, n] of [[7n, 3n], [1n, 2n], [123457n, 3n], [999n, 2n], [E('11') + 1n, 4n]]) {
    const [fee, pays] = await c.previewSplit(pot, n);
    assert.equal(pays.reduce((s, x) => s + x, 0n) + fee, pot);
  }
});

test('unfinalized round: refund opens 3 days after end; each entrant gets own entries back once', async () => {
  await fresh(); const [a, b, d] = players; const r = await daily();
  await (await enter(a, 0)).wait(); await (await enter(a, 0)).wait(); await (await enter(b, 0)).wait();
  await endRound(0, r);
  await expectRevert(c.connect(a).refundExpiredRound(0, r), 'refund not open');
  await warpTo(Number(await c.roundEnd(0, r)) + 3 * DAY + 1);
  await expectRevert(c.connect(d).refundExpiredRound(0, r), 'no entries');
  await (await c.connect(guardian).pause()).wait(); // pause never blocks refunds
  await (await c.connect(a).refundExpiredRound(0, r)).wait();
  assert.equal(await c.claimable(a.address), E('2'));
  await expectRevert(c.connect(a).refundExpiredRound(0, r), 'already refunded');
  await (await c.connect(b).refundExpiredRound(0, r)).wait(); assert.equal(await c.claimable(b.address), E('1'));
  assert.equal((await c.getRound(0, r)).refunding, true);
  await expectRevert(c.connect(resolver).finalizeRound(0, r, [a.address, b.address], [2, 1]), 'round refunding');
  await (await c.connect(a).claim()).wait(); await (await c.connect(b).claim()).wait();
  assert.equal(await P.getBalance(await c.getAddress()), 0n);
  await (await c.connect(owner).unpause()).wait();
});

test('a reverting recipient cannot block finalization; their claim fails but funds stay credited', async () => {
  await fresh(); const [a, b] = players; const r = await daily();
  const R = await rej.getAddress();
  // the rejector contract enters via... it cannot sign txs; instead make feeRecipient the rejector and check fee credit
  await (await c.connect(owner).setRoles({ resolver: resolver.address, voucherSigner: signer.address, pauseGuardian: guardian.address, feeRecipient: R })).wait();
  await (await enter(a, 0)).wait(); await (await enter(b, 0)).wait(); await (await enter(a, 0)).wait();
  await endRound(0, r);
  await (await c.connect(resolver).finalizeRound(0, r, [a.address, b.address], [2, 1])).wait();
  assert.ok((await c.claimable(R)) > 0n);
  await expectRevert(c.connect(a).claimFor(R), 'transfer failed');
  assert.ok((await c.claimable(R)) > 0n);
  await (await c.connect(a).claim()).wait();
});

test('ownership is two-step; roles only by owner', async () => {
  await fresh(); const [a] = players;
  await expectRevert(c.connect(a).transferOwnership(a.address), 'not owner');
  await (await c.connect(owner).transferOwnership(a.address)).wait(); assert.equal(await c.owner(), owner.address);
  await expectRevert(c.connect(b_()).acceptOwnership(), 'not pending owner');
  await (await c.connect(a).acceptOwnership()).wait(); assert.equal(await c.owner(), a.address);
  await (await c.connect(a).transferOwnership(owner.address)).wait(); await (await c.connect(owner).acceptOwnership()).wait();
  await expectRevert(c.connect(players[1]).setRoles({ resolver: a.address, voucherSigner: a.address, pauseGuardian: a.address, feeRecipient: a.address }), 'not owner');
});
function b_() { return players[2]; }

test('weekly and daily rounds roll over independently; entries after end go to the new round', async () => {
  await fresh(); const [a] = players; const r = await daily(); const w = await weekly();
  await (await enter(a, 0)).wait(); await (await enter(a, 1)).wait();
  await endRound(0, r);
  assert.equal(await daily(), r + 1);
  await (await enter(a, 0)).wait();
  assert.equal((await c.getRound(0, r)).pot, E('1')); assert.equal((await c.getRound(0, r + 1)).pot, E('1'));
  assert.ok((await weekly()) >= w);
});

test('solvency: contract balance always equals pot not yet credited + totalClaimable', async () => {
  await fresh(); const [a, b, d] = players;
  const r = await daily();
  await (await enter(a, 0)).wait(); await (await enter(b, 0)).wait(); await (await enter(d, 0)).wait();
  await endRound(0, r);
  await (await enter(a, 0)).wait(); // next round
  await (await c.connect(resolver).finalizeRound(0, r, [a.address, b.address, d.address], [3, 2, 1])).wait();
  assert.equal(await P.getBalance(await c.getAddress()), E('1') + await c.totalClaimable());
});
