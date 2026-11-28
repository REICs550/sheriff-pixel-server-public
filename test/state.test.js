// M3 hardening: concurrent /claim for one run resolves once, state writes are atomic, and state stays bounded.
const test = require('node:test'); const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { createRewards } = require('../src/rewards'); const d = require('../src/dogeos');
const P = '0x' + '1'.repeat(40);
function setup(o = {}) {
  const clock = { t: 1e12 }; let submits = 0;
  const arcade = { address: () => '0xarc', getRun: async () => ({ player: P, settled: false, forfeited: false, expiresAt: clock.t + 1e7, chainNow: clock.t }),
    quote: async () => ({ totalWei: '1000000000000000000', total: 1 }),
    submitResult: async () => { submits++; await new Promise(r => setTimeout(r, 30)); return { txid: '0xabc' + submits, url: 'u', rewardWei: '1000000000000000000' }; } };
  const r = createRewards({ secret: 's', now: () => clock.t, validateAddress: d.isEvmAddress, normalizeAddress: d.normalize, ...o });
  return { r, arcade, clock, submits: () => submits };
}
const win = token => ({ token, completed: true, bossDefeated: true, balls: 10, hits: 0, colors: 20, timeMs: 190000 });

test('concurrent /claim calls for the same run submit once and share the result', async () => {
  const { r, arcade, clock, submits } = setup();
  const s = await r.newArcadeSession(arcade, { runId: '7', player: P }); clock.t += 200000;
  const out = await Promise.allSettled([1, 2, 3, 4, 5].map(() => r.claimArcade(win(s.token), arcade)));
  assert.equal(submits(), 1);
  assert.ok(out.every(o => o.status === 'fulfilled' && o.value.status === 'awaiting_signature' && o.value.txid === '0xabc1'));
  await assert.rejects(r.claimArcade(win(s.token), arcade), /token_used|run_settled/); // a later call is still refused
});

test('state file is written atomically (no temp files left) and a corrupt file is moved aside, not crashed on', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-state-')); const statePath = path.join(dir, 'state.json');
  try {
    const { r, arcade, clock } = setup({ statePath });
    const s = await r.newArcadeSession(arcade, { runId: '8', player: P }); clock.t += 200000;
    await r.claimArcade(win(s.token), arcade);
    const st = JSON.parse(fs.readFileSync(statePath, 'utf8')); assert.ok(st.usedRuns && Object.keys(st.usedRuns).length === 1);
    assert.deepEqual(fs.readdirSync(dir).filter(f => f.includes('.tmp-')), []);
    fs.writeFileSync(statePath, '{"used":{"half-writ');
    const again = setup({ statePath }); assert.ok(again.r); // starts despite the bad file
    assert.equal(fs.readdirSync(dir).filter(f => f.includes('.corrupt-')).length, 1);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('prune drops expired tokens, old runs and old days but keeps fresh ones', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-state-')); const statePath = path.join(dir, 'state.json');
  try {
    const { r, arcade, clock } = setup({ statePath });
    const s = await r.newArcadeSession(arcade, { runId: '9', player: P }); clock.t += 200000;
    await r.claimArcade(win(s.token), arcade);
    let st = JSON.parse(fs.readFileSync(statePath, 'utf8')); assert.equal(Object.keys(st.used).length, 1);
    clock.t += 3 * 24 * 3600e3; r.prune();
    const s2 = await r.newArcadeSession(arcade, { runId: '10', player: P }); clock.t += 200000; await r.claimArcade(win(s2.token), arcade);
    st = JSON.parse(fs.readFileSync(statePath, 'utf8'));
    assert.deepEqual(Object.keys(st.usedRuns).map(k => k.split(':').pop()), ['10']); // run 9 (3 days old) forgotten, run 10 kept
    assert.equal(Object.keys(st.used).length, 1);
    clock.t += 60 * 24 * 3600e3; r.prune(); r.newSession && r.newSession();
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
