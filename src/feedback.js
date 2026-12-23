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
  if (b.wallet != null && b.wallet !== '') { const w = String(b.wallet).trim(); if (/^0x[0-9a-fA-F]{40}$/.test(w)) wallet = w.toLowerCase(); }
  const contact = b.contact == null ? null : (oneLine(b.contact, CONTACT_MAX) || null);
  return { entry: { category, message, page, wallet, contact, clientInfo: cleanInfo(b.clientInfo) } };
}

function createFeedbackStore({ dataDir, now = () => Date.now() } = {}) {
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
    const fd = fs.openSync(tmp, 'w'); try { fs.writeSync(fd, JSON.stringify(list, null, 2) + '\n'); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, file);
  };
  const add = entry => {
    const rec = { id: 'fb_' + now().toString(36) + crypto.randomBytes(3).toString('hex'), createdAt: new Date(now()).toISOString(), status: 'pending_review', ...entry };
    const list = read(); list.push(rec); write(list); return rec;
  };
  const list = ({ status } = {}) => read().filter(r => !status || r.status === status).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  return { file, add, list };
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

function mountFeedback(app, { admin, dataDir, store, limiter, bodyLimit = BODY_MAX } = {}) {
  const express = require('express');
  const st = store || createFeedbackStore({ dataDir });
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
    if (v.error) return res.status(400).json({ ok: false, error: v.error });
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
  return st;
}

module.exports = { createFeedbackStore, createLimiter, mountFeedback, validate, CATEGORIES };
