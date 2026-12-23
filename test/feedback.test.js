// Bug report / feedback endpoints: validation, storage in DATA_DIR/bug-reports.json, rate limiting, admin auth.
const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { createApp } = require('../src/server'); const { createRewards } = require('../src/rewards');
const { createLimiter } = require('../src/feedback');

function boot(extra = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheriff-fb-'));
  const rewards = createRewards({ secret: 'x', mode: 'manual' });
  const srv = createApp({ rewards, payer: async () => ({}), adminToken: 'adm-test', feedbackDir: dir, ...extra }).listen(0);
  const base = 'http://127.0.0.1:' + srv.address().port;
  const post = (b, h = {}) => fetch(base + '/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json', ...h }, body: typeof b === 'string' ? b : JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json().catch(() => null), h: r.headers }));
  const file = path.join(dir, 'bug-reports.json');
  const read = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  return { dir, srv, base, post, file, read };
}

test('POST /api/feedback stores a sanitized report in DATA_DIR/bug-reports.json with status pending_review', async () => {
  const t = boot();
  try {
    const r = await t.post({ category: 'suggestion', message: '  Please add a night level.  ', page: 'play-dapp', wallet: '0x' + 'AB'.repeat(20), contact: '@player\n handle', clientInfo: { viewport: '1280x800', track: '#2 High Noon Gallop', nested: { a: 1 }, pot: 1 } });
    assert.equal(r.s, 200); assert.equal(r.j.ok, true); assert.match(r.j.id, /^fb_/);
    assert.equal(r.j.message, 'Thanks! Your report was logged for the dev team to review.');
    const list = t.read(); assert.equal(list.length, 1);
    const e = list[0];
    assert.deepEqual(Object.keys(e), ['id', 'createdAt', 'status', 'category', 'message', 'page', 'wallet', 'contact', 'clientInfo']);
    assert.equal(e.id, r.j.id); assert.equal(e.status, 'pending_review'); assert.equal(e.category, 'suggestion');
    assert.equal(e.message, 'Please add a night level.'); assert.equal(e.page, 'play-dapp');
    assert.equal(e.wallet, '0x' + 'ab'.repeat(20)); assert.equal(e.contact, '@player handle');
    assert.deepEqual(e.clientInfo, { viewport: '1280x800', track: '#2 High Noon Gallop', pot: 1 });
    assert.ok(!isNaN(Date.parse(e.createdAt)));
    assert.equal(fs.readdirSync(t.dir).filter(f => f.includes('.tmp-')).length, 0, 'no temp files left');
    // defaults: category bug, optional fields null, invalid wallet dropped, unknown page sanitized
    const d = await t.post({ message: 'Sound cut out', page: '<script>', wallet: 'not-an-address' });
    assert.equal(d.s, 200);
    const e2 = t.read()[1];
    assert.equal(e2.category, 'bug'); assert.equal(e2.wallet, null); assert.equal(e2.contact, null); assert.equal(e2.clientInfo, null); assert.equal(e2.page, 'other');
    assert.equal((await t.post({ message: 'Free game issue here', page: 'index.html' })).s, 200); assert.equal(t.read()[2].page, 'free');
  } finally { t.srv.close(); }
});

test('POST /api/feedback validation: message length, category, bad JSON, oversized payload', async () => {
  const t = boot();
  try {
    assert.equal((await t.post({ message: ' hi ' })).j.error, 'message_too_short');
    assert.equal((await t.post({ category: 'bug' })).j.error, 'message_required');
    assert.equal((await t.post({ message: 12345 })).j.error, 'message_required');
    assert.equal((await t.post({ message: 'x'.repeat(1501) })).j.error, 'message_too_long');
    assert.equal((await t.post({ message: 'x'.repeat(1500) })).s, 200);
    assert.equal((await t.post({ category: 'spam', message: 'hello there' })).j.error, 'bad_category');
    const bad = await t.post('{not json'); assert.equal(bad.s, 400); assert.equal(bad.j.error, 'bad_json');
    const big = await t.post({ message: 'y'.repeat(20000) }); assert.equal(big.s, 413);
    assert.equal(t.read().length, 1);
  } finally { t.srv.close(); }
});

test('POST /api/feedback rate limit: 5 per IP per hour, 20 per IP per day', async () => {
  const t = boot();
  try {
    for (let i = 0; i < 5; i++) assert.equal((await t.post({ message: 'report number ' + i })).s, 200);
    const r6 = await t.post({ message: 'sixth report here' });
    assert.equal(r6.s, 429); assert.equal(r6.j.error, 'rate_limited'); assert.ok(+r6.h.get('retry-after') > 0);
    assert.equal(t.read().length, 5);
    // a different client IP (as the trusted proxy would report it) has its own bucket
  } finally { t.srv.close(); }
  // limiter unit checks with a fake clock
  let now = 0; const lim = createLimiter({ now: () => now });
  for (let i = 0; i < 5; i++) { assert.equal(lim.check('a').ok, true); lim.hit('a'); }
  assert.equal(lim.check('a').ok, false); assert.equal(lim.check('b').ok, true);
  for (let h = 1; h < 4; h++) { now = h * 3600000 + 1; for (let i = 0; i < 5; i++) { assert.equal(lim.check('a').ok, true, 'hour ' + h); lim.hit('a'); } }
  now = 4 * 3600000 + 2; assert.equal(lim.check('a').ok, false, '20 per day reached');
  now = 23 * 3600000 + 5; assert.equal(lim.check('a').ok, false, 'still within 24h of the first');
  now = 24 * 3600000 + 5; assert.equal(lim.check('a').ok, true, 'after 24h the window slides');
});

test('GET /api/admin/feedback requires the ADMIN_TOKEN bearer and lists newest first with ?status filter', async () => {
  const t = boot();
  try {
    const a = await t.post({ message: 'first bug report' }); await new Promise(r => setTimeout(r, 5));
    const b = await t.post({ message: 'second bug report', category: 'other' });
    const list = t.read(); list[0].status = 'reviewed'; fs.writeFileSync(t.file, JSON.stringify(list));
    assert.equal((await fetch(t.base + '/api/admin/feedback')).status, 401);
    assert.equal((await fetch(t.base + '/api/admin/feedback', { headers: { authorization: 'Bearer wrong' } })).status, 401);
    const ok = await fetch(t.base + '/api/admin/feedback', { headers: { authorization: 'Bearer adm-test' } });
    assert.equal(ok.status, 200); const j = await ok.json();
    assert.equal(j.ok, true); assert.equal(j.count, 2); assert.equal(j.reports[0].id, b.j.id); assert.equal(j.reports[1].id, a.j.id);
    const p = await (await fetch(t.base + '/api/admin/feedback?status=pending_review', { headers: { authorization: 'Bearer adm-test' } })).json();
    assert.equal(p.count, 1); assert.equal(p.reports[0].id, b.j.id);
  } finally { t.srv.close(); }
});

test('admin feedback with no ADMIN_TOKEN configured is always 401; empty inbox returns count 0', async () => {
  const t = boot({ adminToken: '' });
  try {
    assert.equal((await fetch(t.base + '/api/admin/feedback', { headers: { authorization: 'Bearer ' } })).status, 401);
  } finally { t.srv.close(); }
  const u = boot();
  try { const j = await (await fetch(u.base + '/api/admin/feedback', { headers: { authorization: 'Bearer adm-test' } })).json(); assert.deepEqual(j, { ok: true, count: 0, reports: [] }); }
  finally { u.srv.close(); }
});
