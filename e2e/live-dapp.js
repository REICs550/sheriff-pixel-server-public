// Needs the debug hooks (window.__game), which published pages no longer have: run against the LOCAL debug build
// (scripts/build-debug-local.sh, then serve /workspace/sheriff-debug-build on :8790) or set PAGE_URL/PAGE_FILE yourself.
// LIVE pay-to-play e2e on DogeOS Chikyu TESTNET: headless Chromium + injected EIP-1193 provider backed by the recipient
// Note: the DogeOS RPC often strips revert reasons on eth_call/estimateGas ("missing revert data"); the page-side block is checked separately.
// test wallet (.secrets/dogeos-recipient.json; key stays in Node, never in the page). Spends test DOGE only.
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const { ethers } = require('ethers');
const URL = process.env.PAGE_URL || 'http://localhost:8790/play-dapp.html';
const RPC = 'https://rpc.testnet.dogeos.com/'; const prov = new ethers.JsonRpcProvider(RPC);
const w = new ethers.Wallet(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.secrets', 'dogeos-recipient.json'))).privateKey, prov);
(async () => {
  let chain = process.env.START_CHAIN || '0x1'; // start on the "wrong" network to exercise switch/add
  const added = []; let granted = false; const log = m => console.log(new Date().toISOString().slice(11, 19), m);
  const b = await chromium.launch(); const ctx = await b.newContext(); const p = await ctx.newPage(); let ok = false;
  p.on('console', m => { if (m.type() === 'error') log('page error: ' + m.text()); });
  await p.exposeFunction('__ethReq', async (method, params) => {
    switch (method) {
      case 'eth_accounts': return granted ? [w.address.toLowerCase()] : [];
      case 'eth_requestAccounts': granted = true; return [w.address.toLowerCase()];
      case 'eth_chainId': return chain;
      case 'personal_sign': { const m = ethers.toUtf8String(params[0]); log('owner check signed: ' + m.split('\n')[0].slice(0, 90)); return w.signMessage(m); }
      case 'wallet_switchEthereumChain': if (!added.includes(params[0].chainId)) return { __err: { code: 4902, message: 'Unrecognized chain ID' } }; chain = params[0].chainId; return null;
      case 'wallet_addEthereumChain': log('wallet_addEthereumChain ' + JSON.stringify(params[0])); added.push(params[0].chainId); chain = params[0].chainId; return null;
      case 'eth_sendTransaction': { if (chain !== '0x5fdaf3') return { __err: { code: -32000, message: 'wrong chain' } };
        const t = params[0]; const tx = await w.sendTransaction({ to: t.to, value: BigInt(t.value || 0), data: t.data }); log('wallet tx ' + tx.hash); return tx.hash; }
      default: return prov.send(method, params || []);
    }
  });
  await p.addInitScript(() => { const L = {};
    window.ethereum = { isMetaMask: true, on: (e, f) => (L[e] ||= []).push(f), removeListener() {},
      request: async ({ method, params }) => { const r = await window.__ethReq(method, params || []); if (r && r.__err) { const e = new Error(r.__err.message); e.code = r.__err.code; throw e; } if (method.startsWith('wallet_')) (L.chainChanged || []).forEach(f => f('0x5fdaf3')); return r; } }; });
  const bal0 = await prov.getBalance(w.address); log('player ' + w.address + ' balance ' + ethers.formatEther(bal0));
  try {
    await p.goto(URL + '?t=' + Date.now()); await p.waitForFunction(() => window.__game && window.SheriffRewards?.dapp); await p.waitForTimeout(2500);
    log('api: ' + await p.evaluate(() => window.SheriffRewards.api));
    await p.click('#dwconnect'); await p.waitForSelector('#dwpay', { timeout: 20000 }); log('connected: ' + await p.textContent('#dwacct'));
    const K = new ethers.Contract(await p.evaluate(() => window.ARCADE_ADDRESS), require('../src/arcade').ARCADE_ABI, w);
    const formula = (o, t, h) => { const tb = t <= 120 ? 0.6 : t < 300 ? 0.6 * (300 - t) / 180 : 0; return Math.min(2, Math.max(0.5, 0.5 + 0.03 * o + tb - 0.2 * h)); };
    // --- run 1: beat the boss with 20 orbs, 2 hits, ~150 s -> result posted, payout only after player signs acceptReward ---
    await p.click('#dwpay'); await p.waitForFunction(() => window.SheriffRewards.session, null, { timeout: 120000 });
    const run1 = await p.evaluate(() => window.SheriffRewards.run); log('run1 ' + JSON.stringify(run1));
    await p.evaluate(() => { window.__game.debugHit(); }); await p.waitForTimeout(2000); await p.evaluate(() => { window.__game.debugHit(); });
    log('playing ~145s...'); await p.waitForTimeout(143000);
    await p.evaluate(() => { window.__game.debugBalls(20); window.__game.debugBeatBoss(); });
    await p.waitForSelector('#dwaccept', { timeout: 150000 }); await p.waitForTimeout(1500);
    const c = await p.evaluate(() => window.SheriffRewards.lastClaim); log('claim ' + JSON.stringify(c));
    log('reward card: ' + (await p.textContent('#dwbtns')).replace(/\s+/g, ' '));
    await p.screenshot({ path: path.join(__dirname, 'live-accept-prompt.png') });
    const exp = formula(c.balls, c.timeSec, c.hits); const r1 = await K.runs(run1.runId);
    const balPre = await prov.getBalance(w.address);
    const okPost = c.status === 'awaiting_signature' && Number(r1.status) === 2 && Math.abs(c.amountDoge - exp) < 1e-6 && c.hits === 2 && c.balls === 20;
    log(`posted: status=${r1.status} reward=${ethers.formatEther(r1.reward)} formula=${exp} ${okPost ? 'PASS' : 'FAIL'}`);
    // --- blocked: try to start a new game while the result is unsigned (page + contract) ---
    await p.evaluate(() => window.SheriffRewards.pay()); await p.waitForTimeout(3000); const blockedMsg = await p.textContent('#dwmsg');
    let chainBlock = ''; try { await K.enter.staticCall({ value: ethers.parseEther('1') }); chainBlock = 'NOT BLOCKED'; } catch (e) { chainBlock = e.reason || e.shortMessage; }
    const okBlock = /unsigned result/.test(blockedMsg) && /pending run|missing revert data/.test(chainBlock) && (await p.$('#dwpay')) === null;
    log('blocked attempt: page="' + blockedMsg + '" contract="' + chainBlock + '" ' + (okBlock ? 'PASS' : 'FAIL'));
    await p.click('#dwaccept'); await p.waitForFunction(() => window.SheriffRewards.lastAccept, null, { timeout: 150000 });
    const acc = await p.evaluate(() => window.SheriffRewards.lastAccept); log('accept ' + JSON.stringify(acc));
    const arc = await prov.getTransactionReceipt(acc.txid); const raw = await prov.send('eth_getTransactionReceipt', [acc.txid]); // DogeOS also charges an L1 data fee
    const delta = (await prov.getBalance(w.address, arc.blockNumber)) - (await prov.getBalance(w.address, arc.blockNumber - 1)) + arc.fee + BigInt(raw.l1Fee || 0);
    const ok1 = okPost && arc.status === 1 && arc.from.toLowerCase() === w.address.toLowerCase() && Number((await K.runs(run1.runId)).status) === 3 && delta === r1.reward;
    log('run1 ' + (ok1 ? 'PASS' : 'FAIL') + ' paid ' + ethers.formatEther(delta) + ' | UI: ' + await p.textContent('#dwmsg'));
    // --- run 2: die -> forfeit prompt (new game blocked) -> player signs acknowledgeForfeit ---
    await p.waitForSelector('#dwpay', { timeout: 30000 });
    await p.click('#dwpay'); await p.waitForFunction(() => window.SheriffRewards.session, null, { timeout: 120000 });
    const run2 = await p.evaluate(() => window.SheriffRewards.run); log('run2 ' + JSON.stringify(run2));
    await p.waitForTimeout(5000); await p.evaluate(() => window.__game.debugDie());
    await p.waitForSelector('#dwforfeit', { timeout: 10000 }); log('forfeit prompt: ' + await p.textContent('#dwbtns'));
    const started = await p.evaluate(() => { window.__game.startGame(); return window.__game.state; }); log('startGame while unsigned -> state ' + started);
    let cb2 = ''; try { await K.enter.staticCall({ value: ethers.parseEther('1') }); cb2 = 'NOT BLOCKED'; } catch (e) { cb2 = e.reason || e.shortMessage; } log('contract enter: ' + cb2);
    await p.screenshot({ path: path.join(__dirname, 'live-forfeit-prompt.png') });
    await p.click('#dwforfeit'); await p.waitForFunction(() => window.SheriffRewards.lastForfeit, null, { timeout: 150000 });
    const f = await p.evaluate(() => window.SheriffRewards.lastForfeit); log('forfeit ' + JSON.stringify(f));
    const frc = await prov.getTransactionReceipt(f.txid); const st2 = Number((await K.runs(run2.runId)).status);
    const ok2 = frc?.status === 1 && frc.from.toLowerCase() === w.address.toLowerCase() && st2 === 4 && f.runId === run2.runId && /pending run|missing revert data/.test(cb2) && started !== 'play';
    await p.waitForSelector('#dwpay', { timeout: 30000 });
    log('run2 ' + (ok2 ? 'PASS' : 'FAIL') + ' status=' + st2 + ' | pay button back after signing | UI: ' + await p.textContent('#dwmsg'));
    await p.screenshot({ path: path.join(__dirname, 'live-dapp-end.png') });
    ok = ok1 && okBlock && ok2;
    const bal1 = await prov.getBalance(w.address); log('balance after ' + ethers.formatEther(bal1) + ' (delta ' + ethers.formatEther(bal1 - bal0) + ')');
    ok = ok1 && ok2;
  } finally { await b.close(); }
  console.log(ok ? 'LIVE DAPP E2E PASS' : 'LIVE DAPP E2E FAIL'); process.exit(ok ? 0 : 1);
})();
