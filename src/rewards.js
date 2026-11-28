// Pure-ish reward logic: tokens, validation, caps, queue. Chain I/O is injected (payer).
const crypto = require('crypto'); const fs = require('fs');
const { isTestnetAddress, KOINU } = require('./doge');

const DEFAULTS = {
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  tokenTtlMs: 60 * 60 * 1000,      // session valid for 1h
  maxColors: 45,
  minCompletionMs: 60 * 1000,      // nobody finishes Pixel Gulch in < 60s
  starTimeLimitMs: 180 * 1000,     // 3rd star: finish in <= 180s
  clockSlackMs: 3000,              // claimed game time may exceed server elapsed by this much
  baseKoinu: 0.1 * KOINU, perStarKoinu: 0.1 * KOINU, minKoinu: 0.01 * KOINU,
  perAddressDailyKoinu: 1 * KOINU,
  globalDailyKoinu: 20 * KOINU,
  perPayoutMaxKoinu: 2 * KOINU,   // hard cap on a single payout; network profile can lower this
  mode: process.env.PAYOUT_MODE || 'immediate', // immediate | batch | manual
  maxBalls: 30, maxHits: 2,       // 3 hearts: the 3rd hit ends the run, so a completed run took at most 2 hits
                     // orbs ('balls') in Pixel Gulch; v2 arcade pays per ball on completion only
  arcadeRunsPerAddressDaily: 10, arcadeRunsGlobalDaily: 60, // pay-to-play caps (each run already cost the player the fee)
  arcadeEntriesPerAddressDaily: 0, // responsible play: paid entries per wallet per UTC day (0 = off); counted at /session, checked before paying
  tiers: null,                     // public tier list from src/network.js (publicTiers); null = v3-style single tier, no tier checks
  termsVersion: null,              // when set, /session + /eligibility require {termsVersion, ageConfirmed: true}
  statePath: null,
  validateAddress: isTestnetAddress, // swapped for EVM check when PAYOUT_BACKEND=dogeos
  normalizeAddress: a => a,
};

const b64u = b => Buffer.from(b).toString('base64url');
function sign(secret, payload) { return crypto.createHmac('sha256', secret).update(payload).digest('base64url'); }

function createRewards(opts = {}) {
  const cfg = { ...DEFAULTS, ...opts };
  const now = opts.now || (() => Date.now());
  let st = { used: {}, days: {}, queue: [], paid: [] };
  if (cfg.statePath && fs.existsSync(cfg.statePath)) {
    try { st = JSON.parse(fs.readFileSync(cfg.statePath, 'utf8')); }
    catch (e) { const bad = cfg.statePath + '.corrupt-' + Date.now(); fs.renameSync(cfg.statePath, bad); console.error('rewards state unreadable, moved to ' + bad + ' and starting fresh (on-chain run status still blocks double payouts): ' + e.message); }
  }
  // Bounded state: drop entries that can no longer matter (expired tokens, long-settled runs, old days, old history).
  const DAY = 24 * 3600 * 1000; let prunedAt = 0;
  function prune(force) {
    const t = now(); if (!force && t - prunedAt < 10 * 60 * 1000) return; prunedAt = t;
    const drop = (obj, maxAge, at = v => v) => { if (obj) for (const k of Object.keys(obj)) { const a = at(obj[k]); if (typeof a === 'number' && t - a > maxAge) delete obj[k]; } };
    drop(st.used, cfg.tokenTtlMs + 3600 * 1000);          // a token past its TTL is rejected as expired anyway
    drop(st.usedRuns, 2 * DAY);                           // runs expire on-chain within runTtl (<= 1 day); chain status blocks re-claims after that
    drop(st.sessionRuns, 2 * DAY, v => v && v.at);
    const keepDays = new Set(Array.from({ length: 40 }, (_, i) => new Date(t - i * DAY).toISOString().slice(0, 10)));
    for (const k of Object.keys(st.days || {})) if (!keepDays.has(k)) delete st.days[k];
    for (const k of ['arcade', 'paid']) if (Array.isArray(st[k]) && st[k].length > 2000) st[k] = st[k].slice(-2000);
  }
  // Atomic write: temp file + fsync + rename, so a crash mid-write can never leave a half-written state file.
  const persist = () => {
    if (!cfg.statePath) return; prune();
    const tmp = cfg.statePath + '.tmp-' + process.pid, fd = fs.openSync(tmp, 'w');
    try { fs.writeSync(fd, JSON.stringify(st)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, cfg.statePath);
  };
  const dayKey = () => new Date(now()).toISOString().slice(0, 10);
  const day = () => (st.days[dayKey()] ||= { total: 0, byAddr: {} });

  function newSession(extra = {}) {
    const p = JSON.stringify({ sid: b64u(crypto.randomBytes(12)), iat: now(), ...extra });
    const payload = b64u(p);
    return { token: payload + '.' + sign(cfg.secret, payload), serverStart: JSON.parse(p).iat, expiresAt: JSON.parse(p).iat + cfg.tokenTtlMs };
  }
  function verifyToken(token) {
    if (typeof token !== 'string' || !token.includes('.')) throw err('bad_token');
    const [payload, mac] = token.split('.');
    const good = sign(cfg.secret, payload);
    if (mac.length !== good.length || !crypto.timingSafeEqual(Buffer.from(mac), Buffer.from(good))) throw err('bad_signature');
    const p = JSON.parse(Buffer.from(payload, 'base64url').toString());
    if (now() - p.iat > cfg.tokenTtlMs) throw err('token_expired');
    if (st.used[p.sid]) throw err('token_used');
    return p;
  }
  function stars(colors, timeMs) { return [colors >= cfg.maxColors, null, timeMs <= cfg.starTimeLimitMs]; }
  function computeReward({ colors, timeMs, noDamage }) {
    const s = stars(colors, timeMs); const n = (s[0] ? 1 : 0) + (noDamage ? 1 : 0) + (s[2] ? 1 : 0);
    return { stars: n, koinu: Math.max(cfg.minKoinu, cfg.baseKoinu + n * cfg.perStarKoinu) };
  }

  /** Validate and record a claim. Returns {status, amount, ...}. Throws err(code) on rejection. */
  async function claim(body, payer) {
    const { token, score, colors, timeMs, noDamage, inputLog } = body || {};
    const p = verifyToken(token);
    if (!Number.isInteger(colors) || colors < 0 || colors > cfg.maxColors) throw err('implausible_colors');
    if (!Number.isFinite(timeMs) || timeMs < cfg.minCompletionMs) throw err('too_fast');
    const elapsed = now() - p.iat;
    if (timeMs > elapsed + cfg.clockSlackMs) throw err('time_mismatch'); // game clock can't run ahead of the server
    if (score !== undefined && (!Number.isFinite(score) || score < 0 || score > 100000)) throw err('implausible_score');
    if (inputLog !== undefined && (!Array.isArray(inputLog) || inputLog.length > 20000)) throw err('bad_input_log');
    if (!cfg.validateAddress(body.address)) throw err('bad_address');
    const address = cfg.normalizeAddress(body.address);
    const { stars: n, koinu } = computeReward({ colors, timeMs, noDamage: !!noDamage });
    const d = day();
    const addrSoFar = d.byAddr[address] || 0;
    const amount = Math.min(koinu, cfg.perAddressDailyKoinu - addrSoFar, cfg.perPayoutMaxKoinu);
    if (amount < cfg.minKoinu) throw err('address_daily_cap');
    if (d.total + amount > cfg.globalDailyKoinu) throw err('global_budget_exhausted');
    // commit (token burned before any async work => no double-spend race)
    st.used[p.sid] = now(); d.byAddr[address] = addrSoFar + amount; d.total += amount;
    const item = { id: p.sid, address, koinu: amount, stars: n, colors, timeMs, at: now(), status: 'queued' };
    st.queue.push(item); persist();
    if (cfg.mode === 'immediate' && payer) { await settle([item], payer); }
    else item.status = cfg.mode === 'manual' ? 'pending_approval' : 'queued_batch';
    persist();
    return publicItem(item);
  }
  // ---- SheriffArcade pay-to-play (DogeOS testnet): run must exist on-chain, belong to player, be open ----
  // run ids restart at 1 on every arcade deployment, so key used runs by contract address too
  const rk = (arcade, runId) => (arcade.address ? String(arcade.address()).toLowerCase() + ':' : '') + runId;
  async function checkRun(arcade, runId, player) {
    if (typeof runId !== 'string' || !/^[1-9][0-9]{0,18}$/.test(runId)) throw err('bad_run_id');
    if (!cfg.validateAddress(player)) throw err('bad_address');
    const r = await arcade.getRun(runId);
    if (!r.player || /^0x0{40}$/i.test(r.player)) throw err('run_not_found');
    if (r.player.toLowerCase() !== player.toLowerCase()) throw err('run_wrong_player');
    if (r.forfeited) throw err('run_forfeited');
    if (r.settled || st.usedRuns?.[rk(arcade, runId)]) throw err('run_settled');
    if (r.chainNow > r.expiresAt) throw err('run_expired');
    return r;
  }
  const koinuOfWei = w => Number(BigInt(w) / 10n ** 10n);
  const tierOf = i => (cfg.tiers || []).find(t => t.index === i);
  function checkTerms(body) {
    if (!cfg.termsVersion) return;
    if (body.ageConfirmed !== true || body.termsVersion !== cfg.termsVersion) throw err('terms_not_accepted');
  }
  function checkTierOnChain(r, body) { // the paid amount must match the chosen tier (contract enforces it too; this double-checks config drift)
    if (!cfg.tiers) return;
    const t = tierOf(r.tier); if (!t || !t.offered) throw err('tier_not_offered');
    if (r.feeWei !== undefined && BigInt(r.feeWei) !== BigInt(Math.round(Number(t.feeDoge) * 1e8)) * 10n ** 10n) throw err('tier_fee_mismatch');
    if (body.tier !== undefined && body.tier !== null && Number(body.tier) !== r.tier) throw err('tier_mismatch');
    if (cfg.perPayoutMaxKoinu && Math.round(t.maxNetDoge * KOINU) > cfg.perPayoutMaxKoinu) throw err('tier_over_payout_cap');
  }
  /** Pre-payment check for the page: region, terms, entry limit, tier offered, per-payout cap, daily payout budget. Never throws. */
  function eligibility({ player, geo } = {}) {
    const d = day(); const addr = player && cfg.validateAddress(player) ? cfg.normalizeAddress(player) : null;
    const entries = addr ? ((d.entriesByAddr || {})[addr] || 0) : 0, limit = cfg.arcadeEntriesPerAddressDaily || 0;
    const paid = Math.round((d.arcadePaidKoinu || 0)), budget = cfg.globalDailyKoinu;
    const tiers = (cfg.tiers || []).map(t => { const maxNet = Math.round(t.maxNetDoge * KOINU); let reason = null;
      if (!t.offered) reason = 'tier_not_offered';
      else if (cfg.perPayoutMaxKoinu && maxNet > cfg.perPayoutMaxKoinu) reason = 'tier_over_payout_cap';
      else if (budget && paid + maxNet > budget) reason = 'daily_budget';
      return { ...t, allowed: !reason, reason }; });
    let reason = null;
    if (geo && !geo.allowed) reason = 'region_blocked';
    else if (limit && entries >= limit) reason = 'daily_entry_limit';
    else if ((d.runsByAddr || {})[addr] >= cfg.arcadeRunsPerAddressDaily) reason = 'address_daily_cap';
    else if ((d.runs || 0) >= cfg.arcadeRunsGlobalDaily) reason = 'global_budget_exhausted';
    return { ok: !reason && (!cfg.tiers || tiers.some(t => t.allowed)), reason: reason || (cfg.tiers && !tiers.some(t => t.allowed) ? 'no_tier_available' : null),
      entriesToday: entries, entryLimit: limit, payoutBudgetLeftDoge: budget ? Math.max(0, budget - paid) / KOINU : null, perPayoutMaxDoge: cfg.perPayoutMaxKoinu / KOINU,
      termsVersion: cfg.termsVersion, tiers, region: geo ? { country: geo.country, region: geo.region, blocked: geo.blocked, enforced: geo.enforced, mode: geo.mode, source: geo.source } : null };
  }
  async function newArcadeSession(arcade, body, ctx = {}) {
    const { runId, player } = body || {}; const rid = typeof runId === 'number' ? String(runId) : runId;
    const r = await checkRun(arcade, rid, player);
    if (ctx.geo && !ctx.geo.allowed) throw err('region_blocked'); // backstop for anyone skipping the page's pre-check (admin can refund(runId))
    checkTerms(body || {}); checkTierOnChain(r, body || {});
    const addr = cfg.normalizeAddress(player), d = day(), key = rk(arcade, rid);
    if (!(st.sessionRuns ||= {})[key]) { // count each paid run once toward the daily entry limit
      const n = ((d.entriesByAddr ||= {})[addr] || 0);
      if (cfg.arcadeEntriesPerAddressDaily && n >= cfg.arcadeEntriesPerAddressDaily) throw err('daily_entry_limit');
      d.entriesByAddr[addr] = n + 1; st.sessionRuns[key] = { at: now(), tier: r.tier, termsVersion: body.termsVersion || null, ageConfirmed: body.ageConfirmed === true }; persist();
    }
    const s = newSession({ runId: rid, player: addr, tier: r.tier });
    return { ...s, runId: rid, runExpiresAt: r.expiresAt, tier: r.tier };
  }
  // v3: reward only after beating the boss; backend verifies + posts the result, the PLAYER signs acceptReward to get paid.
  // One resolve per run at a time: concurrent /claim calls for the same run share the first call's result (no double submit,
  // and a failing duplicate can no longer undo the winner's bookkeeping).
  const inflight = new Map();
  async function claimArcade(body, arcade) {
    const p = verifyToken((body || {}).token); if (!p.runId) throw err('not_arcade_token');
    const key = rk(arcade, p.runId);
    if (inflight.has(key)) return inflight.get(key);
    const job = resolveArcade(body || {}, arcade, p, key); inflight.set(key, job);
    try { return await job; } finally { inflight.delete(key); }
  }
  async function resolveArcade(body, arcade, p, key) {
    const { score, colors, timeMs, inputLog, balls, completed, bossDefeated, hits } = body;
    if (st.usedRuns?.[key]) throw err('run_settled');
    if (completed !== true || bossDefeated !== true) throw err('boss_not_defeated'); // reward only for beating the High Noon boss
    if (!Number.isInteger(balls) || balls < 0 || balls > cfg.maxBalls) throw err('implausible_balls');
    if (!Number.isInteger(hits) || hits < 0 || hits > cfg.maxHits) throw err('implausible_damage');
    if (!Number.isInteger(colors) || colors < 0 || colors > cfg.maxColors) throw err('implausible_colors');
    if (!Number.isFinite(timeMs) || timeMs < cfg.minCompletionMs) throw err('too_fast');
    if (timeMs > now() - p.iat + cfg.clockSlackMs) throw err('time_mismatch');
    if (score !== undefined && (!Number.isFinite(score) || score < 0 || score > 100000)) throw err('implausible_score');
    if (inputLog !== undefined && (!Array.isArray(inputLog) || inputLog.length > 20000)) throw err('bad_input_log');
    if (body.address !== undefined && String(body.address).toLowerCase() !== p.player.toLowerCase()) throw err('run_wrong_player');
    await checkRun(arcade, p.runId, p.player); // re-check on-chain right before resolving
    if (st.usedRuns?.[key] || st.used[p.sid]) throw err('run_settled'); // re-check after the await
    const timeSec = Math.ceil(timeMs / 1000);
    const d = day(); const addr = p.player;
    if ((d.runsByAddr ||= {})[addr] >= cfg.arcadeRunsPerAddressDaily) throw err('address_daily_cap');
    if ((d.runs || 0) >= cfg.arcadeRunsGlobalDaily) throw err('global_budget_exhausted');
    (st.usedRuns ||= {})[key] = now(); st.used[p.sid] = now(); d.runsByAddr[addr] = (d.runsByAddr[addr] || 0) + 1; d.runs = (d.runs || 0) + 1;
    const item = { id: p.sid, runId: p.runId, address: addr, colors, timeMs, timeSec, hits, at: now(), balls, status: 'resolving' };
    (st.arcade ||= []).push(item); persist();
    let breakdown; const tier = p.tier || 0;
    try { breakdown = await arcade.quote(balls, timeSec, hits, tier);
      if (cfg.tiers && cfg.perPayoutMaxKoinu && koinuOfWei(breakdown.totalWei) > cfg.perPayoutMaxKoinu) throw Object.assign(new Error('over per-payout cap'), { capped: true });
      const r = await arcade.submitResult(p.runId, balls, timeSec, hits); Object.assign(item, { status: 'awaiting_signature', txid: r.txid, url: r.url, tier, rewardWei: r.rewardWei || breakdown.totalWei, houseFeeWei: r.houseFeeWei || breakdown.houseFeeWei });
      d.arcadePaidKoinu = (d.arcadePaidKoinu || 0) + koinuOfWei(item.rewardWei); d.arcadeFeesKoinu = (d.arcadeFeesKoinu || 0) + koinuOfWei(item.houseFeeWei || '0'); }
    catch (e) { item.status = 'failed'; item.error = (e.shortMessage || e.message || '').slice(0, 200); delete st.usedRuns[key]; delete st.used[p.sid]; d.runsByAddr[addr]--; d.runs--; if (e.capped) { persist(); throw err('over_payout_cap'); } } // chain hiccup: undo everything so the same token can retry
    persist();
    return { id: item.id, runId: item.runId, status: item.status, balls, timeSec, hits, tier, address: addr, txid: item.txid, url: item.url,
      houseFeeWei: item.houseFeeWei, houseFeeDoge: item.houseFeeWei ? Number(BigInt(item.houseFeeWei) / 10n ** 12n) / 1e6 : undefined,
      rewardWei: item.rewardWei, amountDoge: item.rewardWei ? Number(BigInt(item.rewardWei) / 10n ** 12n) / 1e6 : undefined, breakdown: item.status === 'failed' ? undefined : breakdown, error: item.error };
  }
  async function settle(items, payer) {
    try {
      // merge per address for batching
      const outs = {}; items.forEach(i => outs[i.address] = (outs[i.address] || 0) + i.koinu);
      const r = await payer(Object.entries(outs).map(([address, value]) => ({ address, value })));
      items.forEach(i => { const t = (r.txs || []).find(x => x.address === i.address) || r; i.status = 'sent'; i.txid = t.txid; i.url = t.url; });
      st.queue = st.queue.filter(q => !items.includes(q)); st.paid.push(...items);
    } catch (e) { items.forEach(i => { i.status = 'failed'; i.error = e.message; }); }
    persist(); return items;
  }
  async function flush(payer, ids) { // batch flush, or manual approval of specific ids
    const items = st.queue.filter(q => q.status !== 'sent' && (!ids || ids.includes(q.id)));
    if (!items.length) return [];
    return (await settle(items, payer)).map(publicItem);
  }
  function reject(ids) { const r = st.queue.filter(q => ids.includes(q.id)); r.forEach(i => { const d = st.days[new Date(i.at).toISOString().slice(0,10)]; if (d) { d.total -= i.koinu; d.byAddr[i.address] -= i.koinu; } }); st.queue = st.queue.filter(q => !ids.includes(q.id)); persist(); return r.length; }
  const publicItem = i => ({ id: i.id, status: i.status, amountDoge: i.koinu / KOINU, stars: i.stars, address: i.address, txid: i.txid, url: i.url, error: i.error });
  return { cfg, prune: () => prune(true), newSession, newArcadeSession, eligibility, claimArcade, verifyToken, computeReward, claim, flush, reject, state: () => st, setMode: m => { cfg.mode = m; } };
}
function err(code) { const e = new Error(code); e.code = code; return e; }
module.exports = { createRewards };
