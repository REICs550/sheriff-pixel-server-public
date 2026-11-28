const express = require('express'); const path = require('path'); const fs = require('fs');
const { createRewards } = require('./rewards');

function createApp({ rewards, payer, arcade, geo, network = 'dogecoin-testnet', adminToken = process.env.ADMIN_TOKEN, cors = process.env.CORS_ORIGIN || '*' } = {}) {
  // TRUST_PROXY=1 = trust exactly one proxy hop. Behind the Pinggy tunnel the server's socket peer is the local ssh tunnel and Pinggy
  // APPENDS the real client IP as the last X-Forwarded-For entry (verified 2026-11-28: a client-sent "8.8.8.8" arrives as "8.8.8.8, <real ip>").
  // Express then uses that rightmost entry, so client-forged entries are ignored. Do not raise this above 1 unless another trusted hop is added.
  const app = express(); app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false); app.use(express.json({ limit: '256kb' }));
  app.use((req, res, next) => { res.set('Access-Control-Allow-Origin', cors); res.set('Access-Control-Allow-Headers', 'content-type,authorization,x-pinggy-no-screen'); if (req.method === 'OPTIONS') return res.sendStatus(204); next(); });
  // naive per-IP rate limit
  const hits = new Map();
  setInterval(() => { const t = Date.now(); for (const [k, a] of hits) if (!a.length || t - a[a.length - 1] > 60000) hits.delete(k); }, 60000).unref(); // keys (ip+path) used to pile up forever
  app.use((req, res, next) => { const k = req.ip + req.path; const t = Date.now(); const a = (hits.get(k) || []).filter(x => t - x < 60000); a.push(t); hits.set(k, a); if (a.length > 30) return res.status(429).json({ ok: false, error: 'rate_limited' }); next(); });
  app.get('/health', (req, res) => res.json({ ok: true, network, mode: rewards.cfg.mode, ...(arcade ? { arcade: arcade.address(), tiers: (rewards.cfg.tiers || []).length, houseFeeBps: rewards.cfg.houseFeeBps ?? null, geo: geo ? geo.mode : 'off' } : {}) }));
  const geoCheck = req => geo ? geo.check(req) : Promise.resolve(null);
  const fail = (res, e) => res.status(e.code ? 400 : 500).json({ ok: false, error: e.code || 'server_error' });
  if (arcade) app.get('/arcade', (req, res) => res.json({ ok: true, network, address: arcade.address() }));
  if (arcade) app.get('/pending/:player', async (req, res) => { // what (if anything) blocks this wallet from a new run
    if (!/^0x[0-9a-fA-F]{40}$/.test(req.params.player)) return res.status(400).json({ ok: false, error: 'bad_address' });
    try { res.json({ ok: true, ...(await arcade.pending(req.params.player)) }); } catch (e) { fail(res, e); } });
  if (arcade) app.get('/quote', async (req, res) => { try { res.json({ ok: true, ...(await arcade.quote(+req.query.orbs | 0, +req.query.timeSec | 0, +req.query.hits | 0, Math.max(0, +req.query.tier | 0))) }); } catch (e) { fail(res, e); } });
  // Pre-payment eligibility: region (GEO_MODE), terms version, daily entry limit, tiers offered under the per-payout cap + daily budget, pool cover.
  if (arcade) app.get('/eligibility', async (req, res) => {
    const player = String(req.query.player || '');
    try { const [g, chainTiers, pool] = await Promise.all([geoCheck(req), arcade.tiers ? arcade.tiers().catch(() => null) : null, arcade.pool ? arcade.pool().catch(() => null) : null]);
      const e = rewards.eligibility({ player, geo: g });
      if (chainTiers) e.tiers = e.tiers.map(t => { const c = chainTiers[t.index]; if (!c) return { ...t, allowed: false, reason: 'not_on_chain' };
        const r = !c.enabled ? 'tier_disabled' : Math.abs(c.fee - Number(t.feeDoge)) > 1e-9 ? 'tier_fee_mismatch' : (pool && pool.available < c.maxGross) ? 'pool_low' : t.reason;
        return { ...t, allowed: !r, reason: r }; });
      if (pool) e.pool = { availableDoge: pool.available, houseFeeBps: pool.houseFeeBps, paused: pool.paused };
      if (e.reason === 'no_tier_available' || (e.reason == null && e.tiers.length && !e.tiers.some(t => t.allowed))) { e.reason = 'no_tier_available'; e.ok = false; }
      res.json({ ...e, ok: true, eligible: e.ok && !(pool && pool.paused), reason: pool && pool.paused ? 'paused' : e.reason });
    } catch (e) { fail(res, e); } });
  app.post('/session', async (req, res) => {
    if (!arcade) return res.json({ ok: true, ...rewards.newSession() });
    try { res.json({ ok: true, ...(await rewards.newArcadeSession(arcade, req.body, { geo: await geoCheck(req) })) }); } catch (e) { fail(res, e); }
  });
  if (arcade) { const seen = boundedNonceSet(15 * 60 * 1000); /* owner proofs are stale after 5 min, so 15 min of nonces is enough */ const { verifyMessage } = require('ethers'); const op = require('./owner-proof');
    app.post('/verify-owner', async (req, res) => { // optional server-side check of the page's wallet re-verification signature
      const b = req.body || {}; if (!/^\d+$/.test(String(b.runId)) || typeof b.message !== 'string' || typeof b.signature !== 'string') return res.status(400).json({ ok: false, error: 'bad_request' });
      try { res.json(await op.verifyServer(b, { verifyMessage, seen, getPlayer: async id => (await arcade.getRun(id)).player })); }
      catch (e) { res.status(e.ownerProof ? 400 : 500).json({ ok: false, error: e.ownerProof || 'server_error' }); } }); }
  app.post('/claim', async (req, res) => {
    try { res.json({ ok: true, network, ...(arcade ? await rewards.claimArcade(req.body, arcade) : await rewards.claim(req.body, payer)) }); }
    catch (e) { res.status(e.code ? 400 : 500).json({ ok: false, error: e.code || 'server_error' }); }
  });
  const admin = (req, res, next) => (adminToken && req.get('authorization') === 'Bearer ' + adminToken) ? next() : res.status(401).json({ ok: false });
  app.get('/admin/queue', admin, (req, res) => res.json(rewards.state().queue));
  app.post('/admin/flush', admin, async (req, res) => res.json(await rewards.flush(payer, req.body?.ids)));
  app.post('/admin/approve', admin, async (req, res) => res.json(await rewards.flush(payer, req.body?.ids || [])));
  app.post('/admin/reject', admin, (req, res) => res.json({ removed: rewards.reject(req.body?.ids || []) }));
  if (arcade) app.post('/admin/refund', admin, async (req, res) => { // compliance remedy: refund an OPEN run's entry fee on-chain
    if (!/^\d+$/.test(String(req.body?.runId))) return res.status(400).json({ ok: false, error: 'bad_run_id' });
    try { res.json({ ok: true, ...(await arcade.refund(String(req.body.runId))) }); } catch (e) { res.status(500).json({ ok: false, error: (e.shortMessage || e.message || '').slice(0, 160) }); } });
  app.post('/admin/mode', admin, (req, res) => { if (!['immediate', 'batch', 'manual'].includes(req.body?.mode)) return res.status(400).end(); rewards.setMode(req.body.mode); res.json({ mode: req.body.mode }); });
  return app;
}

if (require.main === module) {
  const netmod = require('./network');
  const net = netmod.loadNetwork(); // NETWORK=testnet|mainnet, default testnet
  netmod.assertNetworkReady(net); // mainnet: all values set + a prize wallet that is not the testnet key
  const backend = process.env.PAYOUT_BACKEND || 'l1'; // l1 (Dogecoin L1) | dogeos (DogeOS EVM)
  fs.mkdirSync(path.join(__dirname, '..', 'data'), { recursive: true });
  let w, payer, network, extra = {};
  if (backend === 'dogeos') {
    const d = require('./dogeos'); w = { address: d.publicAddress() }; network = net.name;
    extra = { validateAddress: d.isEvmAddress, normalizeAddress: d.normalize, ...netmod.rewardsOpts(net) };
    const real = process.env.PAYOUT_VIA === 'direct' ? d.createPayer() : d.createContractPayer();
    payer = process.env.DRY_RUN === '1' ? async outs => ({ txid: 'dry-run', dryRun: true, outs }) : real;
  } else if (backend === 'l1') {
    if (net.id === 'mainnet') throw new Error('l1 payout backend is not wired for DogeOS mainnet; use PAYOUT_BACKEND=dogeos');
    const wallet = require('./wallet'); w = wallet.ensureWallet(); network = 'dogecoin-testnet';
    payer = outs => wallet.pay(outs, { dryRun: process.env.DRY_RUN === '1' });
    extra = { ...netmod.rewardsOpts(net) };
  } else throw new Error('unknown PAYOUT_BACKEND ' + backend);
  const rewards = createRewards({ statePath: path.join(__dirname, '..', 'data', netmod.stateFileName(backend, net)), termsVersion: netmod.TERMS_VERSION, houseFeeBps: net.houseFeeBps, ...extra });
  const geo = require('./geo').createGeo({ mode: net.geoMode, lookup: net.geoLookup });
  const arcade = backend === 'dogeos' && process.env.ARCADE !== '0' ? require('./arcade').createArcadeChain() : undefined;
  const app = createApp({ rewards, payer, arcade, geo, network });
  mountGame(app);
  if (rewards.cfg.mode === 'batch') setInterval(() => rewards.flush(payer).catch(() => {}), +(process.env.BATCH_INTERVAL_MS || 600000));
  const port = +(process.env.PORT || 8787);
  const tag = net.isTestnet ? 'TESTNET' : 'MAINNET';
  app.listen(port, () => console.log(`sheriff-rewards (${tag}, ${network}) on :${port} mode=${rewards.cfg.mode}${arcade ? ' arcade=' + arcade.address() + ' geo=' + geo.mode + '/' + geo.lookup : ''} hot wallet=${w.address}`));
}
// Replay guard for owner-proof nonces that forgets entries older than maxAgeMs (Map keeps insertion order: oldest first).
function boundedNonceSet(maxAgeMs, maxSize = 50000) {
  const m = new Map();
  return { has: k => m.has(k), get size() { return m.size; },
    add(k) { const t = Date.now(); m.set(k, t); for (const [x, at] of m) { if (t - at > maxAgeMs || m.size > maxSize) m.delete(x); else break; } } };
}
// SERVE_GAME=0 (live tunnel): don't serve game/ (its game.js keeps the local-only debug hooks); / still answers 200 for the tunnel health check.
function mountGame(app) {
  if (process.env.SERVE_GAME !== '0') app.use('/', express.static(path.join(__dirname, '..', 'game')));
  else app.get('/', (req, res) => res.type('text/plain').send('sheriff-rewards API (testnet). The game is at https://reics550.github.io/sheriff-pixel/'));
  return app;
}
module.exports = { createApp, boundedNonceSet, mountGame };
