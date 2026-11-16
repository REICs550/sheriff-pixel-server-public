const express = require('express'); const path = require('path'); const fs = require('fs');
const { createRewards } = require('./rewards');

function createApp({ rewards, payer, arcade, network = 'dogecoin-testnet', adminToken = process.env.ADMIN_TOKEN, cors = process.env.CORS_ORIGIN || '*' } = {}) {
  const app = express(); app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false); app.use(express.json({ limit: '256kb' }));
  app.use((req, res, next) => { res.set('Access-Control-Allow-Origin', cors); res.set('Access-Control-Allow-Headers', 'content-type,authorization,x-pinggy-no-screen'); if (req.method === 'OPTIONS') return res.sendStatus(204); next(); });
  // naive per-IP rate limit
  const hits = new Map();
  setInterval(() => { const t = Date.now(); for (const [k, a] of hits) if (!a.length || t - a[a.length - 1] > 60000) hits.delete(k); }, 60000).unref(); // keys (ip+path) used to pile up forever
  app.use((req, res, next) => { const k = req.ip + req.path; const t = Date.now(); const a = (hits.get(k) || []).filter(x => t - x < 60000); a.push(t); hits.set(k, a); if (a.length > 30) return res.status(429).json({ ok: false, error: 'rate_limited' }); next(); });
  app.get('/health', (req, res) => res.json({ ok: true, network, mode: rewards.cfg.mode }));
  const fail = (res, e) => res.status(e.code ? 400 : 500).json({ ok: false, error: e.code || 'server_error' });
  if (arcade) app.get('/arcade', (req, res) => res.json({ ok: true, network, address: arcade.address() }));
  if (arcade) app.get('/pending/:player', async (req, res) => { // what (if anything) blocks this wallet from a new run
    if (!/^0x[0-9a-fA-F]{40}$/.test(req.params.player)) return res.status(400).json({ ok: false, error: 'bad_address' });
    try { res.json({ ok: true, ...(await arcade.pending(req.params.player)) }); } catch (e) { fail(res, e); } });
  if (arcade) app.get('/quote', async (req, res) => { try { res.json({ ok: true, ...(await arcade.quote(+req.query.orbs | 0, +req.query.timeSec | 0, +req.query.hits | 0)) }); } catch (e) { fail(res, e); } });
  app.post('/session', async (req, res) => {
    if (!arcade) return res.json({ ok: true, ...rewards.newSession() });
    try { res.json({ ok: true, ...(await rewards.newArcadeSession(arcade, req.body)) }); } catch (e) { fail(res, e); }
  });
  if (arcade) { const seen = new Set(); const { verifyMessage } = require('ethers'); const op = require('./owner-proof');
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
  const rewards = createRewards({ statePath: path.join(__dirname, '..', 'data', netmod.stateFileName(backend, net)), ...extra });
  const arcade = backend === 'dogeos' && process.env.ARCADE !== '0' ? require('./arcade').createArcadeChain() : undefined;
  const app = createApp({ rewards, payer, arcade, network });
  if (process.env.SERVE_GAME !== '0') app.use('/', express.static(path.join(__dirname, '..', 'game')));
  if (rewards.cfg.mode === 'batch') setInterval(() => rewards.flush(payer).catch(() => {}), +(process.env.BATCH_INTERVAL_MS || 600000));
  const port = +(process.env.PORT || 8787);
  const tag = net.isTestnet ? 'TESTNET' : 'MAINNET';
  app.listen(port, () => console.log(`sheriff-rewards (${tag}, ${network}) on :${port} mode=${rewards.cfg.mode}${arcade ? ' arcade=' + arcade.address() : ''} hot wallet=${w.address}`));
}
module.exports = { createApp };
