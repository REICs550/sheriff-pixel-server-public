// Local QA of the X sign-in safeguards (new bridge + page): timeout fallback, popup-closed recovery, in-app banner, email option.
const { chromium } = require('playwright'); const fs = require('fs');
const DIR = process.env.PAGES_DIR || '/workspace/sheriff-pixel-pages', URL = 'https://reics550.github.io/sheriff-pixel/';
let pass = 0, fail = 0; const ok = (n, c, i = '') => { c ? pass++ : fail++; console.log((c ? 'PASS ' : 'FAIL ') + n + (i ? ' | ' + String(i).replace(/\s+/g, ' ').slice(0, 200) : '')); };
async function open(ua, timeoutMs) {
  const b = await chromium.launch(); const ctx = await b.newContext(ua ? { userAgent: ua, viewport: { width: 390, height: 800 } } : { viewport: { width: 1280, height: 800 } });
  const p = await ctx.newPage(); const errors = []; p.on('pageerror', e => errors.push(e.message));
  await p.route(URL + '**', r => { const f = new global.URL(r.request().url()).pathname.split('/').pop(); const fp = DIR + '/' + f;
    return fs.existsSync(fp) ? r.fulfill({ body: fs.readFileSync(fp), contentType: f.endsWith('.js') ? 'application/javascript' : f.endsWith('.css') ? 'text/css' : f.endsWith('.json') ? 'application/json' : 'text/html' }) : r.continue(); });
  if (timeoutMs) await p.addInitScript(t => { window.DOGEOS_SIGNIN_TIMEOUT_MS = t; }, timeoutMs);
  await p.goto(URL + 'play-dapp.html'); await p.waitForSelector('#dwx'); await p.waitForTimeout(1200); return { b, ctx, p, errors, msg: () => p.textContent('#dwmsg') };
}
(async () => {
  { const t = await open(null, 8000); await t.p.click('#dwx'); await t.p.waitForTimeout(3000);
    const btns = await t.p.$$eval('button', bs => bs.filter(b => b.offsetParent).map(b => b.innerText.trim())); ok('SDK modal offers X and Email', btns.includes('X') && btns.some(x => /email|continue/i.test(x)), JSON.stringify(btns));
    await t.p.waitForTimeout(7000); const m = await t.msg();
    ok('no answer -> timeout message with Retry + Email buttons', /taking too long/.test(m) && !!(await t.p.$('#dwmsg #dwx')) && !!(await t.p.$('#dwemail')), m);
    ok('timeout closes SDK modal', await t.p.evaluate(() => !window.DogeOSConnect.state().open));
    await t.p.click('#dwemail'); await t.p.waitForTimeout(2500); ok('Email button reopens sign-in', /choose Email/.test(await t.msg()) && await t.p.evaluate(() => window.DogeOSConnect.state().open), await t.msg());
    ok('desktop: no in-app banner, no page errors', !(await t.p.$('#dwinapp')) && !t.errors.length, t.errors.join(';')); await t.b.close(); }
  { const t = await open(null, 60000); await t.p.click('#dwx'); await t.p.waitForTimeout(3000);
    const popP = t.ctx.waitForEvent('page', { timeout: 15000 }).catch(() => null); await t.p.locator('button:visible', { hasText: /^X$/ }).first().click();
    const pop = await popP; if (pop) { await pop.waitForURL(/x\.com/, { timeout: 20000 }).catch(() => {}); ok('popup reaches X authorize', /x\.com\/i\/oauth2\/authorize/.test(pop.url()), pop.url().slice(0, 90)); await pop.close(); }
    else ok('popup opened', false);
    await t.p.waitForTimeout(4000); await t.p.keyboard.press('Escape'); await t.p.waitForTimeout(1500);
    const m = await t.msg(); ok('popup closed + modal dismissed -> page not stuck (cancel msg + retry)', /cancel/i.test(m) && !!(await t.p.$('#dwemail')), m); await t.b.close(); }
  { const t = await open('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Twitter for iPhone/10.60', 0);
    ok('X in-app UA -> "Open in Safari/Chrome" banner', /Safari or Chrome/.test((await t.p.textContent('#dwinapp').catch(() => '')) || '')); await t.b.close(); }
  { const t = await open('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0 Mobile Safari/537.36 Instagram 350.0', 0);
    ok('Instagram Android -> banner with Chrome intent link', !!(await t.p.$('#dwinapp a[href^="intent://"]'))); await t.b.close(); }
  { const t = await open('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1', 0);
    ok('real Safari -> no banner', !(await t.p.$('#dwinapp'))); await t.b.close(); }
  console.log(pass + '/' + (pass + fail) + ' passed'); process.exit(fail ? 1 : 0);
})();
