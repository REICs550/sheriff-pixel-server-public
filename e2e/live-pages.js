// Needs the debug hooks (window.__game), which published pages no longer have: run against the LOCAL debug build
// (scripts/build-debug-local.sh, then serve /workspace/sheriff-debug-build on :8790) or set PAGE_URL/PAGE_FILE yourself.
// LIVE end-to-end against the public GitHub Pages tester + tunnel backend. Spends real TESTNET DOGE via RewardPool.
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const { ethers } = require('ethers');
const URL = process.env.PAGE_URL || 'http://localhost:8790/play-rewards.html';
const to = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.secrets', 'dogeos-recipient.json'))).address;
(async () => {
  const b = await chromium.launch(); const p = await b.newPage(); let ok = false;
  try {
    await p.goto(URL); await p.waitForFunction(() => window.__game && window.SheriffRewards);
    await p.waitForTimeout(3000); console.log('api:', await p.evaluate(() => window.SheriffRewards.api));
    await p.evaluate(() => window.__game.startGame());
    await p.waitForFunction(() => window.SheriffRewards.session, null, { timeout: 15000 });
    console.log('session ok; playing 66s...'); await p.waitForTimeout(66000);
    await p.evaluate(() => { window.__game.debugGive(45); window.__game.debugFinish(); });
    await p.waitForSelector('#rw.on', { timeout: 10000 });
    await p.fill('#rwaddr', to); await p.click('#rwgo');
    await p.waitForFunction(() => /tDOGE|Not paid|Error/.test(document.getElementById('rwmsg').textContent), null, { timeout: 120000 });
    console.log('UI:', await p.textContent('#rwmsg'));
    const href = await p.getAttribute('#rwmsg a', 'href').catch(() => null); console.log('tx link:', href);
    await p.screenshot({ path: path.join(__dirname, 'live-end.png') });
    const h = href && href.split('/tx/')[1];
    if (h) { const r = await new ethers.JsonRpcProvider('https://rpc.testnet.dogeos.com/').getTransactionReceipt(h);
      const pool = require('../contracts/build/deployment.json').address;
      console.log('receipt status', r.status, 'to', r.to); ok = r.status === 1 && r.to.toLowerCase() === pool.toLowerCase(); }
  } finally { await b.close(); }
  console.log(ok ? 'LIVE E2E PASS' : 'LIVE E2E FAIL'); process.exit(ok ? 0 : 1);
})();
