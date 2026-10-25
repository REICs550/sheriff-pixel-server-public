const express = require('express'); const path = require('path'); const fs = require('fs');
const { createRewards } = require('./rewards');

function createApp({ rewards, payer, adminToken = process.env.ADMIN_TOKEN, cors = process.env.CORS_ORIGIN || '*' } = {}) {
  const app = express(); app.use(express.json({ limit: '256kb' }));
  app.use((req, res, next) => { res.set('Access-Control-Allow-Origin', cors); res.set('Access-Control-Allow-Headers', 'content-type,authorization'); if (req.method === 'OPTIONS') return res.sendStatus(204); next(); });
  // naive per-IP rate limit
  const hits = new Map();
  app.use((req, res, next) => { const k = req.ip + req.path; const t = Date.now(); const a = (hits.get(k) || []).filter(x => t - x < 60000); a.push(t); hits.set(k, a); if (a.length > 30) return res.status(429).json({ ok: false, error: 'rate_limited' }); next(); });
  app.get('/health', (req, res) => res.json({ ok: true, network: 'dogecoin-testnet', mode: rewards.cfg.mode }));
  app.post('/session', (req, res) => res.json({ ok: true, ...rewards.newSession() }));
  app.post('/claim', async (req, res) => {
    try { res.json({ ok: true, network: 'dogecoin-testnet', ...(await rewards.claim(req.body, payer)) }); }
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
  const wallet = require('./wallet');
  const w = wallet.ensureWallet();
  fs.mkdirSync(path.join(__dirname, '..', 'data'), { recursive: true });
  const rewards = createRewards({ statePath: path.join(__dirname, '..', 'data', 'state.json') });
  const payer = outs => wallet.pay(outs, { dryRun: process.env.DRY_RUN === '1' });
  const app = createApp({ rewards, payer });
  if (process.env.SERVE_GAME !== '0') app.use('/', express.static(path.join(__dirname, '..', 'game')));
  if (rewards.cfg.mode === 'batch') setInterval(() => rewards.flush(payer).catch(() => {}), +(process.env.BATCH_INTERVAL_MS || 600000));
  const port = +(process.env.PORT || 8787);
  app.listen(port, () => console.log(`sheriff-rewards (TESTNET) on :${port} mode=${rewards.cfg.mode} hot wallet=${w.address}`));
}
module.exports = { createApp };
