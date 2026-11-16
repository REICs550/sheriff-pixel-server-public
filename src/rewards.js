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
  if (cfg.statePath && fs.existsSync(cfg.statePath)) st = JSON.parse(fs.readFileSync(cfg.statePath, 'utf8'));
  const persist = () => { if (cfg.statePath) fs.writeFileSync(cfg.statePath, JSON.stringify(st)); };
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
  async function newArcadeSession(arcade, body) {
    const { runId, player } = body || {}; const rid = typeof runId === 'number' ? String(runId) : runId;
    const r = await checkRun(arcade, rid, player);
    const s = newSession({ runId: rid, player: cfg.normalizeAddress(player) });
    return { ...s, runId: rid, runExpiresAt: r.expiresAt };
  }
  // v3: reward only after beating the boss; backend verifies + posts the result, the PLAYER signs acceptReward to get paid.
  async function claimArcade(body, arcade) {
    const { token, score, colors, timeMs, inputLog, balls, completed, bossDefeated, hits } = body || {};
    const p = verifyToken(token); if (!p.runId) throw err('not_arcade_token');
    if (st.usedRuns?.[rk(arcade, p.runId)]) throw err('run_settled');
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
    const timeSec = Math.ceil(timeMs / 1000);
    const d = day(); const addr = p.player;
    if ((d.runsByAddr ||= {})[addr] >= cfg.arcadeRunsPerAddressDaily) throw err('address_daily_cap');
    if ((d.runs || 0) >= cfg.arcadeRunsGlobalDaily) throw err('global_budget_exhausted');
    (st.usedRuns ||= {})[rk(arcade, p.runId)] = now(); st.used[p.sid] = now(); d.runsByAddr[addr] = (d.runsByAddr[addr] || 0) + 1; d.runs = (d.runs || 0) + 1;
    const item = { id: p.sid, runId: p.runId, address: addr, colors, timeMs, timeSec, hits, at: now(), balls, status: 'resolving' };
    (st.arcade ||= []).push(item); persist();
    let breakdown;
    try { breakdown = await arcade.quote(balls, timeSec, hits);
      const r = await arcade.submitResult(p.runId, balls, timeSec, hits); Object.assign(item, { status: 'awaiting_signature', txid: r.txid, url: r.url, rewardWei: r.rewardWei || breakdown.totalWei }); }
    catch (e) { item.status = 'failed'; item.error = (e.shortMessage || e.message || '').slice(0, 200); delete st.usedRuns[rk(arcade, p.runId)]; delete st.used[p.sid]; d.runsByAddr[addr]--; d.runs--; } // chain hiccup: undo everything so the same token can retry
    persist();
    return { id: item.id, runId: item.runId, status: item.status, balls, timeSec, hits, address: addr, txid: item.txid, url: item.url,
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
  return { cfg, newSession, newArcadeSession, claimArcade, verifyToken, computeReward, claim, flush, reject, state: () => st, setMode: m => { cfg.mode = m; } };
}
function err(code) { const e = new Error(code); e.code = code; return e; }
module.exports = { createRewards };
