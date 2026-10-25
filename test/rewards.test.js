const test = require('node:test'); const assert = require('assert');
const { createRewards } = require('../src/rewards'); const doge = require('../src/doge');
const ADDR = doge.addressOf(doge.newKeyPair()); const ADDR2 = doge.addressOf(doge.newKeyPair());
function mk(o = {}) { let t = 1_800_000_000_000; const r = createRewards({ secret: 's', mode: 'batch', now: () => t, ...o }); r.tick = ms => { t += ms; }; return r; }
async function play(r, body = {}, wait = 120000) { const s = r.newSession(); r.tick(wait); return r.claim({ token: s.token, colors: 45, timeMs: 110000, noDamage: true, address: ADDR, ...body }); }
const rej = (p, code) => assert.rejects(p, e => e.code === code);

test('valid claim, 3 stars = 0.4 tDOGE', async () => { const x = await play(mk()); assert.equal(x.amountDoge, 0.4); assert.equal(x.stars, 3); assert.equal(x.status, 'queued_batch'); });
test('0 stars = base 0.1', async () => { const x = await play(mk(), { colors: 10, noDamage: false, timeMs: 200000 }, 210000); assert.equal(x.amountDoge, 0.1); });
test('token reuse rejected', async () => { const r = mk(); const s = r.newSession(); r.tick(120000); const b = { token: s.token, colors: 45, timeMs: 110000, address: ADDR }; await r.claim(b); await rej(r.claim(b), 'token_used'); });
test('tampered token rejected', async () => { const r = mk(); const s = r.newSession(); await rej(r.claim({ token: s.token.slice(0, -2) + 'xx', colors: 1, timeMs: 1e5, address: ADDR }), 'bad_signature'); });
test('token from other secret rejected', async () => { const s = mk({ secret: 'other' }).newSession(); await rej(mk().claim({ token: s.token, colors: 1, timeMs: 1e5, address: ADDR }), 'bad_signature'); });
test('expired token', async () => { await rej(play(mk(), {}, 2 * 3600e3), 'token_expired'); });
test('colors > 45 rejected', async () => { await rej(play(mk(), { colors: 46 }), 'implausible_colors'); });
test('too fast rejected', async () => { await rej(play(mk(), { timeMs: 30000 }), 'too_fast'); });
test('game time ahead of server clock rejected', async () => { await rej(play(mk(), { timeMs: 110000 }, 70000), 'time_mismatch'); });
test('mainnet/garbage address rejected', async () => {
  await rej(play(mk(), { address: 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L' }), 'bad_address');
  await rej(play(mk(), { address: 'nnotanaddress' }), 'bad_address');
});
test('per-address daily cap 1 tDOGE (0.4+0.4+0.2 then reject)', async () => {
  const r = mk(); const a = [await play(r), await play(r), await play(r)].map(x => x.amountDoge);
  assert.deepEqual(a, [0.4, 0.4, 0.2]); await rej(play(r), 'address_daily_cap');
  r.tick(24 * 3600e3); assert.equal((await play(r)).amountDoge, 0.4); // next day resets
});
test('global daily budget', async () => { const r = mk({ globalDailyKoinu: 0.5e8 }); await play(r); await rej(play(r, { address: ADDR2 }), 'global_budget_exhausted'); });
test('immediate mode pays via payer; batch flush merges', async () => {
  const calls = []; const payer = async o => { calls.push(o); return { txid: 'ab', url: 'u/ab' }; };
  const r = mk({ mode: 'immediate' }); const s = r.newSession(); r.tick(120000);
  const x = await r.claim({ token: s.token, colors: 45, timeMs: 110000, address: ADDR }, payer); assert.equal(x.status, 'sent'); assert.equal(calls[0][0].value, 0.3e8);
  const b = mk(); await play(b); await play(b); await play(b, { address: ADDR2 }); const f = await b.flush(payer);
  assert.equal(f.length, 3); assert.equal(calls[1].length, 2); assert.equal(calls[1].find(o => o.address === ADDR).value, 0.8e8);
});
test('manual mode: pending until approved; reject refunds cap', async () => {
  const r = mk({ mode: 'manual' }); const x = await play(r); assert.equal(x.status, 'pending_approval');
  assert.equal(r.reject([x.id]), 1); assert.equal(r.state().queue.length, 0);
  assert.equal((await play(r)).amountDoge, 0.4);
});
test('payout failure is reported, not thrown', async () => { const r = mk({ mode: 'immediate' }); const s = r.newSession(); r.tick(120000);
  const x = await r.claim({ token: s.token, colors: 45, timeMs: 110000, address: ADDR }, async () => { throw new Error('insufficient funds'); }); assert.equal(x.status, 'failed'); });
test('tx builder signs valid testnet tx and refuses mainnet outputs', () => {
  const kp = doge.newKeyPair(); const u = [{ txid: 'aa'.repeat(32), vout: 0, value: 10e8 }];
  const t = doge.buildTx(kp, u, [{ address: ADDR, value: 0.4e8 }]); assert.equal(t.fee, 0.01e8); assert.equal(t.change, 10e8 - 0.41e8);
  assert.throws(() => doge.buildTx(kp, u, [{ address: 'DH5yaieqoZN36fDVciNyRueRGvGLR3mr7L', value: 1e8 }]));
  assert.throws(() => doge.buildTx(kp, u, [{ address: ADDR, value: 20e8 }]), /insufficient/);
});
