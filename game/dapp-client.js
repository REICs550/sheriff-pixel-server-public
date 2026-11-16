// Sheriff Pixel — pay-to-play dApp client. Defaults to DogeOS Chikyu testnet (chain 6281971, test DOGE has no value).
// Network settings come from window.SHERIFF_NETWORK (injected at build time from src/network.js); testnet fallbacks match the live site.
// Flow: Connect Wallet (EIP-1193) -> switch/add DogeOS Chikyu -> Pay entry fee via SheriffArcade.enter() -> play ->
// beat the boss -> backend verifies and posts the result (submitResult) -> PLAYER signs acceptReward(...) -> reward paid.
// v3 rules: reward ONLY for beating the High Noon boss: clamp(0.5 + 0.03/orb + time bonus (0.6 at <=2:00 -> 0 at 5:00) - 0.2/hit, 0.5, 2).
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
  const SEL = { enter: '0xe97dcb62', entryFee: '0x072ea61c', paused: '0x5c975abb', available: '0x48a0d754', maxReward: '0x66a78e6c', forfeit: '0x6f44d369', accept: '0x6ab5f778', pendingOf: '0xf44136a1', runs: '0xae66f57c' };
  const RUN_STARTED = '0x8279b986fcf73126dd2ae7f66849bf28a0a143831f7509ef40dbfb9e345defc0';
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
<div class="big"><small>DogeOS Chikyu <b>TESTNET</b> · test DOGE only, no real value.<br>Pay 1 test DOGE to enter. <b>Beat the High Noon boss</b> to earn:<br>0.5 base + 0.03 per orb (30) + time bonus (0.6 at ≤2:00, fading to 0 at 5:00) − 0.2 per hit taken · min 0.5, max 2.<br>You sign <b>acceptReward</b> in your wallet to collect it.<br><b>Die or quit = entry fee forfeited to the pool (no refund)</b> — you sign that too.<br>🔒 <b>Wallet check:</b> before you pay, accept a reward or sign a forfeit, your wallet will ask you to sign a free message (no transaction) and may ask for your password or Face ID — that proves the wallet is really yours.<br><b>No new game until your last result is signed.</b></small></div>
<div id="dwacct"></div><div id="dwbtns">${CONNECT_BTNS}</div><div id="dwmsg"></div>
<div class="big"><small>No test DOGE? <a href="${FAUCET}" target="_blank" rel="noopener">Get some from the faucet</a> · <a id="dwcontract" target="_blank" rel="noopener" href="${EXPLORER}/address/${ARCADE}">contract</a></small></div></div>`;
  const banner = document.createElement('div'); banner.id = 'tnet';
  banner.innerHTML = (NET.isTestnet === false)
      ? `⚠ MAINNET — ${CHAIN.chainName} (chain ${NET.chainId || CHAIN.chainId})`
      : `⚠ TESTNET — DogeOS Chikyu (chain 6281971) · test DOGE has no value · <a href="${FAUCET}" target="_blank" rel="noopener">faucet</a>`;
  document.addEventListener('DOMContentLoaded', () => { document.body.appendChild(banner); document.body.appendChild(ui); inAppBanner(); render(); });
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
    if (/pool low/.test(m)) return 'Reward pool is low right now — try later (no DOGE spent).';
    if (/pending run/.test(m)) return 'You have an unsigned result from your last run — sign it first (accept the reward or the forfeit). No DOGE spent.';
    if (/paused/.test(m)) return 'Arcade is paused by the owner.';
    if (/insufficient funds/i.test(m)) return `Not enough test DOGE for fee + gas. <a href="${FAUCET}" target="_blank" rel="noopener">Faucet</a>`;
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
  async function chainPending() { // pendingOf(account) -> {runId, status, rewardWei, orbs, timeSec, hits, expired}
    const h = await call(SEL.pendingOf + account.slice(2).toLowerCase().padStart(64, '0'));
    return { runId: BigInt('0x' + word(h, 0)).toString(), status: Number(BigInt('0x' + word(h, 1))), rewardWei: BigInt('0x' + word(h, 2)),
      orbs: Number(BigInt('0x' + word(h, 3))), timeSec: Number(BigInt('0x' + word(h, 4))), hits: Number(BigInt('0x' + word(h, 5))), expired: BigInt('0x' + word(h, 6)) !== 0n };
  }
  async function syncPending() { // enforce the one-unsigned-run rule on the page from on-chain state
    if (!account || run) return; let pd; try { pd = await chainPending(); } catch { return; }
    if (pd.status === 2 && !(reward && reward.runId === pd.runId)) { reward = { runId: pd.runId, orbs: pd.orbs, timeSec: pd.timeSec, hits: pd.hits, rewardWei: pd.rewardWei, breakdown: null }; const rr = reward;
      fetch(`${API}/quote?orbs=${pd.orbs}&timeSec=${pd.timeSec}&hits=${pd.hits}`, { headers: { 'X-Pinggy-No-Screen': '1' } }).then(x => x.json()).then(b => { if (b.ok && reward === rr) { rr.breakdown = b; render(); } }).catch(() => {}); }
    else if (pd.status === 1 && !pd.expired && !failed && !pendingClaim && (() => { try { const j = JSON.parse(localStorage.getItem(PCK) || 'null'); if (j && j.runId === pd.runId && String(j.account).toLowerCase() === account.toLowerCase()) { pendingClaim = { run: { runId: j.runId, started: true }, stats: j.stats, session: j.session }; return true; } } catch {} return false; })()) {}
    else if (pd.status === 1 && !pd.expired && !failed && !pendingClaim) failed = { runId: pd.runId, reason: 'unfinished' };
    else if (pd.status === 0) { if (reward) reward = null; if (failed) failed = null; if (pendingClaim) { pendingClaim = null; try { localStorage.removeItem(PCK); } catch {} } }
  }
  const mmss = t => Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0');
  function rewardCard() {
    const r = reward, b = r.breakdown, total = fmt(r.rewardWei);
    const rows = b ? `<table style="margin:4px auto;text-align:left;font-size:13px">
<tr><td>Base (beat the boss)</td><td>+${b.base}</td></tr><tr><td>Orbs ${r.orbs} × 0.03</td><td>+${b.orbBonus}</td></tr>
<tr><td>Time ${mmss(r.timeSec)} (par 2:00)</td><td>+${b.timeBonus}</td></tr><tr><td>Damage ${r.hits} hit${r.hits === 1 ? '' : 's'} × 0.2</td><td>−${b.damagePenalty}</td></tr>
<tr><td><b>Reward</b> (min 0.5, max 2)</td><td><b>${total}</b></td></tr></table>` : `<div>Orbs ${r.orbs} · time ${mmss(r.timeSec)} · ${r.hits} hit(s) → <b>${total}</b> test DOGE</div>`;
    return `<div id="dwreward" style="margin:6px 0"><b style="color:#ffe29a">🏆 Boss defeated! Run #${esc(r.runId)}</b>${rows}
<small>Sign <b>acceptReward(run ${esc(r.runId)}, ${r.orbs} orbs, ${r.timeSec}s, ${r.hits} hits, ${total} DOGE)</b> to accept these terms and receive the payout. You can't start a new game until you sign.</small></div>
<button id="dwaccept" ${busy ? 'disabled' : ''}>Sign &amp; accept ${total} test DOGE</button>`;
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
    if (fee == null) try { fee = BigInt(await call(SEL.entryFee)); } catch {}
    acct.innerHTML = `<b title="${account}">${short(account)}</b> · ${fmt(bal)} test DOGE` + (extra || '') + ` · <button id="dwdisconnect">Disconnect</button>`;
    const feeTxt = fee != null ? fmt(fee) : '1';
    if (!busy) await syncPending();
    if (reward) { btns.innerHTML = rewardCard(); return; }
    if (pendingClaim) { btns.innerHTML = `<div style="color:#ffe29a;margin:6px 0"><b>🏆 Boss defeated! Run #${esc(pendingClaim.run.runId)}</b><br>Reward server unreachable — your win is saved on this page. <small>(No forfeit: retry before the run expires 30 min after entry.)</small></div><button id="dwretry" ${busy ? 'disabled' : ''}>Retry claim</button>`; return; }
    if (failed) { btns.innerHTML = `<div style="color:#ff9e9e;margin:6px 0"><b>Run #${esc(failed.runId)} ${failed.reason === 'quit' ? 'abandoned' : failed.reason === 'unfinished' ? 'is still unsigned' : 'failed'}.</b><br>Your entry fee of ${fee != null ? fmt(fee) : '1'} test DOGE is <b>forfeited to the reward pool</b> — it will not be refunded.<br><small>Sign the transaction below to confirm this on-chain (costs a little gas). You can't start a new game until you sign (or until it auto-expires 30 min after entry).</small></div><button id="dwforfeit" ${busy ? 'disabled' : ''}>Sign forfeit (run #${esc(failed.runId)})</button>`; return; }
    if (run) btns.innerHTML = `<small>Run #${esc(run.runId)} paid — beat the boss to win!</small><br><button id="dwquit">Quit run (forfeit fee)</button>`;
    else btns.innerHTML = `<button id="dwpay" ${busy ? 'disabled' : ''}>Pay ${feeTxt} test DOGE to play</button>` + (bal < (fee || 0n) ? `<br><small>Balance too low — <a href="${FAUCET}" target="_blank" rel="noopener">faucet</a></small>` : '');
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
  async function runPlayer(runId) { const h = await call(SEL.runs + BigInt(runId).toString(16).padStart(64, '0')); return '0x' + word(h, 0).slice(24); }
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
      fee = BigInt(await call(SEL.entryFee));
      if (BigInt(await call(SEL.paused))) throw new Error('paused');
      await syncPending(); if (reward || failed) throw new Error('pending run');
      if ((await balance()) < fee) throw new Error('insufficient funds');
      await verifyOwner('enter', null);
      say('✔ Wallet verified. Confirm the entry payment in your wallet…');
      const hash = await rpc('eth_sendTransaction', [{ from: account, to: ARCADE, value: '0x' + fee.toString(16), data: SEL.enter }]);
      say(`Entry sent — waiting for confirmation… <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">view tx</a>`);
      const rc = await waitReceipt(hash);
      if (rc.status !== '0x1' && rc.status !== 1) throw new Error('Entry transaction reverted');
      const log = rc.logs.find(l => l.address.toLowerCase() === ARCADE && l.topics[0] === RUN_STARTED);
      if (!log) throw new Error('RunStarted event not found');
      run = { runId: BigInt(log.topics[1]).toString(), entryTx: hash };
      say(`Paid ✔ <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">entry tx</a> — go, Sheriff!`);
      ui.className = 'mini'; await render(); window.__game && window.__game.startGame();
    } catch (e) { await refreshAccount(); say(ownerErr(e) || errText(e), true); }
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
    } catch (e) { await refreshAccount(); say(ownerErr(e) || (isUserCancel(e) ? 'Not signed. The run still forfeits automatically after 30 minutes — no refund either way.' : errText(e)), true); }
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
    if (!run) return; failed = { runId: run.runId, reason, balls: info && info.balls }; run = null; session = null;
    if (reason !== 'died' && window.__game && window.__game.stop) window.__game.stop(); // a forfeited run must not keep playing
    ui.className = ''; say(''); render();
  }
  window.addEventListener('beforeunload', e => { if (run) { e.preventDefault(); e.returnValue = 'Leaving forfeits your entry fee.'; } });
  ui.addEventListener('click', e => {
    const bt = e.target.closest ? e.target.closest('button') || e.target : e.target; const id = bt.id;
    if (id === 'dwconnect') pickWallet(); else if (id === 'dwx') connectX(); else if (id === 'dwemail') connectX(true); else if (id === 'dwg') connectX(false, 'google');
    else if (/^dwpick\d+$/.test(id)) { const d = $('dwbtns').__list[+bt.dataset.i]; connect(d.provider, d.info.name); }
    else if (id === 'dwother') connect(window.ethereum, 'Other wallet'); else if (id === 'dwback') render(); else if (id === 'dwswitch') ensureChain().then(render).catch(async err => { await refreshAccount(); say(isUserCancel(err) ? 'Network switch cancelled.' : errText(err), true); render(); }); else if (id === 'dwdisconnect') disconnectWallet();
    else if (id === 'dwpay') pay(); else if (id === 'dwforfeit') signForfeit(); else if (id === 'dwaccept') signAccept(); else if (id === 'dwretry') retryClaim();
    else if (id === 'dwquit') { if (confirm('Quit this run? Your entry fee is forfeited to the pool — no refund.')) fail('quit'); } else if (id === 'dwmm') location.href = 'https://metamask.app.link/dapp/' + location.host + location.pathname;
  });
  function getSession(r, n) { // one session per paid run; retries transient network errors (re-reading the server URL first)
    return apiReady.then(() => fetch(API + '/session', { method: 'POST', headers: { 'content-type': 'application/json', 'X-Pinggy-No-Screen': '1' }, body: JSON.stringify({ runId: r.runId, player: account }) })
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
      reward = { runId: r.runId, orbs: r.balls, timeSec: r.timeSec, hits: r.hits, rewardWei: BigInt(r.rewardWei), breakdown: r.breakdown };
      say(`Result posted on-chain (<a href="${esc(r.url)}" target="_blank" rel="noopener">tx</a>). Review the breakdown and sign to collect.`);
    } catch (e) { return unreachable(done, stats); } // network error (Safari: "Load failed"): keep run + session, offer Retry claim
    run = null; session = null; render();
  }
  window.SheriffRewards = {
    api: API, dapp: true,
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
