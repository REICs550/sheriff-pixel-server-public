// SheriffArcade v5 — functional tests (local ganache only).
const test = require('node:test'); const assert = require('assert');
const { start, rev, E, F, DAY, CHAIN, CONFIG5, TIERS5, reg, ethers } = require('./_harness');
let H, C;
test.before(async () => { H = await start(18601); C = await H.deploy5(); });
test.after(() => H.g.close());
const R = (re, pr) => rev(assert, pr, re);

test('deploy: chain id is a constructor arg (wrong chain reverts), roles are split, config bounds enforced', async () => {
  await R(/wrong chain/, H.deploy5({ chainId: 1 }));
  assert.equal(await C.expectedChainId(), BigInt(CHAIN));
  assert.equal(await C.owner(), H.owner.address); assert.equal(await C.resolver(), H.resolver.address);
  assert.equal(await C.voucherSigner(), H.signer.address); assert.equal(await C.pauseGuardian(), H.guardian.address); assert.equal(await C.feeRecipient(), H.feeTo.address);
  const z = ethers.ZeroAddress;
  await R(/zero role/, H.deploy5({ roles: { resolver: z, voucherSigner: H.signer.address, pauseGuardian: H.guardian.address, feeRecipient: H.feeTo.address } }));
  for (const [bad, re] of [[{ cap: E('1001') }, /cap/], [{ base: E('3') }, /cap/], [{ houseFeeBps: 501 }, /fee/], [{ runTtl: 30 }, /ttl/], [{ runTtl: 2 * DAY }, /ttl/],
    [{ maxOrbs: 0 }, /limits/], [{ maxHits: 11 }, /limits/], [{ minTime: 5 }, /times/], [{ parTime: 400 }, /times/], [{ settleDelay: 60 }, /delays/], [{ refundGrace: 31 * DAY }, /delays/]])
    await R(re, H.deploy5({ config: { ...CONFIG5, ...bad } }));
  await R(/bad tiers/, H.deploy5({ tiers: [{ fee: 0, multX100: 100, enabled: true }] }));
  await R(/bad tiers/, H.deploy5({ tiers: [{ fee: E('1'), multX100: 99, enabled: true }] }));
  await R(/bad tiers/, H.deploy5({ tiers: Array(9).fill(TIERS5[0]) }));
  await R(/bad cap/, H.deploy5({ dailyCap: 0 })); await R(/bad delay/, H.deploy5({ delay: 10 }));
});

test('reward math is identical to v4 for every tier over a grid of results', async () => {
  const C4 = await H.deploy4();
  for (const tier of [0, 1, 2]) for (const [o, t, h] of [[0, 60, 0], [0, 300, 2], [30, 60, 0], [20, 180, 1], [5, 299, 0], [10, 121, 2], [30, 1000, 0], [15, 240, 1]]) {
    const a = await C4.quoteTier(tier, o, t, h), b = await C.quoteTier(tier, o, t, h);
    assert.deepEqual([b.gross, b.houseFee, b.net], [a.gross, a.houseFee, a.net], `tier ${tier} ${o}/${t}/${h}`);
  }
  const ti = await C.tierInfo(0); assert.equal(F(ti.maxNet), '1.98'); assert.equal(F(ti.minNet), '0.495'); // a low win (0.495) pays less than the 1 entry
});

test('enter() requires a valid server voucher (signer, player, tier, flags, region, expiry, nonce)', async () => {
  const [a, b] = H.players; const fee = E('1'), fee2 = E('2');
  const v = await H.voucher(C, a.address, 0);
  await R(/bad voucher/, C.connect(b).enter(...v, { value: fee }));                                   // someone else's voucher
  await R(/bad voucher/, C.connect(a).enter(...(await H.voucher(C, a.address, 0, { by: new ethers.Wallet(H.resolver.privateKey) })), { value: fee })); // wrong signer (resolver key cannot mint vouchers)
  const vt = await H.voucher(C, a.address, 0); vt[0] = 1; await R(/bad voucher/, C.connect(a).enter(...vt, { value: fee2 }));  // tier swapped
  await R(/not eligible/, C.connect(a).enter(...(await H.voucher(C, a.address, 0, { flags: 1 })), { value: fee }));   // no age confirmation
  await R(/not eligible/, C.connect(a).enter(...(await H.voucher(C, a.address, 0, { flags: 2 })), { value: fee }));   // not eligible
  await R(/voucher expired/, C.connect(a).enter(...(await H.voucher(C, a.address, 0, { ttl: -5 })), { value: fee }));
  await R(/voucher expired/, C.connect(a).enter(...(await H.voucher(C, a.address, 0, { ttl: 7200 })), { value: fee })); // too long-lived
  await R(/bad voucher/, C.connect(a).enter(...(await H.voucher(C, a.address, 0, { chainId: 1 })), { value: fee }));    // other chain's domain
  await R(/wrong fee/, C.connect(a).enter(...v, { value: E('0.5') }));
  await (await C.connect(H.owner).setRegionBlocked(reg('US-WA'), true)).wait();
  await R(/region blocked/, C.connect(a).enter(...(await H.voucher(C, a.address, 0, { region: 'US-WA' })), { value: fee }));
  const ev = await H.events(C, C.connect(a).enter(...v, { value: fee }), 'RunStarted');
  assert.equal(ethers.toUtf8String(ev[0].args.region).replace(/\0+$/, ''), 'US-TX');
  await (await C.connect(a).acknowledgeForfeit(ev[0].args.runId)).wait();
  await R(/bad voucher/, C.connect(a).enter(...v, { value: fee }));                                    // nonce already used: no replay
});

test('win flow: resolver posts, player signs, fee booked, sweep goes to feeRecipient', async () => {
  const [, , c] = H.players; const id = await H.finish(C, c, 1, 20, 180, 1);
  const r = await C.getRun(id); assert.equal(r.status, 2n); assert.equal(F(r.reward), '2.574'); assert.equal(F(r.houseFee), '0.026');
  await R(/terms mismatch/, C.connect(c).acceptReward(id, r.orbs, r.timeSec, r.hits, r.reward + 1n));
  await R(/not player/, C.connect(H.players[3]).acceptReward(id, r.orbs, r.timeSec, r.hits, r.reward));
  const ev = await H.events(C, C.connect(c).acceptReward(id, r.orbs, r.timeSec, r.hits, r.reward), 'RunCompleted');
  assert.equal(ev[0].args.reward, r.reward); assert.equal(ev[0].args.settledByThirdParty, false);
  const b0 = await H.p.getBalance(H.feeTo.address); const fa = await C.feesAccrued(); await (await C.connect(H.players[4]).sweepFees()).wait();
  assert.equal(await H.p.getBalance(H.feeTo.address) - b0, fa);
});

test('only the resolver resolves; owner, guardian and players cannot post results', async () => {
  const d = H.players[5]; const id = await H.enter(C, d, 0); await H.warp(90);
  for (const w of [H.owner, H.guardian, H.signer, d]) await R(/not resolver/, C.connect(w).submitResult(id, 30, 90, 0));
  await R(/bad orbs/, C.connect(H.resolver).submitResult(id, 31, 90, 0)); await R(/bad hits/, C.connect(H.resolver).submitResult(id, 1, 90, 3));
  await R(/too fast/, C.connect(H.resolver).submitResult(id, 1, 59, 0)); await R(/time mismatch/, C.connect(H.resolver).submitResult(id, 1, 200, 0));
  await (await C.connect(H.resolver).submitLoss(id)).wait(); assert.equal((await C.getRun(id)).status, 4n);
});

test('unsigned win: anyone can settle() after settleDelay, paying the PLAYER (never the caller)', async () => {
  const e = H.players[6]; const id = await H.finish(C, e, 0, 30, 100, 0);
  await R(/too early/, C.connect(H.players[7]).settle(id));
  await H.warp(DAY); const b0 = await H.p.getBalance(e.address);
  const ev = await H.events(C, C.connect(H.players[7]).settle(id), 'RunCompleted');
  assert.equal(ev[0].args.settledByThirdParty, true); assert.equal(await H.p.getBalance(e.address) - b0, ev[0].args.reward);
  await R(/no result/, C.connect(H.players[7]).settle(id));
});

test('refundUnresolved: an open run the operator never resolved returns the entry after runTtl + refundGrace', async () => {
  const f = H.players[8]; const id = await H.enter(C, f, 2); const res0 = await C.reserved();
  await H.warp(1800 + 3 * DAY - 100); await R(/not yet/, C.connect(H.players[9]).refundUnresolved(id));
  await H.warp(200); const b0 = await H.p.getBalance(f.address);
  await (await C.connect(H.players[9]).refundUnresolved(id)).wait();
  assert.equal(await H.p.getBalance(f.address) - b0, E('5')); assert.equal(res0 - await C.reserved(), E('10'));
  assert.equal((await C.getRun(id)).status, 5n); assert.equal(await C.activeRun(f.address), 0n);
});

test('re-enter: blocked while the run is live; stale run auto-forfeits; past the grace it is refunded instead', async () => {
  const g = H.players[9]; const id1 = await H.enter(C, g, 0);
  await R(/pending run/, C.connect(g).enter(...(await H.voucher(C, g.address, 0)), { value: E('1') }));
  await H.warp(1801); const id2 = await H.enter(C, g, 0); assert.equal((await C.getRun(id1)).status, 4n);
  await H.warp(1800 + 3 * DAY + 1); const b0 = await H.p.getBalance(g.address);
  const v = await H.voucher(C, g.address, 0); const tx = await C.connect(g).enter(...v, { value: E('1') }); const rc = await tx.wait();
  assert.equal((await C.getRun(id2)).status, 5n); // refunded (net balance change = -1 entry + 1 refund - gas)
  assert.ok(b0 - await H.p.getBalance(g.address) === rc.gasUsed * rc.gasPrice);
});

test('pause blocks enter, every resolve and payouts; refunds/forfeits/owed still work; only owner unpauses', async () => {
  const C2 = await H.deploy5(); const [a, b, c] = H.players;
  const fin = await H.finish(C2, a, 0, 20, 100, 0); const open = await H.enter(C2, b, 0); const open2 = await H.enter(C2, c, 0); await H.warp(100);
  await R(/not guardian/, C2.connect(a).pause());
  await (await C2.connect(H.guardian).pause()).wait(); assert.equal(await C2.paused(), true);
  await R(/paused/, C2.connect(H.players[3]).enter(...(await H.voucher(C2, H.players[3].address, 0)), { value: E('1') }));
  await R(/paused/, C2.connect(H.resolver).submitResult(open, 10, 100, 0)); await R(/paused/, C2.connect(H.resolver).submitLoss(open));
  const r = await C2.getRun(fin); await R(/paused/, C2.connect(a).acceptReward(fin, r.orbs, r.timeSec, r.hits, r.reward));
  await H.warp(DAY); await R(/paused/, C2.settle(fin));
  await (await C2.connect(H.resolver).refund(open)).wait(); assert.equal((await C2.getRun(open)).status, 5n); // operator refund still works
  await (await C2.connect(c).acknowledgeForfeit(open2)).wait();
  await R(/not owner/, C2.connect(H.guardian).unpause());
  await H.warp(30 * DAY); await (await C2.settle(fin)).wait(); assert.equal((await C2.getRun(fin)).status, 3n); // pause can't hold winnings forever
  await (await C2.connect(H.owner).unpause()).wait(); assert.equal(await C2.paused(), false);
});

test('voidResult: only owner, only while paused; refunds the entry of a suspect posted result', async () => {
  const C2 = await H.deploy5(); const a = H.players[4]; const id = await H.finish(C2, a, 1, 30, 60, 0);
  await R(/pause first/, C2.connect(H.owner).voidResult(id));
  await (await C2.connect(H.guardian).pause()).wait(); await R(/not owner/, C2.connect(H.guardian).voidResult(id));
  const b0 = await H.p.getBalance(a.address); await (await C2.connect(H.owner).voidResult(id)).wait();
  assert.equal(await H.p.getBalance(a.address) - b0, E('2')); assert.equal(await C2.reserved(), 0n);
});

test('daily payout ceiling: resolver cannot commit more than dailyCap per UTC day; lowering is instant, raising is timelocked', async () => {
  const C2 = await H.deploy5({ dailyCap: E('9'), fund: E('60') }); await H.toNextDay();
  const ws = H.players.slice(0, 6); let posted = 0; let blocked = null;
  for (const w of ws) { const id = await H.enter(C2, w, 1); await H.warp(61); try { await (await C2.connect(H.resolver).submitResult(id, 30, 61, 0)).wait(); posted++; } catch (e) { blocked = e; break; } }
  assert.equal(posted, 2); assert.match(String(blocked?.info?.error?.message || blocked?.message), /daily cap/); // 2 x 4 gross = 8; a third would be 12 > 9
  assert.equal(await C2.dailyLeft(), E('1'));
  await R(/use timelock/, C2.connect(H.owner).lowerDailyCap(E('10'))); await (await C2.connect(H.owner).lowerDailyCap(E('8'))).wait(); assert.equal(await C2.dailyLeft(), 0n);
  await R(/timelocked/, C2.connect(H.owner).setDailyCap(E('50')));
  await H.timelocked(C2, 'setDailyCap', [E('50')]); assert.equal(await C2.dailyCap(), E('50'));
});

test('snapshot: removing/repricing tiers and changing the formula mid-run never affects an open run', async () => {
  const C2 = await H.deploy5({ delay: 3600 }); const m = H.players[7];
  const id = await H.enter(C2, m, 2); // Marshal x5 under config v1
  await H.timelocked(C2, 'setTiers', [[{ fee: E('3'), multX100: 150, enabled: true }]]);                 // Marshal tier removed entirely (v4 panicked here)
  await H.timelocked(C2, 'setConfig', [{ ...CONFIG5, perOrb: E('0.01'), houseFeeBps: 500, cap: E('1.5'), runTtl: 86400 }]);
  assert.equal(await C2.tierCount(), 1n); assert.equal(await C2.cfgVersion(), 2n);
  // run was entered at 0s; we are ~7200s in, past its own 1800s ttl -> still governed by the OLD ttl
  await R(/expired/, C2.connect(H.resolver).submitResult(id, 30, 100, 0));
  const id2 = await H.enter(C2, H.players[8], 0); await H.warp(100);                                       // new run: new tier 0 = 3 DOGE x1.5, new config
  const q = await C2.quoteRun(id2, 30, 100, 0); assert.equal(F(q.gross), '2.1'); assert.equal(F(q.houseFee), '0.105'); // (0.5+30*0.01+0.6)=1.4 x1.5, 5% fee
  // and an old-config Marshal run resolves with its own terms:
  const C3 = await H.deploy5({ delay: 3600 }); const id3 = await H.enter(C3, m, 2);
  const data = C3.interface.encodeFunctionData('setTiers', [[{ fee: E('3'), multX100: 150, enabled: true }]]); await (await C3.connect(H.owner).schedule(data)).wait();
  await H.warp(3601); await (await C3.connect(H.owner).execute(data)).wait();
  await R(/expired/, C3.connect(H.resolver).submitResult(id3, 30, 100, 0)); // ttl passed while waiting on the timelock; use a fresh one below
  const C4 = await H.deploy5({ delay: 60 }); const id4 = await H.enter(C4, m, 2);
  const d4 = C4.interface.encodeFunctionData('setTiers', [[{ fee: E('3'), multX100: 150, enabled: true }]]); await (await C4.connect(H.owner).schedule(d4)).wait(); await H.warp(61); await (await C4.connect(H.owner).execute(d4)).wait();
  await H.warp(40); await (await C4.connect(H.resolver).submitResult(id4, 30, 100, 0)).wait();
  assert.equal(F((await C4.getRun(id4)).reward), '9.9'); // x5 snapshot honored after the tier was deleted
});

test('timelock: only owner schedules/executes, delay enforced, cancel works, withdraw limited to unreserved funds', async () => {
  const C2 = await H.deploy5({ delay: 3600, fund: E('20') });
  await R(/timelocked/, C2.connect(H.owner).withdraw(H.owner.address, 1n)); await R(/timelocked/, C2.connect(H.owner).setConfig(CONFIG5));
  const data = C2.interface.encodeFunctionData('withdraw', [H.owner.address, E('5')]);
  await R(/not owner/, C2.connect(H.resolver).schedule(data));
  await (await C2.connect(H.owner).schedule(data)).wait(); await R(/timelock/, C2.connect(H.owner).execute(data));
  await H.warp(3601); await R(/not owner/, C2.connect(H.resolver).execute(data));
  await (await C2.connect(H.owner).execute(data)).wait(); await R(/not scheduled/, C2.connect(H.owner).execute(data));
  const big = C2.interface.encodeFunctionData('withdraw', [H.owner.address, E('15')]); await (await C2.connect(H.owner).schedule(big)).wait();
  const id = await H.enter(C2, H.players[0], 2); await H.warp(3601);                                      // a Marshal run reserves 10
  await R(/reserved/, C2.connect(H.owner).execute(big));
  const c = C2.interface.encodeFunctionData('setTimelockDelay', [30]); await (await C2.connect(H.owner).schedule(c)).wait(); await H.warp(3601); await R(/bad delay/, C2.connect(H.owner).execute(c));
  const x = C2.interface.encodeFunctionData('setDailyCap', [E('1')]); const sid = await C2.opId(x); await (await C2.connect(H.owner).schedule(x)).wait();
  await (await C2.connect(H.owner).cancel(sid)).wait(); await H.warp(3601); await R(/not scheduled/, C2.connect(H.owner).execute(x));
  void id;
});

test('two-step ownership', async () => {
  const C2 = await H.deploy5(); const n = H.players[9];
  await R(/not owner/, C2.connect(n).transferOwnership(n.address));
  await (await C2.connect(H.owner).transferOwnership(n.address)).wait(); assert.equal(await C2.owner(), H.owner.address);
  await R(/not pending owner/, C2.connect(H.players[8]).acceptOwnership());
  await (await C2.connect(n).acceptOwnership()).wait(); assert.equal(await C2.owner(), n.address);
  await R(/not owner/, C2.connect(H.owner).unpause());
});

test('role rotation is immediate (leaked resolver/signer key can be replaced without waiting)', async () => {
  const C2 = await H.deploy5(); const nr = H.players[10];
  await (await C2.connect(H.owner).setRoles({ resolver: nr.address, voucherSigner: H.signer.address, pauseGuardian: H.guardian.address, feeRecipient: H.feeTo.address })).wait();
  const id = await H.enter(C2, H.players[0], 0); await H.warp(70);
  await R(/not resolver/, C2.connect(H.resolver).submitResult(id, 1, 70, 0)); await (await C2.connect(nr).submitResult(id, 1, 70, 0)).wait();
});
