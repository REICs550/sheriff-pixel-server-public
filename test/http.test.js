const test = require('node:test'); const assert = require('assert');
const { createApp } = require('../src/server'); const { createRewards } = require('../src/rewards'); const doge = require('../src/doge');
test('HTTP /session + /claim + reuse', async () => {
  let t = Date.now(); const rewards = createRewards({ secret: 'x', mode: 'manual', now: () => t });
  const srv = createApp({ rewards, payer: async () => ({ txid: 'f', url: 'u' }), adminToken: 'adm' }).listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
  const post = (p, b, h = {}) => fetch(base + p, { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json() }));
  const s = (await post('/session', {})).j; t += 100000;
  const body = { token: s.token, colors: 45, timeMs: 95000, noDamage: true, address: doge.addressOf(doge.newKeyPair()) };
  const a = await post('/claim', body); assert.equal(a.j.ok, true); assert.equal(a.j.status, 'pending_approval');
  const b = await post('/claim', body); assert.equal(b.s, 400); assert.equal(b.j.error, 'token_used');
  assert.equal((await post('/admin/approve', { ids: [a.j.id] })).s, 401);
  const ap = await post('/admin/approve', { ids: [a.j.id] }, { authorization: 'Bearer adm' }); assert.equal(ap.j[0].status, 'sent');
  srv.close();
});
