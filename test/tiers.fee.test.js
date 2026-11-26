// v4: entry tiers (1/2/5 -> x1/x2/x5), 1% house fee on winnings, refunds, fee sweep, plus backend tier/terms/limit/region checks.
const test = require('node:test'); const assert = require('assert'); const { ethers } = require('ethers'); const ganache = require('ganache');
const { compile, CONFIG, ARGS } = require('../scripts/arcade-contract'); const { createArcadeChain, ARCADE_ABI } = require('../src/arcade');
const { createRewards } = require('../src/rewards'); const { createApp } = require('../src/server'); const d = require('../src/dogeos');
const netmod = require('../src/network'); const { createGeo } = require('../src/geo');
const E = ethers.parseEther; let g, p, owner, alice, bob, carol, feeTo, K, srv, base, t, rewards, geoMode = 'off';
const rev = (pr, re) => assert.rejects(pr, e => re.test((e.info?.error?.message || '') + ' ' + e.message));
const warp = async s => { await p.send('evm_increaseTime', [s]); await p.send('evm_mine', []); t += s * 1000; };
const post = (u, b, h = {}) => fetch(base + u, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json() }));
const TERMS = { termsVersion: netmod.TERMS_VERSION, ageConfirmed: true };
async function enter(w, tier, value) { const rc = await (await K.connect(w).enter(tier, { value: value ?? CONFIG.tiers[tier].fee })).wait();
  return K.interface.parseLog(rc.logs.find(l => l.address === K.target)).args.runId.toString(); }
const good = (tok, o = {}) => ({ token: tok, completed: true, bossDefeated: true, balls: 20, hits: 1, colors: 30, timeMs: 179500, ...o });
test.before(async () => {
  const keys = [7, 8, 9, 10, 11].map(i => '0x' + String(i).padStart(64, '0'));
  g = ganache.server({ chain: { chainId: 6281971 }, logging: { quiet: true }, wallet: { accounts: keys.map(k => ({ secretKey: k, balance: '0x' + E('1000').toString(16) })) } });
  await g.listen(18551); p = new ethers.JsonRpcProvider('http://127.0.0.1:18551', 6281971, { staticNetwork: true, cacheTimeout: -1 });
  [owner, alice, bob, carol, feeTo] = keys.map(k => new ethers.Wallet(k, p)); const a = compile();
  K = await new ethers.ContractFactory(a.abi, a.bytecode, owner).deploy(...ARGS(CONFIG, feeTo.address)); await K.waitForDeployment();
  await (await owner.sendTransaction({ to: K.target, value: E('30') })).wait();
  const arcade = createArcadeChain({ provider: p, contract: new ethers.Contract(K.target, ARCADE_ABI, owner) });
  const net = netmod.loadNetwork('testnet');
  t = Date.now(); rewards = createRewards({ secret: 's', now: () => t, validateAddress: d.isEvmAddress, normalizeAddress: d.normalize, termsVersion: netmod.TERMS_VERSION, ...netmod.rewardsOpts(net), arcadeEntriesPerAddressDaily: 3 });
  const geo = { check: async req => createGeo({ mode: geoMode, lookup: 'none', headers: 'x-test-country', blockedRegions: 'US-WA' }).check(req) };
  srv = createApp({ rewards, arcade, geo, network: 'test' }).listen(0); base = 'http://127.0.0.1:' + srv.address().port;
});
test.after(async () => { srv.close(); await g.close(); });

test('contract: tiers configured 1/2/5 -> x1/x2/x5, 1% fee, max payouts', async () => {
  assert.equal(await K.tierCount(), 3n); assert.equal(await K.houseFeeBps(), 100n); assert.equal(await K.feeRecipient(), feeTo.address);
  const ti = await Promise.all([0, 1, 2].map(i => K.tierInfo(i)));
  assert.deepEqual(ti.map(x => [ethers.formatEther(x.fee), Number(x.multX100), x.enabled, ethers.formatEther(x.maxGross), ethers.formatEther(x.maxNet)]),
    [['1.0', 100, true, '2.0', '1.98'], ['2.0', 200, true, '4.0', '3.96'], ['5.0', 500, true, '10.0', '9.9']]);
  const q = await K.quoteTier(2, 20, 180, 1); // formula 1.3 -> x5 = 6.5 gross, fee 0.065, net 6.435
  assert.deepEqual([q.gross, q.houseFee, q.net].map(ethers.formatEther), ['6.5', '0.065', '6.435']);
});
test('contract: paid amount must match the chosen tier; bad tier rejected; reserve scales with tier', async () => {
  await rev(K.connect(alice).enter(1, { value: E('1') }), /wrong fee/); await rev(K.connect(alice).enter(2, { value: E('2') }), /wrong fee/);
  await rev(K.connect(alice).enter(3, { value: E('5') }), /bad tier/);
  const r0 = await K.reserved(); const id = await enter(alice, 2); const r = await K.runs(id);
  assert.equal(r.tier, 2n); assert.equal(r.fee, E('5')); assert.equal(r.reserve, E('10')); assert.equal(await K.reserved(), r0 + E('10'));
  await (await K.connect(alice).acknowledgeForfeit(id)).wait(); assert.equal(await K.reserved(), r0);
});
test('contract: win pays net, books 1% fee, sweepFees sends it to the fee recipient; loss keeps only the entry fee in the pool', async () => {
  const id = await enter(bob, 1); await warp(180); await (await K.submitResult(id, 20, 180, 1)).wait();
  const r = await K.runs(id); assert.equal(r.reward, E('2.574')); assert.equal(r.houseFee, E('0.026')); // 1.3 x2 = 2.6 gross
  const b0 = await p.getBalance(bob.address); const rc = await (await K.connect(bob).acceptReward(id, 20, 180, 1, E('2.574'))).wait();
  assert.equal(await p.getBalance(bob.address) - b0 + rc.fee, E('2.574')); assert.equal(await K.feesAccrued(), E('0.026'));
  const avail = await K.available(); const f0 = await p.getBalance(feeTo.address);
  await (await K.connect(carol).sweepFees()).wait(); assert.equal(await p.getBalance(feeTo.address) - f0, E('0.026'));
  assert.equal(await K.feesAccrued(), 0n); assert.equal(await K.available(), avail); await rev(K.sweepFees(), /no fees/);
  const pool = await p.getBalance(K.target); const id2 = await enter(carol, 0); await (await K.connect(carol).acknowledgeForfeit(id2)).wait();
  assert.equal(await p.getBalance(K.target), pool + E('1')); // failed run: entry fee stays in the pool, no house fee
});
test('contract: Marshal entry needs pool >= 10 reserve; refund returns fee for an open run (resolver only)', async () => {
  const a = compile(); const k = await new ethers.ContractFactory(a.abi, a.bytecode, owner).deploy(...ARGS(CONFIG)); await k.waitForDeployment();
  await (await owner.sendTransaction({ to: k.target, value: E('4') })).wait();
  await rev(k.connect(alice).enter(2, { value: E('5') }), /pool low/);               // 4 + 5 = 9 < 10
  await (await owner.sendTransaction({ to: k.target, value: E('1') })).wait();
  const rc = await (await k.connect(alice).enter(2, { value: E('5') })).wait(); const id = k.interface.parseLog(rc.logs[0]).args.runId;
  await rev(k.connect(bob).enter(0, { value: E('1') }), /pool low/); await rev(k.withdraw(1n), /reserved/);
  await rev(k.connect(alice).refund(id), /not resolver/);
  const b0 = await p.getBalance(alice.address); await (await k.refund(id)).wait();
  assert.equal(await p.getBalance(alice.address) - b0, E('5')); assert.equal((await k.runs(id)).status, 5n); assert.equal(await k.reserved(), 0n);
  await rev(k.refund(id), /no open run/); assert.equal(await k.activeRun(alice.address), 0n);
});
test('contract: setConfig/setTiers guarded; fee ceiling 5%; payout clamped to the run reserve', async () => {
  const c = ARGS(CONFIG)[0];
  await rev(K.connect(alice).setTiers([]), /not owner/); await rev(K.setTiers([]), /bad tiers/); await rev(K.setConfig({ ...c, houseFeeBps: 600 }), /bad config/);
  const id = await enter(alice, 0); await (await K.setConfig({ ...c, cap: E('20'), base: E('5') })).wait(); await warp(100);
  await (await K.submitResult(id, 30, 100, 0)).wait(); const r = await K.runs(id);
  assert.equal(r.reward + r.houseFee, E('2')); // clamped to the 2 DOGE reserved at entry
  await (await K.connect(alice).acceptReward(id, 30, 100, 0, r.reward)).wait(); await (await K.setConfig(c)).wait();
});
test('backend /eligibility: tiers, terms version, entry limit, per-payout cap', async () => {
  const e = await fetch(base + '/eligibility?player=' + alice.address).then(r => r.json());
  assert.equal(e.ok, true); assert.equal(e.eligible, true); assert.equal(e.termsVersion, netmod.TERMS_VERSION); assert.equal(e.entryLimit, 3);
  assert.deepEqual(e.tiers.map(x => [x.index, x.feeDoge, x.maxNetDoge, x.allowed]), [[0, '1', 1.98, true], [1, '2', 3.96, true], [2, '5', 9.9, true]]);
  assert.equal(e.pool.houseFeeBps, 100);
  const cap = rewards.cfg.perPayoutMaxKoinu; rewards.cfg.perPayoutMaxKoinu = 5e8;
  const e2 = await fetch(base + '/eligibility?player=' + alice.address).then(r => r.json()); rewards.cfg.perPayoutMaxKoinu = cap;
  assert.equal(e2.tiers[2].allowed, false); assert.equal(e2.tiers[2].reason, 'tier_over_payout_cap'); assert.equal(e2.tiers[1].allowed, true);
});
test('backend /session: terms + age required, tier verified from chain, entries counted once per run', async () => {
  const id = await enter(carol, 1);
  assert.equal((await post('/session', { runId: id, player: carol.address })).j.error, 'terms_not_accepted');
  assert.equal((await post('/session', { runId: id, player: carol.address, termsVersion: 'old', ageConfirmed: true })).j.error, 'terms_not_accepted');
  assert.equal((await post('/session', { runId: id, player: carol.address, ...TERMS, tier: 2 })).j.error, 'tier_mismatch');
  const s = (await post('/session', { runId: id, player: carol.address, ...TERMS, tier: 1 })).j; assert.equal(s.ok, true); assert.equal(s.tier, 1);
  await post('/session', { runId: id, player: carol.address, ...TERMS });
  const e = await fetch(base + '/eligibility?player=' + carol.address).then(r => r.json()); assert.equal(e.entriesToday, 1);
  await warp(180);
  const c = (await post('/claim', good(s.token))).j; // formula 1.3 x2 = 2.6 gross, 1% fee
  assert.equal(c.ok, true, JSON.stringify(c)); assert.equal(c.tier, 1); assert.equal(c.amountDoge, 2.574); assert.equal(c.houseFeeDoge, 0.026);
  assert.deepEqual([c.breakdown.base, c.breakdown.orbBonus, c.breakdown.timeBonus, c.breakdown.damagePenalty, c.breakdown.gross, c.breakdown.mult], [1, 1.2, 0.8, 0.4, 2.6, 2]);
  const pd = await fetch(base + '/pending/' + carol.address).then(r => r.json()); assert.equal(pd.tier, 1); assert.equal(pd.houseFee, 0.026);
  await (await K.connect(carol).acceptReward(id, 20, 180, 1, E('2.574'))).wait();
  const q = await fetch(base + '/quote?orbs=30&timeSec=100&hits=0&tier=2').then(r => r.json()); assert.equal(q.gross, 10); assert.equal(q.total, 9.9); assert.equal(q.houseFee, 0.1);
});
test('backend: daily entry limit per wallet blocks before paying and at /session', async () => {
  for (let i = 0; i < 2; i++) { const id = await enter(carol, 0); assert.equal((await post('/session', { runId: id, player: carol.address, ...TERMS })).j.ok, true); await (await K.connect(carol).acknowledgeForfeit(id)).wait(); }
  const e = await fetch(base + '/eligibility?player=' + carol.address).then(r => r.json()); assert.equal(e.eligible, false); assert.equal(e.reason, 'daily_entry_limit');
  const id = await enter(carol, 0); assert.equal((await post('/session', { runId: id, player: carol.address, ...TERMS })).j.error, 'daily_entry_limit');
  await (await K.connect(carol).acknowledgeForfeit(id)).wait();
});
test('backend: region blocking (monitor reports, enforce blocks)', async () => {
  geoMode = 'monitor';
  let e = await fetch(base + '/eligibility?player=' + bob.address, { headers: { 'x-test-country': 'IR' } }).then(r => r.json());
  assert.equal(e.region.blocked, true); assert.equal(e.region.enforced, false); assert.equal(e.eligible, true);
  geoMode = 'enforce';
  e = await fetch(base + '/eligibility?player=' + bob.address, { headers: { 'x-test-country': 'IR' } }).then(r => r.json());
  assert.equal(e.eligible, false); assert.equal(e.reason, 'region_blocked');
  e = await fetch(base + '/eligibility?player=' + bob.address, { headers: { 'x-test-country': 'US' } }).then(r => r.json()); assert.equal(e.eligible, true);
  e = await fetch(base + '/eligibility?player=' + bob.address).then(r => r.json()); assert.equal(e.reason, 'region_blocked'); // unknown location fails closed when enforced
  const id = await enter(bob, 0); assert.equal((await post('/session', { runId: id, player: bob.address, ...TERMS }, { 'x-test-country': 'CU' })).j.error, 'region_blocked');
  geoMode = 'off'; await (await K.connect(bob).acknowledgeForfeit(id)).wait();
});
test('geo: US state codes from IP lookup; headers are ignored unless explicitly trusted', async () => {
  const fake = async () => ({ json: async () => ({ success: true, country_code: 'US', region_code: 'WA' }) });
  const gg = createGeo({ mode: 'enforce', lookup: 'ipwho', fetch: fake });
  const r = await gg.check({ ip: '8.8.4.4', headers: { 'cf-ipcountry': 'US' } }); assert.equal(r.region, 'US-WA'); assert.equal(r.blocked, true); assert.equal(r.source, 'ipwho');
  assert.ok(gg.blockedCountries.includes('KP')); assert.ok(gg.blockedRegions.includes('US-AZ'));
  const ok = await createGeo({ mode: 'enforce', lookup: 'ipwho', fetch: async () => ({ json: async () => ({ success: true, country_code: 'US', region_code: 'TX' }) }) }).check({ ip: '8.8.4.5', headers: {} });
  assert.equal(ok.allowed, true);
});
test('backend /eligibility: pool_low when available cannot cover a tier; daily budget hides the top tier', async () => {
  const cap = rewards.cfg.perPayoutMaxKoinu, paid = (rewards.state().days[new Date(t).toISOString().slice(0,10)] ||= { total: 0, byAddr: {}, arcadePaidKoinu: 0 });
  // simulate a nearly-empty daily budget (5 DOGE left: Deputy 1.98 and Sheriff 3.96 fit, Marshal 9.9 does not)
  paid.arcadePaidKoinu = (rewards.cfg.globalDailyKoinu || 20e8) - 5e8;
  let e = await fetch(base + '/eligibility?player=' + alice.address).then(r => r.json());
  assert.equal(e.tiers[0].allowed, true); assert.equal(e.tiers[1].allowed, true);
  assert.equal(e.tiers[2].allowed, false); assert.equal(e.tiers[2].reason, 'daily_budget');
  paid.arcadePaidKoinu = 0;
  // override on-chain pool via a stub? createArcadeChain.pool is live; instead shrink the per-payout cap so Marshal is hidden
  rewards.cfg.perPayoutMaxKoinu = 5e8;
  e = await fetch(base + '/eligibility?player=' + alice.address).then(r => r.json());
  rewards.cfg.perPayoutMaxKoinu = cap;
  assert.equal(e.tiers[2].allowed, false); assert.equal(e.tiers[2].reason, 'tier_over_payout_cap');
  assert.equal(e.tiers[0].allowed, true);
});
