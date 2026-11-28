// Local, no-chain: mock /eligibility + an injected wallet, then assert the picker states on the built page.
// PAGE_URL defaults to the just-built local Pages tree. Does not spend test DOGE.
const { chromium } = require('playwright'); const http = require('http'); const path = require('path');
const URL = process.env.PAGE_URL || 'http://127.0.0.1:8099/play-dapp.html';
const T = (over = {}) => ([
  { index: 0, name: 'Deputy', feeDoge: '1', mult: 1, maxGrossDoge: 2, maxNetDoge: 1.98, offered: true, allowed: true, reason: null, difficulty: {}, ...over[0] },
  { index: 1, name: 'Sheriff', feeDoge: '2', mult: 2, maxGrossDoge: 4, maxNetDoge: 3.96, offered: true, allowed: true, reason: null, difficulty: {}, ...over[1] },
  { index: 2, name: 'Marshal', feeDoge: '5', mult: 5, maxGrossDoge: 10, maxNetDoge: 9.9, offered: true, allowed: true, reason: null, difficulty: {}, ...over[2] },
]);
const hide = r => ({ allowed: false, reason: r });
let payload, status = 200, failFetch = false;
const srv = http.createServer((req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'content-type,authorization,x-pinggy-no-screen');
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (failFetch) { res.destroy(); return; }
  const u = req.url.split('?')[0];
  if (u === '/health') return res.end(JSON.stringify({ ok: true, network: 'test' }));
  if (u === '/eligibility') {
    res.writeHead(status, { 'content-type': 'application/json' });
    return res.end(typeof payload === 'string' ? payload : JSON.stringify(payload));
  }
  res.writeHead(404); res.end();
});
const log = m => console.log(m); const results = [];
const check = (name, ok, info = '') => { results.push([name, ok]); log((ok ? 'PASS ' : 'FAIL ') + name + (info ? ' — ' + info : '')); };
(async () => {
  await new Promise(r => srv.listen(0, r)); const api = 'http://127.0.0.1:' + srv.address().port;
  const b = await chromium.launch(); const page = await b.newPage({ viewport: { width: 900, height: 900 } });
  let balHex = '0x' + (10n * 10n ** 18n).toString(16);
  await page.exposeFunction('__ethReq', async (method) => {
    if (method === 'eth_accounts' || method === 'eth_requestAccounts') return ['0x6fcc07963f4ad1497dad6d73cb53264de84d53b6'];
    if (method === 'eth_chainId') return '0x5fdaf3';
    if (method === 'eth_getBalance') return balHex;
    return '0x';
  });
  await page.addInitScript(() => {
    window.ethereum = { isMetaMask: true, on() {}, removeListener() {},
      request: async ({ method, params }) => window.__ethReq(method, params || []) };
  });
  async function openWith(elig, bal = 10n) {
    payload = elig; status = 200; failFetch = false; balHex = '0x' + (bal * 10n ** 18n).toString(16);
    await page.goto(URL + (URL.includes('?') ? '&' : '?') + 'rewards=' + encodeURIComponent(api) + '&t=' + Date.now());
    await page.waitForFunction(() => (window.SheriffGame || window.__game) && window.SheriffRewards?.dapp);
    await page.click('#dwconnect');
    await page.waitForTimeout(2500);
    if (await page.$('#dwgateok')) {
      await page.check('#dwage'); await page.check('#dwterms'); await page.check('#dwregion'); await page.click('#dwgateok');
      await page.waitForTimeout(800);
    }
  }
  const txt = async (sel) => ((await page.$(sel)) ? (await page.textContent(sel)).replace(/\s+/g, ' ').trim() : '');
  try {
    payload = { ok: true, eligible: true, reason: null, tiers: T(), pool: { availableDoge: 26.6, paused: false }, entryLimit: 20, entriesToday: 0, termsVersion: '2026-11-26' };
    await openWith(payload);
    check('normal: three payable tiers + Pay', (await page.$$('#dwbtns .tier:not([disabled])')).length === 3 && !!(await page.$('#dwpay')), await txt('#dwbtns'));
    await page.screenshot({ path: path.join(__dirname, 'picker-normal.png') });

    payload = { ok: true, eligible: false, reason: 'no_tier_available', tiers: T({ 0: hide('pool_low'), 1: hide('pool_low'), 2: hide('pool_low') }), pool: { availableDoge: 0.5, paused: false } };
    await page.evaluate(async (p) => { window.SheriffRewards._setElig && window.SheriffRewards._setElig(p); /* fallback: */ }, payload);
    // force a refetch of the new payload
    if (await page.$('#dweligrefresh')) await page.click('#dweligrefresh');
    else await page.evaluate(async () => window.SheriffRewards.refreshElig && window.SheriffRewards.refreshElig(true));
    await page.waitForTimeout(1000);
    let body = await txt('#dwpaused');
    check('empty pool: paused copy + free game + Refresh', /prize pool is refilling/.test(body) && /Failed runs and top-ups/.test(body) && !!(await page.$('#dwfree')) && !!(await page.$('#dweligrefresh')) && !(await page.$('#dwpay')), body);
    const href = await page.getAttribute('#dwfree', 'href');
    check('free-game link points at the live free page', href === 'https://reics550.github.io/sheriff-pixel/', href);
    await page.screenshot({ path: path.join(__dirname, 'picker-paused-pool.png') });

    payload = { ok: true, eligible: false, reason: 'no_tier_available', tiers: T({ 0: hide('daily_budget'), 1: hide('daily_budget'), 2: hide('daily_budget') }), payoutBudgetLeftDoge: 0 };
    await page.evaluate(async () => window.SheriffRewards.refreshElig && window.SheriffRewards.refreshElig(true));
    await page.waitForTimeout(1000);
    body = await txt('#dwpaused');
    check('daily budget exhausted: paused until tomorrow', /prize budget is used up/.test(body) && /tomorrow/.test(body) && !!(await page.$('#dwfree')), body);
    await page.screenshot({ path: path.join(__dirname, 'picker-paused-budget.png') });

    payload = { ok: true, eligible: true, reason: null, tiers: T({ 2: hide('pool_low') }), pool: { availableDoge: 6, paused: false } };
    await page.evaluate(async () => window.SheriffRewards.refreshElig && window.SheriffRewards.refreshElig(true));
    await page.waitForTimeout(1000);
    const note = await txt('#dwhidden');
    check('Marshal only hidden: unlock note, Pay still there', /Marshal unlocks when the pool has more DOGE/.test(note) && !!(await page.$('#dwpay')) && (await page.$('#dwtier2[disabled]')), note + ' | ' + await txt('#dwbtns'));
    await page.screenshot({ path: path.join(__dirname, 'picker-marshal-hidden.png') });

    failFetch = true;
    await page.evaluate(async () => window.SheriffRewards.refreshElig && window.SheriffRewards.refreshElig(true));
    await page.waitForTimeout(1500);
    body = await txt('#dwpaused');
    check('server offline: friendly copy, no Pay, Refresh', /reward server is offline, try again shortly/i.test(body) && !!(await page.$('#dweligrefresh')) && !(await page.$('#dwpay')), body);
    await page.screenshot({ path: path.join(__dirname, 'picker-offline.png') });
    failFetch = false;

    payload = { ok: true, eligible: true, reason: null, tiers: T(), pool: { availableDoge: 26, paused: false } };
    balHex = '0x' + (12n * 10n ** 17n).toString(16); // 1.2 DOGE
    await page.evaluate(async () => window.SheriffRewards.refreshElig && window.SheriffRewards.refreshElig(true));
    await page.waitForTimeout(800);
    await page.click('#dwtier1'); // Sheriff, 2 DOGE
    await page.waitForTimeout(400);
    const low = await txt('#dwlow');
    check('low balance for Sheriff: message + no Pay, Deputy still choosable', /Sheriff tier needs 2/.test(low) && /Pick Deputy/.test(low) && !(await page.$('#dwpay')) && !(await page.$('#dwtier0[disabled]')), low);
    await page.screenshot({ path: path.join(__dirname, 'picker-low-balance.png') });
  } catch (e) { check('no exception', false, e.message); await page.screenshot({ path: path.join(__dirname, 'picker-error.png') }).catch(() => {}); }
  await b.close(); srv.close();
  const bad = results.filter(r => !r[1]); log(`${results.length - bad.length}/${results.length} checks passed`);
  process.exit(bad.length ? 1 : 0);
})();
