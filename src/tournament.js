// SheriffTournament v6 — Daily + Weekly Tournament Pots (server side). TESTNET.
// Score (server-verified, deterministic, integer points):
//   raw   = 100*orbs + (bossDefeated ? 5000 : 0) + (bossDefeated ? timeBonus : 0) + cleanBonus - 500*hits
//   orbs  = colors saved (30 orbs + 3 jars x 5 = up to 45)
//   timeBonus = boss clear only: max(0, round((300 - timeSec) * 15)) -- every second faster under 5:00 adds 15 (no flat cap at 2:00)
//   cleanBonus = 1000 if the boss was beaten with 0 hits
//   score = floor(max(raw, 0) * mult / 100), mult = 100 Deputy / 150 Sheriff / 200 Marshal (difficulty multiplies POINTS only)
const fs = require('fs'); const path = require('path'); const { ethers } = require('ethers'); const d = require('./dogeos'); const netmod = require('./network');
const ART = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'v6', 'build', 'SheriffTournamentV6.json'), 'utf8'));
const DEPLOY = () => JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'v6', 'ops', 'tournament-v6-deployment.json'), 'utf8'));
const POTS = [{ potType: 0, key: 'daily', name: 'Daily Pot', entryDoge: '1', length: 86400 }, { potType: 1, key: 'weekly', name: 'Weekly Pot', entryDoge: '5', length: 604800 }];
const DIFFS = [{ difficulty: 0, name: 'Deputy', multX100: 100 }, { difficulty: 1, name: 'Sheriff', multX100: 150 }, { difficulty: 2, name: 'Marshal', multX100: 200 }];
const SCORE = { perOrb: 100, bossBonus: 5000, timeBonusPerSec: 15, zeroTime: 300, cleanBonus: 1000, hitPenalty: 500, maxOrbs: 45, bossMinTimeSec: 60 };
const TYPES = { Entry: [{ name: 'player', type: 'address' }, { name: 'potType', type: 'uint8' }, { name: 'roundId', type: 'uint64' }, { name: 'difficulty', type: 'uint8' },
  { name: 'flags', type: 'uint8' }, { name: 'region', type: 'bytes8' }, { name: 'nonce', type: 'uint256' }, { name: 'deadline', type: 'uint64' }] };
const region8 = s => ethers.zeroPadBytes(ethers.toUtf8Bytes(String(s || 'XX').slice(0, 8)), 8);
const err = code => Object.assign(new Error(code), { code, appError: true });
const doge = w => Number(BigInt(w) / 10n ** 12n) / 1e6;
const lc = a => String(a).toLowerCase();

function timeBonus(t) { return Math.max(0, Math.round((SCORE.zeroTime - t) * SCORE.timeBonusPerSec)); }
function computeScore({ orbs, bossDefeated, timeSec, hits, difficulty }) {
  const tb = bossDefeated ? timeBonus(timeSec) : 0;
  const cb = bossDefeated && hits === 0 ? SCORE.cleanBonus : 0;
  const raw = SCORE.perOrb * orbs + (bossDefeated ? SCORE.bossBonus : 0) + tb + cb - SCORE.hitPenalty * hits;
  const base = Math.max(raw, 0); const multX100 = DIFFS[difficulty].multX100;
  return { score: Math.floor(base * multX100 / 100), base, multX100, breakdown: { orbs, orbPoints: SCORE.perOrb * orbs, bossDefeated: !!bossDefeated, bossBonus: bossDefeated ? SCORE.bossBonus : 0, timeSec, timeBonus: tb, cleanBonus: cb, hits, hitPenalty: SCORE.hitPenalty * hits, raw } };
}
/** Leaderboard order: higher score first; ties -> earlier submission; then wallet address (stable). */
const cmp = (a, b) => b.score - a.score || a.at - b.at || (a.player < b.player ? -1 : 1);

const FINALIZE_GRACE_SEC = 300; // wait 5 min after roundEnd so runs started just before the round ended can still be submitted
function createTournament({ onSave, net = netmod.loadNetwork(), rewards, provider, resolverSigner, voucherKeyFile, statePath, address, txQueue = require('./resolver-queue').sharedResolverQueue, finalizeGraceSec = FINALIZE_GRACE_SEC, log = m => console.log(new Date().toISOString() + ' tournament: ' + m), now = () => Date.now() } = {}) {
  provider ||= new ethers.JsonRpcProvider(net.rpcUrl || d.RPC);
  address ||= process.env.TOURNAMENT_ADDRESS || DEPLOY().address;
  const abi = ART().abi;
  if (!resolverSigner) { resolverSigner = new ethers.Wallet(netmod.roleKey('resolver', net).privateKey, provider); } // RESOLVER_PRIVATE_KEY env or local key file
  const read = new ethers.Contract(address, abi, provider), write = new ethers.Contract(address, abi, resolverSigner);
  // VOUCHER_SIGNER_PRIVATE_KEY env, explicit voucherKeyFile (tests), or the local voucher key file
  const voucherWallet = new ethers.Wallet(voucherKeyFile ? JSON.parse(fs.readFileSync(voucherKeyFile, 'utf8')).privateKey : netmod.roleKey('voucher', net).privateKey);
  const domain = { name: 'SheriffTournament', version: '6', chainId: Number(net.chainId), verifyingContract: address };
  statePath ||= path.join(netmod.dataDir(), 'tournament-v6.json'); // DATA_DIR or ./data
  let st = { entries: {}, rounds: {}, vouchers: {}, finalized: {} };
  if (fs.existsSync(statePath)) { try { st = { ...st, ...JSON.parse(fs.readFileSync(statePath, 'utf8')) }; } catch (e) { const bad = statePath + '.corrupt-' + Date.now(); fs.renameSync(statePath, bad); log('state unreadable, moved to ' + bad); } }
  const persist = () => { const tmp = statePath + '.tmp-' + process.pid; const json = JSON.stringify(st); const fd = fs.openSync(tmp, 'w'); try { fs.writeFileSync(fd, json); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } fs.renameSync(tmp, statePath); if (onSave) onSave('tournament-v6.json', json); };
  const rk = (p, r) => p + ':' + r;
  const roundOf = (p, r) => (st.rounds[rk(p, r)] ||= { potType: p, roundId: r, players: {}, entries: 0 });
  const chainNow = async () => (await provider.getBlock('latest')).timestamp;
  const curRound = (p, t) => Math.floor(t / POTS[p].length);
  const roundEnd = (p, r) => (Number(r) + 1) * POTS[p].length;

  function leaderboard(p, r) {
    const R = st.rounds[rk(p, r)]; if (!R) return [];
    return Object.entries(R.players).map(([player, x]) => ({ player, score: x.best ? x.best.score : 0, at: x.best ? x.best.at : x.firstAt, difficulty: x.best ? x.best.difficulty : null, scored: !!x.best, entries: x.entries, paidWei: x.paidWei }))
      .sort(cmp).map((x, i) => ({ rank: i + 1, ...x }));
  }
  const pub = x => ({ rank: x.rank, player: x.player, score: x.score, difficulty: x.difficulty, difficultyName: x.difficulty == null ? null : DIFFS[x.difficulty].name, entries: x.entries, scored: x.scored, at: x.at });

  // Block timestamps cached by block number (bounded, oldest evicted) so several Entered logs in one block cost one getBlock.
  const BLOCK_TS_CACHE_MAX = 2000; const blockTsCache = new Map();
  async function blockTimestamp(n) {
    const k = Number(n); if (blockTsCache.has(k)) return blockTsCache.get(k);
    const ts = (await provider.getBlock(k)).timestamp;
    blockTsCache.set(k, ts); if (blockTsCache.size > BLOCK_TS_CACHE_MAX) blockTsCache.delete(blockTsCache.keys().next().value);
    return ts;
  }
  const MAX_LOG_RANGE = 9000; // DogeOS Chikyu RPC enforces a 10,000-block max range on eth_getLogs
  let syncInflight = null;
  async function _syncEntries() { // index Entered events so every paid entry is known even if the player's browser never called /start
    await d.assertChain(provider);
    const latest = await provider.getBlockNumber();
    let from = st.lastBlock ? st.lastBlock + 1 : DEPLOY().block;
    const ev = read.interface.getEvent('Entered');
    let chunk = MAX_LOG_RANGE;
    while (from <= latest) {
      const to = Math.min(latest, from + chunk - 1);
      let logs;
      try {
        logs = await provider.getLogs({ address, topics: [ev.topicHash], fromBlock: from, toBlock: to });
      } catch (e) {
        const msg = String((e && (e.info && e.info.error && e.info.error.message || e.error && e.error.message || e.shortMessage || e.message)) || e);
        if (/max block range|block range|too many|limit exceeded/i.test(msg) && chunk > 500) {
          chunk = Math.max(500, Math.floor(chunk / 2));
          continue;
        }
        throw e;
      }
      for (const l of logs) {
        const a = read.interface.parseLog(l).args; const p = Number(a.potType), r = Number(a.roundId), player = lc(a.player), id = a.entryId.toString();
        if (st.entries[id]) continue;
        const ts = await blockTimestamp(l.blockNumber);
        st.entries[id] = { entryId: id, potType: p, roundId: r, player, difficulty: Number(a.difficulty), amountWei: a.amount.toString(), txHash: l.transactionHash, block: l.blockNumber, enteredAt: ts * 1000, startedAt: null, finished: null };
        const R = roundOf(p, r); R.entries++;
        const pl = (R.players[player] ||= { entries: 0, paidWei: '0', firstAt: ts * 1000, best: null });
        pl.entries++; pl.paidWei = (BigInt(pl.paidWei) + a.amount).toString(); pl.firstAt = Math.min(pl.firstAt, ts * 1000);
      }
      st.lastBlock = to; persist();
      from = to + 1;
    }
    if (st.lastBlock !== latest) { st.lastBlock = latest; persist(); }
  }
  function syncEntries() {
    if (syncInflight) return syncInflight;
    syncInflight = _syncEntries().finally(() => { syncInflight = null; });
    return syncInflight;
  }

  async function potInfo(p, t, wallet, paused) {
    const r = curRound(p, t); const g = await read.getRound(p, r); const lb = leaderboard(p, r);
    const out = { potType: p, key: POTS[p].key, name: POTS[p].name, entryFeeWei: ethers.parseEther(POTS[p].entryDoge).toString(), entryFeeDoge: POTS[p].entryDoge,
      roundId: r, roundStart: r * POTS[p].length, roundEnd: roundEnd(p, r), potWei: g.pot.toString(), potDoge: doge(g.pot), prizeDoge: doge(g.pot * 9500n / 10000n),
      uniquePlayers: Number(g.uniquePlayers), totalEntries: Number(g.totalEntries), paused,
      leaderboard: lb.slice(0, 10).map(pub), scoredPlayers: lb.filter(x => x.scored).length };
    const n = Number(g.uniquePlayers); const [, pays] = await read.previewSplit(g.pot, n);
    out.projectedPayoutsDoge = pays.map(doge); out.split = n <= 1 ? 'single player: 100% refund' : n === 2 ? '62.5% / 37.5% of 95%' : '50% / 30% / 20% of 95%';
    if (wallet) { const me = lb.find(x => x.player === lc(wallet)); const pp = lc(wallet);
      out.me = { bestScore: me && me.scored ? me.score : null, rank: me ? me.rank : null, entries: me ? me.entries : 0,
        openEntries: Object.values(st.entries).filter(e => e.player === pp && e.potType === p && e.roundId === r && !e.finished).map(e => ({ entryId: e.entryId, difficulty: e.difficulty, started: !!e.startedAt })) }; }
    return out;
  }
  function recentFinalized(limit = 6) {
    return Object.values(st.finalized).sort((a, b) => b.roundEnd - a.roundEnd || a.potType - b.potType).slice(0, limit);
  }
  async function overview(wallet) {
    await syncEntries().catch(e => log('sync failed: ' + (e.shortMessage || e.message)));
    const [t, paused] = await Promise.all([chainNow(), read.paused()]); // paused read once per request, not once per pot
    const pots = await Promise.all([potInfo(0, t, wallet, paused), potInfo(1, t, wallet, paused)]);
    const out = { ok: true, mode: 'tournament', version: 6, contract: address, chainNow: t, pots, recent: recentFinalized(), difficulties: DIFFS, scoreRules: SCORE,
      houseFeeBps: 500, termsVersion: rewards.cfg.termsVersion };
    if (wallet && ethers.isAddress(wallet)) { const c = await read.claimable(ethers.getAddress(wallet)); out.claimableWei = c.toString(); out.claimableDoge = doge(c);
      // unfinalized rounds past the 3-day grace where this wallet can still refund its own entries
      out.refundable = [];
      for (const R of Object.values(st.rounds)) { const me = R.players[lc(wallet)]; if (!me) continue; const end = roundEnd(R.potType, R.roundId);
        if (t < end + 3 * 86400) continue; const g = await read.getRound(R.potType, R.roundId); if (g.finalized) continue;
        if (await read.refundedOf(R.potType, R.roundId, wallet)) continue; out.refundable.push({ potType: R.potType, roundId: R.roundId, paidWei: me.paidWei, paidDoge: doge(me.paidWei) }); } }
    return out;
  }

  function checkPlayer(p) { if (!ethers.isAddress(String(p || ''))) throw err('bad_address'); return ethers.getAddress(p); }
  async function enterVoucher(body, geo) {
    const player = checkPlayer(body.player); const potType = Number(body.potType), difficulty = Number(body.difficulty);
    if (![0, 1].includes(potType)) throw err('bad_pot'); if (![0, 1, 2].includes(difficulty)) throw err('bad_difficulty');
    if (body.ageConfirmed !== true || body.termsVersion !== rewards.cfg.termsVersion) throw err('terms_required');
    if (await read.paused()) throw err('paused');
    const e = rewards.eligibility({ player, geo });
    if (geo && !geo.allowed) throw err('region_blocked');
    if (e.reason === 'daily_entry_limit') throw err('daily_entry_limit');
    await syncEntries();
    // entries already paid today count toward the responsible-play cap (voucher issues are reserved for 10 min)
    const limit = rewards.cfg.arcadeEntriesPerAddressDaily || 0; const dayStart = Math.floor(now() / 86400000) * 86400000;
    const paidToday = Object.values(st.entries).filter(x => x.player === lc(player) && x.enteredAt >= dayStart).length;
    const nonce = BigInt(await read.voucherNonce(player));
    // A voucher already paid on-chain is no longer pending: paying consumed its nonce, so any stored voucher whose nonce is below
    // the wallet's current on-chain voucherNonce was used and must not be counted again on top of paidToday (was double-counted for 10 min).
    const isPending = v => v.exp * 1000 > now() && v.day === dayStart && !(v.nonce != null && BigInt(v.nonce) < nonce);
    const pend = (st.vouchers[lc(player)] || []).filter(isPending).length;
    if (limit && paidToday + pend >= limit) throw err('daily_entry_limit');
    const t = await chainNow(); const roundId = curRound(potType, t);
    const deadline = t + 600; const flags = 3; const region = region8((geo && (geo.region || geo.country)) || 'XX');
    const sig = await voucherWallet.signTypedData(domain, TYPES, { player, potType, roundId, difficulty, flags, region, nonce, deadline });
    st.vouchers[lc(player)] = (st.vouchers[lc(player)] || []).filter(v => v.exp * 1000 > now() && !(v.nonce != null && BigInt(v.nonce) < nonce)); // drop expired + already-paid vouchers
    st.vouchers[lc(player)].push({ exp: deadline, day: dayStart, nonce: nonce.toString() }); st.vouchers[lc(player)] = st.vouchers[lc(player)].slice(-50); persist();
    return { player, potType, roundId, difficulty, nonce: nonce.toString(), deadline, flags, region, sig, feeWei: ethers.parseEther(POTS[potType].entryDoge).toString(), contract: address, chainId: Number(net.chainId), entriesToday: paidToday, entryLimit: limit };
  }

  const lookupEntry = ({ entryId, txHash }) => {
    let e = entryId != null ? st.entries[String(entryId)] : null;
    if (!e && txHash) e = Object.values(st.entries).find(x => lc(x.txHash) === lc(txHash));
    return e;
  };
  // Sync until the index has scanned at least through targetBlock. syncEntries() may hand back a scan that STARTED before the
  // entry's block existed (shared in-flight sync); when that finishes short of targetBlock, run another scan instead of giving up.
  async function syncThrough(targetBlock) {
    for (let i = 0; i < 6; i++) {
      await syncEntries();
      if (st.lastBlock != null && st.lastBlock >= targetBlock) return;
      // The scan we joined may have read a block number cached up to 250 ms earlier (ethers cacheTimeout); pause so the next scan sees the entry's block.
      await new Promise(r => setTimeout(r, 300));
    }
  }
  async function findEntry({ entryId, txHash, player }) {
    await syncEntries();
    let e = lookupEntry({ entryId, txHash });
    if (!e && txHash && /^0x[0-9a-fA-F]{64}$/.test(txHash)) { // fresh tx: verify receipt directly, then catch the index up to its block
      const rc = await provider.getTransactionReceipt(txHash); if (!rc || rc.status !== 1) throw err('entry_not_confirmed');
      if (rc.to && lc(rc.to) !== lc(address)) throw err('entry_not_confirmed');
      await syncThrough(Number(rc.blockNumber)); e = lookupEntry({ entryId, txHash });
    }
    if (!e) throw err('entry_not_found');
    if (e.player !== lc(player)) throw err('entry_wrong_player');
    // Entries are only indexed from this contract's own Entered logs, so an indexed entry is already a confirmed contract entry:
    // no second getTransactionReceipt round-trip needed.
    return e;
  }

  async function start(body, geo) {
    const player = checkPlayer(body.player);
    if (body.ageConfirmed !== true || body.termsVersion !== rewards.cfg.termsVersion) throw err('terms_required');
    if (geo && !geo.allowed) throw err('region_blocked');
    const e = await findEntry({ entryId: body.entryId, txHash: body.txHash, player });
    if (e.finished) throw err('entry_finished');
    if (!e.startedAt) { e.startedAt = now(); persist(); }
    const s = rewards.newSession({ entryId: e.entryId, player, tournament: 6 });
    return { ...s, entryId: e.entryId, potType: e.potType, roundId: e.roundId, difficulty: e.difficulty, difficultyName: DIFFS[e.difficulty].name, multX100: DIFFS[e.difficulty].multX100, roundEnd: roundEnd(e.potType, e.roundId) };
  }

  async function finish(body) {
    const p = rewards.verifyToken(body.token); if (!p.entryId || p.tournament !== 6) throw err('not_tournament_token');
    // A restart on ephemeral storage can erase the entry index while a paid run is in progress.
    if (!st.entries[p.entryId]) await syncEntries();
    const e = st.entries[p.entryId]; if (!e) throw err('entry_not_found');
    if (!e.startedAt && p.iat) e.startedAt = p.iat;
    if (e.finished) throw err('entry_finished');
    const boss = body.bossDefeated === true, died = body.died === true, quit = body.quit === true;
    let orbs = body.orbs, hits = body.hits;
    if (died && hits == null) hits = 3;
    if (!Number.isInteger(orbs) || orbs < 0 || orbs > SCORE.maxOrbs) throw err('implausible_orbs');
    if (!Number.isInteger(hits) || hits < 0 || hits > 3) throw err('implausible_hits');
    if (!died && hits > 2) throw err('implausible_hits');
    const timeMs = Number(body.timeMs); if (!Number.isFinite(timeMs) || timeMs < 0) throw err('bad_time');
    const timeSec = Math.ceil(timeMs / 1000);
    if (boss && timeSec < SCORE.bossMinTimeSec) throw err('too_fast');
    if (timeMs > now() - (e.startedAt || p.iat) + 3000) throw err('time_mismatch');
    if (body.address !== undefined && lc(body.address) !== lc(p.player)) throw err('entry_wrong_player');
    const g = await read.getRound(e.potType, e.roundId); if (g.finalized || g.refunding) throw err('round_closed');
    const res = computeScore({ orbs, bossDefeated: boss && !died, timeSec, hits, difficulty: e.difficulty });
    e.finished = { at: now(), orbs, hits, timeSec, bossDefeated: boss && !died, died, quit, score: res.score, base: res.base };
    const R = roundOf(e.potType, e.roundId); const pl = (R.players[e.player] ||= { entries: 1, paidWei: e.amountWei, firstAt: e.enteredAt, best: null });
    const prevBest = pl.best ? pl.best.score : null;
    let newBest = false;
    if (!pl.best || res.score > pl.best.score) { pl.best = { score: res.score, at: e.finished.at, difficulty: e.difficulty, entryId: e.entryId }; newBest = true; }
    persist();
    const lb = leaderboard(e.potType, e.roundId); const me = lb.find(x => x.player === e.player);
    return { entryId: e.entryId, potType: e.potType, roundId: e.roundId, difficulty: e.difficulty, difficultyName: DIFFS[e.difficulty].name, multX100: res.multX100,
      score: res.score, baseScore: res.base, breakdown: res.breakdown, previousBest: prevBest, bestScore: pl.best.score, newBest, rank: me ? me.rank : null, players: lb.length,
      leaderboard: lb.slice(0, 10).map(pub) };
  }

  // ---- background finalizer ----
  let busy = false;
  async function finalizeDue() {
    if (busy) return []; busy = true; const done = [];
    try {
      await syncEntries();
      const t = await chainNow();
      for (const R of Object.values(st.rounds)) {
        const end = roundEnd(R.potType, R.roundId); const key = rk(R.potType, R.roundId);
        if (t < end + finalizeGraceSec || st.finalized[key]) continue; // 5-minute grace: let runs in progress at roundEnd finish + submit
        const g = await read.getRound(R.potType, R.roundId);
        if (g.finalized || g.refunding) { if (g.finalized && !st.finalized[key]) { st.finalized[key] = { potType: R.potType, roundId: R.roundId, roundEnd: end, potDoge: doge(g.pot), external: true, winners: [] }; persist(); } continue; }
        if (t >= end + 3 * 86400) { log('round ' + key + ' past refund grace and unfinalized; leaving refunds to players'); continue; }
        const lb = leaderboard(R.potType, R.roundId); const k = Math.min(3, Number(g.uniquePlayers));
        const winners = lb.slice(0, k);
        if (winners.length !== k) { log('round ' + key + ': leaderboard has ' + winners.length + ' of ' + k + ' players; retrying later'); continue; }
        await d.assertChain(provider);
        const rc = await txQueue.run(async () => { // shared Resolver queue: never collide with bug-bounty payout nonces
          const tx = await write.finalizeRound(R.potType, R.roundId, winners.map(w => ethers.getAddress(w.player)), winners.map(w => BigInt(w.score)));
          return tx.wait(1, 120000);
        });
        const tx = { hash: rc.hash || rc.transactionHash }; if (!rc || rc.status !== 1) throw new Error('finalize reverted ' + tx.hash);
        let fee = 0n, payouts = [];
        for (const l of rc.logs) { try { const x = read.interface.parseLog(l); if (x && x.name === 'RoundFinalized') { fee = x.args.fee; payouts = [...x.args.payouts]; } } catch {} }
        st.finalized[key] = { potType: R.potType, roundId: R.roundId, name: POTS[R.potType].name, roundEnd: end, potWei: g.pot.toString(), potDoge: doge(g.pot), feeDoge: doge(fee), uniquePlayers: Number(g.uniquePlayers), totalEntries: Number(g.totalEntries),
          winners: winners.map((w, i) => ({ rank: i + 1, player: w.player, score: w.score, payoutWei: (payouts[i] ?? 0n).toString(), payoutDoge: doge(payouts[i] ?? 0n) })), txHash: tx.hash, finalizedAt: now() };
        persist(); done.push(st.finalized[key]);
        log('finalized ' + POTS[R.potType].name + ' round ' + R.roundId + ' pot ' + doge(g.pot) + ' winners ' + winners.map(w => w.player + '=' + w.score).join(',') + ' tx ' + tx.hash);
      }
    } catch (e) { log('finalizer error: ' + (e.shortMessage || e.message)); } finally { busy = false; }
    return done;
  }
  return { address, read, overview, enterVoucher, start, finish, finalizeDue, syncEntries, leaderboard, state: () => st, voucherSigner: voucherWallet.address, resolver: resolverSigner.address };
}

function mountTournament(app, T, { rewards, geoCheck }) {
  const fail = (res, e) => { if (e && e.appError && e.code) return res.status(400).json({ ok: false, error: e.code }); console.error(new Date().toISOString() + ' tournament api error:', e && (e.shortMessage || e.message || e)); return res.status(500).json({ ok: false, error: 'rpc_error' }); };
  app.get('/api/tournaments', async (req, res) => { try { const w = req.query.wallet ? String(req.query.wallet) : null; if (w && !ethers.isAddress(w)) return res.status(400).json({ ok: false, error: 'bad_address' }); res.json(await T.overview(w)); } catch (e) { fail(res, e); } });
  app.post('/api/tournament/enter-voucher', async (req, res) => { try { res.json({ ok: true, ...(await T.enterVoucher(req.body || {}, await geoCheck(req))) }); } catch (e) { fail(res, e); } });
  app.post('/api/tournament/start', async (req, res) => { try { res.json({ ok: true, ...(await T.start(req.body || {}, await geoCheck(req))) }); } catch (e) { fail(res, e); } });
  app.post('/api/tournament/finish', async (req, res) => { try { res.json({ ok: true, ...(await T.finish(req.body || {})) }); } catch (e) { fail(res, e); } });
}
module.exports = { createTournament, mountTournament, computeScore, timeBonus, SCORE, POTS, DIFFS };
