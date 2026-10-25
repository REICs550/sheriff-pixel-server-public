// Sheriff Pixel — TESTNET reward client. Backend URL: ?rewards=URL, window.REWARDS_API, or same origin.
(function () {
  const q = new URLSearchParams(location.search);
  let API = (q.get('rewards') || window.REWARDS_API || (location.protocol.startsWith('http') ? location.origin : 'http://localhost:8787')).replace(/\/$/, '');
  let session = null, stats = null;
  // Hosted tester build: follow the live tunnel URL published next to the page (falls back to the baked-in URL).
  if (window.REWARDS_API_JSON && !q.get('rewards')) fetch(window.REWARDS_API_JSON + '?t=' + Date.now(), { cache: 'no-store' }).then(r => r.json()).then(j => { if (/^https:\/\//.test(j.api)) { API = j.api.replace(/\/$/, ''); window.SheriffRewards.api = API; } }).catch(() => {});
  const css = document.createElement('style');
  css.textContent = `#rw{position:fixed;left:50%;bottom:12px;transform:translateX(-50%);background:rgba(27,20,36,.92);border:3px solid #ffd23f;border-radius:10px;padding:10px 14px;font:13px "Courier New",monospace;color:#fff;display:none;z-index:10;max-width:92vw;text-align:center}
#rw.on{display:block}#rw input{font:13px monospace;width:300px;max-width:70vw;padding:5px;margin:6px 0}#rw button{font:bold 13px "Courier New",monospace;background:#ff7fae;border:2px solid #fff;border-radius:6px;padding:5px 10px;margin:2px}#rw a{color:#ffe29a}#rw small{color:#a8d4ff}`;
  document.head.appendChild(css);
  const box = document.createElement('div'); box.id = 'rw';
  box.innerHTML = `<b>🪙 Claim test reward</b> <small>(TESTNET only — no real value)</small><br>
<input id="rwaddr" placeholder="Your DogeOS testnet 0x address (or L1 testnet n…)" autocomplete="off" spellcheck="false"><br>
<button id="rwgo">Claim test reward</button><button id="rwx">Close</button><div id="rwmsg"></div>`;
  document.addEventListener('DOMContentLoaded', () => document.body.appendChild(box));
  const $ = id => document.getElementById(id);
  // keep game keys from firing while typing
  box.addEventListener('keydown', e => e.stopPropagation()); box.addEventListener('keyup', e => e.stopPropagation());
  box.addEventListener('click', async e => {
    if (e.target.id === 'rwx') box.classList.remove('on');
    if (e.target.id !== 'rwgo') return;
    const address = $('rwaddr').value.trim(); const msg = $('rwmsg');
    if (!/^0x[0-9a-fA-F]{40}$/.test(address) && !/^[nm2][1-9A-HJ-NP-Za-km-z]{25,34}$/.test(address)) { msg.textContent = 'Enter a 0x… DogeOS testnet address'; return; }
    if (!session) { msg.textContent = 'No reward session (backend offline?)'; return; }
    e.target.disabled = true; msg.textContent = 'Claiming…';
    try { localStorage.setItem('rwaddr', address); } catch {}
    try {
      const r = await fetch(API + '/claim', { method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: session.token, address, colors: stats.saved, timeMs: Math.round(stats.time * 1000), noDamage: !stats.damaged, score: stats.saved }) }).then(r => r.json());
      session = null;
      if (!r.ok) { msg.textContent = 'Not paid: ' + r.error; return; }
      msg.innerHTML = `${r.amountDoge} tDOGE — ${r.status}` + (r.url ? ` · <a target="_blank" rel="noopener" href="${r.url}">view tx</a>` : (r.txid && /^0x[0-9a-f]{64}$/i.test(r.txid) ? ` · <a target="_blank" rel="noopener" href="https://blockscout.testnet.dogeos.com/tx/${r.txid}">view tx</a>` : '')) + (r.error ? ` (${r.error})` : '');
    } catch (err) { msg.textContent = 'Error: ' + err.message; e.target.disabled = false; }
  });
  window.SheriffRewards = {
    api: API,
    onStart() { session = null; box.classList.remove('on'); fetch(API + '/session', { method: 'POST' }).then(r => r.json()).then(s => { session = s; }).catch(() => {}); },
    onEnd(s) { stats = s; setTimeout(() => { $('rwaddr').value = (() => { try { return localStorage.getItem('rwaddr') || ''; } catch { return ''; } })(); $('rwgo').disabled = false; $('rwmsg').textContent = ''; box.classList.add('on'); }, 4000); },
    get session() { return session; },
  };
})();
