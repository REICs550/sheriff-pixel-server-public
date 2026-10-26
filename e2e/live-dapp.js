// LIVE pay-to-play e2e on DogeOS Chikyu TESTNET: headless Chromium + injected EIP-1193 provider backed by the recipient
// test wallet (.secrets/dogeos-recipient.json; key stays in Node, never in the page). Spends test DOGE only.
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const { ethers } = require('ethers');
const URL = process.env.PAGE_URL || 'https://reics550.github.io/sheriff-pixel/play-dapp.html';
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
    const K = new ethers.Contract(await p.evaluate(() => window.ARCADE_ADDRESS), ['function runs(uint256) view returns (address,uint64,uint8,uint8,uint128)'], prov);
    // --- run 1: complete the level with 20 balls -> expect 0.5 + 20*0.05 = 1.5 ---
    await p.click('#dwpay'); await p.waitForFunction(() => window.SheriffRewards.session, null, { timeout: 120000 });
    const run1 = await p.evaluate(() => window.SheriffRewards.run); log('run1 ' + JSON.stringify(run1));
    log('playing ~66s...'); await p.waitForTimeout(66000);
    await p.evaluate(() => { window.__game.debugBalls(20); window.__game.debugFinish(); });
    await p.waitForFunction(() => window.SheriffRewards.lastClaim, null, { timeout: 150000 });
    const c = await p.evaluate(() => window.SheriffRewards.lastClaim); log('claim ' + JSON.stringify(c));
    const rc = c.txid && await prov.getTransactionReceipt(c.txid);
    const ok1 = rc?.status === 1 && c.status === 'sent' && c.balls === 20 && c.amountDoge === 1.5 && Number((await K.runs(run1.runId))[2]) === 2;
    log('run1 ' + (ok1 ? 'PASS' : 'FAIL') + ' | UI: ' + await p.textContent('#dwmsg'));
    // --- run 2: die -> forfeit message -> player signs acknowledgeForfeit ---
    await p.waitForSelector('#dwpay', { timeout: 30000 }); const poolB = await prov.getBalance(K.target);
    await p.click('#dwpay'); await p.waitForFunction(() => window.SheriffRewards.session, null, { timeout: 120000 });
    const run2 = await p.evaluate(() => window.SheriffRewards.run); log('run2 ' + JSON.stringify(run2));
    await p.waitForTimeout(5000); await p.evaluate(() => window.__game.debugDie());
    await p.waitForSelector('#dwforfeit', { timeout: 10000 }); log('forfeit prompt: ' + await p.textContent('#dwbtns'));
    await p.screenshot({ path: path.join(__dirname, 'live-forfeit-prompt.png') });
    await p.click('#dwforfeit'); await p.waitForFunction(() => window.SheriffRewards.lastForfeit, null, { timeout: 150000 });
    const f = await p.evaluate(() => window.SheriffRewards.lastForfeit); log('forfeit ' + JSON.stringify(f));
    const frc = await prov.getTransactionReceipt(f.txid); const st2 = Number((await K.runs(run2.runId))[2]);
    const ok2 = frc?.status === 1 && frc.from.toLowerCase() === w.address.toLowerCase() && st2 === 3 && f.runId === run2.runId;
    log('run2 ' + (ok2 ? 'PASS' : 'FAIL') + ' status=' + st2 + ' pool before entry ' + ethers.formatEther(poolB) + ' after ' + ethers.formatEther(await prov.getBalance(K.target)) + ' | UI: ' + await p.textContent('#dwmsg'));
    await p.screenshot({ path: path.join(__dirname, 'live-dapp-end.png') });
    const bal1 = await prov.getBalance(w.address); log('balance after ' + ethers.formatEther(bal1) + ' (delta ' + ethers.formatEther(bal1 - bal0) + ')');
    ok = ok1 && ok2;
  } finally { await b.close(); }
  console.log(ok ? 'LIVE DAPP E2E PASS' : 'LIVE DAPP E2E FAIL'); process.exit(ok ? 0 : 1);
})();
