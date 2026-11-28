// Needs the debug hooks (window.__game), which published pages no longer have: run against the LOCAL debug build
// (scripts/build-debug-local.sh, then serve /workspace/sheriff-debug-build on :8790) or set PAGE_URL/PAGE_FILE yourself.
// LIVE v4 e2e on DogeOS Chikyu TESTNET (test DOGE only): terms/18+ gate, tier picker, Sheriff tier (2 DOGE, x2, harder game),
// 1% house fee on the win shown + paid on-chain, then a Deputy run that fails (fee stays in the pool, no house fee).
// Injected EIP-1193 provider backed by .secrets/dogeos-recipient.json (key stays in Node). PAGE_URL defaults to the live page.
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const { ethers } = require('ethers');
const URL = process.env.PAGE_URL || 'http://localhost:8790/play-dapp.html';
const prov = new ethers.JsonRpcProvider('https://rpc.testnet.dogeos.com/');
const w = new ethers.Wallet(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.secrets', 'dogeos-recipient.json'))).privateKey, prov);
const log = m => console.log(new Date().toISOString().slice(11, 19), m); const results = [];
const check = (name, ok, info = '') => { results.push([name, ok]); log((ok ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : '')); };
(async () => {
  let granted = false; const b = await chromium.launch(); const p = await (await b.newContext()).newPage();
  p.on('console', m => { if (m.type() === 'error' && !/favicon|ERR_|404/.test(m.text())) log('page error: ' + m.text()); });
  await p.exposeFunction('__ethReq', async (method, params) => {
    switch (method) {
      case 'eth_accounts': return granted ? [w.address.toLowerCase()] : [];
      case 'eth_requestAccounts': granted = true; return [w.address.toLowerCase()];
      case 'eth_chainId': return '0x5fdaf3';
      case 'personal_sign': return w.signMessage(ethers.toUtf8String(params[0]));
      case 'eth_sendTransaction': { const t = params[0]; const tx = await w.sendTransaction({ to: t.to, value: BigInt(t.value || 0), data: t.data }); log('wallet tx ' + tx.hash + ' value ' + ethers.formatEther(BigInt(t.value || 0))); return tx.hash; }
      default: return prov.send(method, params || []);
    }
  });
  await p.addInitScript(() => { const L = {}; window.ethereum = { isMetaMask: true, on: (e, f) => (L[e] ||= []).push(f), removeListener() {},
    request: async ({ method, params }) => { const r = await window.__ethReq(method, params || []); if (r && r.__err) { const e = new Error(r.__err.message); e.code = r.__err.code; throw e; } return r; } }; });
  try {
    await p.goto(URL + (URL.includes('?') ? '&' : '?') + 't=' + Date.now()); await p.waitForFunction(() => window.__game && window.SheriffRewards?.dapp); await p.waitForTimeout(2500);
    const intro = await p.textContent('#dwc'); check('rules show tiers + 1% fee + terms link', /1% fee on winnings/.test(intro) && /Deputy 1/.test(intro) && /Marshal 5/.test(intro) && await p.$('#dwfoot a[href="terms.html"]') !== null);
    const K = new ethers.Contract(await p.evaluate(() => window.ARCADE_ADDRESS), require('../src/arcade').ARCADE_ABI, w);
    await p.click('#dwconnect'); await p.waitForSelector('#dwtier1', { timeout: 30000 }); await p.waitForTimeout(2500);
    check('tier picker shows 3 tiers', (await p.$$('#dwbtns .tier')).length === 3, (await p.textContent('#dwbtns')).replace(/\s+/g, ' ').slice(0, 300));
    await p.click('#dwtier1'); await p.click('#dwpay'); await p.waitForSelector('#dwgateok', { timeout: 10000 });
    check('18+/terms gate before first paid game', true);
    await p.click('#dwgateok'); check('gate requires all boxes', /confirm all three/.test(await p.textContent('#dwmsg')));
    await p.check('#dwage'); await p.check('#dwterms'); await p.check('#dwregion'); await p.click('#dwgateok');
    await p.waitForSelector('#dwpay'); check('terms remembered locally', await p.evaluate(() => window.SheriffRewards.termsOk()));
    const pool0 = await prov.getBalance(K.target);
    await p.click('#dwpay'); await p.waitForFunction(() => window.SheriffRewards.session, null, { timeout: 150000 });
    const run1 = await p.evaluate(() => window.SheriffRewards.run); const r1 = await K.runs(run1.runId);
    check('Sheriff tier paid 2 DOGE, on-chain tier 1', Number(r1.tier) === 1 && r1.fee === ethers.parseEther('2'), 'run ' + run1.runId);
    const diff = await p.evaluate(() => window.__game.diff); check('harder game at Sheriff tier', diff.enemySpeed === 1.25 && diff.drawWindow === 0.88 && diff.name === 'Sheriff', JSON.stringify(diff));
    log('playing ~68s...'); await p.waitForTimeout(68000);
    await p.evaluate(() => { window.__game.debugBalls(20); window.__game.debugBeatBoss(); });
    await p.waitForSelector('#dwaccept', { timeout: 150000 }); await p.waitForTimeout(1500);
    const c = await p.evaluate(() => window.SheriffRewards.lastClaim); const card = (await p.textContent('#dwbtns')).replace(/\s+/g, ' ');
    log('claim ' + JSON.stringify(c)); log('card: ' + card);
    const tb = c.timeSec <= 120 ? 0.6 : 0.6 * (300 - c.timeSec) / 180, f = Math.min(2, Math.max(0.5, 0.5 + 0.03 * c.balls + tb - 0.2 * c.hits)), gross = f * 2;
    check('reward = formula x2 minus 1% fee', Math.abs(c.amountDoge - gross * 0.99) < 1e-5 && Math.abs(c.houseFeeDoge - gross * 0.01) < 1e-5, `gross ${gross} net ${c.amountDoge} fee ${c.houseFeeDoge}`);
    check('result screen shows the 1% fee', /House fee \(1% of winnings\)/.test(card) && /You receive/.test(card));
    await p.screenshot({ path: path.join(__dirname, 'live-tier-reward.png') });
    const fees0 = await K.feesAccrued(), bal0 = await prov.getBalance(w.address);
    await p.click('#dwaccept'); await p.waitForFunction(() => window.SheriffRewards.lastAccept, null, { timeout: 150000 });
    const acc = await p.evaluate(() => window.SheriffRewards.lastAccept); const rc = await prov.getTransactionReceipt(acc.txid);
    // (wallet balance delta also includes the rollup L1 data fee, so check the contract's RunCompleted event instead)
    const ev = rc.logs.map(l => { try { return K.interface.parseLog(l); } catch { return null; } }).find(e => e && e.name === 'RunCompleted');
    check('payout = net, fee booked on-chain', ev && ev.args.reward === BigInt(c.rewardWei) && ev.args.houseFee === BigInt(c.houseFeeWei) && (await K.feesAccrued()) - fees0 === BigInt(c.houseFeeWei), `paid ${ev && ethers.formatEther(ev.args.reward)} fee +${ethers.formatEther((await K.feesAccrued()) - fees0)}`);
    // --- Deputy run that fails: entry stays in the pool, no house fee ---
    await p.waitForSelector('#dwtier0'); await p.click('#dwtier0'); await p.click('#dwpay'); await p.waitForFunction(() => window.SheriffRewards.session, null, { timeout: 150000 });
    const run2 = await p.evaluate(() => window.SheriffRewards.run); check('Deputy run tier 0 + normal difficulty', Number((await K.runs(run2.runId)).tier) === 0 && (await p.evaluate(() => window.__game.diff.enemySpeed)) === 1);
    const poolPre = await prov.getBalance(K.target), feesPre = await K.feesAccrued();
    await p.waitForTimeout(4000); await p.evaluate(() => window.__game.debugDie()); await p.waitForSelector('#dwforfeit', { timeout: 15000 });
    const fcard = (await p.textContent('#dwbtns')).replace(/\s+/g, ' '); check('forfeit shows the 1 DOGE entry', /entry fee of 1 test DOGE/.test(fcard), fcard.slice(0, 160));
    await p.click('#dwforfeit'); await p.waitForFunction(() => window.SheriffRewards.lastForfeit, null, { timeout: 150000 });
    check('failed run: fee stays in pool, no house fee', (await prov.getBalance(K.target)) === poolPre && (await K.feesAccrued()) === feesPre && Number((await K.runs(run2.runId)).status) === 4);
    log('pool before ' + ethers.formatEther(pool0) + ' after ' + ethers.formatEther(await prov.getBalance(K.target)) + ', feesAccrued ' + ethers.formatEther(await K.feesAccrued()));
  } catch (e) { check('no exception', false, e.message); await p.screenshot({ path: path.join(__dirname, 'live-tier-error.png') }).catch(() => {}); }
  await b.close(); const bad = results.filter(r => !r[1]); log(`${results.length - bad.length}/${results.length} checks passed`); process.exit(bad.length ? 1 : 0);
})();
