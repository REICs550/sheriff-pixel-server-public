// Player bug reports / feedback (Sheriff Pixel). STRICT POLICY: reports are ONLY logged for Eric (the creator) to review.
// Nothing here (or anywhere) applies, queues, or triggers any code/config change from player feedback.
const fs = require('fs'); const path = require('path'); const crypto = require('crypto');

const CATEGORIES = ['bug', 'suggestion', 'other'];
const PAGES = ['play-dapp', 'free'];
const MSG_MIN = 5, MSG_MAX = 1500, CONTACT_MAX = 120, BODY_MAX = 16 * 1024;
const HOUR = 3600000, DAY = 86400000;

const stripCtl = s => String(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
const oneLine = (s, max) => stripCtl(s).replace(/\s+/g, ' ').trim().slice(0, max);

// Keep only a small, flat, sanitized metadata object (strings/numbers/booleans), max 12 keys.
function cleanInfo(v) {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out = {}; let n = 0;
  for (const [k, val] of Object.entries(v)) {
    if (n >= 12) break;
    const key = String(k).replace(/[^A-Za-z0-9_]/g, '').slice(0, 32); if (!key) continue;
    if (typeof val === 'string') out[key] = oneLine(val, 120);
    else if (typeof val === 'number' && Number.isFinite(val)) out[key] = val;
    else if (typeof val === 'boolean' || val === null) out[key] = val;
    else continue;
    n++;
  }
  return n ? out : null;
}

function validate(b) {
  if (!b || typeof b !== 'object' || Array.isArray(b)) return { error: 'bad_request' };
  const category = b.category == null || b.category === '' ? 'bug' : String(b.category).trim().toLowerCase();
  if (!CATEGORIES.includes(category)) return { error: 'bad_category' };
  if (typeof b.message !== 'string') return { error: 'message_required' };
  const message = stripCtl(b.message).replace(/\r\n?/g, '\n').trim();
  if (message.length < MSG_MIN) return { error: 'message_too_short' };
  if (message.length > MSG_MAX) return { error: 'message_too_long' };
  let page = b.page == null ? null : String(b.page).trim().toLowerCase().replace(/\.html$/, '');
  if (page === 'index' || page === 'free-game') page = 'free';
  if (page === 'dapp' || page === 'pay-to-play') page = 'play-dapp';
  if (!PAGES.includes(page)) page = page ? 'other' : null;
  let wallet = null;
  if (b.wallet != null && b.wallet !== '') {
    const w = String(b.wallet).trim();
    if (w) {
      if (!/^0x[0-9a-fA-F]{40}$/.test(w)) return { error: 'invalid_wallet', message: 'Invalid wallet address (expected 0x...)' };
      wallet = w.toLowerCase();
    }
  }
  const contact = b.contact == null ? null : (oneLine(b.contact, CONTACT_MAX) || null);
  return { entry: { category, message, page, wallet, contact, clientInfo: cleanInfo(b.clientInfo) } };
}

function createFeedbackStore({ onSave, dataDir, now = () => Date.now() } = {}) {
  const dir = dataDir || require('./network').dataDir();
  const file = path.join(dir, 'bug-reports.json');
  const read = () => {
    if (!fs.existsSync(file)) return [];
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); const a = Array.isArray(j) ? j : j && Array.isArray(j.reports) ? j.reports : null;
      if (!a) throw new Error('unexpected shape'); return a; }
    catch (e) { const bad = file + '.corrupt-' + Date.now(); fs.renameSync(file, bad); console.error('bug-reports.json unreadable, moved to ' + path.basename(bad)); return []; }
  };
  const write = list => { // atomic: temp + fsync + rename
    fs.mkdirSync(dir, { recursive: true });
    const tmp = file + '.tmp-' + process.pid;
    const json = JSON.stringify(list, null, 2) + '\n';
    const fd = fs.openSync(tmp, 'w'); try { fs.writeFileSync(fd, json); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
    if (onSave) onSave('feedback.json', json);
  };
  const add = entry => {
    const rec = { id: 'fb_' + now().toString(36) + crypto.randomBytes(3).toString('hex'), createdAt: new Date(now()).toISOString(), status: 'pending_review', ...entry };
    const list = read(); list.push(rec); write(list); return rec;
  };
  const list = ({ status } = {}) => read().filter(r => !status || r.status === status).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  const all = () => read();
  const update = (id, mutator) => {
    const rows = read();
    const i = rows.findIndex(r => r && r.id === id);
    if (i < 0) return null;
    const next = mutator(rows[i]) || rows[i];
    rows[i] = next;
    write(rows);
    return next;
  };
  return { file, add, list, all, update };
}

// Per-IP sliding window limiter: max perHour in any hour and perDay in any 24h. Only successful submissions are counted.
function createLimiter({ perHour = 5, perDay = 20, now = () => Date.now() } = {}) {
  const m = new Map();
  setInterval(() => { const t = now(); for (const [k, a] of m) { const f = a.filter(x => t - x < DAY); if (f.length) m.set(k, f); else m.delete(k); } }, HOUR).unref();
  return {
    check(ip) {
      const t = now(); const a = (m.get(ip) || []).filter(x => t - x < DAY);
      const hour = a.filter(x => t - x < HOUR);
      if (hour.length >= perHour) return { ok: false, retryAfterSec: Math.ceil((HOUR - (t - hour[0])) / 1000) };
      if (a.length >= perDay) return { ok: false, retryAfterSec: Math.ceil((DAY - (t - a[0])) / 1000) };
      return { ok: true };
    },
    hit(ip) { const a = m.get(ip) || []; a.push(now()); m.set(ip, a); },
  };
}

const STATUSES = ['fixed', 'notified_eric', 'dismissed', 'pending_review'];
const TESTNET_CHAIN_ID = 6281971n;
const ZERO = '0x0000000000000000000000000000000000000000';

function envNum(name, fallback) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function dogeToWei(n) {
  if (typeof n === 'number') {
    if (!Number.isFinite(n)) return null;
    n = n.toFixed(18).replace(/\.?0+$/, '');
  }
  const s = String(n).trim();
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  const [a, b = ''] = s.split('.');
  if (b.length > 18) return null;
  return BigInt(a) * (10n ** 18n) + BigInt((b + '0'.repeat(18)).slice(0, 18) || '0');
}

function weiToDoge(wei) {
  const whole = wei / (10n ** 18n);
  const frac = (wei % (10n ** 18n)).toString().padStart(18, '0').replace(/0+$/, '');
  return Number(frac ? `${whole}.${frac}` : `${whole}`);
}

function utcDay(ms) { return new Date(ms).toISOString().slice(0, 10); }

function blockedAddresses(extra = []) {
  const netmod = require('./network');
  let net = {};
  try { net = netmod.loadNetwork() || {}; } catch (e) { net = {}; }
  const list = [
    ZERO,
    net.resolverAddress,
    net.ownerAddress,
    net.voucherSignerAddress,
    net.pauseGuardianAddress,
    net.feeRecipient,
    net.prizeWalletAddress,
    net.arcadeAddress,
    net.rewardPoolAddress,
    '0x0f2eE695031Ba6f1d3bb85Ef2995fae5a6A7aE16',
    '0x5496e08d5e1DccC38Bcb67356aE46299Ab008DD6',
    '0x9A09a665582b690481a149D99335eD350126aB09',
    ...extra,
  ];
  return new Set(list.filter(Boolean).map(a => String(a).toLowerCase()));
}

function createDefaultBountyChain() {
  const { ethers } = require('ethers');
  const netmod = require('./network');
  let provider, signer;
  const getProvider = () => {
    if (!provider) {
      const net = netmod.loadNetwork();
      provider = new ethers.JsonRpcProvider(net.rpcUrl);
    }
    return provider;
  };
  const getSigner = () => {
    if (!signer) {
      const net = netmod.loadNetwork();
      signer = new ethers.Wallet(netmod.roleKey('resolver', net).privateKey, getProvider());
    }
    return signer;
  };
  return {
    payoutBackend: () => process.env.PAYOUT_BACKEND || 'l1',
    async getChainId() {
      const n = await getProvider().getNetwork();
      return n.chainId;
    },
    async getResolverAddress() { return getSigner().address; },
    async getBalanceWei() {
      const addr = await getSigner().getAddress();
      return getProvider().getBalance(addr);
    },
    async estimateFeeWei() {
      const fee = await getProvider().getFeeData();
      const price = fee.maxFeePerGas || fee.gasPrice || 0n;
      return 21000n * BigInt(price);
    },
    async send({ to, amountDoge }) {
      const chainId = (await getProvider().getNetwork()).chainId;
      if (BigInt(chainId) !== TESTNET_CHAIN_ID) throw new Error('wrong_chain');
      // Shared Resolver queue: waits for any in-flight v6 finalizeRound (same Resolver wallet) to be mined before taking a nonce.
      return require('./resolver-queue').sharedResolverQueue.run(async () => {
        const tx = await getSigner().sendTransaction({ to, value: dogeToWei(amountDoge), chainId });
        const rc = await tx.wait(1, 120000);
        if (rc && rc.status !== 1) throw new Error('tx reverted ' + tx.hash);
        return { txHash: tx.hash };
      });
    },
    explorerTx(hash) {
      const net = netmod.loadNetwork();
      return (net.explorer || 'https://blockscout.testnet.dogeos.com') + '/tx/' + hash;
    },
  };
}

function mountFeedback(app, { onSave, beforeBountySend, admin, dataDir, store, limiter, bodyLimit = BODY_MAX, bountyChain, now = () => Date.now() } = {}) {
  const express = require('express');
  const st = store || createFeedbackStore({ dataDir, onSave });
  const lim = limiter || createLimiter();
  app.post('/api/feedback', (req, res, next) => {
    const len = +req.get('content-length') || 0;
    if (len > bodyLimit) return res.status(413).json({ ok: false, error: 'payload_too_large' });
    next();
  }, express.json({ limit: bodyLimit }), (req, res) => {
    const ip = req.ip || (req.socket && req.socket.remoteAddress) || 'unknown';
    const l = lim.check(ip);
    if (!l.ok) { res.set('Retry-After', String(l.retryAfterSec)); return res.status(429).json({ ok: false, error: 'rate_limited', message: 'Too many reports from this connection. Please try again later.' }); }
    const v = validate(req.body);
    if (v.error) return res.status(400).json({ ok: false, error: v.error, ...(v.message ? { message: v.message } : {}) });
    try {
      const rec = st.add(v.entry); lim.hit(ip);
      res.json({ ok: true, id: rec.id, message: 'Thanks! Your report was logged for the dev team to review.' });
    } catch (e) { console.error(new Date().toISOString() + ' feedback save error: ' + e.message); res.status(500).json({ ok: false, error: 'server_error' }); }
  });
  app.use('/api/feedback', (err, req, res, next) => { // JSON errors for bad / oversized bodies
    if (err && err.type === 'entity.too.large') return res.status(413).json({ ok: false, error: 'payload_too_large' });
    if (err && (err.type === 'entity.parse.failed' || err instanceof SyntaxError)) return res.status(400).json({ ok: false, error: 'bad_json' });
    next(err);
  });
  const guard = admin || ((req, res) => res.status(401).json({ ok: false }));
  app.get('/api/admin/feedback', guard, (req, res) => {
    const status = req.query.status ? String(req.query.status).slice(0, 40) : undefined;
    try { const reports = st.list({ status }); res.json({ ok: true, count: reports.length, reports }); }
    catch (e) { res.status(500).json({ ok: false, error: 'server_error' }); }
  });
  const chain = bountyChain || createDefaultBountyChain();
  let payLock = Promise.resolve();
  const withPayLock = fn => {
    const run = payLock.then(fn, fn);
    payLock = run.then(() => {}, () => {});
    return run;
  };

  app.post('/api/admin/feedback/:id/bounty', guard, async (req, res) => {
    const id = String(req.params.id || '');
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body : {};
    const rows = st.all();
    const current = rows.find(r => r && r.id === id);
    if (!current) return res.status(404).json({ ok: false, error: 'not_found' });

    if (body.status != null && body.status !== '') {
      const status = String(body.status).trim();
      if (!STATUSES.includes(status)) return res.status(400).json({ ok: false, error: 'bad_status', message: 'status must be one of: ' + STATUSES.join(', ') });
    }
    if (body.wallet != null && body.wallet !== '') {
      const w = String(body.wallet).trim();
      if (w && !/^0x[0-9a-fA-F]{40}$/.test(w)) return res.status(400).json({ ok: false, error: 'invalid_wallet', message: 'Invalid wallet address (expected 0x...)' });
    }

    const note = body.note == null ? undefined : oneLine(body.note, 500);
    const applyMeta = rec => {
      if (body.status != null && body.status !== '') rec.status = String(body.status).trim();
      if (note !== undefined) rec.note = note || null;
      if (body.wallet != null) {
        const w = String(body.wallet).trim();
        rec.wallet = w ? w.toLowerCase() : null;
      }
      rec.updatedAt = new Date(now()).toISOString();
      return rec;
    };

    const wantsPay = body.payBounty === true || body.payBounty === 'true';
    if (!wantsPay) {
      const rec = st.update(id, r => applyMeta({ ...r }));
      return res.json({ ok: true, report: rec });
    }

    return withPayLock(async () => {
      const rec0 = st.all().find(r => r && r.id === id);
      if (!rec0) return res.status(404).json({ ok: false, error: 'not_found' });
      if (rec0.bounty && rec0.bounty.status === 'paid') {
        return res.status(409).json({ ok: false, error: 'already_paid', message: 'This report already has a paid bounty.' });
      }
      if (rec0.bounty && rec0.bounty.status === 'sending') {
        return res.status(409).json({ ok: false, error: 'payout_in_progress', message: 'A bounty payout for this report is already in progress.' });
      }

      const backend = typeof chain.payoutBackend === 'function' ? chain.payoutBackend() : (process.env.PAYOUT_BACKEND || 'l1');
      let chainId;
      try { chainId = BigInt(await chain.getChainId()); }
      catch (e) { return res.status(403).json({ ok: false, error: 'testnet_only', message: 'Could not verify the DogeOS Chikyu testnet chain id.' }); }
      if (backend !== 'dogeos' || chainId !== TESTNET_CHAIN_ID) {
        return res.status(403).json({ ok: false, error: 'testnet_only', message: 'Bug bounties are testnet-only (DogeOS Chikyu, chain 6281971).' });
      }

      const walletRaw = (body.wallet != null && String(body.wallet).trim() !== '') ? String(body.wallet).trim() : (rec0.wallet || '');
      const wallet = String(walletRaw || '').trim().toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(wallet)) {
        return res.status(400).json({ ok: false, error: 'wallet_required', message: 'A valid 0x wallet address is required to pay a bug bounty.' });
      }
      const blocked = blockedAddresses(chain.blockedAddresses || []);
      try {
        if (chain.getResolverAddress) blocked.add(String(await chain.getResolverAddress()).toLowerCase());
      } catch (e) { /* address lookup is best-effort; known role addresses are already blocked */ }
      if (blocked.has(wallet)) {
        return res.status(400).json({ ok: false, error: 'blocked_wallet', message: 'Refusing to send a bounty to the zero address or a server wallet.' });
      }

      const defaultDoge = envNum('BUG_BOUNTY_DEFAULT_DOGE', 0.5);
      const maxPerBug = envNum('BUG_BOUNTY_MAX_PER_BUG_DOGE', 1);
      const dailyCap = envNum('BUG_BOUNTY_DAILY_CAP_DOGE', 3);
      const perWalletDay = envNum('BUG_BOUNTY_MAX_PER_WALLET_PER_DAY', 1);
      const minReserve = envNum('BUG_BOUNTY_MIN_RESERVE_DOGE', 2);

      let amountDoge = defaultDoge;
      if (body.amountDoge != null && body.amountDoge !== '') {
        const parsed = Number(body.amountDoge);
        if (!Number.isFinite(parsed) || parsed <= 0) return res.status(400).json({ ok: false, error: 'bad_amount', message: 'amountDoge must be a positive number.' });
        amountDoge = parsed;
      }
      const amountWei = dogeToWei(amountDoge);
      if (amountWei == null || amountWei <= 0n) return res.status(400).json({ ok: false, error: 'bad_amount', message: 'amountDoge must be a positive number.' });

      const hold = (reason, message) => {
        const rec = st.update(id, r => {
          const next = applyMeta({ ...r });
          if (!body.status) next.status = 'notified_eric';
          next.bounty = { status: 'pending_eric_approval', amountDoge, wallet, reason, note: note || null, updatedAt: new Date(now()).toISOString() };
          return next;
        });
        return res.json({ ok: false, needsEricApproval: true, reason, message, report: rec });
      };

      if (amountWei > dogeToWei(maxPerBug)) {
        return hold('per_bug_cap', 'Requested bounty is above the per-bug auto-pay cap and needs Eric\'s approval.');
      }

      const day = utcDay(now());
      const paidToday = st.all().filter(r => r && r.bounty && r.bounty.status === 'paid' && r.bounty.paidAt && utcDay(Date.parse(r.bounty.paidAt)) === day);
      const dailyUsedWei = paidToday.reduce((sum, r) => sum + (dogeToWei(r.bounty.amountDoge) || 0n), 0n);
      if (dailyUsedWei + amountWei > dogeToWei(dailyCap)) {
        return hold('daily_cap_reached', 'Today\'s bug bounty cap has been reached. Needs Eric\'s approval.');
      }
      const walletPaidToday = paidToday.filter(r => String(r.bounty.wallet || '').toLowerCase() === wallet).length;
      if (walletPaidToday >= perWalletDay) {
        return hold('wallet_daily_limit', 'This wallet already received a bug bounty today. Needs Eric\'s approval.');
      }

      let balanceWei, feeWei;
      try {
        balanceWei = BigInt(await chain.getBalanceWei());
        feeWei = BigInt(await chain.estimateFeeWei());
      } catch (e) {
        return res.status(502).json({ ok: false, error: 'balance_unavailable', message: 'Could not check the resolver wallet balance.' });
      }
      const reserveWei = dogeToWei(minReserve);
      if (balanceWei - amountWei - feeWei < reserveWei) {
        return res.status(409).json({ ok: false, error: 'reserve_too_low', message: 'Auto-pay refused so the resolver wallet stays at or above the 2 test DOGE gas reserve.', balanceDoge: weiToDoge(balanceWei), minReserveDoge: minReserve });
      }

      st.update(id, r => {
        const next = applyMeta({ ...r });
        next.bounty = { status: 'sending', amountDoge, wallet, startedAt: new Date(now()).toISOString() };
        return next;
      });

      if (beforeBountySend) {
        try { await beforeBountySend(); }
        catch {
          st.update(id, () => rec0);
          return res.status(503).json({ ok: false, error: 'state_backup_pending', message: 'Bounty was not sent because its record could not be saved to GitHub. Please retry.' });
        }
      }

      let sent;
      try {
        sent = await chain.send({ to: wallet, amountDoge });
      } catch (e) {
        st.update(id, r => {
          const next = { ...r };
          next.bounty = { status: 'send_failed', amountDoge, wallet, error: String(e.shortMessage || e.message || e).slice(0, 200), updatedAt: new Date(now()).toISOString() };
          return next;
        });
        console.error(new Date().toISOString() + ' bug bounty send failed: ' + (e.shortMessage || e.message));
        return res.status(502).json({ ok: false, error: 'send_failed', message: 'The bounty transaction could not be sent.' });
      }

      const paidAt = new Date(now()).toISOString();
      const rec = st.update(id, r => {
        const next = { ...r };
        if (!body.status) next.status = 'fixed';
        next.bounty = { status: 'paid', amountDoge, wallet, txHash: sent.txHash, paidAt, note: note || null };
        return next;
      });
      const dailyUsedDoge = weiToDoge(dailyUsedWei + amountWei);
      return res.json({
        ok: true,
        txHash: sent.txHash,
        explorerUrl: chain.explorerTx ? chain.explorerTx(sent.txHash) : null,
        amountDoge,
        wallet,
        dailyUsedDoge,
        dailyCapDoge: dailyCap,
        report: rec,
      });
    });
  });
  return st;
}

module.exports = { createFeedbackStore, createLimiter, mountFeedback, validate, CATEGORIES, STATUSES };
