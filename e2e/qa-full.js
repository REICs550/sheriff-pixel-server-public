// Needs the debug hooks (window.__game), which published pages no longer have: run against the LOCAL debug build
// (scripts/build-debug-local.sh, then serve /workspace/sheriff-debug-build on :8790) or set PAGE_URL/PAGE_FILE yourself.
// Full headless QA of play-dapp.html (desktop + mobile). Spends NO test DOGE: wallet is simulated in Node
// (key from .secrets, never printed); eth_sendTransaction is faked, contract reads hit the real testnet unless a scenario overrides them.
// /quote, /verify-owner, rewards-api.json and the DogeOS SDK are real (live Pinggy API); /session and /claim are mocked per scenario.
const { chromium, devices } = require('playwright'); const fs = require('fs'); const path = require('path'); const { ethers } = require('ethers');
const PAGE = process.env.PAGE_FILE || '/workspace/sheriff-debug-build/play-dapp.html', URL = 'https://reics550.github.io/sheriff-pixel/play-dapp.html';
const prov = new ethers.JsonRpcProvider('https://rpc.testnet.dogeos.com/');
const w = new ethers.Wallet(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.secrets', 'dogeos-recipient.json'))).privateKey);
const ARC = '0x5f8660474854ac0113ca7efa9f279f0f6c6904a4', RUN_STARTED = '0x8279b986fcf73126dd2ae7f66849bf28a0a143831f7509ef40dbfb9e345defc0';
const SEL = { enter: '0xe97dcb62', forfeit: '0x6f44d369', accept: '0x6ab5f778', pendingOf: '0xf44136a1', runs: '0xae66f57c' };
const API = JSON.parse(fs.readFileSync('/workspace/sheriff-pixel-pages/rewards-api.json')).api, API_HOST = new global.URL(API).host;
const W = v => BigInt(v).toString(16).padStart(64, '0');
const pendingWord = (runId, status, reward, orbs, t, hits, expired) => '0x' + [runId, status, reward, orbs, t, hits, expired ? 1 : 0].map(W).join('');
const results = []; const ok = (name, pass, info = '') => { results.push({ name, pass }); console.log((pass ? 'PASS ' : 'FAIL ') + name + (info ? ' | ' + String(info).replace(/\s+/g, ' ').slice(0, 170) : '')); };
const expected = (o, t, h) => { const tb = t <= 120 ? 0.6 : t >= 300 ? 0 : 0.6 * (300 - t) / 180; return Math.min(2, Math.max(0.5, 0.5 + 0.03 * o + tb - 0.2 * h)); };

async function open(opts = {}) {
  const st = Object.assign({ chain: '0x5fdaf3', switchOk: true, balance: 5n * 10n ** 18n, // simulated balance (real test wallet is nearly empty)
    sendReject: false, sign: 'ok', pending: null, runId: 4, wallet: true, apiDown: false, claim: null, providers: 0 }, opts);
  const b = await chromium.launch(); const ctx = await b.newContext(opts.mobile ? { ...devices['iPhone 13'] } : { viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage(); const errors = [], apiCalls = [], sent = [];
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text() + ' @' + ((m.location() || {}).url || '').slice(0, 90)); }); p.on('pageerror', e => errors.push('pageerror: ' + e.message));
  p.on('dialog', d => d.accept());
  p.on('request', r => { const u = r.url(); if (/\/(session|claim|quote|verify-owner|health)\b/.test(u)) apiCalls.push(u); });
  await p.route(URL + '*', r => r.fulfill({ body: fs.readFileSync(PAGE), contentType: 'text/html' }));
  const cors = { 'access-control-allow-origin': '*' };
  await p.route(u => u.host === API_HOST && /\/(session|claim)$/.test(u.pathname), r => {
    if (st.apiDown) return r.abort('connectionrefused');
    if (r.request().method() === 'OPTIONS') return r.fulfill({ status: 204, headers: { ...cors, 'access-control-allow-headers': '*', 'access-control-allow-methods': 'POST' } });
    if (/session$/.test(r.request().url())) { st.sessions = (st.sessions || 0) + 1; return r.fulfill({ json: { ok: true, token: 't' + st.sessions }, headers: cors }); }
    st.claimBody = JSON.parse(r.request().postData()); return r.fulfill({ json: st.claim(st.claimBody), headers: cors });
  });
  await p.route(u => u.host === API_HOST && !/\/(session|claim)$/.test(u.pathname), r => st.apiDown ? r.abort('connectionrefused') : r.continue());
  await p.exposeFunction('__ethReq', async (method, params) => {
    const E = (code, message) => ({ __err: { code, message } });
    switch (method) {
      case 'eth_accounts': return st.connected ? [w.address.toLowerCase()] : [];
      case 'eth_requestAccounts': if (st.rejectConnect) return E(4001, 'User rejected'); st.connected = true; return [w.address.toLowerCase()];
      case 'eth_chainId': return st.chain;
      case 'wallet_switchEthereumChain': if (!st.switchOk) return E(4001, 'User rejected the request.'); st.chain = '0x5fdaf3'; return null;
      case 'wallet_addEthereumChain': st.chain = '0x5fdaf3'; return null;
      case 'eth_getBalance': return st.balance != null ? '0x' + st.balance.toString(16) : prov.send(method, params);
      case 'personal_sign': if (st.sign === 'cancel') return E(4001, 'User rejected the request.'); return w.signMessage(ethers.toUtf8String(params[0]));
      case 'eth_sendTransaction': { if (st.sendReject) return E(4001, 'User denied transaction signature.'); const h = '0x' + (sent.length + 1).toString(16).padStart(64, 'f'); sent.push(params[0].data.slice(0, 10)); if (params[0].data === SEL.enter) st.pending = pendingWord(st.runId, 1, 0, 0, 0, 0, false); else st.pending = pendingWord(0, 0, 0, 0, 0, 0, false); return h; }
      case 'eth_getTransactionReceipt': if (/^0xf{60}/.test(params[0])) return { status: '0x1', logs: [{ address: ARC, topics: [RUN_STARTED, ethers.toBeHex(st.runId, 32)] }] }; break;
      case 'eth_call': if (params[0].data.startsWith(SEL.pendingOf) && st.pending) return st.pending;
        if (params[0].data.startsWith(SEL.runs) && st.runPlayer) return '0x' + W(st.runPlayer) + '0'.repeat(64 * 8); break;
    }
    return prov.send(method, params || []);
  });
  if (st.wallet) await p.addInitScript(n => {
    const mk = () => ({ on() {}, removeListener() {}, request: async ({ method, params }) => { const r = await window.__ethReq(method, params || []); if (r && r.__err) { const e = new Error(r.__err.message); e.code = r.__err.code; throw e; } return r; } });
    window.ethereum = mk();
    for (let i = 0; i < n; i++) { const d = { info: { uuid: 'u' + i, name: 'TestWallet' + i, icon: '' }, provider: window.ethereum }; window.addEventListener('eip6963:requestProvider', () => window.dispatchEvent(new CustomEvent('eip6963:announceProvider', { detail: d }))); }
  }, st.providers);
  await p.goto(URL + (opts.qs || '') ); await p.waitForFunction(() => window.__game && window.SheriffRewards?.dapp); await p.waitForTimeout(1500);
  const idle = async () => { await p.waitForFunction(() => !document.querySelector('#dwc button:disabled'), null, { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(900); };
  const msg = async () => (await p.textContent('#dwmsg')).trim(); const btns = async () => (await p.textContent('#dwbtns')).trim();
  return { b, p, st, errors, apiCalls, sent, idle, msg, btns };
}
const connect = async t => { await t.p.click('#dwconnect'); await t.p.waitForSelector('#dwpay,#dwforfeit,#dwaccept,#dwswitch', { timeout: 20000 }); await t.idle(); };
const consoleOk = (name, t) => { // relay.mydoge.com/v1/auth/session 401 = DogeOS SDK probing for an existing X session while signed out (expected, third-party)
  const bad = t.errors.filter(e => !/favicon|ERR_CONNECTION_REFUSED|net::ERR_FAILED/.test(e) && !/401.*relay\.mydoge\.com\/v1\/auth\/session/.test(e)); ok(name + ': no console errors', bad.length === 0, bad.join(' || ')); };

(async () => {
  console.log('simulated wallet ' + w.address.slice(0, 6) + '…' + w.address.slice(-4) + ' · API ' + API);
  // 1. no wallet: buttons + DogeOS X SDK
  { const t = await open({ wallet: false });
    ok('no wallet: X + Retry buttons shown', !!(await t.p.$('#dwx')) && !!(await t.p.$('#dwconnect')), await t.btns());
    await t.p.click('#dwconnect'); await t.p.waitForTimeout(800); ok('no wallet: Retry keeps "No wallet found" (no crash)', /No wallet found/.test(await t.btns()));
    const sdkResp = t.p.waitForResponse(r => /dogeos-connect\.js/.test(r.url()), { timeout: 20000 }).catch(() => null);
    await t.p.click('#dwx'); const r = await sdkResp; await t.p.waitForTimeout(6000);
    const sdk = await t.p.evaluate(() => ({ loaded: !!window.DogeOSConnect, iframes: [...document.querySelectorAll('iframe')].map(f => f.src.slice(0, 80)), dialogs: document.querySelectorAll('[role=dialog],dialog,[class*=modal i],[class*=dogeos i]').length }));
    ok('Sign in with X: SDK script loads (HTTP ' + (r && r.status()) + ')', r && r.ok() && sdk.loaded, JSON.stringify(sdk));
    ok('Sign in with X: flow opens (modal/iframe present)', sdk.iframes.length > 0 || sdk.dialogs > 0, 'msg: ' + await t.msg());
    consoleOk('no wallet + X sign-in', t); await t.p.screenshot({ path: path.join(__dirname, 'qa-x-signin.png') }); await t.b.close(); }
  // 2. wallet picker (2 EIP-6963 wallets) + Back
  { const t = await open({ providers: 2 }); await t.p.click('#dwconnect'); await t.p.waitForSelector('#dwpick0', { timeout: 5000 }).catch(() => {});
    ok('wallet picker lists 2 wallets + Other + Back', !!(await t.p.$('#dwpick1')) && !!(await t.p.$('#dwother')) && !!(await t.p.$('#dwback')), await t.btns());
    await t.p.click('#dwback'); await t.p.waitForTimeout(500); ok('picker Back returns to connect buttons', !!(await t.p.$('#dwconnect')));
    await t.p.click('#dwconnect'); await t.p.waitForSelector('#dwpick1'); await t.p.click('#dwpick1'); await t.p.waitForSelector('#dwpay,#dwforfeit,#dwaccept', { timeout: 20000 }).catch(() => {});
    ok('picking a wallet connects', /0x6fcc/i.test(await t.p.textContent('#dwacct')), await t.p.textContent('#dwacct')); await t.b.close(); }
  // 3. connect rejected
  { const t = await open({ rejectConnect: true }); await t.p.click('#dwconnect'); await t.p.waitForTimeout(1500);
    ok('connect rejected -> message, still on connect', /rejected/i.test(await t.msg()) && !!(await t.p.$('#dwconnect')), await t.msg()); await t.b.close(); }
  // 4. wrong chain: switch declined, then Switch button works
  { const t = await open({ chain: '0x1', switchOk: false }); await t.p.click('#dwconnect'); await t.p.waitForSelector('#dwswitch', { timeout: 10000 }).catch(() => {});
    ok('wrong chain + switch declined -> "wrong network" + Switch button', !!(await t.p.$('#dwswitch')) && /wrong network/i.test(await t.p.textContent('#dwacct')), await t.msg());
    ok('wrong chain decline message asks to switch network', /switch your wallet to DogeOS/i.test(await t.msg()), await t.msg());
    t.st.switchOk = true; await t.p.click('#dwswitch'); await t.p.waitForSelector('#dwpay', { timeout: 15000 }).catch(() => {});
    ok('Switch to DogeOS button -> Pay button', !!(await t.p.$('#dwpay'))); await t.b.close(); }
  // 5. insufficient balance
  { const t = await open({ balance: 10n ** 17n, pending: pendingWord(0, 0, 0, 0, 0, 0, false) }); await t.p.click('#dwconnect');
    // since e7bdb16 a too-low balance hides Pay and explains why (picker-states.js covers the copy in detail)
    await t.p.waitForFunction(() => /Your wallet has [\d.]+ test DOGE/.test(document.getElementById('dw').innerText), null, { timeout: 20000 }).catch(() => {}); await t.idle();
    const txt = await t.p.evaluate(() => document.getElementById('dw').innerText);
    ok('low balance hint shown, no Pay button, nothing signed', /Your wallet has [\d.]+ test DOGE/.test(txt) && !(await t.p.$('#dwpay')) && t.sent.length === 0, txt.slice(0, 200)); await t.b.close(); }
  // 6. entry tx rejected in wallet (after owner check)
  { const t = await open({ sendReject: true, pending: pendingWord(0, 0, 0, 0, 0, 0, false) }); await connect(t); await t.p.click('#dwpay'); await t.idle();
    ok('entry tx rejected -> "no DOGE spent", Pay still available', /rejected.*no DOGE/i.test(await t.msg()) && !!(await t.p.$('#dwpay')), await t.msg()); await t.b.close(); }
  // 7. full LOSS flow: pay -> game starts -> Quit run -> forfeit card -> sign forfeit -> Pay again; then die path
  { const t = await open({ pending: pendingWord(0, 0, 0, 0, 0, 0, false) }); await connect(t);
    await t.p.click('#dwpay'); await t.idle();
    ok('pay: owner check then enter tx, game started, panel minimised', t.sent[0] === SEL.enter && (await t.p.evaluate(() => window.__game.state)) === 'play' && /mini/.test(await t.p.getAttribute('#dw', 'class')), await t.msg());
    await t.p.waitForFunction(() => window.SheriffRewards.session, null, { timeout: 10000 }).catch(() => {}); ok('session fetched via Pinggy API', t.apiCalls.some(u => u.includes(API_HOST) && /session/.test(u)));
    ok('in-run panel shows Quit button', !!(await t.p.$('#dwquit')));
    await t.p.click('#dwquit'); await t.p.waitForSelector('#dwforfeit', { timeout: 10000 }).catch(() => {});
    ok('Quit -> forfeit card', /abandoned/.test(await t.btns()), await t.btns());
    await t.p.evaluate(() => window.__game.startGame()); await t.p.waitForTimeout(500);
    ok('Quit stops the game; start blocked while forfeit unsigned', (await t.p.evaluate(() => window.__game.state)) !== 'play' && /Sign your last result first/.test(await t.msg()), await t.msg());
    await t.p.click('#dwforfeit'); await t.idle();
    await t.p.waitForSelector('#dwpay', { timeout: 15000 }).catch(() => {});
    ok('Sign forfeit: owner check + acknowledgeForfeit tx, then Pay again', t.sent[1] === SEL.forfeit && !!(await t.p.$('#dwpay')) && !!(await t.p.$('#dwftx')), await t.msg());
    // die path
    await t.p.click('#dwpay'); await t.idle(); await t.p.waitForTimeout(500); await t.p.evaluate(() => window.__game.debugDie()); await t.p.waitForTimeout(800);
    ok('dying in a paid run -> forfeit card ("failed")', /Run #4 failed/.test(await t.btns()), await t.btns());
    t.st.sign = 'cancel'; await t.p.click('#dwforfeit'); await t.idle(); ok('forfeit owner-check cancelled -> still blocked', !!(await t.p.$('#dwforfeit')) && t.sent.length === 3, await t.msg());
    t.st.sign = 'ok'; t.st.sendReject = true; await t.p.click('#dwforfeit'); await t.idle(); ok('forfeit tx rejected -> explains auto-forfeit, still blocked', /30 minutes/.test(await t.msg()) && !!(await t.p.$('#dwforfeit')), await t.msg());
    consoleOk('loss flow', t); await t.b.close(); }
  // 8. restart mid-run must not give a free retry
  { const t = await open({ pending: pendingWord(0, 0, 0, 0, 0, 0, false) }); await connect(t); await t.p.click('#dwpay'); await t.idle();
    await t.p.waitForFunction(() => window.SheriffRewards.session); await t.p.evaluate(() => { window.__game.debugHit(); }); await t.p.waitForTimeout(300);
    await t.p.keyboard.press('r'); await t.p.waitForTimeout(1500);
    const s = await t.p.evaluate(() => ({ state: window.__game.state, hits: window.__game.hits, failed: !!window.SheriffRewards.failed }));
    ok('restart (R) during a paid run forfeits instead of a free retry', s.failed && t.st.sessions === 1, JSON.stringify(s) + ' sessions=' + t.st.sessions); await t.b.close(); }
  // 9. full WIN flow with a reward breakdown check
  { const t = await open({ pending: pendingWord(0, 0, 0, 0, 0, 0, false), claim: b => { const orbs = b.balls, timeSec = Math.round(b.timeMs / 1000), hits = b.hits; const tot = expected(orbs, timeSec, hits);
      return { ok: true, status: 'awaiting_signature', runId: '4', balls: orbs, timeSec, hits, rewardWei: ethers.parseEther(tot.toFixed(4)).toString(), url: 'https://blockscout.testnet.dogeos.com/tx/0x1', breakdown: null }; } });
    await connect(t); await t.p.click('#dwpay'); await t.idle(); await t.p.waitForFunction(() => window.SheriffRewards.session);
    await t.p.evaluate(() => { window.__game.debugBalls(12); window.__game.debugHit(); window.__game.debugBeatBoss(); });
    await t.p.waitForSelector('#dwaccept', { timeout: 20000 }).catch(() => {});
    const card = await t.btns(); const c = t.st.claimBody || {}; const exp = expected(c.balls, Math.round(c.timeMs / 1000), c.hits);
    ok('beat boss -> claim sent with orbs/time/hits', c.bossDefeated === true && c.balls === 12 && c.hits === 1, JSON.stringify(c));
    ok('accept card amount = formula (' + exp.toFixed(2) + ')', new RegExp('accept ' + String(+exp.toFixed(4)) + ' test DOGE').test(card), card);
    await t.p.click('#dwaccept'); await t.idle();
    await t.p.waitForSelector('#dwpay', { timeout: 15000 }).catch(() => {});
    ok('Sign & accept: owner check + acceptReward tx, then Pay again', t.sent.includes(SEL.accept) && !!(await t.p.$('#dwatx')) && !!(await t.p.$('#dwpay')), await t.msg());
    const accData = await t.p.evaluate(() => window.SheriffRewards.lastAccept); ok('acceptReward amount = formula', accData && Math.abs(+accData.amountDoge - exp) < 1e-4, JSON.stringify(accData));
    consoleOk('win flow', t); await t.b.close(); }
  // 10. pending runs after reload (state from chain)
  for (const [o, ts, h] of [[30, 100, 0], [12, 210, 2], [0, 400, 3]]) {
    const tot = expected(o, ts, h); const t = await open({ connected: true, pending: pendingWord(4, 2, ethers.parseEther(tot.toFixed(4)), o, ts, h, false), runPlayer: w.address });
    await t.p.waitForSelector('#dwaccept', { timeout: 20000 }).catch(() => {}); await t.p.waitForFunction(() => document.querySelector('#dwreward table'), null, { timeout: 20000 }).catch(() => {});
    const rows = await t.p.$$eval('#dwreward td', a => a.map(x => x.textContent)); const n = s => parseFloat(String(s).replace('−', '-'));
    const sum = rows.length >= 10 ? n(rows[1]) + n(rows[3]) + n(rows[5]) + n(rows[7]) : NaN;
    ok(`reload w/ reward pending (${o} orbs, ${ts}s, ${h} hits): accept card, breakdown via /quote, total ${tot}`, rows.length >= 10 && Math.abs(n(rows[9]) - tot) < 1e-4 && Math.abs(Math.min(2, Math.max(0.5, sum)) - tot) < 1e-4, rows.join(' '));
    await t.p.click('#dwaccept').catch(() => {}); await t.idle(); ok('  …accept from reloaded state works', t.sent.includes(SEL.accept), await t.msg());
    await t.b.close(); }
  { const t = await open({ connected: true, pending: pendingWord(8, 1, 0, 0, 0, 0, false), runPlayer: w.address }); await t.p.waitForSelector('#dwforfeit', { timeout: 20000 }).catch(() => {});
    ok('reload with unfinished (unexpired) run -> forfeit card, no Pay', /still unsigned/.test(await t.btns()) && !(await t.p.$('#dwpay')), await t.btns());
    await t.p.evaluate(() => window.SheriffRewards.pay()); await t.idle(); ok('pay() blocked by pending run (no tx)', t.sent.length === 0, await t.msg()); await t.b.close(); }
  { const t = await open({ connected: true, pending: pendingWord(9, 1, 0, 0, 0, 0, true) }); await t.p.waitForSelector('#dwpay', { timeout: 20000 }).catch(() => {});
    ok('expired unfinished run -> Pay allowed (contract allows enter after expiry)', !!(await t.p.$('#dwpay')), await t.btns()); await t.b.close(); }
  // 11. backend unreachable
  { const t = await open({ apiDown: true, pending: pendingWord(0, 0, 0, 0, 0, 0, false), claim: () => ({}) }); await connect(t); await t.p.click('#dwpay'); await t.idle();
    await t.p.waitForTimeout(14000); ok('server down at start -> "backend offline" warning', /offline/i.test(await t.msg()), await t.msg());
    await t.p.evaluate(() => window.__game.debugBeatBoss()); await t.p.waitForTimeout(3000);
    ok('server down: finishing leaves a clear signable state (forfeit card), not a bare Pay button', !!(await t.p.$('#dwforfeit')) || !!(await t.p.$('#dwquit')), (await t.btns()) + ' | ' + await t.msg()); await t.b.close(); }
  { const t = await open({ pending: pendingWord(0, 0, 0, 0, 0, 0, false), claim: () => ({}) }); await connect(t); await t.p.click('#dwpay'); await t.idle(); await t.p.waitForFunction(() => window.SheriffRewards.session);
    t.st.apiDown = true; await t.p.evaluate(() => window.__game.debugBeatBoss()); await t.p.waitForTimeout(4000);
    ok('server goes down during claim -> forfeit/retry state, not silently back to Pay', !(await t.p.$('#dwpay')), (await t.btns()) + ' | ' + await t.msg()); await t.b.close(); }
  { // result tx failed on the server (chain hiccup): keep the win and offer Retry claim (same token), never a forfeit
    let n = 0; const t = await open({ pending: pendingWord(0, 0, 0, 0, 0, 0, false), claim: () => (++n === 1 ? { ok: true, status: 'failed', error: 'rpc timeout' } : { ok: true, status: 'awaiting_signature', runId: '4', balls: 0, timeSec: 70, hits: 0, rewardWei: '1100000000000000000', url: 'https://x' }) });
    await connect(t); await t.p.click('#dwpay'); await t.idle(); await t.p.waitForFunction(() => window.SheriffRewards.session);
    await t.p.evaluate(() => window.__game.debugBeatBoss()); await t.p.waitForSelector('#dwretry', { timeout: 15000 }).catch(() => {});
    ok('server-side result failure -> Retry claim, not forfeit', !!(await t.p.$('#dwretry')) && !(await t.p.$('#dwforfeit')), (await t.btns()) + ' | ' + await t.msg());
    const tok1 = t.st.claimBody && t.st.claimBody.token; t.st.pending = pendingWord(4, 2, 0, 0, 70, 0, false);
    await t.p.click('#dwretry').catch(() => {}); await t.p.waitForSelector('#dwaccept', { timeout: 20000 }).catch(() => {});
    ok('  …Retry claim reuses the same token and reaches the accept card', !!(await t.p.$('#dwaccept')) && t.st.claimBody.token === tok1 && n === 2, (await t.btns()).slice(0, 120)); await t.b.close(); }
  // 12. game controls desktop: keyboard + pause overlay buttons
  { const t = await open({ wallet: false }); await t.p.evaluate(() => { document.getElementById('dw').className = 'off'; window.SheriffRewards.onStart = () => true; window.__game.startGame(); });
    const x0 = await t.p.evaluate(() => window.__game.player.x); await t.p.keyboard.down('ArrowRight'); await t.p.waitForTimeout(600); await t.p.keyboard.up('ArrowRight');
    const x1 = await t.p.evaluate(() => window.__game.player.x); ok('keyboard → moves player', x1 > x0 + 20, x0 + '→' + x1);
    await t.p.keyboard.press('Space'); await t.p.waitForTimeout(120); ok('Space jumps', !(await t.p.evaluate(() => window.__game.player.onGround)));
    await t.p.keyboard.press('x'); await t.p.keyboard.press('c'); await t.p.waitForTimeout(200);
    await t.p.keyboard.press('p'); await t.p.waitForTimeout(300); ok('P opens pause overlay', await t.p.evaluate(() => document.getElementById('pause').classList.contains('on')));
    await t.p.click('#mute'); ok('Mute button toggles', /OFF/.test(await t.p.textContent('#mute')), await t.p.textContent('#mute'));
    await t.p.click('#resume'); await t.p.waitForTimeout(300); ok('Resume closes pause', !(await t.p.evaluate(() => document.getElementById('pause').classList.contains('on'))));
    consoleOk('desktop controls', t); await t.b.close(); }
  // 13. mobile viewport: touch controls + full pay flow
  { const t = await open({ mobile: true, pending: pendingWord(0, 0, 0, 0, 0, 0, false) });
    ok('mobile: touch controls visible', await t.p.evaluate(() => document.getElementById('touch').classList.contains('on')));
    const box = await t.p.evaluate(() => { const r = document.getElementById('dwc').getBoundingClientRect(); return { w: r.width, r: r.right, vw: innerWidth }; }); ok('mobile: wallet panel fits viewport', box.r <= box.vw + 1, JSON.stringify(box));
    await connect(t); await t.p.tap('#dwpay'); await t.idle(); ok('mobile: tap Pay -> game starts', (await t.p.evaluate(() => window.__game.state)) === 'play', await t.msg());
    const tb = async id => { const r = await t.p.$eval(id, e => { const b = e.getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2]; }); return r; };
    const x0 = await t.p.evaluate(() => window.__game.player.x); const [rx, ry] = await tb('#br');
    await t.p.evaluate(([x, y]) => { const e = document.elementFromPoint(x, y); e.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 5 })); setTimeout(() => e.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 5 })), 600); }, [rx, ry]);
    await t.p.waitForTimeout(900); const x1 = await t.p.evaluate(() => window.__game.player.x); ok('mobile ▶ button moves player (top element at button is the button)', x1 > x0 + 20, x0 + '→' + x1);
    for (const id of ['#bj', '#bf', '#bh']) { const [x, y] = await tb(id); const hitId = await t.p.evaluate(([x, y]) => document.elementFromPoint(x, y).id, [x, y]); ok('mobile ' + id + ' reachable (not covered)', hitId === id.slice(1), 'top=' + hitId); }
    const [qx, qy] = await tb('#bp'); const topP = await t.p.evaluate(([x, y]) => document.elementFromPoint(x, y).id, [qx, qy]);
    ok('mobile pause ❚❚ not covered by the wallet mini-panel', topP === 'bp', 'top element: ' + topP);
    await t.p.tap('#dwquit').catch(() => {}); await t.p.waitForSelector('#dwforfeit', { timeout: 8000 }).catch(() => {}); ok('mobile: Quit -> forfeit card', !!(await t.p.$('#dwforfeit')));
    await t.p.tap('#dwforfeit'); await t.p.waitForFunction(() => /confirmed|blocked|rejected|Not signed/i.test(document.querySelector('#dwmsg').textContent), null, { timeout: 60000 }).catch(() => {}); ok('mobile: Sign forfeit works', t.sent.includes(SEL.forfeit), await t.msg());
    await t.p.screenshot({ path: path.join(__dirname, 'qa-mobile.png') }); consoleOk('mobile', t); await t.b.close(); }
  // 14. no-wallet mobile -> Open in MetaMask button
  { const t = await open({ mobile: true, wallet: false }); ok('mobile no wallet: Open in MetaMask + X buttons', !!(await t.p.$('#dwmm')) && !!(await t.p.$('#dwx'))); await t.b.close(); }
  console.log(results.filter(r => r.pass).length + '/' + results.length + ' passed'); process.exit(results.every(r => r.pass) ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
