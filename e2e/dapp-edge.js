// Edge cases on the live page (no chain spend): no wallet, mobile no wallet, rejected entry tx.
const { chromium, devices } = require('playwright'); const URL = 'https://reics550.github.io/sheriff-pixel/play-dapp.html';
(async () => { const b = await chromium.launch(); let ok = true;
  let p = await b.newPage(); await p.goto(URL); await p.waitForTimeout(1500); await p.click('#dwconnect'); await p.waitForTimeout(500);
  let t = await p.textContent('#dwbtns'); console.log('desktop no wallet:', t); ok &&= /No wallet found/.test(t);
  await p.keyboard.press('Space'); await p.waitForTimeout(500); console.log('game state w/o pay:', await p.evaluate(() => (window.SheriffGame || window.__game).state)); ok &&= (await p.evaluate(() => (window.SheriffGame || window.__game).state)) === 'title';
  const m = await b.newContext({ ...devices['iPhone 13'] }); p = await m.newPage(); await p.goto(URL); await p.waitForTimeout(1500);
  t = await p.textContent('#dwbtns'); console.log('mobile no wallet:', t); ok &&= /in-app browser/.test(t);
  p = await b.newPage(); await p.addInitScript(() => { window.ethereum = { on() {}, request: async ({ method, params }) => {
    if (/accounts/i.test(method)) return ['0x6fcc07963f4ad1497dad6d73cb53264de84d53b6']; if (method === 'eth_chainId') return '0x5fdaf3';
    if (method === 'eth_sendTransaction') { const e = new Error('User rejected the request.'); e.code = 4001; throw e; }
    return fetch('https://rpc.testnet.dogeos.com/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: params || [] }) }).then(r => r.json()).then(j => j.result); } }; });
  await p.goto(URL); await p.waitForSelector('#dwpay', { timeout: 20000 }); await p.click('#dwpay'); await p.waitForFunction(() => /rejected/.test(document.getElementById('dwmsg').textContent), null, { timeout: 15000 });
  t = await p.textContent('#dwmsg'); console.log('rejected:', t); ok &&= !!(await p.$('#dwpay'));
  await b.close(); console.log(ok ? 'EDGE PASS' : 'EDGE FAIL'); process.exit(ok ? 0 : 1); })();
