// SP-19 audit fixes for the v6 tournament server + client. Runs SheriffTournamentV6 on a local ganache EVM (chainId 6281971).
// Nothing touches DogeOS or any real chain, and no real keys are used.
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { ethers } = require('ethers'); const ganache = require('ganache');
const { createTournament, mountTournament } = require('../src/tournament');
const { createRewards } = require('../src/rewards');
const { createResolverQueue } = require('../src/resolver-queue');
const d = require('../src/dogeos');

const E = ethers.parseEther, CHAIN = 6281971, PORT = 18561;
const TYPES = { Entry: [{ name: 'player', type: 'address' }, { name: 'potType', type: 'uint8' }, { name: 'roundId', type: 'uint64' }, { name: 'difficulty', type: 'uint8' },
  { name: 'flags', type: 'uint8' }, { name: 'region', type: 'bytes8' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint64' }] };
let g, P, W, owner, resolver, voucherSigner, players, art;
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp20-'));
const sleep = ms => new Promise(r => setTimeout(r, ms));
const net = { id: 'testnet', isTestnet: true, chainId: CHAIN, rpcUrl: 'http://127.0.0.1:' + PORT };

test.before(async () => {
  const keys = Array.from({ length: 10 }, (_, i) => '0x' + (i + 1).toString(16).padStart(64, '0'));
  g = ganache.server({ chain: { chainId: CHAIN, hardfork: 'shanghai' }, logging: { quiet: true }, wallet: { accounts: keys.map(k => ({ secretKey: k, balance: '0x' + E('1000').toString(16) })) } });
  await g.listen(PORT);
  P = new ethers.JsonRpcProvider('http://127.0.0.1:' + PORT, CHAIN, { staticNetwork: true, cacheTimeout: -1 });
  W = keys.map(k => new ethers.Wallet(k, P));
  [owner, resolver, voucherSigner] = W; players = W.slice(3);
  art = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'v6', 'build', 'SheriffTournamentV6.json'), 'utf8'));
});
test.after(async () => { await g.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

async function deploy() {
  const c = await new ethers.ContractFactory(art.abi, art.bytecode, owner).deploy(CHAIN, { resolver: resolver.address, voucherSigner: voucherSigner.address, pauseGuardian: owner.address, feeRecipient: owner.address }, E('1'), E('5'));
  await c.waitForDeployment();
  return c;
}
let n = 0;
function server(c, extra = {}) {
  const id = ++n; const statePath = path.join(tmp, 'st-' + id + '.json');
  fs.writeFileSync(statePath, JSON.stringify({ entries: {}, rounds: {}, vouchers: {}, finalized: {}, lastBlock: 1 })); // index from ganache block 1, not the live deploy block
  const vk = path.join(tmp, 'voucher-' + id + '.json'); fs.writeFileSync(vk, JSON.stringify({ privateKey: voucherSigner.privateKey }));
  const rewards = createRewards({ secret: 'test', termsVersion: 'T1', validateAddress: d.isEvmAddress, normalizeAddress: d.normalize, arcadeEntriesPerAddressDaily: 20 });
  const T = createTournament({ net, rewards, provider: extra.provider || P, resolverSigner: resolver, voucherKeyFile: vk, statePath, address: c.target, log: () => {}, txQueue: extra.txQueue || createResolverQueue(), ...extra.opts });
  return { T, rewards, statePath };
}
async function voucherFor(T, p, potType = 0, difficulty = 0) {
  return T.enterVoucher({ player: p.address, potType, difficulty, ageConfirmed: true, termsVersion: 'T1' }, null);
}
async function payEntry(c, p, v) {
  const rc = await (await c.connect(p).enter(v.potType, v.roundId, v.difficulty, v.nonce, v.deadline, v.flags, v.region, v.sig, { value: BigInt(v.feeWei) })).wait();
  const ev = rc.logs.map(l => { try { return c.interface.parseLog(l); } catch { return null; } }).find(x => x && x.name === 'Entered');
  return { entryId: ev.args.entryId.toString(), txHash: rc.hash, block: rc.blockNumber };
}
const chainNow = async () => (await P.getBlock('latest')).timestamp;
async function warpTo(t) { const now = await chainNow(); if (t > now) { await P.send('evm_increaseTime', [t - now]); await P.send('evm_mine', []); } }

test('start finds a fresh paid entry even when it joins a stale in-flight sync (no false entry_not_found)', async () => {
  const c = await deploy(); await P.send('evm_mine', []); await P.send('evm_mine', []);
  // Model the production race: a shared in-flight scan (e.g. from /api/tournaments) read "latest" BEFORE the entry was mined, and the
  // provider's 250 ms request cache keeps reporting that older block number for a moment after the entry lands.
  let staleLatest = null;
  const wrapped = new Proxy(P, { get(t, k) {
    if (k === 'getBlockNumber') return async () => staleLatest != null ? staleLatest : t.getBlockNumber();
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  const { T } = server(c, { provider: wrapped });
  await T.syncEntries();
  const p = players[0];
  const v = await voucherFor(T, p);
  await P.send('evm_mine', []);
  staleLatest = await P.getBlockNumber(); // the stale scan's view of the chain
  let staleDone = false;
  const stale = T.syncEntries().finally(() => { staleDone = true; }); // background scan starts with the stale latest
  const paid = await payEntry(c, p, v); // entry mined after that
  await P.send('evm_mine', []);
  assert.ok(paid.block > staleLatest);
  const startP = T.start({ player: p.address, entryId: paid.entryId, txHash: paid.txHash, ageConfirmed: true, termsVersion: 'T1' }, null);
  await stale; assert.equal(staleDone, true);
  setTimeout(() => { staleLatest = null; }, 400); // the cached/stale block number clears shortly after
  const s = await startP;
  assert.equal(s.entryId, paid.entryId);
  assert.ok(s.token, 'server session token issued');
});

test('start by entryId alone still works for an indexed entry, and a wrong wallet is rejected', async () => {
  const c = await deploy(); const { T } = server(c);
  const p = players[1]; const v = await voucherFor(T, p); const paid = await payEntry(c, p, v);
  const s = await T.start({ player: p.address, entryId: paid.entryId, ageConfirmed: true, termsVersion: 'T1' }, null);
  assert.equal(s.entryId, paid.entryId);
  await assert.rejects(T.start({ player: players[2].address, entryId: paid.entryId, ageConfirmed: true, termsVersion: 'T1' }, null), e => e.code === 'entry_wrong_player');
  await assert.rejects(T.start({ player: p.address, txHash: '0x' + 'ab'.repeat(32), ageConfirmed: true, termsVersion: 'T1' }, null), e => e.code === 'entry_not_confirmed' || e.code === 'entry_not_found');
});

test('daily 20-entry cap does not double-count vouchers that were already paid', async () => {
  const c = await deploy(); const { T } = server(c);
  const p = players[3];
  for (let i = 0; i < 10; i++) { const v = await voucherFor(T, p); await payEntry(c, p, v); }
  // 10 paid runs used to count as 20 (10 paid + 10 still-pending paid vouchers) and wrongly hit the 20 cap.
  const v11 = await voucherFor(T, p);
  assert.equal(v11.entriesToday, 10);
  await payEntry(c, p, v11);
  for (let i = 0; i < 9; i++) { const v = await voucherFor(T, p); await payEntry(c, p, v); }
  await assert.rejects(voucherFor(T, p), e => e.code === 'daily_entry_limit'); // 20 real paid entries: cap applies
});

test('unpaid vouchers still reserve a slot toward the daily cap', async () => {
  const c = await deploy(); const { T } = server(c);
  const p = players[4];
  for (let i = 0; i < 20; i++) await voucherFor(T, p); // 20 issued, none paid
  await assert.rejects(voucherFor(T, p), e => e.code === 'daily_entry_limit');
});

test('resolver tx queue serializes tasks and survives a failing task', async () => {
  const q = createResolverQueue(); const order = []; let active = 0, maxActive = 0;
  const task = (id, ms, fail) => q.run(async () => { active++; maxActive = Math.max(maxActive, active); await sleep(ms); active--; order.push(id); if (fail) throw new Error('boom ' + id); return id; });
  const rs = await Promise.allSettled([task('finalize', 40), task('bounty', 5, true), task('finalize2', 1)]);
  assert.equal(maxActive, 1);
  assert.deepEqual(order, ['finalize', 'bounty', 'finalize2']);
  assert.deepEqual(rs.map(r => r.status), ['fulfilled', 'rejected', 'fulfilled']);
  assert.equal(q.pending(), 0);
});

test('finalizer and bounty payouts share one queue module instance', () => {
  const a = require('../src/resolver-queue').sharedResolverQueue;
  assert.equal(a, require('../src/resolver-queue').sharedResolverQueue);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'feedback.js'), 'utf8'), /sharedResolverQueue\.run/);
  assert.match(fs.readFileSync(path.join(__dirname, '..', 'src', 'tournament.js'), 'utf8'), /txQueue\.run/);
});

test('concurrent finalize + queued resolver sends never reuse a nonce', async () => {
  const c = await deploy(); const q = createResolverQueue(); const { T } = server(c, { txQueue: q });
  const p = players[5]; const v = await voucherFor(T, p, 0); const paid = await payEntry(c, p, v);
  const s = await T.start({ player: p.address, entryId: paid.entryId, txHash: paid.txHash, ageConfirmed: true, termsVersion: 'T1' }, null);
  await T.finish({ token: s.token, orbs: 10, hits: 0, timeMs: 0, bossDefeated: false, died: true });
  const end = (Number(v.roundId) + 1) * 86400; await warpTo(end + 301);
  const before = await P.getTransactionCount(resolver.address);
  const bountyLike = () => q.run(async () => { const tx = await resolver.sendTransaction({ to: players[6].address, value: 1n }); await tx.wait(); return tx.hash; });
  const [done] = await Promise.all([T.finalizeDue(), bountyLike(), bountyLike()]);
  assert.equal(done.length, 1, 'round finalized');
  assert.equal(await P.getTransactionCount(resolver.address), before + 3);
});

test('finalizer waits a 5-minute grace after roundEnd before finalizing', async () => {
  const c = await deploy(); const { T } = server(c);
  const p = players[0]; const v = await voucherFor(T, p, 1); const paid = await payEntry(c, p, v);
  const s = await T.start({ player: p.address, entryId: paid.entryId, txHash: paid.txHash, ageConfirmed: true, termsVersion: 'T1' }, null);
  const end = (Number(v.roundId) + 1) * 604800;
  await warpTo(end + 60); // 1 minute after round end: a run started before the end may still be playing
  assert.deepEqual(await T.finalizeDue(), []);
  assert.equal((await c.getRound(1, v.roundId)).finalized, false);
  // the late submission is still accepted during the grace window
  const f = await T.finish({ token: s.token, orbs: 12, hits: 1, timeMs: 0, bossDefeated: false, died: true });
  assert.ok(f.score >= 0);
  await warpTo(end + 301);
  const done = await T.finalizeDue();
  assert.equal(done.length, 1);
  assert.equal((await c.getRound(1, v.roundId)).finalized, true);
});

test('/api/tournaments reads paused() once and serves both pots', async () => {
  const c = await deploy();
  let pausedCalls = 0;
  const wrapped = new Proxy(P, { get(t, k) {
    if (k === 'call') return async (tx) => { try { if (tx && tx.data && tx.data.startsWith(c.interface.getFunction('paused').selector)) pausedCalls++; } catch {} return t.call(tx); };
    const v = t[k]; return typeof v === 'function' ? v.bind(t) : v;
  } });
  const { T, rewards } = server(c, { provider: wrapped });
  const express = require('express'); const app = express(); app.use(express.json());
  mountTournament(app, T, { rewards, geoCheck: async () => null });
  const srv = app.listen(0);
  try {
    const j = await fetch('http://127.0.0.1:' + srv.address().port + '/api/tournaments').then(r => r.json());
    assert.equal(j.ok, true); assert.equal(j.pots.length, 2); assert.equal(j.pots[0].paused, false); assert.equal(j.pots[1].paused, false);
    assert.equal(pausedCalls, 1);
  } finally { srv.close(); }
});

test('legacy v5 sweep loop is off by default while the v6 tournament is active', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'server.js'), 'utf8');
  assert.match(src, /const sweepEnabled = !!tournament \? process\.env\.SWEEP === '1' : process\.env\.SWEEP !== '0';/);
  assert.match(src, /arcade\.sweepStale && sweepEnabled/);
});

test('lobby countdown ticks 1 s per real second (skew math) in client and Pages copy', () => {
  const client = fs.readFileSync(path.join(__dirname, '..', 'game', 'tournament-client.js'), 'utf8');
  const pages = fs.readFileSync(path.join(__dirname, '..', '..', 'sheriff-pixel-pages', 'play-dapp.html'), 'utf8');
  for (const src of [client, pages]) {
    assert.ok(src.includes('T._skew = Math.floor(Date.now() / 1000) - Number(T.chainNow);'));
    assert.ok(src.includes('const s = Math.max(0, +el.dataset.end - (Math.floor(Date.now() / 1000) - ((T && T._skew) || 0)));'));
  }
  // Evaluate the shipped tick() formula with a fake clock.
  const line = client.split('\n').find(l => l.includes('function tick()'));
  const expr = line.match(/const s = (Math\.max\(0, .*?\)); const d/)[1];
  let clockMs = 1_800_000_000_000; const DateStub = { now: () => clockMs };
  const end = Math.floor(clockMs / 1000) + 3600 + 7; // chain says 3607 s left, local clock 7 s ahead of chain
  const chainNow = Math.floor(clockMs / 1000) - 7;
  const T = { chainNow }; T._skew = Math.floor(clockMs / 1000) - Number(T.chainNow);
  const calc = () => new Function('Date', 'T', 'el', 'return ' + expr)(DateStub, T, { dataset: { end } });
  const a = calc(); clockMs += 1000; const b = calc(); clockMs += 1000; const c2 = calc();
  assert.equal(a, 3614); // = end - chainNow at load time assert.equal(a - b, 1); assert.equal(b - c2, 1);
  clockMs += 30000; assert.equal(c2 - calc(), 30); // no snap-back at the 30 s refresh
});

test('client never starts a paid run without a server session, and keeps the paid entry for retry', () => {
  const client = fs.readFileSync(path.join(__dirname, '..', 'game', 'tournament-client.js'), 'utf8');
  const begin = client.slice(client.indexOf('async function beginRun()'), client.indexOf('let finishing = false'));
  const guard = begin.indexOf('if (!run.session)'); const start = begin.indexOf('SheriffGame.startGame()');
  assert.ok(guard > 0 && start > guard, 'session guard runs before startGame');
  assert.match(begin.slice(guard, start), /ls\.set\(PEND_KEY, run\); run = null;[\s\S]*return;/);
  assert.match(begin.slice(guard, start), /Play this entry/);
});

test('Pages play-dapp.html embeds tournament-client.js exactly, and no dead Pinggy fallback remains', () => {
  const client = fs.readFileSync(path.join(__dirname, '..', 'game', 'tournament-client.js'), 'utf8').replace(/\n$/, '').split('\n');
  const pages = fs.readFileSync(path.join(__dirname, '..', '..', 'sheriff-pixel-pages', 'play-dapp.html'), 'utf8').split('\n');
  const s0 = pages.findIndex(l => l.includes('Sheriff Pixel — pay-to-play dApp client, v6'));
  assert.ok(s0 > 0);
  assert.deepEqual(pages.slice(s0, s0 + client.length), client);
  assert.equal(pages[s0 + client.length - 1], '})();');
  assert.ok(!pages.join('\n').includes('pinggy.net'));
  const api = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'sheriff-pixel-pages', 'rewards-api.json'), 'utf8'));
  assert.equal(api.api, 'https://sheriff-pixel-tournament.onrender.com');
});

test('finish rebuilds a missing entry after an ephemeral restart', async () => {
  const c = await deploy(); const { T, rewards } = server(c);
  const p = players[2]; const v = await voucherFor(T, p); const paid = await payEntry(c, p, v);
  const s = await T.start({ player: p.address, entryId: paid.entryId, txHash: paid.txHash, ageConfirmed: true, termsVersion: 'T1' }, null);
  const fresh = path.join(tmp, 'restarted-' + Date.now() + '.json');
  fs.writeFileSync(fresh, JSON.stringify({ entries: {}, rounds: {}, vouchers: {}, finalized: {}, lastBlock: 1 }));
  const vk = path.join(tmp, 'restarted-voucher.json'); fs.writeFileSync(vk, JSON.stringify({ privateKey: voucherSigner.privateKey }));
  const restarted = createTournament({ net, rewards, provider: P, resolverSigner: resolver, voucherKeyFile: vk, statePath: fresh, address: c.target, log: () => {}, txQueue: createResolverQueue() });
  const f = await restarted.finish({ token: s.token, orbs: 3, hits: 0, timeMs: 0, bossDefeated: false, died: true }).catch(e => e);
  if (f && f.code === 'time_mismatch') {
    await sleep(1100);
    const retry = await restarted.finish({ token: s.token, orbs: 3, hits: 0, timeMs: 0, bossDefeated: false, died: true });
    assert.equal(retry.score, 300);
  } else {
    assert.equal(f.score, 300, f && (f.stack || f.message));
  }
  assert.equal(restarted.state().entries[paid.entryId].startedAt, s.serverStart);
});
