// Sheriff Pixel — pay-to-play dApp client, v6 TOURNAMENT POTS (Daily 1 test DOGE / Weekly 5 test DOGE). DogeOS Chikyu testnet (chain 6281971).
// Flow: connect wallet -> pick Daily or Weekly pot + difficulty (Deputy 1x / Sheriff 1.5x / Marshal 2x leaderboard points) ->
// server-signed entry voucher -> Tournament.enter(...) -> play -> run result (win, loss or death) is submitted to the reward server,
// which verifies the on-chain entry and computes the score -> best score counts on the round leaderboard -> after the round ends the
// resolver finalizes and winners claim() their prizes from the contract.
(function () {
  const q = new URLSearchParams(location.search);
  let API = (q.get('rewards') || window.REWARDS_API || (location.protocol.startsWith('http') ? location.origin : 'http://localhost:8787')).replace(/\/$/, '');
  const API_SOURCES = (window.REWARDS_API_SOURCES || (window.REWARDS_API_JSON ? [window.REWARDS_API_JSON] : [])).filter(Boolean);
  const getJson = u => { const c = new AbortController(); const timer = setTimeout(() => c.abort(), 5000); return fetch(u + (u.includes('?') ? '&' : '?') + 't=' + Date.now() + Math.random().toString(36).slice(2, 6), { cache: 'no-store', signal: c.signal }).then(r => r.ok ? r.json() : null).catch(() => null).finally(() => clearTimeout(timer)); }
  const refreshApi = () => (API_SOURCES.length && !q.get('rewards')) ? Promise.all(API_SOURCES.map(getJson)).then(list => {
    const best = list.filter(j => j && /^https:\/\//.test(j.api)).sort((a, b) => String(b.updated || '').localeCompare(String(a.updated || '')))[0];
    if (best) { API = best.api.replace(/\/$/, ''); if (window.SheriffRewards) window.SheriffRewards.api = API; }
  }) : Promise.resolve();
  let apiReady = refreshApi();
  const NET = window.SHERIFF_NETWORK || {};
  const EXPLORER = 'https://dogeos-testnet.l2scan.co', FAUCET = NET.faucet || 'https://faucet.testnet.dogeos.com';
  const CHAIN = { chainId: NET.chainIdHex || '0x5fdaf3', chainName: NET.chainName || NET.label || 'DogeOS Chikyu Testnet', nativeCurrency: { name: 'Doge', symbol: 'DOGE', decimals: 18 }, rpcUrls: [NET.rpcUrl || 'https://rpc.testnet.dogeos.com/'], blockExplorerUrls: [EXPLORER] };
  const RPC_URL = NET.rpcUrl || 'https://rpc.testnet.dogeos.com/';
  const CONTRACT = String(window.TOURNAMENT_ADDRESS || NET.tournamentAddress || '').toLowerCase();
  const COIN = 'test DOGE';
  const POTS = [{ potType: 0, name: 'Daily Pot', fee: '1', len: '24 hours (UTC day)' }, { potType: 1, name: 'Weekly Pot', fee: '5', len: '7 days (UTC week)' }];
  const DIFFS = [
    { difficulty: 0, name: 'Deputy', mult: '1x', label: 'Normal', d: { enemySpeed: 1, aggro: 1, drawWindow: 1, fakeOut: 0.65, hearts: 3 } },
    { difficulty: 1, name: 'Sheriff', mult: '1.5x', label: 'Hard: faster bandits, quicker draw', d: { enemySpeed: 1.25, aggro: 1.2, drawWindow: 0.88, fakeOut: 0.72, hearts: 3 } },
    { difficulty: 2, name: 'Marshal', mult: '2x', label: '2 hearts · fastest bandits, tightest draw', d: { enemySpeed: 1.68, aggro: 1.4, drawWindow: 0.63, fakeOut: 0.8, hearts: 2 } }];
  const TERMS_V = window.TOURNAMENT_TERMS_VERSION || '2026-12-22t', TERMS_KEY = 'sheriffTermsAccepted', POT_KEY = 'sheriffPot', DIFF_KEY = 'sheriffDiff', SELF_KEY = 'sheriffSelfLimit', SELF_COUNT = 'sheriffSelfCount', PEND_KEY = 'sheriffTournamentPending';
  const ls = { get: k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } }, set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} } };
  const termsOk = () => { const t = ls.get(TERMS_KEY); return !!(t && t.v === TERMS_V && t.age18 === true); };
  const gateChk = { dwage: false, dwterms: false, dwregion: false };
  let potSel = [0, 1].includes(+(ls.get(POT_KEY))) ? +(ls.get(POT_KEY)) : 0, diffSel = [0, 1, 2].includes(+(ls.get(DIFF_KEY))) ? +(ls.get(DIFF_KEY)) : 0;
  const today = () => new Date().toISOString().slice(0, 10);
  const selfCount = () => { const c = ls.get(SELF_COUNT); return c && c.d === today() ? c.n : 0; };
  let eth = null, account = null, busy = false, gate = false, run = null, T = null, tOffline = false, result = null, tab = potSel;
  const $ = id => document.getElementById(id);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const short = a => a.slice(0, 6) + '…' + a.slice(-4);
  const fmt = wei => { const s = BigInt(wei).toString().padStart(19, '0'); const i = s.slice(0, -18), f = s.slice(-18, -14).replace(/0+$/, ''); return i + (f ? '.' + f : ''); };
  const dg = v => (+v).toFixed(4).replace(/\.?0+$/, '') || '0';
  const say = (html, err) => { const m = $('dwmsg'); if (m) { m.innerHTML = html; m.className = err ? 'err' : ''; } };
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const css = document.createElement('style');
  css.textContent = '#dwinapp{position:fixed;left:0;right:0;bottom:0;z-index:40;background:#ffd23f;color:#1b1424;font:bold 14px "Courier New",monospace;text-align:center;padding:10px 8px}#dwinapp a{color:#7d1f30}'
+ '#tnet{position:fixed;top:0;left:0;right:0;z-index:30;background:#7d1f30;color:#ffe29a;font:bold 12px "Courier New",monospace;text-align:center;padding:3px 4px}#tnet a{color:#fff}'
+ '#dw{position:fixed;inset:0;z-index:25;display:flex;align-items:center;justify-content:center;background:rgba(27,20,36,.78)}#dw.off{display:none}#dw.mini{inset:auto;right:8px;top:26px;background:none;display:block}'
+ '#dwc{background:rgba(27,20,36,.96);border:3px solid #ffd23f;border-radius:12px;padding:12px 16px;font:14px "Courier New",monospace;color:#fff;max-width:min(560px,94vw);max-height:92vh;overflow:auto;text-align:center}'
+ '#dw.mini #dwc{padding:6px 10px;font-size:12px;max-height:80vh}#dw.mini .big{display:none}'
+ '#dwc h2{margin:0 0 6px;color:#ffe29a;font-size:20px}#dwc button{font:bold 14px "Courier New",monospace;background:#ff7fae;color:#1b1424;border:2px solid #fff;border-radius:8px;padding:7px 12px;margin:5px 3px;cursor:pointer}'
+ '#dwc button:disabled{opacity:.5;cursor:default}#dwc a{color:#ffe29a}#dwc small{color:#a8d4ff}#dwmsg{margin-top:6px;min-height:1.2em}#dwmsg.err{color:#ff9e9e}'
+ '#dwc button.lnk{background:none;border:0;color:#ffe29a;text-decoration:underline;padding:0;margin:0;font:12px "Courier New",monospace}#dwfoot{margin-top:6px;border-top:1px solid #4a4256;padding-top:4px}#dw.mini #dwfoot{display:none}'
+ '#dwc .opt{display:inline-block;min-width:128px;background:#2a1a22;color:#fff;border:2px solid #5a5068;font-size:12px;padding:6px;margin:3px;cursor:pointer;border-radius:6px;vertical-align:top}#dwc .opt.sel{border-color:#ffd23f;background:#3a2a4a}#dwc .opt b{color:#ffe29a}'
+ '#dwc .tabs button{background:#2a1a22;color:#fff;border-color:#5a5068}#dwc .tabs button.sel{background:#ffd23f;color:#1b1424}'
+ '#dwc table.lb{margin:4px auto;border-collapse:collapse;font-size:12px;width:100%}#dwc table.lb td,#dwc table.lb th{padding:1px 5px;text-align:left;border-bottom:1px solid #3a3246}#dwc table.lb tr.pod td{color:#ffe29a}#dwc table.lb tr.me td{background:#3a2a4a;font-weight:bold}'
+ '#dwc .pot{border:1px solid #5a5068;border-radius:8px;padding:6px;margin:6px 0}#dwc .claim{background:#1f4d2e;border:2px solid #7dff9a;border-radius:8px;padding:6px;margin:6px 0}'
+ '#dwc label{display:block;text-align:left;margin:4px 0}#touch #bp{top:34px;left:max(10px,env(safe-area-inset-left));right:auto}'+ '#dwafterbar{display:none;text-align:right;margin:-4px 0 2px}#dw.after-run #dwafterbar{display:block}#dwc #dwafterbar button{font-size:12px;padding:3px 9px;margin:0;background:#2a1a22;color:#ffe29a;border-color:#5a5068}'+ '#dwshowpanel{display:none;position:fixed;left:12px;bottom:12px;z-index:26;font:bold 13px "Courier New",monospace;background:#ff7fae;color:#1b1424;border:2px solid #fff;border-radius:999px;padding:7px 14px;cursor:pointer;box-shadow:0 2px 8px rgba(0,0,0,.5)}'+ '#dw.after-run.panel-hidden #dwshowpanel{display:block}'+ '@media (min-width:900px){#dw.after-run{justify-content:flex-start;align-items:center;padding:26px 0 12px 16px;box-sizing:border-box;background:rgba(16,10,28,.22)}'+ '#dw.after-run #dwc,#dw.after-run #dwc:has(#spSlot){max-width:min(480px,46vw);max-height:calc(100vh - 44px);box-shadow:0 6px 24px rgba(0,0,0,.55)}'+ '#dw.after-run.panel-hidden{background:none;pointer-events:none}#dw.after-run.panel-hidden #dwc{display:none}#dw.after-run.panel-hidden #dwshowpanel{pointer-events:auto}}';
  document.head.appendChild(css);

  // --- wallet discovery / DogeOS sign-in ---
  const DOGEOS_CLIENT_ID = window.DOGEOS_CLIENT_ID || '', DOGEOS_SDK = window.DOGEOS_SDK_URL || 'dogeos-connect.js';
  const CONNECT_BTNS = '<button id="dwx">𝕏 Sign in with X (DogeOS wallet)</button> <button id="dwg">G Sign in with Google (DogeOS wallet)</button><br><button id="dwconnect">Connect Wallet</button>';
  const announced = []; let inMyDoge = false;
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
  const IN_APP = /Twitter|TwitterAndroid|FBAN|FBAV|FB_IAB|FBIOS|Instagram|LinkedInApp|\bLine\/|TikTok|BytedanceWebview|musical_ly|Snapchat|Pinterest|MicroMessenger|Threads|GSA\//i.test(navigator.userAgent);
  function inAppBanner() {
    if (!IN_APP || $('dwinapp')) return; const u = location.href.replace(/^https?:\/\//, '');
    const b = document.createElement('div'); b.id = 'dwinapp';
    b.innerHTML = '⚠ You\'re in an in-app browser — sign-in popups don\'t work here. <b>Open this page in Safari or Chrome</b> (tap ⋯ / share → "Open in browser").'
      + (/Android/i.test(navigator.userAgent) ? ' <a href="intent://' + esc(u) + '#Intent;scheme=https;package=com.android.chrome;end">Open in Chrome</a>' : '') + ' <button id="dwcopy">Copy link</button>';
    document.body.appendChild(b);
    $('dwcopy').onclick = () => { (navigator.clipboard ? navigator.clipboard.writeText(location.href) : Promise.reject()).then(() => { $('dwcopy').textContent = 'Copied!'; }, () => prompt('Copy this link', location.href)); };
  }
  async function connectX(provider) {
    if (!DOGEOS_CLIENT_ID) { say('DogeOS sign-in is not enabled on this page yet. Use Connect Wallet.', true); return; }
    try { say('Opening DogeOS sign-in…'); const sdk = await loadSdk(); const r = await sdk.open(provider); await connect(r.provider, 'DogeOS wallet'); }
    catch (e) { say(isUserCancel(e) ? 'Sign-in cancelled.' : errText(e), true); }
  }
  async function pickWallet() {
    const list = await discover();
    if (list.length <= 1) return connect(list[0] ? list[0].provider : window.ethereum || null);
    const btns = $('dwbtns'); if (!btns) return;
    btns.innerHTML = '<small>Choose a wallet:</small><br>' + list.map((d, i) => '<button id="dwpick' + i + '" data-i="' + i + '">' + esc(d.info.name) + '</button>').join('') + (window.ethereum ? '<br><button id="dwother">Other wallet</button>' : '') + ' <button id="dwback">Back</button>';
    btns.__list = list;
  }
  const ui = document.createElement('div'); ui.id = 'dw';
  ui.innerHTML = '<div id="dwc"><h2 class="big">🤠 Sheriff Pixel — Tournament Pots</h2>'
    + '<div class="big"><small>DogeOS Chikyu <b>TESTNET</b> · test DOGE only, no real value · 18+ · <a href="terms.html" target="_blank" rel="noopener">Terms &amp; Official Rules</a><br>'
    + '<b>Daily Pot</b>: 1 test DOGE per run, new round every UTC day · <b>Weekly Pot</b>: 5 test DOGE per run, new round every UTC week.<br>'
    + 'Every entry fills that round\'s pot. When the round ends, the <b>Top 3 scores split 95%</b> of the pot (50% / 30% / 20%) and the 5% house fee goes to the operator. Play as many times as you like — <b>only your best score counts</b>.<br>'
    + 'Difficulty (<b>Deputy 1x · Sheriff 1.5x · Marshal 2x</b>) multiplies your <b>leaderboard points</b>, not a DOGE payout.<br>'
    + '<b>Score</b> = (100 × colors saved (orbs + freed jars, up to 45) + 5,000 if you beat the High Noon boss + time bonus + 1,000 clean-run bonus if you beat the boss with 0 hits − 500 per hit) × difficulty. Time bonus (boss beaten only): +15 per second faster than 5:00, counted second by second. <b>Marshal</b> has only <b>2 hearts</b>. Even if you die, your run gets a verified score.<br>'
    + 'Winners claim prizes from the contract after the round is finalized. If a round is never finalized, entrants can refund their entries 3 days after it ends.<br>'
    + '🔒 <b>Wallet check:</b> before you pay or claim, your wallet asks you to sign a free message (no transaction) to prove the wallet is yours.</small></div>'
    + '<div id="dwacct"></div><div id="dwclaim"></div><div id="dwbtns">' + CONNECT_BTNS + '</div><div id="dwmsg"></div><div id="dwpots"></div>'
    + '<div class="big"><small>⚠ <b>Risk:</b> skill tournament, not a lottery: no random prize draws, and the boss duel uses the same fixed timing for everyone. Your entry fee goes into the pot; only the top scores of a round win a share. Only play with what you can afford to lose.<br>'
    + 'No test DOGE? <a href="' + FAUCET + '" target="_blank" rel="noopener">Get some from the faucet</a> · <a id="dwcontract" target="_blank" rel="noopener" href="' + EXPLORER + '/address/' + CONTRACT + '">tournament contract</a></small></div>'
    + '<div id="dwfoot"><small><a href="terms.html" target="_blank" rel="noopener">Terms &amp; Official Rules</a> · <a href="terms.html#privacy" target="_blank" rel="noopener">Privacy</a> · <a href="terms.html#responsible" target="_blank" rel="noopener">Responsible play</a> · <button id="dwlimit" class="lnk">Set my daily limit</button> · <a href="https://reics550.github.io/sheriff-pixel/">Free game</a></small></div></div><button id="dwshowpanel" type="button">🏆 Show score &amp; lobby</button>';
  const banner = document.createElement('div'); banner.id = 'tnet';
  banner.innerHTML = '⚠ TESTNET — DogeOS Chikyu (chain 6281971) · test DOGE has no value · <a href="' + FAUCET + '" target="_blank" rel="noopener">faucet</a>';
  document.addEventListener('DOMContentLoaded', () => { document.body.appendChild(banner); document.body.appendChild(ui); inAppBanner(); render(); loadT(); });
  ['keydown', 'keyup', 'pointerdown', 'touchstart'].forEach(ev => ui.addEventListener(ev, e => e.stopPropagation()));

  const rpc = (method, params = []) => eth.request({ method, params });
  function rawErrMsg(e) {
    if (!e) return '';
    if (typeof e === 'string') return e;
    const nested = (e.info && e.info.error && ((e.info.error.data && e.info.error.data.message) || e.info.error.message))
      || (e.error && ((e.error.data && e.error.data.message) || e.error.message))
      || (e.data && e.data.message)
      || e.reason || e.shortMessage || e.message || e.code;
    return String(nested || e);
  }
  function isUserCancel(e) {
    if (!e) return false;
    const codes = [e.code, e.info && e.info.error && e.info.error.code, e.error && e.error.code];
    if (codes.some(c => c === 4001 || c === '4001' || c === -1 || c === '-1' || c === 'ACTION_REJECTED')) return true;
    return /reject|denied|cancel/i.test(rawErrMsg(e));
  }
  async function refreshAccount() { if (!eth) return; try { const a = await rpc('eth_accounts'); const next = (a && a[0]) || null; if (String(next || '').toLowerCase() !== String(account || '').toLowerCase()) account = next; } catch {} }
  const REASON = { terms_required: 'Please accept the current Terms first.', paused: 'Tournament entries are paused by the operator.', region_blocked: 'Paid play isn\'t available in your region.', daily_entry_limit: 'Daily entry limit reached for this wallet — come back tomorrow.',
    round_closed: 'That round is already closed.', entry_finished: 'This entry was already scored.', entry_not_found: 'Entry not found on-chain yet — try again in a few seconds.', unreachable: 'Rewards server unreachable.',
    rpc_error: 'DogeOS testnet RPC hiccup — please try again in a moment.', server_error: 'Tournament server hiccup — please try again in a moment.', UNKNOWN_ERROR: 'Network hiccup with DogeOS testnet — please try again in a moment.',
    bad_pot: 'Invalid pot selected — reload the page.', bad_difficulty: 'Invalid difficulty selected — reload the page.', bad_address: 'Wallet address looks invalid — reconnect your wallet.',
    entry_not_confirmed: 'Entry transaction is not confirmed on-chain yet.', entry_wrong_player: 'That entry belongs to a different wallet.' };
  function errText(e) {
    if (isUserCancel(e)) return 'Transaction rejected in wallet — no DOGE was spent.';
    const m = rawErrMsg(e);
    if (/^lowbal:/.test(m)) { const [, have, need] = m.split(':'); return 'Not enough test DOGE (you have ' + esc(have) + ', need ' + esc(need) + ' + gas). <a href="' + FAUCET + '" target="_blank" rel="noopener">Get test DOGE from the faucet</a>.'; }
    if (/^elig:/.test(m)) { const k = m.slice(5); return esc(REASON[k] || (/^UNKNOWN_ERROR$/i.test(k) ? REASON.UNKNOWN_ERROR : k)) + ' (no DOGE spent)'; }
    if (/self limit/.test(m)) return 'You reached the daily limit you set for yourself (no DOGE spent).';
    if (/insufficient funds|exceeds balance/i.test(m)) return 'Not enough test DOGE for the entry fee and gas. <a href="' + FAUCET + '" target="_blank" rel="noopener">Get test DOGE from the faucet</a>.';
    if (/wrong network|chain mismatch|unsupported chain|switch.*chain/i.test(m)) return 'Please switch your wallet to DogeOS Chikyu testnet (no DOGE spent).';
    if (/nonce/i.test(m)) return 'Wallet transaction nonce is out of sync — wait a moment and try again (no DOGE spent).';
    if (/paused/i.test(m)) return 'Tournament entries are paused by the operator.';
    if (/execution reverted|transaction reverted/i.test(m)) return 'Transaction reverted on-chain — refresh and try again.';
    if (/UNKNOWN_ERROR|could not coalesce|network error|failed to fetch|timed? ?out/i.test(m)) return 'Network hiccup with DogeOS testnet — please try again in a moment (no DOGE spent).';
    return esc(m.slice(0, 160));
  }
  async function ensureChain() {
    const id = await rpc('eth_chainId'); if (String(id).toLowerCase() === CHAIN.chainId) return true;
    try { await rpc('wallet_switchEthereumChain', [{ chainId: CHAIN.chainId }]); }
    catch (e) { if (e.code === 4902 || /unrecognized|not added|unknown chain/i.test(e.message || '')) await rpc('wallet_addEthereumChain', [CHAIN]); else throw e; }
    return String(await rpc('eth_chainId')).toLowerCase() === CHAIN.chainId;
  }
  async function balance() { return account ? BigInt(await rpc('eth_getBalance', [account, 'latest'])) : 0n; }
  const hooked = new WeakSet();
  async function connect(p) {
    eth = (p === undefined ? window.ethereum : p) || null; if (!eth) return render();
    try {
      const accs = await rpc('eth_requestAccounts'); account = accs && accs[0]; if (!account) throw new Error('no account');
      if (!hooked.has(eth)) { hooked.add(eth); eth.on && eth.on('accountsChanged', a => { account = a[0] || null; render(); loadT(); }); eth.on && eth.on('chainChanged', () => render()); }
      let onChain = false; try { onChain = await ensureChain(); } catch (e) { if (!isUserCancel(e)) throw e; }
      if (!onChain) say('Please switch your wallet to DogeOS Chikyu testnet.', true); else say('Connected to DogeOS Chikyu testnet.');
    } catch (e) { await refreshAccount(); say(isUserCancel(e) ? 'Connection request rejected.' : errText(e), true); }
    await loadT(); render();
  }
  async function waitReceipt(hash) { for (let i = 0; i < 120; i++) { const r = await rpc('eth_getTransactionReceipt', [hash]).catch(() => null); if (r) return r; await new Promise(r => setTimeout(r, 1500)); } throw new Error('Timed out waiting for the transaction'); }
  async function verifyOwner(action) {
    const OP = window.SheriffOwnerProof, E = window.ethers; if (!OP || !E) throw Object.assign(new Error('Wallet check unavailable — blocked.'), { ownerProof: 'unavailable' });
    say('🔒 Wallet check: sign the message in your wallet to prove it\'s yours. Free — no transaction.');
    return OP.prove({ request: a => eth.request(a), verifyMessage: E.verifyMessage, account, action: 'enter', runId: null, expectedPlayer: account });
  }
  // --- Render cold starts: retry read-only requests; never repeat wallet payments ---
  const WAKE_TIMEOUT_MS = 120000, WAKE_RETRY_MS = 3000;
  const wakeSleep = ms => new Promise(r => setTimeout(r, ms));
  let waking = false, lastServerOk = 0, wakeInflight = null;
  function setWaking(on) {
    waking = on;
    let b = document.getElementById('dwwaking');
    if (on && document.body) {
      if (!b) {
        b = document.createElement('div'); b.id = 'dwwaking'; b.setAttribute('role', 'status'); b.setAttribute('aria-live', 'polite');
        b.style.cssText = 'position:fixed;top:48px;left:50%;transform:translateX(-50%);z-index:45;width:max-content;max-width:90vw;background:#2a1a22;color:#ffe29a;border:2px solid #ffd23f;border-radius:8px;padding:10px 14px;font:bold 13px "Courier New",monospace;text-align:center;pointer-events:none';
        b.textContent = 'Waking up tournament server… This can take up to a minute. Retrying automatically…';
        document.body.appendChild(b);
      }
    } else if (!on && b) b.remove();
    if (typeof renderPots === 'function' && document.getElementById('dwpots')) renderPots();
  }
  async function timedJson(url, opts = {}, timeout = 65000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeout);
    try {
      const r = await fetch(url, { ...opts, signal: controller.signal });
      const text = await r.text();
      let j = null; try { j = JSON.parse(text); } catch {}
      if (!j || typeof j !== 'object' || [502, 503, 504].includes(r.status)) {
        const e = new Error('Tournament server temporarily unavailable'); e.transient = r.ok || [502, 503, 504].includes(r.status); e.status = r.status; throw e;
      }
      return { r, j };
    } finally { clearTimeout(timer); }
  }
  const isTransient = e => !!e && (e.transient !== false) && (e.transient === true || e.name === 'TypeError' || e.name === 'AbortError');
  function wakeServer() {
    if (wakeInflight) return wakeInflight;
    wakeInflight = (async () => {
      const deadline = Date.now() + WAKE_TIMEOUT_MS;
      const timer = setTimeout(() => setWaking(true), 1500);
      try {
        await apiReady;
        while (Date.now() < deadline) {
          try {
            const { r, j } = await timedJson(API + '/health', { cache: 'no-store' }, Math.min(65000, Math.max(1000, deadline - Date.now())));
            if (r.ok && j.ok) { lastServerOk = Date.now(); return true; }
            if (r.status < 500 && r.status !== 429 && r.status !== 408) return false;
          } catch {}
          setWaking(true);
          if (Date.now() + WAKE_RETRY_MS >= deadline) break;
          await wakeSleep(WAKE_RETRY_MS);
        }
        return false;
      } finally { clearTimeout(timer); setWaking(false); wakeInflight = null; }
    })();
    return wakeInflight;
  }

  const post = async (p, body) => {
    await apiReady;
    if (tOffline || !lastServerOk || Date.now() - lastServerOk > 10 * 60 * 1000) {
      if (!(await wakeServer())) throw new Error('unreachable');
    }
    const send = () => timedJson(API + p, { method: 'POST', headers: { 'content-type': 'application/json', 'X-Pinggy-No-Screen': '1' }, body: JSON.stringify(body) });
    try {
      const { j } = await send(); lastServerOk = Date.now(); return j;
    } catch (e) {
      if (!isTransient(e)) throw e;
      lastServerOk = 0;
      // Only restarting an existing paid entry is safe to repeat automatically.
      // Voucher requests are not replayed here; existing start/finish loops retain their paid entry.
      if (p === '/api/tournament/start' && await wakeServer()) {
        const { j } = await send(); lastServerOk = Date.now(); return j;
      }
      throw e;
    }
  };

  // --- tournament data ---
  let tInflight = null;
  function loadT() {
    if (tInflight) return tInflight;
    tInflight = (async () => {
      const deadline = Date.now() + WAKE_TIMEOUT_MS;
      const timer = setTimeout(() => setWaking(true), 1500);
      try {
        await apiReady;
        let loaded = false;
        while (Date.now() < deadline) {
          try {
            const { r, j } = await timedJson(API + '/api/tournaments' + (account ? '?wallet=' + account : ''), { headers: { 'X-Pinggy-No-Screen': '1' }, cache: 'no-store' }, Math.min(65000, Math.max(1000, deadline - Date.now())));
            if (r.ok && j.ok) { T = j; tOffline = false; lastServerOk = Date.now(); if (j.contract) T.contract = j.contract; T._skew = Math.floor(Date.now() / 1000) - Number(T.chainNow); loaded = true; break; }
            if (r.status < 500 && r.status !== 429 && r.status !== 408) break;
          } catch (e) { if (!isTransient(e)) break; }
          setWaking(true);
          if (Date.now() + WAKE_RETRY_MS >= deadline) break;
          await wakeSleep(WAKE_RETRY_MS);
        }
        if (!loaded) { tOffline = true; lastServerOk = 0; }
      } catch { tOffline = true; lastServerOk = 0; }
      finally { clearTimeout(timer); setWaking(false); }
      renderPots(); renderClaim();
    })();
    return tInflight.finally(() => { tInflight = null; });
  }
  setInterval(() => { if (!run && !busy) loadT(); tick(); }, 30000);
  setInterval(tick, 1000);
  function tick() { document.querySelectorAll('[data-end]').forEach(el => { const s = Math.max(0, +el.dataset.end - (Math.floor(Date.now() / 1000) - ((T && T._skew) || 0))); const d = Math.floor(s / 86400), h = Math.floor(s % 86400 / 3600), m = Math.floor(s % 3600 / 60), x = s % 60; el.textContent = (d ? d + 'd ' : '') + String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(x).padStart(2, '0'); }); }
  const cd = end => '<span data-end="' + end + '">…</span>';
  function lbTable(pot) {
    const rows = (pot.leaderboard || []);
    if (!rows.length) return '<small>No scored runs yet this round — be the first!</small>';
    const pays = pot.projectedPayoutsDoge || [];
    return '<table class="lb"><tr><th>#</th><th>Player</th><th>Best score</th><th>Prize now</th></tr>' + rows.map(r => {
      const me = account && r.player.toLowerCase() === account.toLowerCase();
      const share = r.rank <= pays.length ? dg(pays[r.rank - 1]) : '—';
      return '<tr class="' + (r.rank <= 3 ? 'pod ' : '') + (me ? 'me' : '') + '"><td>' + r.rank + (r.rank === 1 ? ' 🥇' : r.rank === 2 ? ' 🥈' : r.rank === 3 ? ' 🥉' : '') + '</td><td>' + short(r.player) + (me ? ' (you)' : '') + '</td><td>' + (r.scored ? r.score.toLocaleString() + (r.difficultyName ? ' <small>' + esc(r.difficultyName) + '</small>' : '') : '<small>no score yet</small>') + '</td><td>' + share + '</td></tr>';
    }).join('') + '</table>';
  }
  function renderPots() {
    const el = $('dwpots'); if (!el) return;
    if (run) { el.innerHTML = ''; return; }
    if (waking && !run) { el.innerHTML = '<div class="pot" id="dwwaking-lobby"><b>Waking up tournament server…</b><br><small>This can take up to a minute. The pots will load automatically.</small></div>'; return; }
    if (!T) { el.innerHTML = tOffline ? '<div class="pot" id="dwtoffline"><b style="color:#ff9e9e">Tournament server offline</b><br><small>Can\'t load the pots right now.</small><br><button id="dwtrefresh">Refresh</button></div>' : '<small>Loading tournament pots…</small>'; return; }
    const p = T.pots[tab] || T.pots[0];
    let h = '<div class="tabs"><button id="dwtab0" class="' + (tab === 0 ? 'sel' : '') + '">Daily Pot · 1 ' + COIN + '</button><button id="dwtab1" class="' + (tab === 1 ? 'sel' : '') + '">Weekly Pot · 5 ' + COIN + '</button></div>';
    h += '<div class="pot" id="dwpot' + p.potType + '"><b style="color:#ffe29a">' + esc(p.name) + '</b> · entry ' + esc(p.entryFeeDoge) + ' ' + COIN + ' per run · round #' + p.roundId + '<br>'
      + 'Pot: <b>' + dg(p.potDoge) + '</b> ' + COIN + ' · players: <b>' + p.uniquePlayers + '</b> · entries: ' + p.totalEntries + ' · ends in <b>' + cd(p.roundEnd) + '</b><br>'
      + '<small>Split: ' + esc(p.split) + (p.paused ? ' · <b style="color:#ff9e9e">entries paused</b>' : '') + '</small>'
      + (account && p.me ? '<br>Your best: <b>' + (p.me.bestScore == null ? '—' : p.me.bestScore.toLocaleString()) + '</b> · your rank: <b>' + (p.me.rank == null ? '—' : '#' + p.me.rank) + '</b> · your entries: ' + p.me.entries : '')
      + '<br><b>Top 10</b> <small>(top 3 win)</small><br>' + lbTable(p) + '</div>';
    const rec = T.recent || [];
    h += '<div class="pot" id="dwrecent"><b>Last winners</b>' + (rec.length ? rec.map(r => '<br><small>' + esc(r.name || (r.potType ? 'Weekly Pot' : 'Daily Pot')) + ' round #' + r.roundId + ' · pot ' + dg(r.potDoge) + ': ' + ((r.winners || []).length ? r.winners.map(w => '#' + w.rank + ' ' + short(w.player) + ' (' + w.score.toLocaleString() + ' pts) → ' + dg(w.payoutDoge)).join(' · ') : 'no players') + (r.txHash ? ' · <a target="_blank" rel="noopener" href="' + EXPLORER + '/tx/' + r.txHash + '">tx</a>' : '') + '</small>').join('') : '<br><small>No finished rounds yet.</small>') + '</div>';
    el.innerHTML = h; tick();
  }
  function renderClaim() {
    const el = $('dwclaim'); if (!el) return;
    if (!account || !T || run) { el.innerHTML = ''; return; }
    let h = '';
    if (T.claimableWei && BigInt(T.claimableWei) > 0n) h += '<div class="claim" id="dwclaimbox">🏆 You have <b>' + fmt(T.claimableWei) + ' ' + COIN + '</b> to claim from finished rounds!<br><button id="dwclaimbtn"' + (busy ? ' disabled' : '') + '>Claim Winnings</button></div>';
    (T.refundable || []).forEach(r => { h += '<div class="claim">Round #' + r.roundId + ' of the ' + (r.potType ? 'Weekly' : 'Daily') + ' Pot was never finalized — you can take back your ' + dg(r.paidDoge) + ' ' + COIN + '.<br><button class="dwrefund" data-pot="' + r.potType + '" data-round="' + r.roundId + '">Refund my entries</button></div>'; });
    el.innerHTML = h;
  }

  function gateCard() {
    return '<div style="text-align:left;margin:6px 0"><b style="color:#ffe29a">Before your first paid game</b>'
      + '<label><input type="checkbox" id="dwage"' + (gateChk.dwage ? ' checked' : '') + '> I am <b>18 or older</b> (or the age of majority where I live, if higher).</label>'
      + '<label><input type="checkbox" id="dwterms"' + (gateChk.dwterms ? ' checked' : '') + '> I have read and accept the <a href="terms.html" target="_blank" rel="noopener">Terms of Use &amp; Official Rules</a> (skill tournament, Daily/Weekly pots, 5% house fee, Top 3 split) and the <a href="terms.html#privacy" target="_blank" rel="noopener">privacy note</a>.</label>'
      + '<label><input type="checkbox" id="dwregion"' + (gateChk.dwregion ? ' checked' : '') + '> Paid play is legal where I am, and I\'m not in a blocked region.</label>'
      + '<small>Saved on this device (version ' + esc(TERMS_V) + '). Testnet: test DOGE has no value.</small></div><button id="dwgateok">Continue</button> <button id="dwgateno">Cancel</button>';
  }
  function lobby() {
    const pot = POTS[potSel], d = DIFFS[diffSel], selfLim = ls.get(SELF_KEY);
    const pend = pendingFor();
    let h = '';
    if (result) h += '<div class="dwafterbar" id="dwafterbar"><button id="dwhidepanel" type="button" title="Hide this panel to see the game screen">◀ Hide panel</button></div>' + resultCard();
    if (pend) h += '<div class="pot" id="dwpending">You have a paid entry (#' + esc(pend.entryId) + ', ' + esc(POTS[pend.potType].name) + ', ' + esc(DIFFS[pend.difficulty].name) + ') that hasn\'t been played/scored yet.<br><button id="dwresume">Play this entry</button></div>';
    h += '<div><b>1. Choose a pot</b><br>' + POTS.map(p => '<span class="opt' + (p.potType === potSel ? ' sel' : '') + '" data-pot="' + p.potType + '" id="dwpotpick' + p.potType + '"><b>' + p.name + '</b><br>' + p.fee + ' ' + COIN + ' per run<br><small>' + p.len + '</small></span>').join('') + '</div>';
    h += '<div class="spRow"><div class="spDiffCol"><b>2. Choose difficulty</b><br>' + DIFFS.map(x => '<span class="opt' + (x.difficulty === diffSel ? ' sel' : '') + '" data-diff="' + x.difficulty + '" id="dwdiff' + x.difficulty + '"><b>' + x.name + '</b><br>score ' + x.mult + '<br><small>' + x.label + '</small></span>').join('')
      + '<br><small>Difficulty multiplies your <b>leaderboard points</b>, not a DOGE payout. The entry fee depends only on the pot.</small></div><div id="spSlot"></div></div>';
    const blocked = selfLim && selfCount() >= selfLim;
    h += '<button id="dwpay"' + (busy || blocked || !T || (T && T.pots[potSel] && T.pots[potSel].paused) ? ' disabled' : '') + '>Enter ' + pot.name + ' — ' + pot.fee + ' ' + COIN + ' (' + d.name + ' ' + d.mult + ')</button>';
    if (blocked) h += '<br><small style="color:#ff9e9e">Your own daily limit (' + selfLim + ' paid games) is reached.</small>';
    if (T && T.pots[potSel]) h += '<br><small>Entries today (all pots): ' + (T.entryLimit ? '' : '') + 'limit ' + (ls.get(SELF_KEY) ? 'your ' + ls.get(SELF_KEY) + '/day · ' : '') + '20 per wallet per UTC day</small>';
    h += ' <button id="dwtrefresh" class="lnk">Refresh pots</button>';
    return h;
  }
  function resultCard() {
    const r = result; if (r.error) return '<div class="pot" id="dwresult"><b style="color:#ff9e9e">Run not scored: ' + esc(REASON[r.error] || r.error) + '</b><br><button id="dwretryfinish">Retry submitting</button></div>';
    const b = r.breakdown;
    return '<div class="pot" id="dwresult"><b style="color:#ffe29a">' + (b.bossDefeated ? '🏆 Boss defeated!' : r.died ? '💀 You died — run scored' : 'Run scored') + '</b> · ' + esc(POTS[r.potType].name) + ' round #' + r.roundId
      + '<table class="lb"><tr><td>Colors saved ' + b.orbs + ' × 100</td><td>+' + b.orbPoints + '</td></tr><tr><td>Boss bonus</td><td>+' + b.bossBonus + '</td></tr><tr><td>Time bonus (' + b.timeSec + 's)</td><td>+' + b.timeBonus + '</td></tr><tr><td>Clean-run bonus (boss + 0 hits)</td><td>+' + (b.cleanBonus || 0) + '</td></tr><tr><td>Hits ' + b.hits + ' × 500</td><td>−' + b.hitPenalty + '</td></tr>'
      + '<tr><td>Base points</td><td>' + r.baseScore + '</td></tr><tr><td>' + esc(r.difficultyName) + ' multiplier</td><td>×' + (r.multX100 / 100) + '</td></tr><tr><td><b>Verified score</b></td><td><b>' + r.score.toLocaleString() + '</b></td></tr></table>'
      + (r.newBest ? '<b style="color:#7dff9a">New personal best!</b>' : 'Your best this round: <b>' + r.bestScore.toLocaleString() + '</b>') + ' · rank <b>#' + r.rank + '</b> of ' + r.players + '<br><button id="dwresclose">Back to lobby</button></div>';
  }
  const pendingFor = () => { const p = ls.get(PEND_KEY); return p && account && p.player.toLowerCase() === account.toLowerCase() && !p.done ? p : null; };

  function syncAfterRun() {
    const after = !!result && !run && !ui.classList.contains('mini');
    if (!after) panelHidden = false;
    ui.classList.toggle('after-run', after); ui.classList.toggle('panel-hidden', after && panelHidden);
  }
  async function render() { try { await renderMain(); } finally { syncAfterRun(); } }
  async function renderMain() {
    const btns = $('dwbtns'), acct = $('dwacct'); if (!btns) return;
    renderPots(); renderClaim();
    if (!eth) { acct.innerHTML = ''; btns.innerHTML = isMobile ? '<small>No wallet found. Open this page in your wallet app\'s in-app browser (MetaMask, MyDoge…):</small><br><button id="dwmm">Open in MetaMask</button>' : '<small>No wallet found. Install MetaMask or MyDoge (or another EVM wallet), then reload.</small><br><button id="dwconnect">Retry</button>'; btns.innerHTML = CONNECT_BTNS.replace('Connect Wallet', 'Connect Wallet') + '<br>' + (isMobile ? '<button id="dwmm">Open in MetaMask</button>' : ''); if (inMyDoge) btns.innerHTML = connectBtns(); return; }
    if (!account) { acct.innerHTML = ''; btns.innerHTML = connectBtns(); return; }
    let ok = false; try { ok = String(await rpc('eth_chainId')).toLowerCase() === CHAIN.chainId; } catch {}
    if (!ok) { acct.innerHTML = '<b>' + short(account) + '</b> · <span style="color:#ff9e9e">wrong network</span> · <button id="dwdisconnect">Disconnect</button>'; btns.innerHTML = '<button id="dwswitch">Switch to DogeOS Chikyu testnet</button>'; return; }
    let bal = 0n; try { bal = await balance(); } catch {}
    acct.innerHTML = '<b title="' + account + '">' + short(account) + '</b> · ' + fmt(bal) + ' test DOGE · <button id="dwdisconnect">Disconnect</button>';
    if (gate) { btns.innerHTML = gateCard(); return; }
    if (run) { btns.innerHTML = '<small>Entry #' + esc(run.entryId) + ' · ' + esc(POTS[run.potType].name) + ' · ' + esc(DIFFS[run.difficulty].name) + ' (' + DIFFS[run.difficulty].mult + ' score) — get the highest score you can!</small><br><button id="dwquit">Quit run (submit current score)</button> <button class="big" id="dwshow">Lobby</button>'; return; }
    btns.innerHTML = lobby();
  }

  async function pay(resume) {
    if (busy) return; busy = true; render();
    try {
      if (!(await ensureChain())) throw new Error('Wrong network');
      if (!termsOk()) { gate = true; busy = false; render(); return; }
      if (resume) { run = resume; await beginRun(); busy = false; return; }
      const selfLim = ls.get(SELF_KEY); if (selfLim && selfCount() >= selfLim) throw new Error('self limit');
      if (!T) { await loadT(); if (!T) throw new Error('elig:unreachable'); }
      const fee = BigInt(POTS[potSel].fee) * 10n ** 18n;
      const gasBuf = 2n * 10n ** 15n;
      const curBal = await balance();
      if (curBal < fee + gasBuf) throw new Error('lowbal:' + fmt(curBal) + ':' + POTS[potSel].fee);
      let v = null; try { v = await post('/api/tournament/enter-voucher', { player: account, potType: potSel, difficulty: diffSel, ageConfirmed: true, termsVersion: TERMS_V }); } catch {}
      if (!v) throw new Error('elig:unreachable'); if (!v.ok) throw new Error('elig:' + v.error);
      if (String(v.player).toLowerCase() !== account.toLowerCase() || v.potType !== potSel || v.difficulty !== diffSel || String(v.contract).toLowerCase() !== CONTRACT) throw new Error('Entry pass mismatch — reload the page.');
      if (BigInt(v.feeWei) !== fee) throw new Error('Entry fee mismatch — reload the page.');
      const data = window.ethers.Interface.from(['function enter(uint8,uint64,uint8,uint256,uint64,uint8,bytes8,bytes) payable returns (uint256)']).encodeFunctionData('enter', [v.potType, v.roundId, v.difficulty, v.nonce, v.deadline, v.flags, v.region, v.sig]);
      await verifyOwner('enter');
      say('✔ Wallet verified. Confirm the entry payment in your wallet…');
      const hash = await rpc('eth_sendTransaction', [{ from: account, to: CONTRACT, value: '0x' + fee.toString(16), data }]);
      say('Entry sent — waiting for confirmation… <a href="' + EXPLORER + '/tx/' + hash + '" target="_blank" rel="noopener">view tx</a>');
      const rc = await waitReceipt(hash);
      if (rc.status !== '0x1' && rc.status !== 1) throw new Error('Entry transaction reverted');
      const iface = window.ethers.Interface.from(['event Entered(uint8 indexed potType, uint64 indexed roundId, address indexed player, uint8 difficulty, uint256 entryId, uint256 amount)']);
      let entryId = null;
      for (const l of rc.logs) { if (l.address.toLowerCase() !== CONTRACT) continue; try { const e = iface.parseLog({ topics: l.topics, data: l.data }); if (e && e.name === 'Entered') entryId = e.args.entryId.toString(); } catch {} }
      if (!entryId) throw new Error('Entered event not found');
      run = { entryId, txHash: hash, potType: v.potType, roundId: Number(v.roundId), difficulty: v.difficulty, player: account };
      ls.set(PEND_KEY, run);
      const sc = ls.get(SELF_COUNT); ls.set(SELF_COUNT, { d: today(), n: (sc && sc.d === today() ? sc.n : 0) + 1 });
      await beginRun();
    } catch (e) { await refreshAccount(); say((e && e.ownerProof ? '🔒 ' + e.message : null) || errText(e), true); }
    busy = false; render();
  }
  async function beginRun() {
    result = null; run.session = null;
    let startErr = null;
    for (let i = 0; i < 4 && !run.session; i++) { try { const s = await post('/api/tournament/start', { player: account, entryId: run.entryId, txHash: run.txHash, ageConfirmed: true, termsVersion: TERMS_V }); if (s.ok) run.session = s; else { startErr = s.error; if (s.error === 'entry_finished') { say('Entry not accepted: ' + esc(REASON[s.error] || s.error), true); ls.set(PEND_KEY, null); run = null; return; } break; } } catch { apiReady = refreshApi(); await new Promise(r => setTimeout(r, 2000)); } }
    if (!run.session) { // never start a paid run without a server session: its score would be rejected (time_mismatch). Keep the paid entry so it can be retried.
      ls.set(PEND_KEY, run); run = null; ui.className = '';
      say('Your entry is paid ✔, but the run couldn\'t be started yet' + (startErr ? ' (' + esc(REASON[startErr] || startErr) + ')' : ' (tournament server unreachable)') + '. No extra DOGE is needed — press <b>Play this entry</b> to retry.', true);
      await render(); return;
    }
    say('Paid ✔ — go, Sheriff!'); ui.className = 'mini'; await render(); window.SheriffGame && window.SheriffGame.startGame();
  }
  let finishing = false, lastStats = null, panelHidden = false;
  async function finishRun(stats) {
    if (!run || finishing) return; finishing = true; lastStats = stats;
    const r0 = run;
    try {
      if (!r0.session) { try { const s = await post('/api/tournament/start', { player: account, entryId: r0.entryId, txHash: r0.txHash, ageConfirmed: true, termsVersion: TERMS_V }); if (s.ok) r0.session = s; } catch {} }
      if (!r0.session) throw new Error('unreachable');
      const body = { token: r0.session.token, address: account, orbs: stats.orbs | 0, hits: stats.hits, timeMs: Math.round(stats.time * 1000), bossDefeated: !!stats.bossDefeated, died: !!stats.died, quit: !!stats.quit };
      let j = null; for (let i = 0; i < 3 && !j; i++) { try { j = await post('/api/tournament/finish', body); } catch { apiReady = refreshApi(); await new Promise(r => setTimeout(r, 2000)); } }
      if (!j) throw new Error('unreachable');
      result = j.ok ? j : { error: j.error };
      if (j.ok || j.error === 'entry_finished' || j.error === 'round_closed') { ls.set(PEND_KEY, null); run = null; }
    } catch (e) { result = { error: 'unreachable' }; }
    finishing = false; ui.className = ''; panelHidden = false;
    const playedPot = +(result && result.potType != null ? result.potType : r0.potType); if (playedPot === 0 || playedPot === 1) tab = playedPot;
    await loadT(); render();
    if (result && !result.error) say('Verified score: <b>' + result.score.toLocaleString() + '</b>' + (result.newBest ? ' — new personal best!' : ''));
  }
  async function sendTx(data, label) {
    busy = true; render();
    try { if (!(await ensureChain())) throw new Error('Wrong network'); await verifyOwner(label); say('Confirm in your wallet…');
      const hash = await rpc('eth_sendTransaction', [{ from: account, to: CONTRACT, data }]); say('Sent — waiting… <a target="_blank" rel="noopener" href="' + EXPLORER + '/tx/' + hash + '">view tx</a>');
      const rc = await waitReceipt(hash); if (rc.status !== '0x1' && rc.status !== 1) throw new Error('Transaction reverted'); say(label === 'claim' ? '✔ Winnings claimed!' : '✔ Refund credited — press Claim Winnings to withdraw it.');
    } catch (e) { say((e && e.ownerProof ? '🔒 ' + e.message : null) || errText(e), true); }
    busy = false; await loadT(); render();
  }

  ui.addEventListener('click', async e => {
    const t = e.target.closest('button,span.opt,input'); if (!t) return;
    const id = t.id;
    if (t.matches('span.opt')) { if (run || busy) return; if (t.dataset.pot != null) { potSel = +t.dataset.pot; tab = potSel; ls.set(POT_KEY, potSel); } if (t.dataset.diff != null) { diffSel = +t.dataset.diff; ls.set(DIFF_KEY, diffSel); } render(); return; }
    if (id === 'dwtab0' || id === 'dwtab1') { tab = +id.slice(5); renderPots(); return; }
    if (t.matches('input[type=checkbox]')) { gateChk[id] = t.checked; return; }
    if (id === 'dwx') return connectX(); if (id === 'dwg') return connectX('google');
    if (id === 'dwconnect') return pickWallet();
    if (id && id.startsWith('dwpick')) { const l = $('dwbtns').__list || []; return connect(l[+t.dataset.i] && l[+t.dataset.i].provider); }
    if (id === 'dwother') return connect(window.ethereum); if (id === 'dwback') return render();
    if (id === 'dwswitch') { try { await ensureChain(); } catch {} return render(); }
    if (id === 'dwdisconnect') { account = null; say('Disconnected.'); render(); loadT(); return; }
    if (id === 'dwgateok') { const ok = ['dwage', 'dwterms', 'dwregion'].every(k => $(k) && $(k).checked); if (!ok) { say('Please tick all three boxes to continue.', true); return; } ls.set(TERMS_KEY, { v: TERMS_V, age18: true, at: Date.now() }); gate = false; say(''); render(); return; }
    if (id === 'dwgateno') { gate = false; say(''); render(); return; }
    if (id === 'dwlimit') { const cur = ls.get(SELF_KEY); const v = prompt('Responsible play: max paid games per day on this device (empty = no limit)', cur || ''); if (v !== null) { const n = parseInt(v, 10); ls.set(SELF_KEY, n > 0 ? n : null); say(n > 0 ? 'Daily limit set: ' + n + ' paid game(s).' : 'Daily limit removed.'); render(); } return; }
    if (id === 'dwtrefresh') { say('Refreshing…'); apiReady = refreshApi(); await loadT(); say(tOffline ? 'Tournament server still offline.' : 'Pots updated.'); render(); return; }
    if (id === 'dwpay') return pay();
    if (id === 'dwresume') { const p = pendingFor(); if (p) return pay(Object.assign({}, p)); return; }
    if (id === 'dwquit') { if (confirm('Quit this run? Your score so far will be submitted.')) { const s = window.SheriffGame && window.SheriffGame.snapshot ? window.SheriffGame.snapshot() : { balls: 0, time: 0, hits: 0 }; window.SheriffGame && window.SheriffGame.stop(); ui.className = ''; finishRun({ orbs: (s.saved != null ? s.saved : s.balls), hits: Math.min(s.hits || 0, 2), time: s.time || 0, quit: true }); } return; }
    if (id === 'dwshow') { ui.className = ''; return; }
    if (id === 'dwresclose') { result = null; panelHidden = false; render(); return; }
    if (id === 'dwhidepanel') { panelHidden = true; syncAfterRun(); return; }
    if (id === 'dwshowpanel') { panelHidden = false; syncAfterRun(); return; }
    if (id === 'dwretryfinish') { if (lastStats) { run = run || ls.get(PEND_KEY); finishRun(lastStats); } return; }
    if (id === 'dwclaimbtn') return sendTx(window.ethers.Interface.from(['function claim()']).encodeFunctionData('claim', []), 'claim');
    if (t.classList.contains('dwrefund')) return sendTx(window.ethers.Interface.from(['function refundExpiredRound(uint8,uint64)']).encodeFunctionData('refundExpiredRound', [+t.dataset.pot, +t.dataset.round]), 'refund');
    if (id === 'dwmm') location.href = 'https://metamask.app.link/dapp/' + location.host + location.pathname;
  });

  window.SheriffRewards = {
    get api() { return API; }, set api(v) { API = v; },
    get difficulty() { const x = DIFFS[run ? run.difficulty : diffSel]; return Object.assign({}, x.d, { name: x.name, mult: x.multX100 }); },
    termsOk,
    onStart() { if (!run) { ui.className = ''; say('Enter a tournament pot first.', true); render(); return false; } ui.className = 'mini'; run.started = true; return true; },
    onEnd(s) { setTimeout(() => finishRun({ orbs: (s.saved != null ? s.saved : s.balls), hits: s.hits, time: s.time, bossDefeated: s.bossDefeated === true }), 1200); },
    onFail(info) { const i = info || {}; setTimeout(() => finishRun({ orbs: (i.saved != null ? i.saved : i.balls) | 0, hits: i.hits == null ? 3 : i.hits, time: i.time || 0, died: true }), 1200); },
    get run() { return run; }, get account() { return account; }, get tournaments() { return T; }, get result() { return result; },
  };
  (function bootWallet() {
    let done = false;
    const finish = md => { if (done) return; done = true; inMyDoge = !!md;
      if (md) { const p = (myDogeEntry() && myDogeEntry().provider) || window.ethereum; if (p && !account) { eth = p; render(); } return; }
      if (window.ethereum) { eth = window.ethereum; eth.request({ method: 'eth_accounts' }).then(a => { if (a && a[0]) connect(window.ethereum); }).catch(() => {}); } };
    const t = setTimeout(() => finish(!!myDogeEntry()), 500);
    window.addEventListener('eip6963:announceProvider', ev => { if (isMyDogeInfo(ev.detail && ev.detail.info)) { clearTimeout(t); finish(true); } });
    window.dispatchEvent(new Event('eip6963:requestProvider'));
  })();
})();
