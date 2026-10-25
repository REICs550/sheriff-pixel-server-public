// Sheriff Pixel — TESTNET pay-to-play dApp client (DogeOS Chikyu testnet, chain 6281971). Test DOGE has no value.
// Flow: Connect Wallet (EIP-1193) -> switch/add DogeOS Chikyu -> Pay entry fee via SheriffArcade.enter() -> play ->
// backend verifies the run + score and calls complete(runId, stars) -> reward lands in the player's wallet.
(function () {
  const q = new URLSearchParams(location.search);
  const ARCADE = (window.ARCADE_ADDRESS || '').toLowerCase();
  let API = (q.get('rewards') || window.REWARDS_API || (location.protocol.startsWith('http') ? location.origin : 'http://localhost:8787')).replace(/\/$/, '');
  if (window.REWARDS_API_JSON && !q.get('rewards')) fetch(window.REWARDS_API_JSON + '?t=' + Date.now(), { cache: 'no-store' }).then(r => r.json()).then(j => { if (/^https:\/\//.test(j.api)) { API = j.api.replace(/\/$/, ''); window.SheriffRewards.api = API; } }).catch(() => {});
  const EXPLORER = 'https://blockscout.testnet.dogeos.com', FAUCET = 'https://faucet.testnet.dogeos.com';
  const CHAIN = { chainId: '0x5fdaf3', chainName: 'DogeOS Chikyu Testnet', nativeCurrency: { name: 'Doge', symbol: 'DOGE', decimals: 18 }, rpcUrls: ['https://rpc.testnet.dogeos.com/'], blockExplorerUrls: [EXPLORER] };
  const SEL = { enter: '0xe97dcb62', entryFee: '0x072ea61c', paused: '0x5c975abb', available: '0x48a0d754', maxReward: '0x66a78e6c' };
  const RUN_STARTED = '0x8279b986fcf73126dd2ae7f66849bf28a0a143831f7509ef40dbfb9e345defc0';
  let eth = null, account = null, run = null, session = null, fee = null, busy = false;
  const fmt = wei => { const s = BigInt(wei).toString().padStart(19, '0'); const i = s.slice(0, -18), f = s.slice(-18, -14).replace(/0+$/, ''); return i + (f ? '.' + f : ''); };
  const short = a => a.slice(0, 6) + '…' + a.slice(-4);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const css = document.createElement('style');
  css.textContent = `#tnet{position:fixed;top:0;left:0;right:0;z-index:30;background:#7d1f30;color:#ffe29a;font:bold 12px "Courier New",monospace;text-align:center;padding:3px 4px}
#tnet a{color:#fff}
#dw{position:fixed;inset:0;z-index:25;display:flex;align-items:center;justify-content:center;background:rgba(27,20,36,.78)}
#dw.off{display:none}#dw.mini{inset:auto;right:8px;top:26px;background:none;display:block}
#dwc{background:rgba(27,20,36,.96);border:3px solid #ffd23f;border-radius:12px;padding:14px 18px;font:14px "Courier New",monospace;color:#fff;max-width:min(440px,92vw);text-align:center}
#dw.mini #dwc{padding:6px 10px;font-size:12px}#dw.mini .big{display:none}
#dwc h2{margin:0 0 6px;color:#ffe29a;font-size:20px}#dwc button{font:bold 15px "Courier New",monospace;background:#ff7fae;color:#1b1424;border:2px solid #fff;border-radius:8px;padding:8px 14px;margin:6px 3px;cursor:pointer}
#dwc button:disabled{opacity:.5;cursor:default}#dwc a{color:#ffe29a}#dwc small{color:#a8d4ff}#dwmsg{margin-top:6px;min-height:1.2em}#dwmsg.err{color:#ff9e9e}`;
  document.head.appendChild(css);
  const ui = document.createElement('div'); ui.id = 'dw';
  ui.innerHTML = `<div id="dwc"><h2 class="big">🤠 Sheriff Pixel — Pay to Play</h2>
<div class="big"><small>DogeOS Chikyu <b>TESTNET</b> · test DOGE only, no real value.<br>Pay the entry fee, finish the level, and the arcade contract pays your reward straight to your wallet.</small></div>
<div id="dwacct"></div><div id="dwbtns"><button id="dwconnect">Connect Wallet</button></div><div id="dwmsg"></div>
<div class="big"><small>No test DOGE? <a href="${FAUCET}" target="_blank" rel="noopener">Get some from the faucet</a> · <a id="dwcontract" target="_blank" rel="noopener" href="${EXPLORER}/address/${ARCADE}">contract</a></small></div></div>`;
  const banner = document.createElement('div'); banner.id = 'tnet';
  banner.innerHTML = `⚠ TESTNET — DogeOS Chikyu (chain 6281971) · test DOGE has no value · <a href="${FAUCET}" target="_blank" rel="noopener">faucet</a>`;
  document.addEventListener('DOMContentLoaded', () => { document.body.appendChild(banner); document.body.appendChild(ui); render(); });
  ['keydown', 'keyup', 'pointerdown', 'touchstart'].forEach(ev => ui.addEventListener(ev, e => e.stopPropagation()));
  const $ = id => document.getElementById(id);
  const say = (html, err) => { const m = $('dwmsg'); if (m) { m.innerHTML = html; m.className = err ? 'err' : ''; } };
  const isMobile = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
  const rpc = (method, params = []) => eth.request({ method, params });
  const call = data => rpc('eth_call', [{ to: ARCADE, data }, 'latest']);
  function errText(e) {
    if (e && (e.code === 4001 || /reject|denied|cancel/i.test(e.message || ''))) return 'Transaction rejected in wallet — no DOGE was spent.';
    const m = (e && (e.data?.message || e.message)) || String(e);
    if (/pool low/.test(m)) return 'Reward pool is low right now — try later (no DOGE spent).';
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
  async function render(extra) {
    const btns = $('dwbtns'), acct = $('dwacct'); if (!btns) return;
    if (!eth) {
      acct.innerHTML = '';
      btns.innerHTML = isMobile
        ? `<small>No wallet found. Open this page in your wallet app's in-app browser (MetaMask, MyDoge…):</small><br><button id="dwmm">Open in MetaMask</button>`
        : `<small>No wallet found. Install MetaMask or MyDoge (or another EVM wallet), then reload.</small><br><button id="dwconnect">Retry</button>`;
      return;
    }
    if (!account) { acct.innerHTML = ''; btns.innerHTML = `<button id="dwconnect">Connect Wallet</button>`; return; }
    let ok = false; try { ok = String(await rpc('eth_chainId')).toLowerCase() === CHAIN.chainId; } catch {}
    if (!ok) { acct.innerHTML = `<b>${short(account)}</b> · <span style="color:#ff9e9e">wrong network</span>`; btns.innerHTML = `<button id="dwswitch">Switch to DogeOS Chikyu testnet</button>`; return; }
    let bal = 0n; try { bal = await balance(); } catch {}
    if (fee == null) try { fee = BigInt(await call(SEL.entryFee)); } catch {}
    acct.innerHTML = `<b title="${account}">${short(account)}</b> · ${fmt(bal)} test DOGE` + (extra || '');
    const feeTxt = fee != null ? fmt(fee) : '1';
    if (run) btns.innerHTML = `<small>Run #${esc(run.runId)} paid — play!</small>`;
    else btns.innerHTML = `<button id="dwpay" ${busy ? 'disabled' : ''}>Pay ${feeTxt} test DOGE to play</button>` + (bal < (fee || 0n) ? `<br><small>Balance too low — <a href="${FAUCET}" target="_blank" rel="noopener">faucet</a></small>` : '');
  }
  async function connect() {
    eth = window.ethereum || null; if (!eth) return render();
    try {
      const accs = await rpc('eth_requestAccounts'); account = accs && accs[0]; if (!account) throw new Error('no account');
      eth.on?.('accountsChanged', a => { account = a[0] || null; run = null; render(); });
      eth.on?.('chainChanged', () => { fee = null; render(); });
      if (!(await ensureChain())) say('Please switch your wallet to DogeOS Chikyu testnet.', true); else say('Connected to DogeOS Chikyu testnet.');
    } catch (e) { say(e.code === 4001 ? 'Connection request rejected.' : errText(e), true); }
    render();
  }
  async function waitReceipt(hash) {
    for (let i = 0; i < 120; i++) { const r = await rpc('eth_getTransactionReceipt', [hash]).catch(() => null); if (r) return r; await new Promise(r => setTimeout(r, 1500)); }
    throw new Error('Timed out waiting for the transaction');
  }
  async function pay() {
    if (busy) return; busy = true; render();
    try {
      if (!(await ensureChain())) throw new Error('Wrong network');
      fee = BigInt(await call(SEL.entryFee));
      if (BigInt(await call(SEL.paused))) throw new Error('paused');
      if ((await balance()) < fee) throw new Error('insufficient funds');
      say('Confirm the entry payment in your wallet…');
      const hash = await rpc('eth_sendTransaction', [{ from: account, to: ARCADE, value: '0x' + fee.toString(16), data: SEL.enter }]);
      say(`Entry sent — waiting for confirmation… <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">view tx</a>`);
      const rc = await waitReceipt(hash);
      if (rc.status !== '0x1' && rc.status !== 1) throw new Error('Entry transaction reverted');
      const log = rc.logs.find(l => l.address.toLowerCase() === ARCADE && l.topics[0] === RUN_STARTED);
      if (!log) throw new Error('RunStarted event not found');
      run = { runId: BigInt(log.topics[1]).toString(), entryTx: hash };
      say(`Paid ✔ <a href="${EXPLORER}/tx/${hash}" target="_blank" rel="noopener">entry tx</a> — go, Sheriff!`);
      ui.className = 'mini'; await render(); window.__game && window.__game.startGame();
    } catch (e) { say(errText(e), true); }
    busy = false; render();
  }
  ui.addEventListener('click', e => {
    const id = e.target.id;
    if (id === 'dwconnect') connect(); else if (id === 'dwswitch') ensureChain().then(render).catch(err => say(errText(err), true));
    else if (id === 'dwpay') pay(); else if (id === 'dwmm') location.href = 'https://metamask.app.link/dapp/' + location.host + location.pathname;
  });
  async function claim(stats) {
    if (!run || !session) { say('No paid run/session — reward not claimable.', true); return; }
    say('Level complete! Verifying your run and sending reward…'); ui.className = '';
    try {
      const r = await fetch(API + '/claim', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: session.token, address: account, colors: stats.saved, timeMs: Math.round(stats.time * 1000), noDamage: !stats.damaged, score: stats.saved }) }).then(r => r.json());
      window.SheriffRewards.lastClaim = r;
      if (!r.ok || r.status !== 'sent') { say('Reward not paid: ' + esc(r.error || r.status), true); }
      else { say(`🏆 ${r.stars}★ — reward ${r.amountDoge ?? ''} test DOGE sent! <a id="dwrtx" href="${esc(r.url)}" target="_blank" rel="noopener">reward tx</a>`); }
    } catch (e) { say('Claim error: ' + esc(e.message), true); }
    run = null; session = null; render();
  }
  window.SheriffRewards = {
    api: API, dapp: true,
    onStart() {
      if (!run) { ui.className = ''; say(account ? 'Pay the entry fee to start a rewarded run.' : 'Connect your wallet to play for test DOGE.'); return false; }
      session = null;
      fetch(API + '/session', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ runId: run.runId, player: account }) })
        .then(r => r.json()).then(s => { if (s.ok) session = s; else say('Run not accepted: ' + esc(s.error), true); }).catch(() => say('Rewards backend offline — reward may not be claimable.', true));
    },
    onEnd(s) { setTimeout(() => claim(s), 1500); },
    connect, pay, get session() { return session; }, get run() { return run; }, get account() { return account; },
  };
  if (window.ethereum) { eth = window.ethereum; eth.request({ method: 'eth_accounts' }).then(a => { if (a && a[0]) connect(); }).catch(() => {}); }
})();
