// Headless check of the wallet re-verification step (personal_sign before enter / acceptReward / acknowledgeForfeit).
// Spends NO test DOGE: eth_sendTransaction is intercepted (recorded, faked); reads (eth_call runs()) hit the real testnet.
// Key stays in Node (.secrets/dogeos-recipient.json). Serves the local built page at its GitHub Pages URL so the live API's CORS applies.
const { chromium } = require('playwright'); const fs = require('fs'); const path = require('path'); const { ethers } = require('ethers');
const PAGE = process.env.PAGE_FILE || '/workspace/sheriff-pixel-pages/play-dapp.html', URL = 'https://reics550.github.io/sheriff-pixel/play-dapp.html';
const prov = new ethers.JsonRpcProvider('https://rpc.testnet.dogeos.com/');
const w = new ethers.Wallet(JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.secrets', 'dogeos-recipient.json'))).privateKey);
const other = ethers.Wallet.createRandom(); const RUN_STARTED = '0x8279b986fcf73126dd2ae7f66849bf28a0a143831f7509ef40dbfb9e345defc0';
const results = [];
async function scenario(name, { sign, runId, flow }, expect) {
  const b = await chromium.launch(); const p = await (await b.newContext()).newPage(); const sent = []; const signs = [];
  await p.route(URL + '*', r => r.fulfill({ body: fs.readFileSync(PAGE), contentType: 'text/html' }));
  await p.route('**/dogeos-connect.*', r => r.fulfill({ body: '' }));
  await p.route('**/session', r => r.fulfill({ json: { ok: true, token: 't' }, headers: { 'access-control-allow-origin': '*' } }));
  await p.route('**/claim', r => r.fulfill({ json: { ok: true, status: 'awaiting_signature', runId: String(runId), balls: 10, timeSec: 200, hits: 0, rewardWei: '1000000000000000000', url: 'x' }, headers: { 'access-control-allow-origin': '*' } }));
  await p.exposeFunction('__ethReq', async (method, params) => {
    switch (method) {
      case 'eth_accounts': case 'eth_requestAccounts': return [w.address.toLowerCase()];
      case 'eth_chainId': return '0x5fdaf3';
      case 'personal_sign': { const msg = ethers.toUtf8String(params[0]); signs.push(msg);
        if (sign === 'cancel') return { __err: { code: 4001, message: 'User rejected the request.' } };
        return (sign === 'other' ? other : w).signMessage(msg); }
      case 'eth_sendTransaction': { const h = '0x' + (sent.length + 1).toString(16).padStart(64, 'f'); sent.push({ data: params[0].data.slice(0, 10), hash: h }); return h; }
      case 'eth_getTransactionReceipt': if (/^0xf{60}/.test(params[0])) return { status: '0x1', logs: [{ address: '0x5f8660474854ac0113ca7efa9f279f0f6c6904a4', topics: [RUN_STARTED, ethers.toBeHex(runId, 32)] }] };
      default: return prov.send(method, params || []);
    }
  });
  await p.addInitScript(() => { window.ethereum = { on() {}, removeListener() {}, request: async ({ method, params }) => { const r = await window.__ethReq(method, params || []); if (r && r.__err) { const e = new Error(r.__err.message); e.code = r.__err.code; throw e; } return r; } }; });
  await p.goto(URL + '?t=' + Date.now()); await p.waitForFunction(() => (window.SheriffGame || window.__game) && window.SheriffRewards?.dapp); await p.waitForTimeout(1500);
  if (await p.$('#dwconnect')) await p.click('#dwconnect'); await p.waitForSelector('#dwpay', { timeout: 20000 });
  const step = async fn => { await p.evaluate(fn); await p.waitForFunction(() => !document.querySelector('#dwc button:disabled'), null, { timeout: 60000 }).catch(() => {}); await p.waitForTimeout(800); };
  if (flow === 'enter') await step(() => window.SheriffRewards.pay());
  else { // enter with the real key first, then test the result step with the scenario's signer
    const s = sign; sign = 'ok'; await step(() => window.SheriffRewards.pay()); sign = s;
    if (flow === 'forfeit') { await p.evaluate(() => window.SheriffRewards.quit()); await step(() => window.SheriffRewards.signForfeit()); }
    else { await p.waitForFunction(() => window.SheriffRewards.session); await p.evaluate(() => window.SheriffRewards.onEnd({ bossDefeated: true, completed: true, balls: 10, hits: 0, saved: 10, time: 200 })); await p.waitForFunction(() => window.SheriffRewards.reward, null, { timeout: 15000 }); await step(() => window.SheriffRewards.signAccept()); } }
  const msg = (await p.textContent('#dwmsg')).trim(); const proof = await p.evaluate(() => window.SheriffRewards.lastOwnerProof || null);
  const want = { enter: '0xe97dcb62', forfeit: '0x6f44d369', accept: '0x6ab5f778' }[flow]; const txSent = sent.some(t => t.data === want);
  const pass = expect.proceed ? txSent && proof && (flow === 'enter' || proof.server === 'ok') : !txSent && expect.re.test(msg);
  results.push({ name, pass, txSent, server: proof && proof.server, msg: msg.slice(0, 150), signedMsg: signs[signs.length - 1] && signs[signs.length - 1].split('\n')[0] });
  console.log((pass ? 'PASS ' : 'FAIL ') + name + ' | tx sent: ' + txSent + ' | server: ' + (proof && proof.server) + ' | UI: ' + msg.slice(0, 150));
  await b.close();
}

(async () => {
  console.log('simulated wallet ' + w.address.slice(0, 6) + '…' + w.address.slice(-4));
  await scenario('enter: matching signature proceeds', { sign: 'ok', runId: 4, flow: 'enter' }, { proceed: true });
  await scenario('enter: signature from a different address is blocked', { sign: 'other', runId: 4, flow: 'enter' }, { re: /not the connected wallet.*blocked/ });
  await scenario('enter: cancelled signature is blocked', { sign: 'cancel', runId: 4, flow: 'enter' }, { re: /cancelled.*nothing was sent/ });
  await scenario('forfeit run #4 (player = wallet): proceeds, server agrees', { sign: 'ok', runId: 4, flow: 'forfeit' }, { proceed: true });
  await scenario('forfeit: different signer blocked', { sign: 'other', runId: 4, flow: 'forfeit' }, { re: /blocked/ });
  await scenario('forfeit: cancelled blocked', { sign: 'cancel', runId: 4, flow: 'forfeit' }, { re: /cancelled/ });
  await scenario('forfeit run #5 (on-chain player is another wallet): blocked', { sign: 'ok', runId: 5, flow: 'forfeit' }, { re: /run belongs to .*blocked/ });
  await scenario('acceptReward run #4: proceeds, server agrees', { sign: 'ok', runId: 4, flow: 'accept' }, { proceed: true });
  await scenario('acceptReward: different signer blocked', { sign: 'other', runId: 4, flow: 'accept' }, { re: /blocked/ });
  await scenario('acceptReward: cancelled blocked', { sign: 'cancel', runId: 4, flow: 'accept' }, { re: /cancelled/ });
  await scenario('acceptReward run #5 (other player): blocked', { sign: 'ok', runId: 5, flow: 'accept' }, { re: /run belongs to .*blocked/ });
  console.log('example signed message: ' + results[0].signedMsg);
  console.log(results.filter(r => r.pass).length + '/' + results.length + ' passed'); process.exit(results.every(r => r.pass) ? 0 : 1);
})().catch(e => { console.error(e); process.exit(1); });
