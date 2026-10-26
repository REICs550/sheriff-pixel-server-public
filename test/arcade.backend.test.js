// Backend pay-to-play flow against a real SheriffArcade on a local ganache EVM (chainId 6281971).
const test = require('node:test'); const assert = require('assert'); const { ethers } = require('ethers'); const ganache = require('ganache');
const { compile, CONFIG, ARGS } = require('../scripts/arcade-contract'); const { createArcadeChain, ARCADE_ABI } = require('../src/arcade');
const { createRewards } = require('../src/rewards'); const { createApp } = require('../src/server'); const d = require('../src/dogeos');
const E = ethers.parseEther; let g, p, owner, alice, bob, K, srv, base, t, rewards;
const post = (u, b) => fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json() }));
async function enter(w) { const rc = await (await K.connect(w).enter({ value: CONFIG.fee })).wait(); return K.interface.parseLog(rc.logs.find(l => l.address === K.target)).args.runId.toString(); }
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
});
test('valid /claim resolves on-chain: reward paid to player; replay rejected; anti-cheat kept', async () => {
  const id = await enter(alice); const s = (await post('/session', { runId: id, player: alice.address })).j;
  t += 30000; assert.equal((await post('/claim', { token: s.token, completed: true, balls: 30, colors: 45, timeMs: 29000, noDamage: true })).j.error, 'too_fast');
  t += 70000; assert.equal((await post('/claim', { token: s.token, completed: true, balls: 30, colors: 45, timeMs: 150000, noDamage: true })).j.error, 'time_mismatch');
  assert.equal((await post('/claim', { token: s.token, completed: true, balls: 30, colors: 99, timeMs: 90000 })).j.error, 'implausible_colors');
  assert.equal((await post('/claim', { token: s.token, completed: true, balls: 30, colors: 45, timeMs: 90000, address: bob.address })).j.error, 'run_wrong_player');
  const before = await p.getBalance(alice.address);
  const c = await post('/claim', { token: s.token, completed: true, balls: 30, colors: 45, timeMs: 90000, noDamage: true });
  assert.equal(c.j.ok, true, JSON.stringify(c.j)); assert.equal(c.j.status, 'sent'); assert.equal(c.j.balls, 30); assert.equal(c.j.amountDoge, 2);
  assert.equal(await p.getBalance(alice.address) - before, E('2')); assert.match(c.j.url, /blockscout\.testnet\.dogeos\.com\/tx\/0x/);
  assert.equal((await post('/claim', { token: s.token, completed: true, balls: 30, colors: 45, timeMs: 90000 })).j.error, 'token_used');
  assert.equal((await post('/session', { runId: id, player: alice.address })).j.error, 'run_settled');
});
test('second session for same run cannot claim twice', async () => {
  const id = await enter(bob); const s1 = (await post('/session', { runId: id, player: bob.address })).j, s2 = (await post('/session', { runId: id, player: bob.address })).j;
  t += 100000; assert.equal((await post('/claim', { token: s1.token, completed: true, balls: 10, colors: 10, timeMs: 95000 })).j.amountDoge, 1);
  assert.equal((await post('/claim', { token: s2.token, completed: true, balls: 30, colors: 10, timeMs: 95000 })).j.error, 'run_settled');
});
test('no reward unless the level is completed; ball count validated', async () => {
  const id = await enter(alice); const s = (await post('/session', { runId: id, player: alice.address })).j; t += 100000;
  assert.equal((await post('/claim', { token: s.token, balls: 30, colors: 45, timeMs: 90000 })).j.error, 'level_not_completed');
  assert.equal((await post('/claim', { token: s.token, completed: false, balls: 30, colors: 45, timeMs: 90000 })).j.error, 'level_not_completed');
  assert.equal((await post('/claim', { token: s.token, completed: true, balls: 31, colors: 45, timeMs: 90000 })).j.error, 'implausible_balls');
  const c = await post('/claim', { token: s.token, completed: true, balls: 0, colors: 15, timeMs: 90000 }); assert.equal(c.j.amountDoge, 0.5);
});
test('player-signed forfeit: run closed on-chain, backend refuses to pay it', async () => {
  const id = await enter(bob); const s = (await post('/session', { runId: id, player: bob.address })).j;
  const bal = await p.getBalance(K.target); await (await K.connect(bob).acknowledgeForfeit(id)).wait();
  assert.equal(await p.getBalance(K.target), bal); t += 100000;
  assert.equal((await post('/claim', { token: s.token, completed: true, balls: 30, colors: 45, timeMs: 90000 })).j.error, 'run_forfeited');
  assert.equal((await post('/session', { runId: id, player: bob.address })).j.error, 'run_forfeited');
});
test('expired run rejected at /session', async () => {
  const id = await enter(alice); await p.send('evm_increaseTime', [CONFIG.ttl + 10]); await p.send('evm_mine', []);
  assert.equal((await post('/session', { runId: id, player: alice.address })).j.error, 'run_expired');
});
test('per-address daily run cap', async () => {
  rewards.cfg.arcadeRunsPerAddressDaily = 1; const id = await enter(alice); const s = (await post('/session', { runId: id, player: alice.address })).j;
  t += 100000; assert.equal((await post('/claim', { token: s.token, completed: true, balls: 30, colors: 45, timeMs: 90000 })).j.error, 'address_daily_cap');
});
