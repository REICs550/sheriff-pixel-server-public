// Backend pay-to-play flow against a real SheriffArcade on a local ganache EVM (chainId 6281971).
const test = require('node:test'); const assert = require('assert'); const { ethers } = require('ethers'); const ganache = require('ganache');
const { compile, CONFIG, ARGS } = require('../scripts/arcade-contract'); const { createArcadeChain, ARCADE_ABI } = require('../src/arcade');
const { createRewards } = require('../src/rewards'); const { createApp } = require('../src/server'); const d = require('../src/dogeos');
const E = ethers.parseEther; let g, p, owner, alice, bob, K, srv, base, t, rewards;
const post = (u, b) => fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json() }));
async function enter(w) { const rc = await (await K.connect(w).enter(0, { value: CONFIG.fee })).wait(); return K.interface.parseLog(rc.logs.find(l => l.address === K.target)).args.runId.toString(); }
test.before(async () => {
  const keys = [4, 5, 6].map(i => '0x' + String(i).padStart(64, '0'));
  g = ganache.server({ chain: { chainId: 6281971 }, logging: { quiet: true }, wallet: { accounts: keys.map(k => ({ secretKey: k, balance: '0x' + E('1000').toString(16) })) } });
  await g.listen(18549); p = new ethers.JsonRpcProvider('http://127.0.0.1:18549', 6281971, { staticNetwork: true, cacheTimeout: -1 });
  [owner, alice, bob] = keys.map(k => new ethers.Wallet(k, p)); const a = compile();
  K = await new ethers.ContractFactory(a.abi, a.bytecode, owner).deploy(...ARGS(CONFIG)); await K.waitForDeployment();
  await (await owner.sendTransaction({ to: K.target, value: E('20') })).wait();
  const arcade = createArcadeChain({ provider: p, contract: new ethers.Contract(K.target, ARCADE_ABI, owner) });
  t = Date.now(); rewards = createRewards({ secret: 's', now: () => t, validateAddress: d.isEvmAddress, normalizeAddress: d.normalize });
  srv = createApp({ rewards, arcade, network: 'test' }).listen(0); base = 'http://127.0.0.1:' + srv.address().port;
});
test.after(async () => { srv.close(); await g.close(); });
test('/session requires a real, owned, open run', async () => {
  assert.equal((await post('/session', {})).j.error, 'bad_run_id');
  assert.equal((await post('/session', { runId: '77', player: alice.address })).j.error, 'run_not_found');
  const id = await enter(alice);
  assert.equal((await post('/session', { runId: id, player: bob.address })).j.error, 'run_wrong_player');
  assert.equal((await post('/session', { runId: id, player: 'nope' })).j.error, 'bad_address');
  const s = await post('/session', { runId: id, player: alice.address.toLowerCase() }); assert.equal(s.j.ok, true); assert.equal(s.j.runId, id);
  await (await K.connect(alice).acknowledgeForfeit(id)).wait();
});
const warp = async sec => { await p.send('evm_increaseTime', [sec]); await p.send('evm_mine', []); t += sec * 1000; };
const good = (tok, o = {}) => ({ token: tok, completed: true, bossDefeated: true, balls: 20, hits: 1, colors: 30, timeMs: 179500, ...o });
async function acceptAll(w, id) { const r = await K.runs(id); return (await K.connect(w).acceptReward(id, r.orbs, r.timeSec, r.hits, r.reward)).wait(); }
test('valid /claim posts result (no payout yet); player signature pays; anti-cheat kept', async () => {
  const id = await enter(alice); const s = (await post('/session', { runId: id, player: alice.address })).j;
  t += 30000; assert.equal((await post('/claim', good(s.token, { timeMs: 29000 }))).j.error, 'too_fast');
  assert.equal((await post('/claim', good(s.token, { timeMs: 150000 }))).j.error, 'time_mismatch');
  await warp(170);
  assert.equal((await post('/claim', good(s.token, { colors: 99 }))).j.error, 'implausible_colors');
  assert.equal((await post('/claim', good(s.token, { hits: 3 }))).j.error, 'implausible_damage');
  assert.equal((await post('/claim', good(s.token, { hits: -1 }))).j.error, 'implausible_damage');
  assert.equal((await post('/claim', good(s.token, { address: bob.address }))).j.error, 'run_wrong_player');
  const before = await p.getBalance(alice.address);
  const c = await post('/claim', good(s.token));
  assert.equal(c.j.ok, true, JSON.stringify(c.j)); assert.equal(c.j.status, 'awaiting_signature'); assert.equal(c.j.amountDoge, 1.287); assert.equal(c.j.houseFeeDoge, 0.013);
  assert.deepEqual([c.j.breakdown.base, c.j.breakdown.orbBonus, c.j.breakdown.timeBonus, c.j.breakdown.damagePenalty], [0.5, 0.6, 0.4, 0.2]);
  assert.equal(c.j.timeSec, 180); assert.equal(await p.getBalance(alice.address), before); // nothing paid before signature
  const pd = await fetch(base + '/pending/' + alice.address).then(r => r.json()); assert.equal(pd.status, 'awaiting_signature'); assert.equal(pd.reward, 1.287);
  await assert.rejects(K.connect(alice).enter(0, { value: CONFIG.fee })); // blocked until signed
  assert.equal((await post('/claim', good(s.token))).j.error, 'token_used');
  assert.equal((await post('/session', { runId: id, player: alice.address })).j.error, 'run_settled');
  const rc = await (await K.connect(alice).acceptReward(id, 20, 180, 1, E('1.287'))).wait(); assert.equal(rc.status, 1);
  assert.equal(await p.getBalance(alice.address) - before + rc.fee, E('1.287'));
  assert.equal((await fetch(base + '/pending/' + alice.address).then(r => r.json())).status, 'none');
});
test('/quote exposes the breakdown', async () => {
  const q = await fetch(base + '/quote?orbs=30&timeSec=100&hits=0').then(r => r.json()); assert.equal(q.total, 1.98); assert.equal(q.gross, 2); assert.equal(q.houseFee, 0.02); assert.equal(q.timeBonus, 0.6);
  assert.equal((await fetch(base + '/pending/nope').then(r => r.json())).error, 'bad_address');
});
test('second session for same run cannot claim twice', async () => {
  const id = await enter(bob); const s1 = (await post('/session', { runId: id, player: bob.address })).j, s2 = (await post('/session', { runId: id, player: bob.address })).j;
  await warp(100); assert.equal((await post('/claim', good(s1.token, { balls: 10, hits: 0, timeMs: 95000 }))).j.amountDoge, 1.386);
  assert.equal((await post('/claim', good(s2.token, { balls: 30, timeMs: 95000 }))).j.error, 'run_settled'); await acceptAll(bob, id);
});
test('no reward unless the boss is beaten; ball count validated', async () => {
  const id = await enter(alice); const s = (await post('/session', { runId: id, player: alice.address })).j; await warp(400);
  assert.equal((await post('/claim', good(s.token, { completed: undefined }))).j.error, 'boss_not_defeated');
  assert.equal((await post('/claim', good(s.token, { bossDefeated: false }))).j.error, 'boss_not_defeated');
  assert.equal((await post('/claim', good(s.token, { balls: 31 }))).j.error, 'implausible_balls');
  const c = await post('/claim', good(s.token, { balls: 0, hits: 2, timeMs: 390000 })); assert.equal(c.j.amountDoge, 0.495); await acceptAll(alice, id);
});
test('player-signed forfeit: run closed on-chain, backend refuses to pay it', async () => {
  const id = await enter(bob); const s = (await post('/session', { runId: id, player: bob.address })).j;
  const bal = await p.getBalance(K.target); await (await K.connect(bob).acknowledgeForfeit(id)).wait();
  assert.equal(await p.getBalance(K.target), bal); await warp(100);
  assert.equal((await post('/claim', good(s.token, { timeMs: 90000 }))).j.error, 'run_forfeited');
  assert.equal((await post('/session', { runId: id, player: bob.address })).j.error, 'run_forfeited');
});
test('expired run rejected at /session', async () => {
  const id = await enter(alice); await warp(CONFIG.ttl + 10);
  assert.equal((await post('/session', { runId: id, player: alice.address })).j.error, 'run_expired'); await (await K.expire(id)).wait();
});
test('per-address daily run cap', async () => {
  rewards.cfg.arcadeRunsPerAddressDaily = 1; const id = await enter(alice); const s = (await post('/session', { runId: id, player: alice.address })).j;
  await warp(100); assert.equal((await post('/claim', good(s.token, { timeMs: 90000 }))).j.error, 'address_daily_cap');
});
