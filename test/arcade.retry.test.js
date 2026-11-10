// A transient chain error while posting the result must not burn the player's claim: the same token can retry.
const test = require('node:test'); const assert = require('assert');
const { createRewards } = require('../src/rewards'); const d = require('../src/dogeos');
test('submitResult failure rolls back token + run so the claim can be retried', async () => {
  let t = 1e12, fails = 1; const P = '0x' + '1'.repeat(40);
  const arcade = { address: () => '0xarc', getRun: async () => ({ player: P, settled: false, forfeited: false, expiresAt: t + 1e7, chainNow: t }),
    quote: async () => ({ totalWei: '1000000000000000000', total: 1 }),
    submitResult: async () => { if (fails-- > 0) throw new Error('rpc timeout'); return { txid: '0xabc', url: 'u', rewardWei: '1000000000000000000' }; } };
  const r = createRewards({ secret: 's', now: () => t, validateAddress: d.isEvmAddress, normalizeAddress: d.normalize });
  const s = await r.newArcadeSession(arcade, { runId: '5', player: P }); t += 200000;
  const body = { token: s.token, completed: true, bossDefeated: true, balls: 10, hits: 0, colors: 20, timeMs: 190000 };
  const a = await r.claimArcade(body, arcade); assert.equal(a.status, 'failed');
  const b = await r.claimArcade(body, arcade); assert.equal(b.status, 'awaiting_signature');
  await assert.rejects(r.claimArcade(body, arcade), /token_used|run_settled/);
});
