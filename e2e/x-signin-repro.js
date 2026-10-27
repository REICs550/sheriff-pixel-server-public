// Repro of the "Sign in with X" flow up to X's Authorize screen; then closes the popup and checks the page recovers.
const { chromium } = require('playwright');
const URL = process.env.PAGE_URL || 'https://reics550.github.io/sheriff-pixel/play-dapp.html';
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const p = await ctx.newPage();
  const t0 = Date.now(), log = m => console.log(((Date.now() - t0) / 1000).toFixed(1) + 's', m);
  p.on('console', m => { if (m.type() === 'error' || /dogeos|auth/i.test(m.text())) log('console ' + m.type() + ': ' + m.text().slice(0, 200)); });
  await p.goto(URL + '?t=' + Date.now()); await p.waitForSelector('#dwx'); await p.waitForTimeout(1500);
  await p.click('#dwx'); await p.waitForTimeout(5000);
  const xBtn = p.locator('button:visible', { hasText: /^\s*(X|Twitter|Continue with X)\s*$/i }).first();
  const cands = await p.$$eval('button', bs => bs.filter(b => b.offsetParent).map(b => (b.innerText || b.getAttribute('aria-label') || '').trim()).slice(0, 30)); log('buttons: ' + JSON.stringify(cands));
  const popP = ctx.waitForEvent('page', { timeout: 15000 }).catch(() => null);
  let clicked = false; for (const sel of ['[aria-label*="X" i]', 'button:has-text("X")', 'text=/Continue with X|Sign in with X|Twitter/i']) { try { const loc = p.locator(sel).filter({ hasNotText: 'DogeOS wallet' }).last(); if (await loc.count()) { await loc.click({ timeout: 3000 }); clicked = true; log('clicked ' + sel); break; } } catch {} }
  const pop = await popP; log('popup: ' + (pop ? 'opened' : 'none') + ' clicked=' + clicked);
  if (pop) { await pop.waitForLoadState('domcontentloaded').catch(() => {}); await pop.waitForTimeout(6000); log('popup url: ' + pop.url().slice(0, 120)); }
  log('page msg: ' + await p.textContent('#dwmsg') + ' | modal: ' + (await p.evaluate(() => document.body.innerText.match(/Signing in[^\n]*\n?[^\n]*/)?.[0] || '-')));
  if (pop) { await pop.close(); log('popup closed by user'); }
  for (let i = 0; i < 10; i++) { await p.waitForTimeout(3000); log('page msg: ' + await p.textContent('#dwmsg') + ' | modal: ' + (await p.evaluate(() => (document.body.innerText.match(/(Signing in|Log in or sign up|Connecting your wallet|closed|cancel)[^\n]*/i) || ['-'])[0]))); }
  await p.screenshot({ path: __dirname + '/x-repro.png' }); await b.close();
})();
