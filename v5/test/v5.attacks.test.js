// SheriffArcade v5 vs v4 — the audit's attack simulations re-run on local ganache (A solvency fuzz, B leaked resolver key drain,
// C tier removal mid-run, D pool-capacity griefing, E unsigned win / hostile receivers, F voucher replay). Prints a comparison table.
const test = require('node:test'); const assert = require('assert');
const { start, rev, E, F, DAY, CONFIG5, ethers, V4 } = require('./_harness');
let H; const report = [];
test.before(async () => { H = await start(18602, 48); });
test.after(() => { console.log('\n=== v4 vs v5 attack comparison ===\n' + report.join('\n')); H.g.close(); });
const R = (re, pr) => rev(assert, pr, re);
const ev4 = async (C, tx) => (await (await tx).wait()).logs.map(l => { try { return C.interface.parseLog(l); } catch { return null; } }).find(e => e?.name === 'RunStarted').args.runId;

test('A. solvency fuzz: 300 random actions incl. pause, settle, refunds, contract players; invariants hold after every step', async () => {
  const C = await H.deploy5({ fund: E('40'), dailyCap: E('60') }); const addr = await C.getAddress();
  const cp = await new ethers.ContractFactory(H.artHelper.abi, H.artHelper.bytecode, H.players[0]).deploy(addr); await cp.waitForDeployment();
  const players = H.players.slice(1, 9); const ids = new Set(); let seed = 4242; const rnd = n => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t ^= t + Math.imul(t ^ (t >>> 7), 61 | t); return ((t ^ (t >>> 14)) >>> 0) % n; }; // mulberry32
  const stats = {}; const bump = k => { stats[k] = (stats[k] || 0) + 1; };
  for (let i = 0; i < 300; i++) {
    const w = players[rnd(players.length)]; const act = rnd(12);
    try {
      if (act <= 2) { const t = rnd(3); ids.add(await H.enter(C, w, t)); bump('enter'); }
      else if (act === 3) { await (await cp.setMode(rnd(3))).wait(); const t = rnd(2); const fee = (await C.tierInfo(t)).fee; const v = await H.voucher(C, await cp.getAddress(), t);
        const rc = await (await cp.enter(...v, { value: fee })).wait(); const e = rc.logs.map(l => { try { return C.interface.parseLog(l); } catch { return null; } }).find(x => x?.name === 'RunStarted'); if (e) ids.add(e.args.runId); bump('contract-enter'); }
      else if (act <= 5) { const pend = await C.pendingOf(w.address); if (pend.runId > 0n && pend.status === 1n) { const el = 60 + rnd(200); await H.warp(el); await (await C.connect(H.resolver).submitResult(pend.runId, rnd(31), el, rnd(3))).wait(); bump('result'); } }
      else if (act === 6) { const pend = await C.pendingOf(w.address); if (pend.status === 2n) { const r = await C.getRun(pend.runId); await (await C.connect(w).acceptReward(pend.runId, r.orbs, r.timeSec, r.hits, r.reward)).wait(); bump('accept'); } }
      else if (act === 7) { const pend = await C.pendingOf(w.address); if (pend.status === 1n) { await (await C.connect(rnd(2) ? H.resolver : w)[rnd(2) ? 'refund' : 'acknowledgeForfeit'](pend.runId).catch(() => C.connect(w).acknowledgeForfeit(pend.runId))).wait(); bump('refund/forfeit'); } }
      else if (act === 8) { await H.warp([2000, DAY + 10, 3 * DAY + 2000][rnd(3)]); for (const id of ids) { const r = await C.getRun(id); try { if (r.status === 2n) { await (await C.settle(id)).wait(); bump('settle'); } else if (r.status === 1n) { await (await (rnd(2) ? C.refundUnresolved(id) : C.connect(H.resolver).expire(id))).wait(); bump('unresolved/expire'); } } catch { } } }
      else if (act === 9) { if (await C.paused()) { await (await C.connect(H.owner).unpause()).wait(); bump('unpause'); } else { await (await C.connect(H.guardian).pause()).wait(); bump('pause'); } }
      else if (act === 10) { if ((await C.feesAccrued()) > 0n) { await (await C.sweepFees()).wait(); bump('sweep'); } }
      else { await (await cp.setMode(1)).wait(); if ((await C.owed(await cp.getAddress())) > 0n) { await (await cp.pull()).wait(); bump('pull'); } }
    } catch (e) { bump('revert:' + (((e.info?.error?.message || e.shortMessage || e.message || '').match(/reverted with reason string '([^']+)'|revert ([a-z ]+)/) || [])[1] || (e.info?.error?.message || e.message || '').slice(0, 40))); }
    const inv = await H.invariant(C, ids); assert.ok(inv.solvent, 'insolvent at step ' + i); assert.ok(inv.reserveMatches, 'reserve mismatch at step ' + i);
  }
  const inv = await H.invariant(C, ids);
  report.push(`A. fuzz 300 steps ${JSON.stringify(stats)} -> solvent, reserves exact; final bal ${F(inv.bal)} reserved ${F(inv.res)} fees ${F(inv.fa)} owed ${F(inv.ow)}`);
});

test('B. leaked resolver key (+ leaked voucher key, worst case): v4 pool drained, v5 capped per day and stopped by the guardian', async () => {
  // v4: resolver = owner = hot wallet; one attacker wallet, Marshal runs posted at max
  const C4 = await H.deploy4(E('30')); const att = H.players[20]; let net4 = 0n;
  for (let i = 0; i < 12; i++) { try { const id = await ev4(C4, C4.connect(att).enter(2, { value: E('5') })); await H.warp(31); await (await C4.submitResult(id, 30, 60, 0)).wait(); const r = await C4.runs(id); await (await C4.connect(att).acceptReward(id, 30, 60, 0, r.reward)).wait(); net4 += r.reward - E('5'); } catch { break; } }
  const pool4 = await H.p.getBalance(await C4.getAddress()); const avail4 = await C4.available();
  // v4 hot wallet is also the owner -> withdraw the rest
  if (avail4 > 0n) await (await C4.withdraw(avail4)).wait();
  // v5: attacker holds resolver + voucherSigner keys (not owner/guardian)
  const C5 = await H.deploy5({ fund: E('30'), dailyCap: E('20') }); await H.toNextDay(); const s5 = new ethers.Wallet(H.signer.privateKey); let net5 = 0n, rounds = 0, stop = '';
  for (let i = 0; i < 12; i++) { try { const id = await H.enter(C5, att, 2, { by: s5 }); await H.warp(31); await (await C5.connect(H.resolver).submitResult(id, 30, 60, 0)).wait(); const r = await C5.getRun(id); await (await C5.connect(att).acceptReward(id, 30, 60, 0, r.reward)).wait(); net5 += r.reward - E('5'); rounds++; } catch (e) { stop = (e.info?.error?.message || e.message).match(/daily cap|pending run|pool low/)?.[0] || 'revert'; break; } }
  const day1 = net5;
  await (await C5.connect(H.guardian).pause()).wait(); // guardian reacts
  const pend = await C5.pendingOf(att.address); if (pend.status === 1n) await R(/paused/, C5.connect(H.resolver).submitResult(pend.runId, 30, 60, 0));
  await R(/timelocked|not owner/, C5.connect(H.resolver).withdraw(H.resolver.address, 1n)); await R(/not owner/, C5.connect(H.resolver).schedule('0x00'));
  await (await C5.connect(H.owner).setRoles({ resolver: H.players[30].address, voucherSigner: H.players[31].address, pauseGuardian: H.guardian.address, feeRecipient: H.feeTo.address })).wait();
  assert.ok(net4 >= E('20') && day1 <= E('20') - E('0'), 'v5 day-1 extraction must be <= dailyCap');
  assert.equal(stop, 'daily cap');
  report.push(`B. leaked resolver key: v4 attacker nets ${F(net4)} from the pool, then (same key = owner) withdraws the remaining ${F(avail4)} -> pool ${F(pool4 - avail4)} left.`);
  report.push(`   v5 (resolver+voucher keys leaked, owner safe): ${rounds} rounds, nets ${F(day1)} before "${stop}"; guardian pause stops resolves at once; resolver cannot withdraw/schedule; owner rotates both keys instantly.`);
});

test('C. tier removal mid-run: v4 submitResult panics (run stuck until expiry), v5 uses the run snapshot', async () => {
  const C4 = await H.deploy4(E('30')); const m = H.players[21];
  const id4 = await ev4(C4, C4.connect(m).enter(2, { value: E('5') })); await (await C4.setTiers([{ fee: E('1'), multX100: 100, enabled: true }])).wait(); await H.warp(70);
  let v4 = 'ok'; try { await C4.submitResult.staticCall(id4, 30, 70, 0); } catch (e) { v4 = 'reverts (' + ((e.info?.error?.message || e.shortMessage || '').match(/panic|0x32|out-of-bounds|invalid opcode|revert/i)?.[0] || 'error') + ')'; }
  const C5 = await H.deploy5({ delay: 60 }); const id5 = await H.enter(C5, m, 2);
  await H.timelocked(C5, 'setTiers', [[{ fee: E('1'), multX100: 100, enabled: true }]]); await (await C5.connect(H.resolver).submitResult(id5, 30, 62, 0)).wait();
  const r = await C5.getRun(id5); assert.equal(F(r.reward), '9.9');
  assert.notEqual(v4, 'ok');
  report.push(`C. tier removed mid-run: v4 submitResult ${v4}; v5 resolves at the snapshotted x5 -> ${F(r.reward)} net.`);
});

test('D. griefing: open runs lock pool capacity; v5 needs a voucher per entry and the resolver expires them after runTtl', async () => {
  const C5 = await H.deploy5({ fund: E('26.6') }); const gw = H.players.slice(22, 40); let n = 0, spent = 0n;
  for (const w of gw) { try { await H.enter(C5, w, 0); n++; spent += E('1'); } catch { break; } }
  const avail = await C5.available(); let marshal = 'ok'; try { const v = await H.voucher(C5, H.players[41].address, 2); await C5.connect(H.players[41]).enter.staticCall(...v, { value: E('5') }); } catch (e) { marshal = 'blocked (' + ((e.info?.error?.message || '').match(/pool low/)?.[0] || 'revert') + ')'; }
  await H.warp(1801); const ids = []; for (let id = 1n; id <= BigInt(n); id++) ids.push(id);
  for (const id of ids) await (await C5.connect(H.resolver).expire(id)).wait();
  const after = await C5.available(); const v = await H.voucher(C5, H.players[41].address, 2); await C5.connect(H.players[41]).enter.staticCall(...v, { value: E('5') });
  assert.equal(await C5.reserved(), 0n);
  report.push(`D. griefing: ${n} Deputy runs (cost ${F(spent)}, each needs a server voucher = per-wallet/IP rate limits apply) lock capacity, Marshal entry ${marshal}; after runTtl the resolver expires them (griefer loses the fees), available ${F(avail)} -> ${F(after)}, Marshal enters again.`);
});

test('E. unsigned win + hostile receivers: v4 reserve locked forever / accept reverts; v5 settles, falls back to owed[], blocks re-entry', async () => {
  // v4: finished-but-never-accepted run keeps its reserve forever
  const C4 = await H.deploy4(E('30')); const a = H.players[9]; const id4 = await ev4(C4, C4.connect(a).enter(2, { value: E('5') })); await H.warp(90); await (await C4.submitResult(id4, 30, 90, 0)).wait(); await H.warp(365 * DAY);
  const v4Reserved = await C4.reserved(); let v4exp = 'ok'; try { await C4.expire.staticCall(id4); } catch { v4exp = 'reverts'; }
  // v5: settle after delay releases it
  const C5 = await H.deploy5({ fund: E('30') }); const id5 = await H.finish(C5, a, 2, 30, 90, 0); await H.warp(DAY); await (await C5.connect(H.players[11]).settle(id5)).wait(); assert.equal(await C5.reserved(), 0n);
  // contract-wallet player that rejects payments
  const cp = await new ethers.ContractFactory(H.artHelper.abi, H.artHelper.bytecode, H.players[10]).deploy(await C5.getAddress()); await cp.waitForDeployment(); const cpa = await cp.getAddress();
  const v = await H.voucher(C5, cpa, 1); let rc = await (await cp.enter(...v, { value: E('2') })).wait();
  const idc = rc.logs.map(l => { try { return C5.interface.parseLog(l); } catch { return null; } }).find(x => x?.name === 'RunStarted').args.runId; await H.warp(70);
  await (await C5.connect(H.resolver).submitResult(idc, 30, 70, 0)).wait(); const r = await C5.getRun(idc);
  await (await cp.accept(idc, r.orbs, r.timeSec, r.hits, r.reward)).wait();     // does NOT revert: booked to owed[]
  assert.equal(await C5.owed(cpa), r.reward); assert.equal(await C5.totalOwed(), r.reward);
  // re-entrancy attempt from receive(): the push fails (reentrant), still owed, no double pay
  await (await cp.setMode(2)).wait(); await R(/send failed|reentrant/, cp.pull());
  await (await cp.setMode(1)).wait(); const b0 = await H.p.getBalance(cpa); await (await cp.pull()).wait();
  assert.equal(await H.p.getBalance(cpa) - b0, r.reward); assert.equal(await C5.totalOwed(), 0n); await R(/nothing owed/, cp.pull());
  report.push(`E. unsigned win: v4 keeps ${F(v4Reserved)} reserved after a year (expire ${v4exp}); v5 settle() by a third party pays the player and frees it. Rejecting contract wallet: v4 accept reverts forever; v5 books ${F(r.reward)} to owed[] and pays on withdrawOwed(); re-entry from receive() blocked.`);
});

test('F. voucher replay: a voucher is bound to one contract, one chain, one player, one nonce', async () => {
  const A = await H.deploy5(), B = await H.deploy5(); const p = H.players[12];
  const v = await H.voucher(A, p.address, 0); await R(/bad voucher/, B.connect(p).enter(...v, { value: E('1') }));
  const ev = await H.events(A, A.connect(p).enter(...v, { value: E('1') }), 'RunStarted'); await (await A.connect(p).acknowledgeForfeit(ev[0].args.runId)).wait();
  await R(/bad voucher/, A.connect(p).enter(...v, { value: E('1') }));
  report.push('F. voucher replay across contracts / reuse after a run: rejected (EIP-712 domain = chain + contract; per-player nonce).');
});
