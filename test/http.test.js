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

// TRUST_PROXY=1 behind Pinggy: the tunnel appends the real client IP as the LAST X-Forwarded-For entry, so a client-forged
// first entry must be ignored and the rightmost one used (this is what region checks and rate limits key on).
test('TRUST_PROXY=1 uses the rightmost X-Forwarded-For (the tunnel-appended IP), never a client-forged one', async () => {
  const express = require('express'); const prev = process.env.TRUST_PROXY; process.env.TRUST_PROXY = '1';
  try {
    const rewards = createRewards({ secret: 'x', mode: 'manual' });
    const app = createApp({ rewards, payer: async () => ({}) }); assert.equal(app.get('trust proxy'), 1);
    const probe = express(); probe.set('trust proxy', app.get('trust proxy')); probe.get('/ip', (req, res) => res.json({ ip: req.ip }));
    const srv = probe.listen(0); const url = `http://127.0.0.1:${srv.address().port}/ip`;
    const ip = h => fetch(url, { headers: h }).then(r => r.json()).then(j => j.ip);
    assert.equal(await ip({ 'x-forwarded-for': '8.8.8.8, 94.192.72.1' }), '94.192.72.1');
    assert.equal(await ip({ 'x-forwarded-for': '1.1.1.1, 8.8.8.8, 94.192.72.1' }), '94.192.72.1');
    srv.close();
  } finally { if (prev === undefined) delete process.env.TRUST_PROXY; else process.env.TRUST_PROXY = prev; }
});

test('owner-proof nonce set forgets old nonces (bounded memory)', () => {
  const { boundedNonceSet } = require('../src/server'); const real = Date.now; let t = 1e12; Date.now = () => t;
  try {
    const s = boundedNonceSet(1000); s.add('a'); t += 500; s.add('b'); assert.ok(s.has('a'));
    t += 600; s.add('c'); assert.ok(!s.has('a')); assert.ok(s.has('b')); assert.equal(s.size, 2);
    const small = boundedNonceSet(1e9, 3); for (const k of 'wxyz') small.add(k); assert.equal(small.size, 3); assert.ok(!small.has('w'));
  } finally { Date.now = real; }
});

test('SERVE_GAME=0: no game files (debug hooks) served, but / still answers 200 for the tunnel health check', async () => {
  const prev = process.env.SERVE_GAME; process.env.SERVE_GAME = '0';
  try {
    const { mountGame } = require('../src/server'); const srv = mountGame(createApp({ rewards: createRewards({ secret: 'x', mode: 'manual' }), payer: async () => ({}) })).listen(0); const base = `http://127.0.0.1:${srv.address().port}`;
    const st = async u => { const r = await fetch(base + u); await r.text(); return r.status; };
    try { assert.equal(await st('/'), 200); assert.equal(await st('/game.js'), 404); } finally { srv.closeAllConnections(); srv.close(); }
  } finally { if (prev === undefined) delete process.env.SERVE_GAME; else process.env.SERVE_GAME = prev; }
});
