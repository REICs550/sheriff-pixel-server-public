// End-to-end: real server (manual-approval mode, so no chain spend) + headless Chromium playing the game copy.
const { chromium } = require('playwright'); const { spawn } = require('child_process'); const path = require('path');
const doge = require('../src/doge'); const { ethers } = require('ethers');
const BACKEND = process.env.E2E_BACKEND || 'dogeos';
(async () => {
  const port = 8799; const env = { ...process.env, PORT: port, PAYOUT_MODE: 'manual', ADMIN_TOKEN: 'e2e', SESSION_SECRET: 'e2e', PAYOUT_BACKEND: BACKEND, ARCADE: process.env.ARCADE || '0' }; // free-game /session has no runId; keep arcade off unless the caller sets it
  const srv = spawn('node', ['src/server.js'], { cwd: path.join(__dirname, '..'), env, stdio: 'inherit' });
  await new Promise(r => setTimeout(r, 1500));
  const b = await chromium.launch(); const p = await b.newPage(); let ok = false;
  try {
    await p.goto(`http://localhost:${port}/index.html`);
    await p.evaluate(() => window.__game.startGame());
    await p.waitForFunction(() => window.SheriffRewards.session, null, { timeout: 5000 });
    console.log('session token received; playing ~65s of game time...');
    await p.waitForTimeout(66000);
    await p.evaluate(() => { window.__game.debugGive(45); window.__game.debugFinish(); });
    await p.waitForSelector('#rw.on', { timeout: 8000 });
    const addr = BACKEND === 'dogeos' ? ethers.Wallet.createRandom().address : doge.addressOf(doge.newKeyPair());
    await p.fill('#rwaddr', addr); await p.click('#rwgo');
    await p.waitForFunction(() => /tDOGE|Not paid|Error/.test(document.getElementById('rwmsg').textContent), null, { timeout: 15000 });
    const msg = await p.textContent('#rwmsg'); console.log('claim UI result:', msg);
    await p.screenshot({ path: path.join(__dirname, 'e2e-end.png') });
    ok = /tDOGE — pending_approval/.test(msg);
    // second claim with the same (burned) token must fail
    const re = await p.evaluate(async () => (await fetch('/claim', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status);
    ok = ok && re === 400;
    const q = await fetch(`http://localhost:${port}/admin/queue`, { headers: { authorization: 'Bearer e2e' } }).then(r => r.json());
    console.log('admin queue:', JSON.stringify(q)); ok = ok && q.some(i => i.address === addr);
  } finally { await b.close(); srv.kill(); }
  console.log(ok ? 'E2E PASS' : 'E2E FAIL'); process.exit(ok ? 0 : 1);
})();
