const express = require('express'); const path = require('path'); const fs = require('fs');
const { createRewards } = require('./rewards');

function createApp({ githubState, rewards, payer, arcade, geo, voucher, tournament, feedbackDir, bountyChain, network = 'dogecoin-testnet', adminToken = process.env.ADMIN_TOKEN, cors = process.env.CORS_ORIGINS || process.env.CORS_ORIGIN || 'https://reics550.github.io,http://localhost:8787,http://127.0.0.1:8787' } = {}) {
  // TRUST_PROXY=1 = trust exactly one proxy hop. Behind the Pinggy tunnel the server's socket peer is the local ssh tunnel and Pinggy
  // APPENDS the real client IP as the last X-Forwarded-For entry (verified 2026-11-28: a client-sent "8.8.8.8" arrives as "8.8.8.8, <real ip>").
  // Express then uses that rightmost entry, so client-forged entries are ignored. Do not raise this above 1 unless another trusted hop is added.
  const app = express(); app.set('trust proxy', process.env.TRUST_PROXY === '1' ? 1 : false); app.use(express.json({ limit: '256kb' }));
  app.use((req, res, next) => { const o = corsFor(cors, req.get('origin')); if (o) res.set('Access-Control-Allow-Origin', o); if (corsList(cors)) res.set('Vary', 'Origin'); res.set('Access-Control-Allow-Headers', 'content-type,authorization,x-pinggy-no-screen'); if (req.method === 'OPTIONS') return res.sendStatus(204); next(); });
  // naive per-IP rate limit
  const hits = new Map();
  setInterval(() => { const t = Date.now(); for (const [k, a] of hits) if (!a.length || t - a[a.length - 1] > 60000) hits.delete(k); }, 60000).unref(); // keys (ip+path) used to pile up forever
  app.use((req, res, next) => { const k = req.ip + req.path; const t = Date.now(); const a = (hits.get(k) || []).filter(x => t - x < 60000); a.push(t); hits.set(k, a); if (a.length > 30) return res.status(429).json({ ok: false, error: 'rate_limited' }); next(); });
  // Do not acknowledge a player mutation until its state is durable on GitHub.
  if (githubState && githubState.enabled) app.use((req, res, next) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
    const original = res.json.bind(res);
    res.json = body => {
      Promise.resolve().then(() => githubState.flush()).then(
        () => original(body),
        () => {
          if (body && body.txHash) return original(body); // an on-chain payout already completed
          res.status(503);
          return original({ ok: false, error: 'state_backup_pending', message: 'The tournament server could not confirm persistent storage. Your latest changes will be retried.' });
        });
      return res;
    };
    next();
  });
  app.get('/health', (req, res) => res.json({ ok: true, network, mode: rewards.cfg.mode, ...(arcade ? { arcade: arcade.address(), arcadeVersion: arcade.version || 4, tiers: (rewards.cfg.tiers || []).length, houseFeeBps: rewards.cfg.houseFeeBps ?? null, geo: geo ? geo.mode : 'off' } : {}), ...(tournament ? { mode: 'tournament', tournament: tournament.address, tournamentVersion: 6, pots: { daily: { entryDoge: '1', round: 'UTC day' }, weekly: { entryDoge: '5', round: 'UTC week' } }, tournamentHouseFeeBps: 500 } : {}) }));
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
        const r = !c.enabled ? 'tier_disabled' : Math.abs(c.fee - Number(t.feeDoge)) > 1e-9 ? 'tier_fee_mismatch' : (pool && pool.available < c.maxGross) ? 'pool_low'
          : (pool && pool.dailyLeft != null && pool.dailyLeft < c.maxGross) ? 'daily_budget' : t.reason; // v5: on-chain daily payout ceiling
        return { ...t, allowed: !r, reason: r }; });
      if (pool) e.pool = { availableDoge: pool.available, houseFeeBps: pool.houseFeeBps, paused: pool.paused, ...(pool.dailyLeft != null ? { dailyLeftDoge: pool.dailyLeft } : {}) };
      if (e.reason === 'no_tier_available' || (e.reason == null && e.tiers.length && !e.tiers.some(t => t.allowed))) { e.reason = 'no_tier_available'; e.ok = false; }
      res.json({ ...e, ok: true, eligible: e.ok && !(pool && pool.paused), reason: pool && pool.paused ? 'paused' : e.reason });
    } catch (e) { fail(res, e); } });
  // v5: entry voucher. Same checks as /eligibility (region, limits, tier, pool, daily ceiling, paused) + 18+/terms, then an EIP-712
  // signature by the dedicated voucher key; the contract re-checks flags, region blocklist, expiry and the per-wallet nonce.
  if (arcade && voucher) app.post('/voucher', async (req, res) => {
    const b = req.body || {}; const player = String(b.player || ''); const tier = Number(b.tier);
    if (!/^0x[0-9a-fA-F]{40}$/.test(player)) return res.status(400).json({ ok: false, error: 'bad_address' });
    if (!Number.isInteger(tier) || tier < 0 || tier > 7) return res.status(400).json({ ok: false, error: 'bad_tier' });
    const no = code => { const e = new Error(code); e.code = code; throw e; };
    try {
      const [g, pool, chainTiers] = await Promise.all([geoCheck(req), arcade.pool(), arcade.tiers()]);
      if (pool.paused) no('paused');
      const e = rewards.eligibility({ player, geo: g }); if (e.reason && e.reason !== 'no_tier_available') no(e.reason);
      const t = e.tiers.find(x => x.index === tier); if (!t || !t.allowed) no(t ? t.reason : 'tier_not_offered');
      const c = chainTiers[tier]; if (!c || !c.enabled) no('tier_disabled');
      if (Math.abs(c.fee - Number(t.feeDoge)) > 1e-9) no('tier_fee_mismatch');
      if (pool.available < c.maxGross) no('pool_low'); if (pool.dailyLeft != null && pool.dailyLeft < c.maxGross) no('daily_budget');
      const region = (g && (g.region || g.country)) || 'XX';
      const v = await voucher.issue({ player, tier, eligibility: { ok: true, region }, ageConfirmed: b.ageConfirmed, termsVersion: b.termsVersion, expectedTermsVersion: rewards.cfg.termsVersion });
      res.json({ ok: true, ...v });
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
  if (tournament) require('./tournament').mountTournament(app, tournament, { rewards, geoCheck });
  const admin = (req, res, next) => (adminToken && req.get('authorization') === 'Bearer ' + adminToken) ? next() : res.status(401).json({ ok: false });
  app.get('/admin/queue', admin, (req, res) => res.json(rewards.state().queue));
  app.post('/admin/flush', admin, async (req, res) => res.json(await rewards.flush(payer, req.body?.ids)));
  app.post('/admin/approve', admin, async (req, res) => res.json(await rewards.flush(payer, req.body?.ids || [])));
  app.post('/admin/reject', admin, (req, res) => res.json({ removed: rewards.reject(req.body?.ids || []) }));
  if (arcade) app.post('/admin/refund', admin, async (req, res) => { // compliance remedy: refund an OPEN run's entry fee on-chain
    if (!/^\d+$/.test(String(req.body?.runId))) return res.status(400).json({ ok: false, error: 'bad_run_id' });
    try { res.json({ ok: true, ...(await arcade.refund(String(req.body.runId))) }); } catch (e) { res.status(500).json({ ok: false, error: (e.shortMessage || e.message || '').slice(0, 160) }); } });
  // Player bug reports / feedback: POST /api/feedback (public, rate-limited) logs to DATA_DIR/bug-reports.json for Eric to review;
  // GET /api/admin/feedback (ADMIN_TOKEN) lists them. Reports are never applied automatically.
  require('./feedback').mountFeedback(app, { admin, dataDir: feedbackDir, bountyChain,
    ...(githubState && githubState.enabled ? { onSave: githubState.scheduleSync, beforeBountySend: () => githubState.flush() } : {}) });
  app.post('/admin/mode', admin, (req, res) => { if (!['immediate', 'batch', 'manual'].includes(req.body?.mode)) return res.status(400).end(); rewards.setMode(req.body.mode); res.json({ mode: req.body.mode }); });
  return app;
}

if (require.main === module) {
 (async () => {
  const netmod = require('./network');
  const net = netmod.loadNetwork(); // NETWORK=testnet|mainnet, default testnet
  netmod.assertNetworkReady(net); // mainnet: all values set + a prize wallet that is not the testnet key
  const backend = process.env.PAYOUT_BACKEND || 'l1'; // l1 (Dogecoin L1) | dogeos (DogeOS EVM)
  const DATA = netmod.dataDir(); // DATA_DIR (cloud volume, e.g. /data) or ./data; created if missing
  const githubState = require('./github-state').createGitHubState({ deferCursorUpdates: true });
  if (githubState.partiallyConfigured) throw new Error('set both STATE_GITHUB_TOKEN and STATE_GITHUB_REPO, or leave both unset');
  if (githubState.enabled) {
    if (!net.isTestnet) throw new Error('GitHub state persistence is only supported on testnet');
    // Feedback and bounty records are stored locally in bug-reports.json and remotely in feedback.json.
    const restored = await githubState.restoreFromGitHub(DATA, ['tournament-v6.json', 'feedback.json'], { localFeedbackFile: 'bug-reports.json' });
    for (const [remote, local] of [['tournament-v6.json', 'tournament-v6.json'], ['feedback.json', 'bug-reports.json']]) {
      const file = path.join(DATA, local);
      if (!restored.includes(remote) && fs.existsSync(file)) githubState.scheduleSync(remote, fs.readFileSync(file, 'utf8'));
    }
    console.log('github state: restored ' + restored.length + ' state file(s)');
  } else if (process.env.RENDER === 'true') {
    console.error('WARNING: GitHub state persistence is disabled; Render local state is ephemeral');
  }
  let w, payer, network, extra = {};
  if (backend === 'dogeos') {
    const d = require('./dogeos'); network = net.name;
    // The legacy hot wallet is not used by v5/v6; a cloud host only gets the resolver + voucher keys, so don't require its file there.
    try { w = { address: d.publicAddress() }; } catch (e) { if (!process.env.RESOLVER_PRIVATE_KEY && fs.existsSync(d.WALLET_FILE)) throw e; w = { address: '(legacy hot wallet not loaded)' }; }
    extra = { validateAddress: d.isEvmAddress, normalizeAddress: d.normalize, ...netmod.rewardsOpts(net) };
    const real = process.env.PAYOUT_VIA === 'direct' ? (outs => d.createPayer()(outs)) : d.createContractPayer(); // direct payer loads the legacy wallet on first use
    payer = process.env.DRY_RUN === '1' ? async outs => ({ txid: 'dry-run', dryRun: true, outs }) : real;
  } else if (backend === 'l1') {
    if (net.id === 'mainnet') throw new Error('l1 payout backend is not wired for DogeOS mainnet; use PAYOUT_BACKEND=dogeos');
    const wallet = require('./wallet'); w = wallet.ensureWallet(); network = 'dogecoin-testnet';
    payer = outs => wallet.pay(outs, { dryRun: process.env.DRY_RUN === '1' });
    extra = { ...netmod.rewardsOpts(net) };
  } else throw new Error('unknown PAYOUT_BACKEND ' + backend);
  const rewards = createRewards({ statePath: path.join(DATA, netmod.stateFileName(backend, net)), termsVersion: netmod.TERMS_VERSION, houseFeeBps: net.houseFeeBps, ...extra });
  const geo = require('./geo').createGeo({ mode: net.geoMode, lookup: net.geoLookup });
  const useArcade = backend === 'dogeos' && process.env.ARCADE !== '0', v5 = Number(net.arcadeVersion) === 5;
  const arcade = !useArcade ? undefined : v5 ? require('./arcade-v5').createArcadeV5Chain({ net }) : require('./arcade').createArcadeChain();
  const voucher = arcade && v5 ? require('./voucher').createVoucherSigner({ keyFile: process.env.VOUCHER_SIGNER_PRIVATE_KEY ? undefined : netmod.voucherKeyPath(net), privateKey: process.env.VOUCHER_SIGNER_PRIVATE_KEY ? netmod.roleKey('voucher', net).privateKey : undefined, arcadeAddress: arcade.address(), nonceOf: p => arcade.voucherNonce(p), chainId: net.chainId }) : undefined;
  // v6 tournament pots (Daily 1 / Weekly 5 test DOGE) replace the v5 house-funded prize pool for the pay-to-play page. TOURNAMENT=0 disables.
  const tournament = backend === 'dogeos' && net.isTestnet && process.env.TOURNAMENT !== '0' && require('fs').existsSync(require('path').join(__dirname, '..', 'v6', 'ops', 'tournament-v6-deployment.json')) ? require('./tournament').createTournament({ net, rewards, ...(githubState.enabled ? { onSave: githubState.scheduleSync } : {}) }) : undefined;
  const app = createApp({ rewards, payer, arcade, geo, voucher, tournament, network, feedbackDir: DATA, githubState });
  if (tournament && process.env.FINALIZER !== '0') { setTimeout(() => tournament.finalizeDue(), 20000).unref(); setInterval(() => tournament.finalizeDue(), +(process.env.FINALIZE_INTERVAL_MS || 60000)).unref(); }
  // Legacy v5 sweep: while the v6 tournament is active the pay-to-play page no longer uses v5, so the 5-minute v5 sweepStale loop is OFF by
  // default (it shares the Resolver wallet). Opt back in with SWEEP=1. Without v6, the old default applies (on unless SWEEP=0). Never sends v5 txs when off.
  const sweepEnabled = !!tournament ? process.env.SWEEP === '1' : process.env.SWEEP !== '0';
  if (arcade && arcade.sweepStale && sweepEnabled) { // resolver housekeeping: expire stale open runs (see src/arcade-v5.js)
    let from = 1, busy = false; const tick = async () => { if (busy) return; busy = true;
      try { from = (await arcade.sweepStale(from, m => console.log(new Date().toISOString() + ' sweeper: ' + m))).next; } catch (e) { console.error(new Date().toISOString() + ' sweeper error: ' + (e.shortMessage || e.message)); } finally { busy = false; } };
    setTimeout(tick, 15000).unref(); setInterval(tick, +(process.env.SWEEP_INTERVAL_MS || 300000)).unref(); }
  mountGame(app);
  if (rewards.cfg.mode === 'batch') setInterval(() => rewards.flush(payer).catch(() => {}), +(process.env.BATCH_INTERVAL_MS || 600000));
  const port = +(process.env.PORT || 8787);
  const host = process.env.HOST || '0.0.0.0'; // cloud hosts route to the container's external interface
  const tag = net.isTestnet ? 'TESTNET' : 'MAINNET';
  const server = app.listen(port, host, () => {
    if (tournament && process.env.RENDER === 'true') tournament.syncEntries().catch(e => console.error(new Date().toISOString() + ' tournament: initial sync failed: ' + (e.shortMessage || e.message)));
    console.log(`sheriff-rewards (${tag}, ${network}) on :${port} mode=${rewards.cfg.mode}${arcade ? ' arcade=v' + (arcade.version || 4) + ' ' + arcade.address() + (voucher ? ' voucherSigner=' + voucher.address : '') + ' geo=' + geo.mode + '/' + geo.lookup : ''}${tournament ? ' tournament=v6 ' + tournament.address : ''} ${v5 && arcade ? 'resolver=' + (arcade.contract.runner && arcade.contract.runner.address) + ' (old hot wallet ' + w.address + ' not used by v5)' : 'hot wallet=' + w.address}`);
  });
  installShutdown(server, { githubState });
 })().catch(e => {
   let message = String(e && e.message || 'startup failed');
   for (const key of ['STATE_GITHUB_TOKEN', 'RESOLVER_PRIVATE_KEY', 'VOUCHER_SIGNER_PRIVATE_KEY', 'SESSION_SECRET', 'ADMIN_TOKEN']) {
     if (process.env[key]) message = message.split(process.env[key]).join('[redacted]');
   }
   console.error(message);
   process.exit(1);
 });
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
// CORS: cors is '*' or a comma-separated origin list (CORS_ORIGINS, or the older CORS_ORIGIN). With a list, the request's
// Origin is echoed only if allowed (so localhost dev + the GitHub Pages origin can both be listed); otherwise no header is sent.
function corsList(cors) { return !cors || cors.trim() === '*' ? null : cors.split(',').map(x => x.trim().replace(/\/$/, '')).filter(Boolean); }
function corsFor(cors, origin) {
  const list = corsList(cors); if (!list) return '*';
  if (origin && list.includes(origin.replace(/\/$/, ''))) return origin;
  return list.length === 1 ? list[0] : null;
}
// Graceful shutdown (cloud deploys send SIGTERM): stop accepting connections, let in-flight requests finish, then exit.
// State files are written atomically (temp + fsync + rename), so an interrupted deploy never leaves half-written JSON.
function installShutdown(server, { timeoutMs = +(process.env.SHUTDOWN_TIMEOUT_MS || 10000), exit = code => process.exit(code), log = m => console.log(new Date().toISOString() + ' ' + m), githubState, flushTimeoutMs = 8000 } = {}) {
  let stopping = false;
  const stop = sig => {
    if (stopping) return; stopping = true; log(sig + ' received, shutting down');
    if (githubState && githubState.enabled) {
      let done = false;
      const drainMs = Math.min(5000, Math.max(0, timeoutMs));
      const finish = code => {
        if (done) return; done = true;
        clearTimeout(hard);
        if (server.closeAllConnections) server.closeAllConnections();
        log(code === 0 ? 'shutdown complete' : 'shutdown completed with unsynced GitHub state');
        exit(code);
      };
      const hard = setTimeout(() => { log('shutdown timeout, forcing exit'); finish(1); }, drainMs + flushTimeoutMs + 1000);
      hard.unref();
      (async () => {
        await new Promise(resolve => {
          const drain = setTimeout(() => { log('shutdown request drain timeout'); resolve(); }, drainMs);
          server.close(() => { clearTimeout(drain); resolve(); });
          if (server.closeIdleConnections) server.closeIdleConnections();
        });
        let timer;
        let ok = false;
        try {
          ok = await Promise.race([
            githubState.flush({ includeDeferred: true }).then(() => true),
            new Promise(resolve => { timer = setTimeout(() => { log('GitHub state flush timed out'); resolve(false); }, flushTimeoutMs); }),
          ]);
        } catch { log('GitHub state flush failed'); }
        finally { clearTimeout(timer); }
        finish(ok ? 0 : 1);
      })();
      return;
    }
    const t = setTimeout(() => { log('shutdown timeout, forcing exit'); if (server.closeAllConnections) server.closeAllConnections(); exit(0); }, timeoutMs); t.unref();
    server.close(() => { clearTimeout(t); log('shutdown complete'); exit(0); });
    if (server.closeIdleConnections) server.closeIdleConnections();
  };
  process.on('SIGTERM', () => stop('SIGTERM')); process.on('SIGINT', () => stop('SIGINT'));
  return stop;
}
module.exports = { createApp, boundedNonceSet, mountGame, corsFor, installShutdown };
