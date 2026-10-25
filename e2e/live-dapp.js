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
        const t = params[0]; const tx = await w.sendTransaction({ to: t.to, value: BigInt(t.value || 0), data: t.data }); log('entry tx ' + tx.hash); return tx.hash; }
      default: return prov.send(method, params || []);
    }
  });
  await p.addInitScript(() => { const L = {};
    window.ethereum = { isMetaMask: true, on: (e, f) => (L[e] ||= []).push(f), removeListener() {},
      request: async ({ method, params }) => { const r = await window.__ethReq(method, params || []); if (r && r.__err) { const e = new Error(r.__err.message); e.code = r.__err.code; throw e; } if (method.startsWith('wallet_')) (L.chainChanged || []).forEach(f => f('0x5fdaf3')); return r; } }; });
  const bal0 = await prov.getBalance(w.address); log('player ' + w.address + ' balance ' + ethers.formatEther(bal0));
  try {
    await p.goto(URL); await p.waitForFunction(() => window.__game && window.SheriffRewards?.dapp); await p.waitForTimeout(2500);
    log('api: ' + await p.evaluate(() => window.SheriffRewards.api));
    log('banner: ' + await p.textContent('#tnet'));
    await p.click('#dwconnect'); await p.waitForSelector('#dwpay', { timeout: 20000 }); log('connected: ' + await p.textContent('#dwacct'));
    await p.click('#dwpay');
    await p.waitForFunction(() => window.SheriffRewards.session, null, { timeout: 120000 });
    const run = await p.evaluate(() => window.SheriffRewards.run); log('run ' + JSON.stringify(run) + ' state=' + await p.evaluate(() => window.__game.state));
    log('playing ~66s of game time...'); await p.waitForTimeout(66000);
    await p.evaluate(() => { window.__game.debugGive(45); window.__game.debugFinish(); });
    await p.waitForFunction(() => window.SheriffRewards.lastClaim, null, { timeout: 150000 });
    const c = await p.evaluate(() => window.SheriffRewards.lastClaim); log('claim ' + JSON.stringify(c));
    await p.waitForTimeout(3000); log('UI: ' + await p.textContent('#dwmsg') + ' | ' + await p.textContent('#dwacct'));
    await p.screenshot({ path: path.join(__dirname, 'live-dapp-end.png') });
    const rc = c.txid && await prov.getTransactionReceipt(c.txid); const rcE = await prov.getTransactionReceipt(run.entryTx);
    const bal1 = await prov.getBalance(w.address); log('balance after ' + ethers.formatEther(bal1) + ' (delta ' + ethers.formatEther(bal1 - bal0) + ')');
    ok = rcE?.status === 1 && rc?.status === 1 && c.status === 'sent';
  } finally { await b.close(); }
  console.log(ok ? 'LIVE DAPP E2E PASS' : 'LIVE DAPP E2E FAIL'); process.exit(ok ? 0 : 1);
})();
