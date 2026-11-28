// LIVE production check on DogeOS Chikyu TESTNET (test DOGE only), one Deputy (1 test DOGE) run.
//   default (published page, no debug hooks): proves the shipped build has no window.__game, shows the honest win range, takes a
//     Deputy entry, starts the game through window.SheriffGame, then Quit -> forfeit signed on-chain.
//   WIN=1 PAGE_FILE=/workspace/sheriff-debug-build/play-dapp.html (local debug build, served at the live URL so CORS matches, against the LIVE contract + server): Deputy entry,
//     cheat-finish after the minimum time, server resolve (/claim), accept -> RunCompleted payout matches the published formula.
// Injected EIP-1193 provider backed by .secrets/dogeos-recipient.json (key stays in Node, never printed).
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const { ethers } = require('ethers');
const URL = process.env.PAGE_URL || 'https://reics550.github.io/sheriff-pixel/play-dapp.html', WIN = process.env.WIN === '1', PAGE_FILE = process.env.PAGE_FILE;
const prov = new ethers.JsonRpcProvider('https://rpc.testnet.dogeos.com/');
const w = new ethers.Wallet(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.secrets', 'dogeos-recipient.json'))).privateKey, prov);
const log = m => console.log(new Date().toISOString().slice(11, 19), m); const results = [];
const check = (name, ok, info = '') => { results.push([name, ok]); log((ok ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : '')); };
(async () => {
  let granted = false; const b = await chromium.launch(); const p = await (await b.newContext()).newPage(); const warns = [];
  p.on('console', m => { if (/formula/i.test(m.text())) warns.push(m.text()); if (m.type() === 'error' && !/favicon|ERR_|404|relay\.mydoge/.test(m.text())) log('page error: ' + m.text()); });
  p.on('dialog', d => d.accept());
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
  if (PAGE_FILE) await p.route(u => u.href.split('?')[0] === URL, r => r.fulfill({ status: 200, contentType: 'text/html', body: fs.readFileSync(PAGE_FILE, 'utf8') }));
  await p.addInitScript(() => { const L = {}; window.ethereum = { isMetaMask: true, on: (e, f) => (L[e] ||= []).push(f), removeListener() {},
    request: async ({ method, params }) => { const r = await window.__ethReq(method, params || []); if (r && r.__err) { const e = new Error(r.__err.message); e.code = r.__err.code; throw e; } return r; } }; });
  try {
    log('page ' + URL + ' wallet ' + w.address + ' balance ' + ethers.formatEther(await prov.getBalance(w.address)));
    await p.goto(URL + (URL.includes('?') ? '&' : '?') + 't=' + Date.now()); await p.waitForFunction(() => window.SheriffGame && window.SheriffRewards?.dapp); await p.waitForTimeout(3000);
    const hooks = await p.evaluate(() => ({ dbg: typeof window.__game, frozen: Object.isFrozen(window.SheriffGame), keys: Object.keys(window.SheriffGame) }));
    if (!WIN) check('published build has no debug hooks; SheriffGame is start/stop/state only', hooks.dbg === 'undefined' && hooks.frozen && hooks.keys.sort().join() === 'startGame,state,stop', JSON.stringify(hooks));
    const intro = (await p.textContent('#dwc')).replace(/\s+/g, ' ');
    check('rules: honest copy (fixed duel timing, low win can pay less than the entry)', /less than (the|your) entry/i.test(intro) && /fixed|same for every/i.test(intro), intro.slice(0, 400));
    check('on-chain formula check agrees with the page (no mismatch warning)', !warns.some(t => /mismatch/i.test(t)), warns.join(' | '));
    const V5 = (await p.evaluate(() => (window.SHERIFF_NETWORK || {}).arcadeVersion)) === 5;
    const K = new ethers.Contract(await p.evaluate(() => window.ARCADE_ADDRESS), V5 ? require('../src/arcade-v5').ARCADE_V5_ABI : require('../src/arcade').ARCADE_ABI, w);
    const runOf = id => V5 ? K.getRun(id) : K.runs(id); const fa0 = V5 ? await K.feesAccrued() : 0n;
    await p.click('#dwconnect'); await p.waitForSelector('#dwtier0', { timeout: 30000 }); await p.waitForTimeout(2500);
    const picker = (await p.textContent('#dwbtns')).replace(/\s+/g, ' ');
    check('tier buttons show min-max win', /win 0\.495–1\.98/.test(picker), picker.slice(0, 300));
    await p.click('#dwtier0'); await p.click('#dwpay');
    if (await p.waitForSelector('#dwgateok', { timeout: 8000 }).catch(() => null)) { await p.check('#dwage'); await p.check('#dwterms'); await p.check('#dwregion'); await p.click('#dwgateok'); await p.waitForSelector('#dwpay'); await p.click('#dwpay'); }
    await p.waitForFunction(() => window.SheriffRewards.session, null, { timeout: 150000 });
    const run = await p.evaluate(() => window.SheriffRewards.run); const r = await runOf(run.runId);
    check('Deputy entry on-chain: 1 test DOGE, tier 0', Number(r.tier) === 0 && r.fee === ethers.parseEther('1'), 'run ' + run.runId);
    if (V5) { const tx = await prov.getTransaction(run.entryTx); check('v5 entry used a server-signed voucher (enter(uint8,uint8,bytes8,uint64,bytes))', tx && tx.data.startsWith('0xc21c293b'), tx && tx.hash); }
    check('game started via SheriffGame', (await p.evaluate(() => window.SheriffGame.state)) === 'play');
    if (!WIN) {
      await p.waitForTimeout(3000); await p.click('#dwquit').catch(async () => { await p.evaluate(() => document.getElementById('dwquit').click()); });
      await p.waitForSelector('#dwforfeit', { timeout: 20000 }); await p.click('#dwforfeit');
      await p.waitForFunction(() => window.SheriffRewards.lastForfeit, null, { timeout: 150000 });
      check('Quit -> forfeit signed, run closed on-chain, game stopped', Number((await runOf(run.runId)).status) === 4 && (await p.evaluate(() => window.SheriffGame.state)) !== 'play', 'status ' + (await runOf(run.runId)).status);
    } else {
      log('playing ~64s (minimum run time is 60s)...'); await p.waitForTimeout(64000);
      await p.evaluate(() => { window.__game.debugBalls(12); window.__game.debugBeatBoss(); });
      await p.waitForSelector('#dwaccept', { timeout: 150000 }); await p.waitForTimeout(1500);
      const c = await p.evaluate(() => window.SheriffRewards.lastClaim); log('claim ' + JSON.stringify(c));
      const tb = c.timeSec <= 120 ? 0.6 : 0.6 * (300 - c.timeSec) / 180, gross = Math.min(2, Math.max(0.5, 0.5 + 0.03 * c.balls + tb - 0.2 * c.hits));
      check('server resolve = published formula minus 1% fee', Math.abs(c.amountDoge - gross * 0.99) < 1e-5, `gross ${gross} net ${c.amountDoge}`);
      await p.click('#dwaccept'); await p.waitForFunction(() => window.SheriffRewards.lastAccept, null, { timeout: 150000 });
      const acc = await p.evaluate(() => window.SheriffRewards.lastAccept); const rc = await prov.getTransactionReceipt(acc.txid);
      const ev = rc.logs.map(l => { try { return K.interface.parseLog(l); } catch { return null; } }).find(e => e && e.name === 'RunCompleted');
      check('payout on-chain matches the claim', ev && ev.args.reward === BigInt(c.rewardWei), `paid ${ev && ethers.formatEther(ev.args.reward)} tx ${acc.txid}`);
      if (V5) { const rr = await K.getRun(run.runId); const fee = rr.houseFee; const want = ethers.parseEther(String(+(gross * 0.01).toFixed(18)));
        check('house fee on-chain = 1% of gross and accrued to the contract', ev.args.houseFee === fee && (await K.feesAccrued()) - fa0 === fee && (fee - want < 10n ** 12n && want - fee < 10n ** 12n), `fee ${ethers.formatEther(fee)}`);
        const fr = await K.feeRecipient(); const fb0 = await prov.getBalance(fr), acc0 = await K.feesAccrued(); const st = await (await K.sweepFees()).wait();
        check('sweepFees pays the separate fee wallet', (await prov.getBalance(fr)) - fb0 === acc0, `fee wallet ${fr} +${ethers.formatEther(acc0)} tx ${st.hash}`); }
    }
    log('wallet balance now ' + ethers.formatEther(await prov.getBalance(w.address)));
  } catch (e) { check('no exception', false, e.message); await p.screenshot({ path: path.join(__dirname, 'live-prod-error.png') }).catch(() => {}); }
  await b.close(); const bad = results.filter(x => !x[1]); log(`${results.length - bad.length}/${results.length} checks passed`); process.exit(bad.length ? 1 : 0);
})();
