// Shared local-ganache harness for the v5 tests (in-process EVM, shanghai, chainId 6281971 to mirror Chikyu). Nothing touches a real chain.
const { ethers } = require('../../node_modules/ethers'); const ganache = require('../../node_modules/ganache');
const { compile } = require('../scripts/compile'); const V4 = require('../../scripts/arcade-contract');
const E = ethers.parseEther, F = ethers.formatEther, CHAIN = 6281971;
const DAY = 86400;
const CONFIG5 = { ...V4.cfgArg(V4.CONFIG), settleDelay: DAY, refundGrace: 3 * DAY };
const TIERS5 = V4.CONFIG.tiers.map(t => ({ fee: t.fee, multX100: t.multX100, enabled: t.enabled }));
const reg = s => ethers.zeroPadBytes(ethers.toUtf8Bytes(s), 8);
let art5, art4, artHelper;
async function start(port, n = 16) {
  art5 ||= compile(); art4 ||= V4.compile(); artHelper ||= compile({ file: 'test/Helpers.sol', name: 'ContractPlayer' });
  const keys = Array.from({ length: n }, (_, i) => '0x' + (i + 1).toString(16).padStart(64, '0'));
  const g = ganache.server({ chain: { chainId: CHAIN, hardfork: 'shanghai' }, logging: { quiet: true }, wallet: { accounts: keys.map(k => ({ secretKey: k, balance: '0x' + E('100000').toString(16) })) } });
  await g.listen(port);
  const p = new ethers.JsonRpcProvider('http://127.0.0.1:' + port, CHAIN, { staticNetwork: true, cacheTimeout: -1 });
  const W = keys.map(k => new ethers.Wallet(k, p));
  const [owner, resolver, signer, guardian, feeTo] = W; const players = W.slice(5);
  const now = async () => (await p.getBlock('latest')).timestamp;
  const warp = async s => { await p.send('evm_increaseTime', [s]); await p.send('evm_mine', []); };
  const toNextDay = async () => { const t = await now(); await warp((Math.floor(t / DAY) + 1) * DAY + 5 - t); };
  async function deploy5({ fund = E('30'), config = CONFIG5, tiers = TIERS5, dailyCap = E('20'), delay = DAY, chainId = CHAIN, roles } = {}) {
    roles ||= { resolver: resolver.address, voucherSigner: signer.address, pauseGuardian: guardian.address, feeRecipient: feeTo.address };
    const k = await new ethers.ContractFactory(art5.abi, art5.bytecode, owner).deploy(chainId, config, tiers, roles, dailyCap, delay);
    await k.waitForDeployment(); if (fund) await (await owner.sendTransaction({ to: await k.getAddress(), value: fund })).wait();
    return k;
  }
  async function deploy4(fund = E('30')) {
    const k = await new ethers.ContractFactory(art4.abi, art4.bytecode, owner).deploy(...V4.ARGS(V4.CONFIG, feeTo.address));
    await k.waitForDeployment(); if (fund) await (await owner.sendTransaction({ to: await k.getAddress(), value: fund })).wait(); return k;
  }
  const signerWallet = new ethers.Wallet(keys[2]);
  async function voucher(C, playerAddr, tier, { flags = 3, region = 'US-TX', ttl = 600, nonce, by = signerWallet, chainId = CHAIN, verifyingContract } = {}) {
    const expiry = (await now()) + ttl; nonce ??= await C.voucherNonce(playerAddr);
    const domain = { name: 'SheriffArcade', version: '5', chainId, verifyingContract: verifyingContract || await C.getAddress() };
    const types = { Entry: [{ name: 'player', type: 'address' }, { name: 'tier', type: 'uint8' }, { name: 'flags', type: 'uint8' }, { name: 'region', type: 'bytes8' }, { name: 'expiry', type: 'uint64' }, { name: 'nonce', type: 'uint64' }] };
    const r = reg(region); const sig = await by.signTypedData(domain, types, { player: playerAddr, tier, flags, region: r, expiry, nonce });
    return [tier, flags, r, expiry, sig];
  }
  const events = async (C, tx, name) => { const r = await (await tx).wait(); return r.logs.map(l => { try { return C.interface.parseLog(l); } catch { return null; } }).filter(e => e && (!name || e.name === name)); };
  async function enter(C, w, tier = 0, opts = {}) {
    const fee = (await C.tierInfo(tier)).fee; const v = await voucher(C, w.address, tier, opts);
    const ev = await events(C, C.connect(w).enter(...v, { value: fee }), 'RunStarted'); return ev[0].args.runId;
  }
  async function finish(C, w, tier = 0, orbs = 20, t = 100, hits = 0) { const id = await enter(C, w, tier); await warp(t); await (await C.connect(resolver).submitResult(id, orbs, t, hits)).wait(); return id; }
  async function accept(C, w, id) { const r = await C.getRun(id); return (await C.connect(w).acceptReward(id, r.orbs, r.timeSec, r.hits, r.reward)).wait(); }
  async function timelocked(C, fn, args) { const data = C.interface.encodeFunctionData(fn, args); await (await C.connect(owner).schedule(data)).wait(); await warp(Number(await C.timelockDelay()) + 1); return (await C.connect(owner).execute(data)).wait(); }
  async function invariant(C, ids) {
    const addr = await C.getAddress(); const bal = await p.getBalance(addr); const res = await C.reserved(), fa = await C.feesAccrued(), ow = await C.totalOwed();
    let s = 0n; for (const id of ids) { const r = await C.getRun(id); if (r.status === 1n || r.status === 2n) s += r.reserve; }
    return { solvent: bal >= res + fa + ow, reserveMatches: s === res, bal, res, fa, ow };
  }
  return { g, p, W, owner, resolver, signer, guardian, feeTo, players, now, warp, toNextDay, deploy5, deploy4, voucher, enter, finish, accept, events, timelocked, invariant, signerWallet, art5, art4, artHelper };
}
// ganache returns revert data as an object, so match the reason from the RPC error message
const rev = (assert, pr, re) => assert.rejects(pr, e => re.test((e.info?.error?.message || '') + ' ' + (e.shortMessage || '') + ' ' + e.message));
module.exports = { start, rev, E, F, DAY, CHAIN, CONFIG5, TIERS5, reg, ethers, V4 };
