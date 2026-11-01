// Repro of "Sign in with Google (DogeOS wallet)" up to Google's account chooser. Records the popup redirect chain. Never signs in.
const { chromium } = require('playwright'); const fs = require('fs');
const DIR = process.env.PAGES_DIR, URL = 'https://reics550.github.io/sheriff-pixel/';
(async () => {
  const b = await chromium.launch(); const ctx = await b.newContext({ viewport: { width: 1280, height: 800 } }); const p = await ctx.newPage();
  if (DIR) await p.route(URL + '**', r => { const f = new global.URL(r.request().url()).pathname.split('/').pop(); const fp = DIR + '/' + f;
    fs.existsSync(fp) ? r.fulfill({ body: fs.readFileSync(fp), contentType: f.endsWith('.js') ? 'application/javascript' : f.endsWith('.css') ? 'text/css' : 'text/html' }) : r.continue(); });
  const log = m => console.log(m);
  p.on('console', m => { if (m.type() === 'error') log('console error: ' + m.text().slice(0, 200)); });
  await p.goto(URL + 'play-dapp.html?t=' + Date.now()); await p.waitForSelector('#dwg');
  log('buttons: ' + JSON.stringify(await p.$$eval('#dwbtns button', bs => bs.map(b => b.innerText))));
  const popP = ctx.waitForEvent('page', { timeout: 30000 }).catch(() => null);
  await p.click('#dwg');
  const pop = await popP; log('popup: ' + (pop ? 'opened' : 'none'));
  if (!pop) { log('msg: ' + await p.textContent('#dwmsg')); log(await p.evaluate(() => document.body.innerText.slice(-600))); await b.close(); process.exit(1); }
  const chain = [];
  pop.on('framenavigated', f => { if (f === pop.mainFrame()) chain.push(f.url().replace(/([?&](state|code_challenge|nonce|client_id|login_hint|request|ticket)=)[^&]+/g, '$1…').slice(0, 220)); });
  pop.on('response', r => { if (r.request().isNavigationRequest() && r.status() >= 300 && r.status() < 400) chain.push('  ' + r.status() + ' → ' + (r.headers().location || '').replace(/([?&](state|code_challenge|nonce|client_id|request)=)[^&]+/g, '$1…').slice(0, 220)); });
  await pop.waitForURL(/accounts\.google\.com/, { timeout: 30000 }).catch(() => {});
  await pop.waitForTimeout(4000);
  log('redirect chain:\n' + chain.join('\n'));
  const url = pop.url(), txt = await pop.evaluate(() => document.body.innerText.slice(0, 300)).catch(() => '');
  log('final popup host: ' + new global.URL(url).host + new global.URL(url).pathname); log('popup text: ' + txt.replace(/\s+/g, ' '));
  await pop.screenshot({ path: __dirname + '/google-chooser.png' });
  const ok = /accounts\.google\.com/.test(url) && /Sign in|Choose an account|Email or phone/i.test(txt);
  log(ok ? 'PASS reached Google account chooser' : 'FAIL did not reach Google chooser');
  await pop.close(); await p.waitForTimeout(3000); log('page msg after close: ' + await p.textContent('#dwmsg'));
  await b.close(); process.exit(ok ? 0 : 1);
})();
