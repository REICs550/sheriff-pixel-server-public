// Sheriff Pixel — pay-to-play dApp client. Defaults to DogeOS Chikyu testnet (chain 6281971, test DOGE has no value).
// Network settings come from window.SHERIFF_NETWORK (injected at build time from src/network.js); testnet fallbacks match the live site.
// Flow: Connect Wallet (EIP-1193) -> switch/add DogeOS Chikyu -> Pay entry fee via SheriffArcade.enter() -> play ->
// beat the boss -> backend verifies and posts the result (submitResult) -> PLAYER signs acceptReward(...) -> reward paid.
// v4 rules: player picks an entry tier (testnet 1 / 2 / 5 test DOGE): higher tier = faster, harder game and reward x1 / x2 / x5.
// Reward ONLY for beating the High Noon boss: clamp(base + perOrb*orbs + time bonus - hitPenalty*hits, base, cap) x tier, minus the house fee on winnings.
// The numbers come from SHERIFF_NETWORK.formula (build time) and are re-read from the contract's cfg() over RPC; the on-chain values win. 18+ and Terms & Official Rules (terms.html) must be accepted before the first paid game (remembered locally).
// One unsigned run per wallet: no new game until the last result is signed (acceptReward or acknowledgeForfeit). Dying/quitting forfeits the entry fee to
// the pool: the player signs acknowledgeForfeit(runId) to confirm; unsigned runs forfeit automatically after 30 min.
(function () {
  const q = new URLSearchParams(location.search);
  const ARCADE = (window.ARCADE_ADDRESS || '').toLowerCase();
  let API = (q.get('rewards') || window.REWARDS_API || (location.protocol.startsWith('http') ? location.origin : 'http://localhost:8787')).replace(/\/$/, '');
  // Current reward-server URL (the free tunnel's address changes ~hourly). Sources: REWARDS_API_SOURCES (raw GitHub branch, no Pages
  // rebuild per change) + the same-origin rewards-api.json fallback; the freshest "updated" wins.
  const API_SOURCES = (window.REWARDS_API_SOURCES || (window.REWARDS_API_JSON ? [window.REWARDS_API_JSON] : [])).filter(Boolean);
  const getJson = u => fetch(u + (u.includes('?') ? '&' : '?') + 't=' + Date.now() + Math.random().toString(36).slice(2, 6), { cache: 'no-store' }).then(r => r.ok ? r.json() : null).catch(() => null);
  const refreshApi = () => (API_SOURCES.length && !q.get('rewards')) ? Promise.all(API_SOURCES.map(getJson)).then(list => {
    const best = list.filter(j => j && /^https:\/\//.test(j.api)).sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')))[0];
    if (best) { API = best.api.replace(/\/$/, ''); if (window.SheriffRewards) window.SheriffRewards.api = API; }
  }) : Promise.resolve();
  let apiReady = refreshApi();
  const PCK = 'sheriffPendingClaim'; let pendingClaim = null; // boss beaten but the claim didn't reach the server: retry, never forfeit
  const NET = window.SHERIFF_NETWORK || {};
  const EXPLORER = NET.explorer || 'https://blockscout.testnet.dogeos.com', FAUCET = NET.faucet || 'https://faucet.testnet.dogeos.com';
  const CHAIN = { chainId: NET.chainIdHex || '0x5fdaf3', chainName: NET.chainName || NET.label || 'DogeOS Chikyu Testnet', nativeCurrency: { name: 'Doge', symbol: 'DOGE', decimals: 18 }, rpcUrls: [NET.rpcUrl || 'https://rpc.testnet.dogeos.com/'], blockExplorerUrls: [EXPLORER] };
  const SEL = { enter: '0x4aa16737', tierInfo: '0x35766f4b', houseFeeBps: '0xee59d240', entryFee: '0x072ea61c', paused: '0x5c975abb', available: '0x48a0d754', maxReward: '0x66a78e6c', forfeit: '0x6f44d369', accept: '0x6ab5f778', pendingOf: '0xf44136a1', runs: '0xae66f57c' };
  // v5 (split roles, server-signed entry vouchers, daily payout ceiling, settle/refund paths). v4 pages keep the old calls.
  const V5 = Number((window.SHERIFF_NETWORK || {}).arcadeVersion) === 5;
  Object.assign(SEL, { enter5: '0xc21c293b', getRun: '0x236d50b2', refundUnresolved: '0x938ce949', withdrawOwed: '0x39a72c5c', owed: '0xdf18e047' });
  const RUN_STARTED = V5 ? '0x7a0fb297ac291aa67ccffd443d7a0abdd665f75c045698ca954f268b8afbffac' // RunStarted(uint256,address,uint256,uint8,uint16,bytes8)
    : '0x9575c376a7d36778cbc1f385524f5033a2517676c0b71176344746d1d8dd2e49'; // v4 RunStarted(uint256,address,uint256,uint8)
  // --- v4 tiers, 1% house fee, terms/age gate, responsible-play limits ---
  const NET0 = window.SHERIFF_NETWORK || {};
  const TIERS = (NET0.tiers && NET0.tiers.length ? NET0.tiers : [{ index: 0, name: 'Deputy', feeDoge: '1', mult: 1, maxGrossDoge: 2, maxNetDoge: 1.98, offered: true, difficulty: {} }]).filter(t => t.offered !== false);
  const FEE_BPS = NET0.houseFeeBps == null ? 100 : NET0.houseFeeBps, FEE_PCT = (FEE_BPS / 100).toString().replace(/\.0+$/, '') + '%';
  // --- reward formula: build-time profile, then verified against the contract (cfg()) so the rules shown always match the chain ---
  const COIN = NET0.isTestnet === false ? 'DOGE' : 'test DOGE';
  const fromProfile = f => f && f.baseDoge != null ? { base: +f.baseDoge, perOrb: +f.perOrbDoge, timeBonus: +f.maxTimeBonusDoge, hitPenalty: +f.hitPenaltyDoge, cap: +f.capDoge,
    parTime: +f.parTime, zeroTime: +f.zeroTime, minTime: +f.minTime, runTtl: +f.runTtl, maxOrbs: +f.maxOrbs, maxHits: +f.maxHits, feeBps: FEE_BPS, source: 'config' } : null;
  let FORM = fromProfile(NET0.formula);
  const n4 = v => +(+v).toFixed(4), mmssT = t => Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'), ttlMin = () => FORM ? Math.round(FORM.runTtl / 60) : 30;
  const feePct = () => ((FORM ? FORM.feeBps : FEE_BPS) / 100).toString().replace(/\.0+$/, '') + '%';
  const netOf = g => g * (1 - (FORM ? FORM.feeBps : FEE_BPS) / 10000);
  const tierRange = t => FORM ? { minGross: n4(FORM.base * t.mult), maxGross: n4(FORM.cap * t.mult), minNet: n4(netOf(FORM.base * t.mult)), maxNet: n4(netOf(FORM.cap * t.mult)) } : { minGross: '?', maxGross: '?', minNet: '?', maxNet: t.maxNetDoge };
  function rulesHtml() {
    if (!FORM) return '<b>Reward formula:</b> loading from the contract…';
    const F = FORM, ranges = TIERS.map(t => { const r = tierRange(t); return `${esc(t.name)} (entry ${esc(t.feeDoge)}): ${r.minNet}–${r.maxNet}`; }).join(' · ');
    return `<b>Beat the High Noon boss</b> to earn (×tier):<br>${n4(F.base)} base + ${n4(F.perOrb)} per orb (${F.maxOrbs}) + time bonus (${n4(F.timeBonus)} at ≤${mmssT(F.parTime)}, fading to 0 at ${mmssT(F.zeroTime)}) − ${n4(F.hitPenalty)} per hit taken · min ${n4(F.base)}, max ${n4(F.cap)}.<br>`
      + `<b>${feePct()} fee on winnings</b> (taken only from a win; nothing extra on a loss). <b>What a win pays after the fee:</b> ${ranges} ${COIN}.<br>`
      + `<b>A low-scoring win can pay back less than your entry</b> (e.g. few orbs, slow time, hits taken).<br>`
      + `<b>Boss duel timing is fixed</b>: the DRAW signal follows the same published sequence for every player and every run — no random luck decides a duel.`
      + (V5 && NET0.formula && NET0.formula.settleDelay ? `<br><b>Your win is protected:</b> if you don't sign it, anyone can pay it to your wallet after ${Math.round(NET0.formula.settleDelay / 3600)} h; if the operator never resolves your run, you can take your entry back after ${Math.round(NET0.formula.refundGrace / 86400)} days. Prize payouts are capped at ${esc(NET0.formula.dailyCapDoge)} ${COIN} per day on-chain.` : '')
      + `<br><small id="dwformsrc">${F.source === 'chain' ? '✔ numbers read from the contract' : 'numbers from the game config (checking the contract…)'}</small>`;
  }
  async function verifyFormulaOnChain() { // public RPC read of cfg(); no wallet needed
    if (!NET0.rpcUrl || !ARCADE) return;
    try {
      const j = await fetch(NET0.rpcUrl, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: ARCADE, data: '0x0457dad2' }, 'latest'] }) }).then(r => r.json());
      const h = j && j.result; if (!h || h.length < 2 + 64 * 12) return;
      const w = i => BigInt('0x' + h.slice(2 + i * 64, 2 + (i + 1) * 64)), d = i => Number(w(i) / 10n ** 12n) / 1e6;
      const c = { base: d(0), perOrb: d(1), timeBonus: d(2), hitPenalty: d(3), cap: d(4), parTime: Number(w(5)), zeroTime: Number(w(6)), minTime: Number(w(7)), runTtl: Number(w(8)), maxOrbs: Number(w(9)), maxHits: Number(w(10)), feeBps: Number(w(11)), source: 'chain' };
      const was = FORM; FORM = c;
      if (was && ['base', 'perOrb', 'timeBonus', 'hitPenalty', 'cap', 'parTime', 'zeroTime', 'feeBps'].some(k => Math.abs(was[k] - c[k]) > 1e-9)) console.warn('Sheriff Pixel: game config differs from the contract; showing the on-chain numbers', was, c);
      const el = document.getElementById('dwrules'); if (el) el.innerHTML = rulesHtml();
      if (typeof render === 'function') render();
    } catch {}
  }
  const TERMS_V = NET0.termsVersion || '2026-11-26', TERMS_KEY = 'sheriffTermsAccepted', TIER_KEY = 'sheriffTier', SELF_KEY = 'sheriffSelfLimit', SELF_COUNT = 'sheriffSelfCount';
  const DIFF_LABEL = ['Normal', 'Hard: faster bandits, quicker draw', 'Very hard: fastest bandits, quickest draw'];
  const ls = { get: k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
  const termsOk = () => { const t = ls.get(TERMS_KEY); return !!(t && t.v === TERMS_V && t.age18 === true); };
  const gateChk = { dwage: false, dwterms: false, dwregion: false }; // survives re-renders while the gate is open
  let tierIdx = Math.min(Math.max(0, +(ls.get(TIER_KEY) || 0)), TIERS.length - 1), elig = null, gate = false;
  const tierByIndex = i => TIERS.find(t => t.index === i) || TIERS[0];
  const weiOf = d => { const [a, b = ''] = String(d).split('.'); return BigInt(a) * 10n ** 18n + BigInt((b + '0'.repeat(18)).slice(0, 18) || '0'); };
  const today = () => new Date().toISOString().slice(0, 10);
  const selfCount = () => { const c = ls.get(SELF_COUNT); return c && c.d === today() ? c.n : 0; };
  let eth = null, account = null, run = null, session = null, fee = null, busy = false, failed = null, reward = null;
  const fmt = wei => { const s = BigInt(wei).toString().padStart(19, '0'); const i = s.slice(0, -18), f = s.slice(-18, -14).replace(/0+$/, ''); return i + (f ? '.' + f : ''); };
  const short = a => a.slice(0, 6) + '…' + a.slice(-4);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const css = document.createElement('style');
  css.textContent = `#dwinapp{position:fixed;left:0;right:0;bottom:0;z-index:40;background:#ffd23f;color:#1b1424;font:bold 14px "Courier New",monospace;text-align:center;padding:10px 8px}#dwinapp a{color:#7d1f30}#dwinapp button{font:bold 13px "Courier New",monospace;margin-left:6px}
#tnet{position:fixed;top:0;left:0;right:0;z-index:30;background:#7d1f30;color:#ffe29a;font:bold 12px "Courier New",monospace;text-align:center;padding:3px 4px}
#tnet a{color:#fff}
#dw{position:fixed;inset:0;z-index:25;display:flex;align-items:center;justify-content:center;background:rgba(27,20,36,.78)}
#dw.off{display:none}#dw.mini{inset:auto;right:8px;top:26px;background:none;display:block}
#dwc{background:rgba(27,20,36,.96);border:3px solid #ffd23f;border-radius:12px;padding:14px 18px;font:14px "Courier New",monospace;color:#fff;max-width:min(440px,92vw);text-align:center}
#dw.mini #dwc{padding:6px 10px;font-size:12px}#dw.mini .big{display:none}
#dwc h2{margin:0 0 6px;color:#ffe29a;font-size:20px}#dwc button{font:bold 15px "Courier New",monospace;background:#ff7fae;color:#1b1424;border:2px solid #fff;border-radius:8px;padding:8px 14px;margin:6px 3px;cursor:pointer}
#dwc button:disabled{opacity:.5;cursor:default}#dwc a{color:#ffe29a}#dwc small{color:#a8d4ff}#dwmsg{margin-top:6px;min-height:1.2em}#dwmsg.err{color:#ff9e9e}
#dwc button.lnk{background:none;border:0;color:#ffe29a;text-decoration:underline;padding:0;margin:0;font:12px "Courier New",monospace}#dwfoot{margin-top:6px;border-top:1px solid #4a4256;padding-top:4px}#dw.mini #dwfoot{display:none}
#dwc .tier{display:inline-block;min-width:118px;background:#2a1a22;color:#fff;border:2px solid #5a5068;font-size:12px;padding:6px 6px}#dwc .tier.sel{border-color:#ffd23f;background:#3a2a4a}#dwc .tier b{color:#ffe29a}
#dwc table.rw{margin:4px auto;border-collapse:collapse;font-size:12px}#dwc table.rw td{padding:1px 6px;text-align:left}#dwc table.rw td+td{text-align:right}#dwc label{display:block;text-align:left;margin:4px 0}
#touch #bp{top:34px;left:max(10px,env(safe-area-inset-left));right:auto}`; // keep the touch pause button clear of the testnet banner + mini wallet panel
  document.head.appendChild(css);
  // --- wallet selection: DogeOS "Sign in with X" (embedded wallet SDK) + EIP-6963 picker + legacy window.ethereum fallback ---
  const DOGEOS_CLIENT_ID = window.DOGEOS_CLIENT_ID || '', DOGEOS_SDK = window.DOGEOS_SDK_URL || 'dogeos-connect.js';
  const CONNECT_BTNS = `<button id="dwx">𝕏 Sign in with X (DogeOS wallet)</button> <button id="dwg">G Sign in with Google (DogeOS wallet)</button><br><button id="dwconnect">Connect Wallet</button>`;
  const announced = [];
  let inMyDoge = false;
  const isMyDogeInfo = info => !!(info && info.rdns === 'com.mydoge.wallet');
  const myDogeEntry = () => announced.find(x => isMyDogeInfo(x.info));
  const connectBtns = () => inMyDoge ? '<button id="dwconnect">Connect MyDoge wallet</button>' : CONNECT_BTNS;
  window.addEventListener('eip6963:announceProvider', e => { const d = e.detail; if (d && d.provider && d.info && !announced.some(x => x.info.uuid === d.info.uuid)) announced.push(d); });
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  const discover = () => new Promise(r => { window.dispatchEvent(new Event('eip6963:requestProvider')); setTimeout(() => r(announced.slice()), 400); });
  let sdkLoad = null;
  function loadSdk() {
    if (window.DogeOSConnect) return Promise.resolve(window.DogeOSConnect);
    return sdkLoad || (sdkLoad = new Promise((res, rej) => {
      const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = DOGEOS_SDK.replace(/\.js$/, '.css'); document.head.appendChild(l);
      const sc = document.createElement('script'); sc.src = DOGEOS_SDK; sc.onerror = () => { sdkLoad = null; rej(new Error('Could not load DogeOS wallet SDK')); };
      sc.onload = () => { const t0 = Date.now(); (function w() { window.DogeOSConnect ? setTimeout(() => res(window.DogeOSConnect), 300) : Date.now() - t0 > 8000 ? rej(new Error('DogeOS SDK init timeout')) : setTimeout(w, 100); })(); };
      document.head.appendChild(sc);
    }));
  }
  // In-app browsers (X, Instagram, Facebook, TikTok…) block the sign-in popup, so X login can't finish there.
  const IN_APP = /Twitter|TwitterAndroid|FBAN|FBAV|FB_IAB|FBIOS|Instagram|LinkedInApp|\bLine\/|TikTok|BytedanceWebview|musical_ly|Snapchat|Pinterest|MicroMessenger|Threads|GSA\//i.test(navigator.userAgent);
  const X_TIMEOUT_MS = window.DOGEOS_SIGNIN_TIMEOUT_MS || 60000; let xAttempt = 0;
  const X_FALLBACK = `<br><button id="dwx">🔄 Retry Sign in with X</button><button id="dwg">G Retry with Google</button><button id="dwemail">✉ Sign in with email</button>`;
  function inAppBanner() {
    if (!IN_APP || $('dwinapp')) return; const u = location.href.replace(/^https?:\/\//, '');
    const b = document.createElement('div'); b.id = 'dwinapp';
    b.innerHTML = `⚠ You're in an in-app browser — sign-in popups don't work here. <b>Open this page in Safari or Chrome</b> (tap ⋯ / share → "Open in browser").`
      + (/Android/i.test(navigator.userAgent) ? ` <a href="intent://${esc(u)}#Intent;scheme=https;package=com.android.chrome;end">Open in Chrome</a>` : '')
      + ` <button id="dwcopy">Copy link</button>`;
    document.body.appendChild(b);
    $('dwcopy').onclick = () => { (navigator.clipboard ? navigator.clipboard.writeText(location.href) : Promise.reject()).then(() => { $('dwcopy').textContent = 'Copied!'; }, () => prompt('Copy this link', location.href)); };
  }
  async function connectX(email, provider) {
    if (!DOGEOS_CLIENT_ID) { say('DogeOS X sign-in is not enabled on this page yet (needs a DogeOS developer client ID). Meanwhile: open this page inside the MyDoge app (Social Wallet = your X login), or use Connect Wallet.', true); return; }
    const my = ++xAttempt; let timer = null;
    const timeout = new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('timeout'), { xTimeout: true })), X_TIMEOUT_MS); });
    try {
      if (IN_APP) say('⚠ In-app browsers usually block the sign-in window — if nothing happens, open this page in Safari/Chrome.', true);
      else say(email ? 'Opening DogeOS sign-in — choose <b>Email</b> in the sign-in window…' : provider === 'google' ? 'Opening DogeOS Google sign-in…' : 'Opening DogeOS sign-in…');
      const sdk = await Promise.race([loadSdk(), timeout]);
      const r = await Promise.race([sdk.open(provider), timeout]); if (my !== xAttempt) return;
      clearTimeout(timer); await useProvider(r.provider, 'DogeOS wallet');
    } catch (e) {
      if (my !== xAttempt) return;
      if (e && e.xTimeout) { try { window.DogeOSConnect && window.DogeOSConnect.cancel(e); } catch {} console.warn('DogeOS sign-in timed out', window.DogeOSConnect && window.DogeOSConnect.state && window.DogeOSConnect.state());
        say(`Sign-in is taking too long (no answer from the sign-in window after ${Math.round(X_TIMEOUT_MS / 1000)} s). If the X window is still open, finish there and retry; make sure pop-ups are allowed${IN_APP ? ' and open this page in Safari/Chrome' : ''}.` + X_FALLBACK, true); }
      else say((e.code === 4001 ? 'Sign-in cancelled.' : errText(e)) + (/popup|window/i.test(e.message || '') ? ' (allow pop-ups for this site' + (IN_APP ? ', or open it in Safari/Chrome' : '') + ')' : '') + X_FALLBACK, true);
    } finally { clearTimeout(timer); }
  }
  async function pickWallet() {
    const list = await discover();
    if (list.length <= 1) return connect(list[0] ? list[0].provider : window.ethereum || null, list[0] && list[0].info.name);
    const btns = $('dwbtns'); if (!btns) return;
    btns.innerHTML = '<small>Choose a wallet:</small><br>' + list.map((d, i) => `<button id="dwpick${i}" data-i="${i}">${d.info.icon && /^data:image\//.test(d.info.icon) ? `<img src="${esc(d.info.icon)}" width="16" height="16" style="vertical-align:middle"> ` : ''}${esc(d.info.name)}</button>`).join('')
      + (window.ethereum ? '<br><button id="dwother">Other wallet</button>' : '') + ' <button id="dwback">Back</button>';
    btns.__list = list;
  }
  const ui = document.createElement('div'); ui.id = 'dw';
  ui.innerHTML = `<div id="dwc"><h2 class="big">🤠 Sheriff Pixel — Pay to Play</h2>
<div class="big"><small>${NET0.isTestnet === false ? 'DogeOS <b>MAINNET</b>' : 'DogeOS Chikyu <b>TESTNET</b> · test DOGE only, no real value'} · 18+ · <a href="terms.html" target="_blank" rel="noopener">Terms &amp; Official Rules</a><br>Pick an entry tier: <b>${TIERS.map(t => esc(t.name) + ' ' + esc(t.feeDoge) + ' (x' + t.mult + ')').join(' · ')}</b> ${COIN}. Higher tier = faster, harder game and a bigger reward.<br><span id="dwrules">${rulesHtml()}</span><br>You sign <b>acceptReward</b> in your wallet to collect it.<br><b>Die or quit = entry fee forfeited to the pool (no refund)</b> — you sign that too.<br>Each paid game also costs two small network fees (entry, then accept or forfeit).<br>🔒 <b>Wallet check:</b> before you pay, accept a reward or sign a forfeit, your wallet will ask you to sign a free message (no transaction) and may ask for your password or Face ID — that proves the wallet is really yours.<br><b>No new game until your last result is signed.</b></small></div>
<div id="dwacct"></div><div id="dwbtns">${CONNECT_BTNS}</div><div id="dwmsg"></div>
<div class="big"><small>⚠ <b>Risk:</b> skill game, not a lottery: no random prize draws, and the boss duel uses the same fixed timing for everyone, so your result comes from how you play (your device and connection can also affect it). If you don't beat the boss you lose your whole entry fee, and a low-scoring win can pay back less than you paid. Only play with what you can afford to lose.<br>No test DOGE? <a href="${FAUCET}" target="_blank" rel="noopener">Get some from the faucet</a> · <a id="dwcontract" target="_blank" rel="noopener" href="${EXPLORER}/address/${ARCADE}">contract</a></small></div>
<div id="dwfoot"><small><a href="terms.html" target="_blank" rel="noopener">Terms &amp; Official Rules</a> · <a href="terms.html#privacy" target="_blank" rel="noopener">Privacy</a> · <a href="terms.html#responsible" target="_blank" rel="noopener">Responsible play</a> · <button id="dwlimit" class="lnk">Set my daily limit</button></small></div></div>`;
  const banner = document.createElement('div'); banner.id = 'tnet';
  banner.innerHTML = (NET.isTestnet === false)
      ? `⚠ MAINNET — ${CHAIN.chainName} (chain ${NET.chainId || CHAIN.chainId})`
      : `⚠ TESTNET — DogeOS Chikyu (chain 6281971) · test DOGE has no value · <a href="${FAUCET}" target="_blank" rel="noopener">faucet</a>`;
  document.addEventListener('DOMContentLoaded', () => { document.body.appendChild(banner); document.body.appendChild(ui); inAppBanner(); render(); verifyFormulaOnChain(); });
  ['keydown', 'keyup', 'pointerdown', 'touchstart'].forEach(ev => ui.addEventListener(ev, e => e.stopPropagation()));
  const $ = id => document.getElementById(id);
  const say = (html, err) => { const m = $('dwmsg'); if (m) { m.innerHTML = html; m.className = err ? 'err' : ''; } };
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const rpc = (method, params = []) => eth.request({ method, params });
  const call = data => rpc('eth_call', [{ to: ARCADE, data }, 'latest']);
  function isUserCancel(e) {
    if (!e) return false;
    const c = e.code;
    // 4001 = user rejected. -1 = MyDoge network-switch cancel/unsupported, or a pending request cancelled by an account switch (message often "Unknown").
    if (c === 4001 || c === '4001' || c === -1 || c === '-1') return true;
    return /reject|denied|cancel/i.test(e.message || '');
  }
  async function refreshAccount() { // MyDoge does not yet fire accountsChanged; re-read after a cancelled/failed request
    if (!eth) return;
    try { const a = await rpc('eth_accounts'); const next = (a && a[0]) || null; if (String(next || '').toLowerCase() !== String(account || '').toLowerCase()) { account = next; if (!account) run = null; } } catch {}
  }
  function errText(e) {
    if (isUserCancel(e)) return 'Transaction rejected in wallet — no DOGE was spent.';
    const m = (e && (e.data?.message || e.message)) || String(e);
    const pe = window.SheriffTierUi && window.SheriffTierUi.payError(m, FAUCET); if (pe) return pe.text;
    if (/^elig:/.test(m)) return esc((REASON[m.slice(5)] || m.slice(5))) + ' (no DOGE spent)';
    if (/self limit/.test(m)) return 'You reached the daily limit you set for yourself (no DOGE spent).';
    if (/wrong fee|bad tier|tier disabled/.test(m)) return 'That tier isn\'t available right now — pick another (no DOGE spent).';
    if (/pending run/.test(m)) return 'You have an unsigned result from your last run — sign it first (accept the reward or the forfeit). No DOGE spent.';
    if (/paused/.test(m)) return 'Arcade is paused by the owner.';
    return esc(m.slice(0, 160));
  }
  async function ensureChain() {
    const id = await rpc('eth_chainId'); if (String(id).toLowerCase() === CHAIN.chainId) return true;
    try { await rpc('wallet_switchEthereumChain', [{ chainId: CHAIN.chainId }]); }
    catch (e) { if (e.code === 4902 || /unrecognized|not added|unknown chain/i.test(e.message || '')) await rpc('wallet_addEthereumChain', [CHAIN]); else throw e; }
    return String(await rpc('eth_chainId')).toLowerCase() === CHAIN.chainId;
  }
  async function balance() { return account ? BigInt(await rpc('eth_getBalance', [account, 'latest'])) : 0n; }
  const word = (h, i) => h.slice(2 + i * 64, 2 + (i + 1) * 64);
  const runCall = id => call((V5 ? SEL.getRun : SEL.runs) + BigInt(id).toString(16).padStart(64, '0'));
  async function chainPending() { // pendingOf(account) -> {runId, status, rewardWei, orbs, timeSec, hits, expired}
    const h = await call(SEL.pendingOf + account.slice(2).toLowerCase().padStart(64, '0'));
    if (V5) { // v5 pendingOf: (runId, status, reward, tier, stale, settleable, refundable); details from getRun(runId)
      const W = i => BigInt('0x' + word(h, i)); const runId = W(0).toString(); const pd = { runId, status: Number(W(1)), rewardWei: W(2), tier: Number(W(3)), expired: W(4) !== 0n, settleable: W(5) !== 0n, refundable: W(6) !== 0n, orbs: 0, timeSec: 0, hits: 0, houseFeeWei: 0n };
      if (pd.status === 2) { const r = await runCall(runId); const R = i => BigInt('0x' + word(r, i)); Object.assign(pd, { orbs: Number(R(3)), hits: Number(R(4)), timeSec: Number(R(8)), houseFeeWei: R(12) }); }
      try { pd.owedWei = BigInt(await call(SEL.owed + account.slice(2).toLowerCase().padStart(64, '0'))); } catch { pd.owedWei = 0n; }
      owedWei = pd.owedWei; return pd; }
    return { runId: BigInt('0x' + word(h, 0)).toString(), status: Number(BigInt('0x' + word(h, 1))), rewardWei: BigInt('0x' + word(h, 2)),
      orbs: Number(BigInt('0x' + word(h, 3))), timeSec: Number(BigInt('0x' + word(h, 4))), hits: Number(BigInt('0x' + word(h, 5))), expired: BigInt('0x' + word(h, 6)) !== 0n, tier: Number(BigInt('0x' + (word(h, 7) || '0'))), houseFeeWei: BigInt('0x' + (word(h, 8) || '0')) };
  }
  let owedWei = 0n;
  async function syncPending() { // enforce the one-unsigned-run rule on the page from on-chain state
    if (!account || run) return; let pd; try { pd = await chainPending(); } catch { return; }
    if (pd.status === 2 && !(reward && reward.runId === pd.runId)) { reward = { runId: pd.runId, orbs: pd.orbs, timeSec: pd.timeSec, hits: pd.hits, rewardWei: pd.rewardWei, houseFeeWei: pd.houseFeeWei, tier: pd.tier, breakdown: null }; const rr = reward;
      fetch(`${API}/quote?orbs=${pd.orbs}&timeSec=${pd.timeSec}&hits=${pd.hits}&tier=${pd.tier}`, { headers: { 'X-Pinggy-No-Screen': '1' } }).then(x => x.json()).then(b => { if (b.ok && reward === rr) { rr.breakdown = b; render(); } }).catch(() => {}); }
    else if (pd.status === 1 && !pd.expired && !failed && !pendingClaim && (() => { try { const j = JSON.parse(localStorage.getItem(PCK) || 'null'); if (j && j.runId === pd.runId && String(j.account).toLowerCase() === account.toLowerCase()) { pendingClaim = { run: { runId: j.runId, started: true }, stats: j.stats, session: j.session }; return true; } } catch {} return false; })()) {}
    else if (V5 && pd.status === 1 && pd.refundable) { failed = { runId: pd.runId, reason: 'unresolved', tier: pd.tier, refundable: true }; runFee(pd.runId).then(f => { if (failed && failed.runId === pd.runId) { failed.feeWei = f; render(); } }).catch(() => {}); }
    else if (pd.status === 1 && !pd.expired && !failed && !pendingClaim) { failed = { runId: pd.runId, reason: 'unfinished', tier: pd.tier }; runFee(pd.runId).then(f => { if (failed && failed.runId === pd.runId) { failed.feeWei = f; render(); } }).catch(() => {}); }
    else if (pd.status === 0) { if (reward) reward = null; if (failed) failed = null; if (pendingClaim) { pendingClaim = null; try { localStorage.removeItem(PCK); } catch {} } }
  }
  const mmss = t => Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  function rewardCard() {
    const r = reward, b = r.breakdown, total = fmt(r.rewardWei), t = tierByIndex(r.tier || 0), m = (b && b.mult) || t.mult || 1;
    const feeW = r.houseFeeWei != null ? BigInt(r.houseFeeWei) : (b && b.houseFeeWei ? BigInt(b.houseFeeWei) : null), gross = feeW != null ? fmt(BigInt(r.rewardWei) + feeW) : (b ? b.gross : '?');
    const rows = b ? `<table class="rw"><tr><td>Tier</td><td>${esc(t.name)} ×${m}</td></tr>
<tr><td>Base (beat the boss)</td><td>+${b.base}</td></tr><tr><td>Orbs ${r.orbs}${FORM ? ' × ' + n4(FORM.perOrb * m) : ''}</td><td>+${b.orbBonus}</td></tr>
<tr><td>Time ${mmss(r.timeSec)}${FORM ? ' (par ' + mmssT(FORM.parTime) + ')' : ''}</td><td>+${b.timeBonus}</td></tr><tr><td>Damage ${r.hits} hit${r.hits === 1 ? '' : 's'}${FORM ? ' × ' + n4(FORM.hitPenalty * m) : ''}</td><td>−${b.damagePenalty}</td></tr>
<tr><td>Winnings${FORM ? ' (min ' + n4(FORM.base * m) + ', max ' + n4(FORM.cap * m) + ')' : ''}</td><td>${gross}</td></tr>
<tr><td>House fee (${FEE_PCT} of winnings)</td><td>−${feeW != null ? fmt(feeW) : b.houseFee}</td></tr>
<tr><td><b>You receive</b></td><td><b>${total}</b></td></tr></table>` : `<div>${esc(t.name)} ×${m} · orbs ${r.orbs} · time ${mmss(r.timeSec)} · ${r.hits} hit(s) → winnings ${gross} − ${FEE_PCT} fee${feeW != null ? ' (' + fmt(feeW) + ')' : ''} = <b>${total}</b> test DOGE</div>`;
    return `<div id="dwreward" style="margin:6px 0"><b style="color:#ffe29a">🏆 Boss defeated! Run #${esc(r.runId)}</b>${rows}
<small>Sign <b>acceptReward(run ${esc(r.runId)}, ${r.orbs} orbs, ${r.timeSec}s, ${r.hits} hits, ${total} DOGE)</b> to accept these terms and receive the payout (after the ${FEE_PCT} fee). You can't start a new game until you sign.</small></div>
<button id="dwaccept" ${busy ? 'disabled' : ''}>Sign &amp; accept ${total} test DOGE</button>`;
  }
  async function runFee(runId) { const h = await runCall(runId); return BigInt('0x' + word(h, V5 ? 6 : 7)); }
  async function loadElig() { // server pre-check before paying: region, entry limit, tiers under caps + pool cover
    if (eligInflight) return eligInflight;
    eligInflight = (async () => {
      try {
        await apiReady;
        const x = await fetch(`${API}/eligibility?player=${account || ''}`, { headers: { 'X-Pinggy-No-Screen': '1' } });
        const j = await x.json();
        if (j && j.ok) { elig = j; elig.at = Date.now(); elig.offline = false; elig.loading = false; return elig; }
        elig = { ok: false, offline: true, at: Date.now(), error: (j && (j.error || j.reason)) || 'bad_response' };
      } catch { elig = { ok: false, offline: true, at: Date.now() }; }
      return elig;
    })();
    try { return await eligInflight; } finally { eligInflight = null; }
  }
  let eligTimer = null, eligInflight = null;
  function armEligTimer() { // re-check every 60s so a paused/offline picker comes back on its own when the pool or tunnel recovers
    if (eligTimer) return;
    eligTimer = setInterval(() => { if (!account || run || reward || failed || gate || busy) return; refreshElig(); }, 60000);
  }
  async function refreshElig(quiet) {
    if (!quiet) say('Checking the prize pool…');
    apiReady = refreshApi(); if (elig) elig.at = 0;
    await loadElig();
    if (!run && !reward && !failed && !gate) render();
    if (!quiet && elig && !elig.offline && !elig.loading) say(elig.eligible === false && !((elig.tiers || []).some(t => t.allowed)) ? '' : 'Prize pool updated.');
  }
  const REASON = { terms_required: 'Please accept the current Terms first (reload the page).', daily_budget: 'Today\'s prize budget is used up — paid games resume tomorrow (UTC).', pool_low: 'The prize pool is too low for this tier right now.', paused: 'Paid games are paused by the operator.', tier_disabled: 'That tier isn\'t available right now.', unreachable: 'Reward server unreachable — can\'t check eligibility right now. Try again in a minute.', region_blocked: 'Paid play isn\'t available in your region.', daily_entry_limit: 'Daily entry limit reached for this wallet — come back tomorrow.', address_daily_cap: 'Daily run limit reached for this wallet.',
    global_budget_exhausted: 'Today\'s prize budget is used up — come back tomorrow.', no_tier_available: 'No tier is available right now (prize pool or daily budget).', paused: 'Arcade is paused by the owner.',
    tier_over_payout_cap: 'over the per-payout cap', daily_budget: 'today\'s prize budget is low', pool_low: 'prize pool too low right now', tier_disabled: 'disabled', tier_not_offered: 'not offered', not_on_chain: 'not available', tier_fee_mismatch: 'config mismatch' };
  function gateCard() {
    return `<div style="text-align:left;margin:6px 0"><b style="color:#ffe29a">Before your first paid game</b>
<label><input type="checkbox" id="dwage"${gateChk.dwage ? ' checked' : ''}> I am <b>18 or older</b> (or the age of majority where I live, if higher).</label>
<label><input type="checkbox" id="dwterms"${gateChk.dwterms ? ' checked' : ''}> I have read and accept the <a href="terms.html" target="_blank" rel="noopener">Terms of Use &amp; Official Rules</a> (skill game, entry tiers, ${FEE_PCT} fee on winnings, no refunds on failed runs) and the <a href="terms.html#privacy" target="_blank" rel="noopener">privacy note</a>.</label>
<label><input type="checkbox" id="dwregion"${gateChk.dwregion ? ' checked' : ''}> Paid play is legal where I am, and I'm not in a blocked region.</label>
<small>Saved on this device (version ${esc(TERMS_V)}). Testnet: test DOGE has no value.</small></div><button id="dwgateok">Continue</button> <button id="dwgateno">Cancel</button>`;
  }
  const FREE_HREF = 'https://reics550.github.io/sheriff-pixel/';
  function statusCard(st) {
    return `<div id="dwpaused" style="margin:8px 0;padding:8px 6px"><b style="color:#ffe29a">${esc(st.title)}</b><br>${esc(st.body)}` +
      (st.notes && st.notes.length ? `<br><small>${esc(st.notes.join(' · '))}</small>` : '') +
      `<br><a id="dwfree" href="${esc(st.freeHref || FREE_HREF)}" target="_blank" rel="noopener">Play the free game</a>` +
      (st.refresh ? ` · <button id="dweligrefresh" ${busy ? 'disabled' : ''}>Refresh</button>` : '') + `</div>`;
  }
  function tierCard(bal) {
    const Tui = window.SheriffTierUi;
    const selfLim = ls.get(SELF_KEY), selfBlocked = selfLim && selfCount() >= selfLim ? `Your own daily limit (${selfLim} paid games) is reached.` : null;
    const st = Tui ? Tui.pickerState({ elig, selected: tierByIndex(tierIdx), balanceDoge: Number(fmt(bal)), faucet: FAUCET, freeHref: FREE_HREF }) : null;
    if (!st || st.kind === 'loading' || st.kind === 'offline' || st.kind === 'paused') return statusCard(st || { title: 'Checking the prize pool…', body: 'Hang on — seeing which tiers are open.', refresh: true, freeHref: FREE_HREF });
    if (st.selected && st.selected.index !== tierIdx) tierIdx = st.selected.index;
    const sel = st.selected || tierByIndex(tierIdx);
    const why = t => { const h = (st.hidden || []).find(x => x.index === t.index); return h ? (Tui.whyTier(h) || h.reason) : ''; };
    const geo = elig && elig.region && elig.region.blocked && !elig.region.enforced ? `<br><small style="color:#ff9e9e">Note: your region is on the blocked list — paid play there will be refused on mainnet.</small>` : '';
    const note = (st.notes && st.notes.length) ? `<div id="dwhidden" style="margin:4px 0;color:#ffe29a"><small>${esc(st.notes.join(' · '))}</small></div>` : '';
    const pay = st.pay && !selfBlocked
      ? `<button id="dwpay" ${busy ? 'disabled' : ''}>Pay ${esc(sel.feeDoge)} test DOGE — ${esc(sel.name)} tier</button>`
      : (selfBlocked ? `<div style="color:#ff9e9e">${esc(selfBlocked)}</div>` : st.kind === 'blocked' ? `<div style="color:#ff9e9e">${esc(st.blocked)}</div>` : '');
    const low = st.lowMsg ? `<div id="dwlow" style="color:#ff9e9e;margin:4px 0">${esc(st.lowMsg)} <a href="${FAUCET}" target="_blank" rel="noopener">Faucet</a></div>` : '';
    return `<div style="margin:4px 0"><small>Choose your entry tier:</small><br>` + TIERS.map(t => {
      const a = !(st.hidden || []).some(x => x.index === t.index);
      return `<button class="tier${sel && t.index === sel.index ? ' sel' : ''}" id="dwtier${t.index}" data-t="${t.index}" ${a ? '' : 'disabled title="' + esc(why(t)) + '"'}><b>${esc(t.name)}</b> · ${esc(t.feeDoge)} DOGE<br>×${t.mult} · win ${tierRange(t).minNet}–${tierRange(t).maxNet}<br><span style="color:#a8d4ff">${esc(DIFF_LABEL[Math.min(t.index, 2)])}</span>${a ? '' : '<br><span style="color:#ff9e9e">' + esc(why(t)) + '</span>'}</button>`;
    }).join('') + `</div>
<small>Win at ${esc(sel.name)}: ${tierRange(sel).minNet}–${tierRange(sel).maxNet} ${COIN} after the ${feePct()} fee (${tierRange(sel).minGross}–${tierRange(sel).maxGross} before). A low score can pay back less than the ${esc(sel.feeDoge)} entry. Lose: you lose the entry.</small>${geo}${note}<br>`
      + pay + low
      + (elig && elig.entryLimit ? `<br><small>Entries today: ${elig.entriesToday}/${elig.entryLimit}${selfLim ? ` · your limit ${selfCount()}/${selfLim}` : ''}</small>` : selfLim ? `<br><small>Your limit today: ${selfCount()}/${selfLim}</small>` : '');
  }
  async function render(extra) {
    const btns = $('dwbtns'), acct = $('dwacct'); if (!btns) return;
    if (!eth) {
      acct.innerHTML = '';
      if (inMyDoge) { btns.innerHTML = connectBtns(); return; }
      btns.innerHTML = isMobile
        ? `<small>No wallet found. Open this page in your wallet app's in-app browser (MetaMask, MyDoge…):</small><br><button id="dwmm">Open in MetaMask</button>`
        : `<small>No wallet found. Install MetaMask or MyDoge (or another EVM wallet), then reload.</small><br><button id="dwconnect">Retry</button>`;
      btns.innerHTML = '<button id="dwx">𝕏 Sign in with X (DogeOS wallet)</button> <button id="dwg">G Sign in with Google (DogeOS wallet)</button><br>' + btns.innerHTML;
      return;
    }
    if (!account) { acct.innerHTML = ''; btns.innerHTML = connectBtns(); return; }
    let ok = false; try { ok = String(await rpc('eth_chainId')).toLowerCase() === CHAIN.chainId; } catch {}
    if (!ok) { acct.innerHTML = `<b>${short(account)}</b> · <span style="color:#ff9e9e">wrong network</span> · <button id="dwdisconnect">Disconnect</button>`; btns.innerHTML = `<button id="dwswitch">Switch to DogeOS Chikyu testnet</button>`; return; }
    let bal = 0n; try { bal = await balance(); } catch {}
    acct.innerHTML = `<b title="${account}">${short(account)}</b> · ${fmt(bal)} test DOGE` + (extra || '') + ` · <button id="dwdisconnect">Disconnect</button>`;
    if (!busy) await syncPending();
    if (V5 && owedWei > 0n) acct.innerHTML += ` · <button id="dwowed" ${busy ? 'disabled' : ''}>Withdraw ${fmt(owedWei)} test DOGE owed to you</button>`;
    if (reward) { btns.innerHTML = rewardCard(); return; }
    if (pendingClaim) { btns.innerHTML = `<div style="color:#ffe29a;margin:6px 0"><b>🏆 Boss defeated! Run #${esc(pendingClaim.run.runId)}</b><br>Reward server unreachable — your win is saved on this page. <small>(No forfeit: retry before the run expires ${ttlMin()} min after entry.)</small></div><button id="dwretry" ${busy ? 'disabled' : ''}>Retry claim</button>`; return; }
    if (failed && failed.refundable) { btns.innerHTML = `<div style="color:#ffe29a;margin:6px 0"><b>Run #${esc(failed.runId)} was never resolved by the operator.</b><br>You can take your entry fee${failed.feeWei != null ? ' of ' + fmt(failed.feeWei) + ' test DOGE' : ''} back.</div><button id="dwrefund" ${busy ? 'disabled' : ''}>Get my entry back (run #${esc(failed.runId)})</button>`; return; }
    if (failed) { btns.innerHTML = `<div style="color:#ff9e9e;margin:6px 0"><b>Run #${esc(failed.runId)} ${failed.reason === 'quit' ? 'abandoned' : failed.reason === 'unfinished' ? 'is still unsigned' : 'failed'}.</b><br>Your entry fee${failed.feeWei != null ? ' of ' + fmt(failed.feeWei) + ' test DOGE' : ''} is <b>forfeited to the reward pool</b> — it will not be refunded.<br><small>Sign the transaction below to confirm this on-chain (costs a little gas). You can't start a new game until you sign (or until it auto-expires ${ttlMin()} min after entry).</small></div><button id="dwforfeit" ${busy ? 'disabled' : ''}>Sign forfeit (run #${esc(failed.runId)})</button>`; return; }
    if (run) btns.innerHTML = `<small>Run #${esc(run.runId)} paid (${esc(tierByIndex(run.tier || 0).name)} ×${tierByIndex(run.tier || 0).mult}) — beat the boss to win!</small><br><button id="dwquit">Quit run (forfeit fee)</button>`;
    else if (gate) btns.innerHTML = gateCard();
    else { armEligTimer(); if (!elig) elig = { loading: true, at: 0 }; if (elig.loading && !(elig.at) || Date.now() - (elig.at || 0) > 60000) loadElig().then(() => { if (!run && !reward && !failed && !gate) render(); }); btns.innerHTML = tierCard(bal); }
  }
  const hooked = new WeakSet();
  async function useProvider(p, name) { return connect(p, name); }
  async function connect(p, name) {
    eth = (p === undefined ? window.ethereum : p) || null; if (!eth) return render();
    try {
      const accs = await rpc('eth_requestAccounts'); account = accs && accs[0]; if (!account) throw new Error('no account');
      if (!hooked.has(eth)) { hooked.add(eth); // once per provider (reconnects used to stack duplicate listeners)
        eth.on?.('accountsChanged', a => { account = a[0] || null; run = null; render(); });
        eth.on?.('chainChanged', () => { fee = null; render(); }); }
      let onChain = false; try { onChain = await ensureChain(); } catch (e) { if (!isUserCancel(e)) throw e; }
      if (!onChain) say('Please switch your wallet to DogeOS Chikyu testnet.', true); else say('Connected to DogeOS Chikyu testnet.');
    } catch (e) { await refreshAccount(); say(isUserCancel(e) ? 'Connection request rejected.' : errText(e), true); }
    render();
  }
  async function waitReceipt(hash) {
    for (let i = 0; i < 120; i++) { const r = await rpc('eth_getTransactionReceipt', [hash]).catch(() => null); if (r) return r; await new Promise(r => setTimeout(r, 1500)); }
    throw new Error('Timed out waiting for the transaction');
  }
  // --- wallet re-verification: fresh personal_sign right before each money-moving tx; recovered signer must be the connected account AND the run's on-chain player ---
  async function runPlayer(runId) { const h = await runCall(runId); return '0x' + word(h, 0).slice(24); }
  async function verifyOwner(action, runId) {
    const OP = window.SheriffOwnerProof, E = window.ethers; if (!OP || !E) throw Object.assign(new Error('Wallet check unavailable (verification library not loaded) — blocked.'), { ownerProof: 'unavailable' });
    const expected = runId != null ? await runPlayer(runId) : account;
    say(`🔒 Wallet check: sign the message in your wallet to prove it's yours (it may ask for your password or Face ID). Free — no transaction.`);
    const proof = await OP.prove({ request: a => eth.request(a), verifyMessage: E.verifyMessage, account, action, runId, expectedPlayer: expected });
    if (runId != null) { // optional server double-check; only an explicit rejection blocks (an unreachable server falls back to the local check)
      let j = null; try { j = await fetch(API + '/verify-owner', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Pinggy-No-Screen': '1' }, body: JSON.stringify({ message: proof.message, signature: proof.signature, runId: String(runId), action }) }).then(r => r.json()); } catch {}
      proof.server = j ? (j.ok ? 'ok' : j.error) : 'unreachable';
      if (j && !j.ok && j.error !== 'server_error' && j.error !== 'rate_limited') throw Object.assign(new Error('Server rejected the wallet check (' + esc(j.error) + ') — blocked.'), { ownerProof: 'server_' + j.error });
    }
    window.SheriffRewards.lastOwnerProof = { action, runId, address: proof.recovered, server: proof.server || null };
    return proof;
  }
  const ownerErr = e => e && e.ownerProof ? '🔒 ' + e.message : null;
  async function pay() {
    if (busy) return; busy = true; render();
    try {
      if (!(await ensureChain())) throw new Error('Wrong network');
      if (!termsOk()) { gate = true; busy = false; render(); return; }
      const tier = tierByIndex(tierIdx), selfLim = ls.get(SELF_KEY); if (selfLim && selfCount() >= selfLim) throw new Error('self limit');
      if (elig) elig.at = 0; const e = await loadElig(); if (!e || e.offline || e.loading || Date.now() - e.at > 15000) throw new Error('elig:unreachable'); // never take an entry we couldn't pre-check
      if (e.eligible === false) throw new Error('elig:' + e.reason);
      const et = e && e.tiers && e.tiers.find(x => x.index === tier.index); if (et && !et.allowed) throw new Error('elig:' + et.reason);
      const ti = await call(SEL.tierInfo + tier.index.toString(16).padStart(64, '0'));
      fee = BigInt('0x' + word(ti, 0)); if (BigInt('0x' + word(ti, 2)) === 0n) throw new Error('tier disabled');
      if (fee !== weiOf(tier.feeDoge)) throw new Error('Tier fee changed on-chain — reload the page.'); // the amount shown is exactly what is paid
      if (BigInt(await call(SEL.paused))) throw new Error('paused');
      await syncPending(); if (reward || failed) throw new Error('pending run');
      if ((await balance()) < fee) throw new Error('insufficient funds');
      let data = SEL.enter + tier.index.toString(16).padStart(64, '0');
      if (V5) { // server-signed entry voucher (eligibility, 18+, region, tier, expiry, nonce); no voucher -> no transaction
        let v = null; try { v = await fetch(API + '/voucher', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Pinggy-No-Screen': '1' }, body: JSON.stringify({ player: account, tier: tier.index, ageConfirmed: true, termsVersion: TERMS_V }) }).then(r => r.json()); } catch {}
        if (!v) throw new Error('elig:unreachable'); if (!v.ok) throw new Error('elig:' + v.error);
        if (String(v.player).toLowerCase() !== account.toLowerCase() || v.tier !== tier.index || String(v.arcade).toLowerCase() !== ARCADE) throw new Error('Entry pass mismatch — reload the page.');
        data = window.ethers.Interface.from(['function enter(uint8,uint8,bytes8,uint64,bytes) payable returns (uint256)']).encodeFunctionData('enter', [v.tier, v.flags, v.region, v.expiry, v.sig]); }
      await verifyOwner('enter', null);
      say('✔ Wallet verified. Confirm the entry payment in your wallet…');
      const hash = await rpc('eth_sendTransaction', [{ from: account, to: ARCADE, value: '0x' + fee.toString(16), data }]);
      say(`Entry sent — waiting for confirmation… <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">view tx</a>`);
      const rc = await waitReceipt(hash);
      if (rc.status !== '0x1' && rc.status !== 1) throw new Error('Entry transaction reverted');
      const log = rc.logs.find(l => l.address.toLowerCase() === ARCADE && l.topics[0] === RUN_STARTED);
      if (!log) throw new Error('RunStarted event not found');
      run = { runId: BigInt(log.topics[1]).toString(), entryTx: hash, tier: tier.index, feeWei: fee };
      const sc = ls.get(SELF_COUNT); ls.set(SELF_COUNT, { d: today(), n: (sc && sc.d === today() ? sc.n : 0) + 1 }); if (elig) elig.at = 0;
      say(`Paid ✔ <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">entry tx</a> — go, Sheriff!`);
      ui.className = 'mini'; await render(); window.SheriffGame && window.SheriffGame.startGame();
    } catch (e) { await refreshAccount(); say(ownerErr(e) || errText(e), true); }
    busy = false; render();
  }
  async function simpleTx(label, data, done) { // v5 player-side exits: refundUnresolved(runId) / withdrawOwed()
    if (busy) return; busy = true; render();
    try { if (!(await ensureChain())) throw new Error('Wrong network');
      say(`Confirm <b>${esc(label)}</b> in your wallet…`); const hash = await rpc('eth_sendTransaction', [{ from: account, to: ARCADE, value: '0x0', data }]);
      const rc = await waitReceipt(hash); if (rc.status !== '0x1' && rc.status !== 1) throw new Error(label + ' reverted');
      window.SheriffRewards['last_' + label] = { txid: hash }; done && done();
      say(`✔ ${esc(label)} confirmed. <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">view tx</a>`);
    } catch (e) { await refreshAccount(); say(errText(e), true); }
    busy = false; render();
  }
  async function signForfeit() {
    if (busy || !failed) return; busy = true; render();
    try {
      if (!(await ensureChain())) throw new Error('Wrong network');
      await verifyOwner('acknowledgeForfeit', failed.runId);
      say('✔ Wallet verified. Confirm the forfeit in your wallet — this acknowledges your entry fee goes to the pool…');
      const data = SEL.forfeit + BigInt(failed.runId).toString(16).padStart(64, '0');
      const hash = await rpc('eth_sendTransaction', [{ from: account, to: ARCADE, value: '0x0', data }]);
      say(`Forfeit sent — waiting… <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">view tx</a>`);
      const rc = await waitReceipt(hash); if (rc.status !== '0x1' && rc.status !== 1) throw new Error('Forfeit transaction reverted (run may already be closed)');
      window.SheriffRewards.lastForfeit = { runId: failed.runId, txid: hash, reason: failed.reason };
      say(`Forfeit confirmed on-chain for run #${esc(failed.runId)} — fee added to the pool. <a id="dwftx" href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">forfeit tx</a>`);
      failed = null;
    } catch (e) { await refreshAccount(); say(ownerErr(e) || (isUserCancel(e) ? 'Not signed. The run still forfeits automatically ' + ttlMin() + ' minutes after entry — no refund either way.' : errText(e)), true); }
    busy = false; render();
  }
  async function signAccept() {
    if (busy || !reward) return; busy = true; render();
    try {
      if (!(await ensureChain())) throw new Error('Wrong network');
      const r = reward, h = v => BigInt(v).toString(16).padStart(64, '0');
      await verifyOwner('acceptReward', r.runId);
      say(`✔ Wallet verified. Confirm <b>acceptReward</b> in your wallet — ${fmt(r.rewardWei)} test DOGE for run #${esc(r.runId)}…`);
      const data = SEL.accept + h(r.runId) + h(r.orbs) + h(r.timeSec) + h(r.hits) + h(r.rewardWei);
      const hash = await rpc('eth_sendTransaction', [{ from: account, to: ARCADE, value: '0x0', data }]);
      say(`Accept sent — waiting… <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">view tx</a>`);
      const rc = await waitReceipt(hash); if (rc.status !== '0x1' && rc.status !== 1) throw new Error('acceptReward reverted (terms changed or already accepted)');
      window.SheriffRewards.lastAccept = { runId: r.runId, txid: hash, rewardWei: r.rewardWei.toString(), amountDoge: fmt(r.rewardWei) };
      say(`✔ Reward accepted — ${fmt(r.rewardWei)} test DOGE paid to your wallet. <a id="dwatx" href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">payout tx</a>`);
      reward = null;
    } catch (e) { await refreshAccount(); say(ownerErr(e) || (isUserCancel(e) ? 'Not signed — the reward stays waiting for you, but you can\'t start a new game until you accept it.' : errText(e)), true); }
    busy = false; render();
  }
  function fail(reason, info) {
    if (!run) return; failed = { runId: run.runId, reason, balls: info && info.balls, tier: run.tier, feeWei: run.feeWei }; run = null; session = null;
    const G = window.SheriffGame; if (reason !== 'died' && G && G.stop) G.stop(); // a forfeited run must not keep playing
    ui.className = ''; say(''); render();
  }
  window.addEventListener('beforeunload', e => { if (run) { e.preventDefault(); e.returnValue = 'Leaving forfeits your entry fee.'; } });
  ui.addEventListener('change', e => { if (e.target && e.target.id in gateChk) gateChk[e.target.id] = !!e.target.checked; });
  ui.addEventListener('click', e => {
    const bt = e.target.closest ? e.target.closest('button') || e.target : e.target; const id = bt.id;
    if (id === 'dwconnect') pickWallet(); else if (id === 'dwx') connectX(); else if (id === 'dwemail') connectX(true); else if (id === 'dwg') connectX(false, 'google');
    else if (/^dwpick\d+$/.test(id)) { const d = $('dwbtns').__list[+bt.dataset.i]; connect(d.provider, d.info.name); }
    else if (id === 'dwother') connect(window.ethereum, 'Other wallet'); else if (id === 'dwback') render(); else if (id === 'dwswitch') ensureChain().then(render).catch(async err => { await refreshAccount(); say(isUserCancel(err) ? 'Network switch cancelled.' : errText(err), true); render(); }); else if (id === 'dwdisconnect') disconnectWallet();
    else if (/^dwtier\d+$/.test(id)) { tierIdx = +bt.dataset.t; ls.set(TIER_KEY, tierIdx); render(); }
    else if (id === 'dwgateok') { if (!(gateChk.dwage && gateChk.dwterms && gateChk.dwregion)) { say('Please confirm all three boxes to continue.', true); return; }
      ls.set(TERMS_KEY, { v: TERMS_V, age18: true, at: new Date().toISOString() }); gate = false; say('Thanks — terms accepted. Pick a tier and pay to play.'); render(); }
    else if (id === 'dwgateno') { gate = false; say(''); render(); }
    else if (id === 'dwlimit') { const cur = ls.get(SELF_KEY); const v = prompt('Responsible play: max paid games per day on this device (empty = no limit)', cur || ''); if (v !== null) { const n = parseInt(v, 10); ls.set(SELF_KEY, n > 0 ? n : null); say(n > 0 ? `Daily limit set: ${n} paid game(s).` : 'Daily limit removed.'); render(); } }
    else if (id === 'dweligrefresh') refreshElig();
    else if (id === 'dwpay') pay(); else if (id === 'dwforfeit') signForfeit(); else if (id === 'dwaccept') signAccept(); else if (id === 'dwretry') retryClaim(); else if (id === 'dwrefund') simpleTx('refundUnresolved', SEL.refundUnresolved + BigInt(failed.runId).toString(16).padStart(64, '0'), () => { failed = null; }); else if (id === 'dwowed') simpleTx('withdrawOwed', SEL.withdrawOwed, () => { owedWei = 0n; });
    else if (id === 'dwquit') { if (confirm('Quit this run? Your entry fee is forfeited to the pool — no refund.')) fail('quit'); } else if (id === 'dwmm') location.href = 'https://metamask.app.link/dapp/' + location.host + location.pathname;
  });
  function getSession(r, n) { // one session per paid run; retries transient network errors (re-reading the server URL first)
    return apiReady.then(() => fetch(API + '/session', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Pinggy-No-Screen': '1' }, body: JSON.stringify({ runId: r.runId, player: account, tier: r.tier, termsVersion: (ls.get(TERMS_KEY) || {}).v, ageConfirmed: termsOk() }) })
      .then(x => x.json()).then(s => { if (run !== r) return; if (s.ok) session = s; else say('Run not accepted: ' + esc(s.error), true); })
      .catch(() => n > 0 ? new Promise(x => setTimeout(x, 2500)).then(() => { if (run !== r) return; apiReady = refreshApi(); return getSession(r, n - 1); }) : run === r && say('Rewards backend offline — reward may not be claimable.', true)));
  }

  const unreachable = (r, stats, why) => { pendingClaim = { run: r, stats }; try { localStorage.setItem(PCK, JSON.stringify({ runId: r.runId, account, stats, session })); } catch {} run = r; ui.className = ''; say((why || 'Reward server unreachable') + ' — tap <b>Retry claim</b>.', true); render(); };
  async function retryClaim() {
    if (busy || !pendingClaim) return; const pc = pendingClaim; busy = true; say('Fetching the current reward server address…'); render();
    await refreshApi(); busy = false; pendingClaim = null; run = pc.run; if (pc.session) session = pc.session; return claim(pc.stats);
  }
  async function claim(stats) {
    if (run && !session) { say('Reconnecting to the rewards server…'); for (let i = 0; i < 3 && !session; i++) { await getSession(run, 0); if (!session) await new Promise(r => setTimeout(r, 2500)); } }
    if (!run || !session) { if (run) { if (stats && stats.bossDefeated) return unreachable(run, stats); say('Rewards server unreachable — this run can\'t be verified, so it counts as unfinished. Sign the forfeit to play again.', true); fail('rejected'); } else say('No paid run — reward not claimable.', true); return; }
    if (!stats.bossDefeated) { say('Level ended without beating the boss — no reward.', true); fail('no_boss'); return; }
    say('Boss defeated! Verifying your run and posting the result on-chain…'); ui.className = '';
    const done = run;
    try {
      const r = await fetch(API + '/claim', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Pinggy-No-Screen': '1' },
        body: JSON.stringify({ token: session.token, address: account, completed: stats.completed === true, bossDefeated: stats.bossDefeated === true, balls: stats.balls, hits: stats.hits, colors: stats.saved, timeMs: Math.round(stats.time * 1000), score: stats.saved }) }).then(r => r.json());
      window.SheriffRewards.lastClaim = r; try { localStorage.removeItem(PCK); } catch {}
      if (r.error === 'run_settled') { run = null; session = null; say('Result already posted — loading your reward…'); render(); return; } // earlier claim got through
      // server/chain hiccup (result tx failed, rate limit, 5xx): keep the win and offer Retry claim instead of forfeiting a beaten boss
      if ((r.ok && r.status === 'failed') || r.error === 'server_error' || r.error === 'rate_limited') return unreachable(done, stats, 'Couldn\'t post your result on-chain just now');
      if (!r.ok || r.status !== 'awaiting_signature') { say('Result not accepted: ' + esc(r.error || r.status) + ' — this run counts as unfinished; sign the forfeit to play again.', true); run = null; session = null; failed = { runId: done.runId, reason: 'rejected' }; render(); return; }
      reward = { runId: r.runId, orbs: r.balls, timeSec: r.timeSec, hits: r.hits, rewardWei: BigInt(r.rewardWei), houseFeeWei: r.houseFeeWei != null ? BigInt(r.houseFeeWei) : null, tier: r.tier || 0, breakdown: r.breakdown };
      say(`Result posted on-chain (<a href="${esc(r.url)}" target="_blank" rel="noopener">tx</a>). Review the breakdown and sign to collect.`);
    } catch (e) { return unreachable(done, stats); } // network error (Safari: "Load failed"): keep run + session, offer Retry claim
    run = null; session = null; render();
  }
  window.SheriffRewards = {
    api: API, dapp: true,
    get difficulty() { if (!run) return null; const t = tierByIndex(run.tier || 0); return Object.assign({}, t.difficulty || {}, { name: t.name, mult: t.mult }); },
    get tier() { return tierIdx; }, set tier(i) { tierIdx = +i; render(); }, termsOk,
    get elig() { return elig; }, refreshElig,
    onStart() {
      if (failed || reward || pendingClaim) { ui.className = ''; say('Sign your last result first — no new game until it is signed.', true); render(); return false; }
      if (!run) { ui.className = ''; say(account ? 'Pay the entry fee to start a rewarded run.' : 'Connect your wallet to play for test DOGE.'); return false; }
      if (run.started) { // restart mid-run (R / ↻ RESTART) would be a free retry with fresh hearts + clock: it forfeits instead
        if (!confirm('Restarting ends this paid run — your entry fee is forfeited to the pool (no refund). Restart anyway?')) return false;
        fail('quit'); return false; }
      run.started = true; session = null; getSession(run, 4);
    },
    onEnd(s) { setTimeout(() => claim(s), 1500); },
    onFail(info) { fail((info && info.reason) || 'died', info); }, quit: () => fail('quit'), signForfeit, signAccept, get reward() { return reward; }, get failed() { return failed; },
    connect, pay, get session() { return session; }, get run() { return run; }, get account() { return account; },
  };
  async function disconnectWallet() {
    if (run && !confirm('Disconnecting leaves this paid run unsigned. Reconnect with the same wallet to finish it. Disconnect anyway?')) return;
    try { if (window.DogeOSConnect && window.DogeOSConnect.disconnect) await window.DogeOSConnect.disconnect(); } catch {}
    account = null; say('Disconnected.'); render();
  }
  // Don't call eth_accounts on page load inside MyDoge: on 3.1.1 and earlier it can prompt to connect if the dApp isn't approved yet.
  (function bootWallet() {
    let done = false;
    const finish = md => {
      if (done) return; done = true;
      inMyDoge = !!md;
      if (md) { const p = (myDogeEntry() && myDogeEntry().provider) || window.ethereum; if (p && !account) { eth = p; render(); } return; }
      if (window.ethereum) { eth = window.ethereum; eth.request({ method: 'eth_accounts' }).then(a => { if (a && a[0]) connect(window.ethereum); }).catch(() => {}); }
    };
    const t = setTimeout(() => finish(!!myDogeEntry()), 500);
    window.addEventListener('eip6963:announceProvider', ev => { if (isMyDogeInfo(ev.detail && ev.detail.info)) { clearTimeout(t); finish(true); } });
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  })();
})();
