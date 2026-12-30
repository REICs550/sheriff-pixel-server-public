const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const crypto = require('crypto');
const { spawn } = require('node:child_process');
const { createGitHubState } = require('../src/github-state');
const { createFeedbackStore } = require('../src/feedback');

const TOKEN = 'local-mock-token-not-a-secret';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function until(fn, timeout = 5000) {
  const end = Date.now() + timeout;
  while (!fn()) {
    if (Date.now() > end) throw new Error('timed out waiting for condition');
    await sleep(10);
  }
}
const close = server => new Promise(resolve => { server.close(() => resolve()); server.closeAllConnections(); });

async function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheriff-gh-'));
  const files = new Map();
  const requests = [], commits = [], logs = [], instances = [];
  let version = 0, active = 0, maxActive = 0;
  const m = { dir, files, requests, commits, logs, private: true, branchExists: true,
    conflict: 0, failGet: 0, failPut: 0, gate: null, large: false };
  m.set = (file, value) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value);
    const sha = crypto.createHash('sha1').update(text + String(++version)).digest('hex');
    files.set(file, { text, sha });
    return files.get(file);
  };
  m.value = file => JSON.parse(files.get(file).text);
  const server = http.createServer(async (req, res) => {
    const send = (status, body) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
    let raw = '';
    for await (const c of req) raw += c;
    const url = new URL(req.url, 'http://localhost');
    requests.push({ method: req.method, path: url.pathname, ref: url.searchParams.get('ref'), auth: req.headers.authorization });
    const prefix = '/repos/REICs550/sheriff-pixel-server';
    if (url.pathname === prefix) return send(200, { private: m.private });
    if (url.pathname.startsWith(prefix + '/branches/')) return send(m.branchExists ? 200 : 404, {});
    if (url.pathname.startsWith(prefix + '/git/blobs/')) {
      const sha = decodeURIComponent(url.pathname.slice((prefix + '/git/blobs/').length));
      const f = [...files.values()].find(x => x.sha === sha);
      return f ? send(200, { sha, encoding: 'base64', content: Buffer.from(f.text).toString('base64') }) : send(404, {});
    }
    const file = decodeURIComponent(url.pathname.slice((prefix + '/contents/').length));
    const current = files.get(file);
    if (req.method === 'GET') {
      if (m.failGet) return send(m.failGet, { message: TOKEN });
      if (!current) return send(404, {});
      if (m.large) return send(200, { type: 'file', sha: current.sha, size: 1000001, encoding: 'none', content: '' });
      return send(200, { type: 'file', sha: current.sha, size: Buffer.byteLength(current.text), encoding: 'base64',
        content: Buffer.from(current.text).toString('base64').replace(/(.{20})/g, '$1\n') + '\n' });
    }
    if (req.method === 'PUT') {
      active++; maxActive = Math.max(maxActive, active);
      try {
        const body = JSON.parse(raw);
        if (m.gate) await m.gate;
        if (m.failPut) return send(m.failPut, { message: TOKEN });
        if (m.conflict) { m.conflict--; return send(409, { message: 'conflict' }); }
        const latest = files.get(file);
        if ((latest && body.sha !== latest.sha) || (!latest && body.sha)) return send(409, { message: 'sha mismatch' });
        const saved = m.set(file, Buffer.from(body.content, 'base64').toString('utf8'));
        commits.push({ file, branch: body.branch, text: saved.text });
        return send(latest ? 200 : 201, { content: { sha: saved.sha } });
      } finally { active--; }
    }
    send(405, {});
  });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  m.apiBase = 'http://127.0.0.1:' + server.address().port;
  m.maxActive = () => maxActive;
  m.create = (opts = {}) => {
    const g = createGitHubState({
      env: { STATE_GITHUB_TOKEN: TOKEN, STATE_GITHUB_REPO: 'REICs550/sheriff-pixel-server' },
      apiBase: m.apiBase, debounceMs: 30, retryMs: 10000, log: x => logs.push(x), ...opts,
    });
    instances.push(g); return g;
  };
  t.after(async () => {
    instances.forEach(g => g.close());
    await close(server);
    fs.rmSync(dir, { recursive: true, force: true });
    assert.ok(!logs.join('\n').includes(TOKEN), 'token must never be logged');
  });
  return m;
}

const tournament = n => ({ entries: {}, rounds: { '0:1': { players: { a: { best: { score: n } } } } }, vouchers: {}, finalized: { old: { winners: [] } }, lastBlock: 10 });
const reports = [{ id: 'fb_1', category: 'bug', message: 'A bug report', bounty: { status: 'paid', amountDoge: 0.5 } }];

test('cold boot restores tournament and feedback; missing files preserve local defaults', async t => {
  const m = await fixture(t);
  m.set('tournament-v6.json', tournament(100));
  m.set('feedback.json', reports);
  const g = m.create();
  const cold = path.join(m.dir, 'cold');
  assert.deepEqual(await g.restoreFromGitHub(cold, ['tournament-v6.json', 'feedback.json']), ['tournament-v6.json', 'feedback.json']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cold, 'tournament-v6.json'))), tournament(100));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(cold, 'feedback.json'))), reports);
  assert.ok(m.requests.filter(r => r.path.includes('/contents/')).every(r => r.ref === 'state-testnet'));
  assert.ok(m.requests.every(r => r.auth === 'Bearer ' + TOKEN));

  g.scheduleSync('tournament-v6.json', JSON.stringify(tournament(200)));
  await g.flush();
  assert.equal(m.value('tournament-v6.json').rounds['0:1'].players.a.best.score, 200);
  assert.equal(m.commits[0].branch, 'state-testnet');

  m.files.delete('feedback.json');
  const next = m.create();
  fs.writeFileSync(path.join(m.dir, 'feedback.json'), '[]');
  assert.deepEqual(await next.restoreFromGitHub(m.dir, ['tournament-v6.json', 'feedback.json']), ['tournament-v6.json']);
  assert.equal(fs.readFileSync(path.join(m.dir, 'feedback.json'), 'utf8'), '[]');
  assert.ok(fs.readdirSync(m.dir).every(f => !f.includes('.tmp-')));
});

test('rapid writes coalesce across files and commits are serialized', async t => {
  const m = await fixture(t);
  const g = m.create({ debounceMs: 40 });
  await g.restoreFromGitHub(m.dir);
  for (let i = 0; i < 20; i++) {
    g.scheduleSync('tournament-v6.json', JSON.stringify(tournament(i)));
    g.scheduleSync('feedback.json', JSON.stringify([{ id: i }]));
  }
  await until(() => m.commits.length === 2);
  await g.flush();
  assert.equal(m.commits.length, 2);
  assert.deepEqual(m.value('tournament-v6.json'), tournament(19));
  assert.deepEqual(m.value('feedback.json'), [{ id: 19 }]);
  assert.equal(m.maxActive(), 1);
});

test('409 SHA conflict fetches the latest SHA and retries successfully', async t => {
  const m = await fixture(t);
  m.set('tournament-v6.json', tournament(1));
  const g = m.create();
  await g.restoreFromGitHub(m.dir);
  m.set('tournament-v6.json', tournament(2));
  const before = m.requests.length;
  g.scheduleSync('tournament-v6.json', JSON.stringify(tournament(3)));
  await g.flush();
  assert.deepEqual(m.requests.slice(before).map(r => r.method), ['PUT', 'GET', 'PUT']);
  assert.deepEqual(m.value('tournament-v6.json'), tournament(3));
});

test('flush waits for in-flight and newly queued commits', async t => {
  const m = await fixture(t);
  const g = m.create({ debounceMs: 1 });
  await g.restoreFromGitHub(m.dir);
  let release;
  m.gate = new Promise(r => { release = r; });
  g.scheduleSync('tournament-v6.json', JSON.stringify(tournament(1)));
  await until(() => m.requests.some(r => r.method === 'PUT'));
  g.scheduleSync('tournament-v6.json', JSON.stringify(tournament(2)));
  g.scheduleSync('tournament-v6.json', JSON.stringify(tournament(3)));
  g.scheduleSync('feedback.json', JSON.stringify(reports));
  let finished = false;
  const flushed = g.flush().then(() => { finished = true; });
  const second = g.flush();
  await sleep(30);
  assert.equal(finished, false);
  m.gate = null; release();
  await Promise.all([flushed, second]);
  assert.equal(finished, true);
  assert.deepEqual(m.value('tournament-v6.json'), tournament(3));
  assert.deepEqual(m.value('feedback.json'), reports);
  assert.equal(m.commits.length, 3);
  assert.equal(m.maxActive(), 1);
});

test('disabled when STATE_GITHUB_TOKEN is unset', async t => {
  const m = await fixture(t);
  m.set('tournament-v6.json', tournament(1));
  fs.writeFileSync(path.join(m.dir, 'tournament-v6.json'), JSON.stringify(tournament(9)));
  const g = m.create({ env: { STATE_GITHUB_REPO: 'REICs550/sheriff-pixel-server' } });
  assert.equal(g.enabled, false);
  assert.deepEqual(await g.restoreFromGitHub(m.dir), []);
  assert.equal(g.scheduleSync('tournament-v6.json', JSON.stringify(tournament(2))), false);
  await g.flush();
  assert.equal(m.requests.length, 0);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(m.dir, 'tournament-v6.json'))), tournament(9));
});

test('only allowlisted files sync; feedback hook restores the actual local bug report file', async t => {
  const m = await fixture(t);
  const g = m.create();
  await g.restoreFromGitHub(m.dir, undefined, { localFeedbackFile: 'bug-reports.json' });
  for (const file of ['.secrets/key.json', '../.secrets/key.json', 'bug-reports.json', '/tmp/tournament-v6.json', 'state.json']) {
    assert.throws(() => g.scheduleSync(file, '{}'), /not allowlisted/);
    await assert.rejects(g.restoreFromGitHub(m.dir, [file]), /not allowlisted/);
  }
  const store = createFeedbackStore({ dataDir: m.dir, onSave: g.scheduleSync });
  const rec = store.add({ category: 'bug', message: 'The game froze' });
  store.update(rec.id, r => ({ ...r, bounty: { status: 'paid', amountDoge: 0.5 } }));
  await g.flush();

  const cold = path.join(m.dir, 'next');
  const restored = m.create();
  await restored.restoreFromGitHub(cold, undefined, { localFeedbackFile: 'bug-reports.json' });
  assert.deepEqual(createFeedbackStore({ dataDir: cold }).all(), store.all());
});

test('restore fails closed on invalid JSON, API errors, missing branch, or public repository', async t => {
  const m = await fixture(t);
  m.set('tournament-v6.json', tournament(1));
  const local = path.join(m.dir, 'tournament-v6.json');
  fs.writeFileSync(local, JSON.stringify(tournament(9)));

  m.set('feedback.json', 'not json');
  await assert.rejects(m.create().restoreFromGitHub(m.dir), /invalid JSON/);
  assert.deepEqual(JSON.parse(fs.readFileSync(local)), tournament(9));

  m.failGet = 500;
  await assert.rejects(m.create().restoreFromGitHub(m.dir), e => /HTTP 500/.test(e.message) && !e.message.includes(TOKEN));
  m.failGet = 0;
  m.branchExists = false;
  await assert.rejects(m.create().restoreFromGitHub(m.dir), /branch unavailable/);
  m.branchExists = true;
  m.private = false;
  await assert.rejects(m.create().restoreFromGitHub(m.dir), /must be private/);
  assert.deepEqual(JSON.parse(fs.readFileSync(local)), tournament(9));
});

test('large files restore through the Git blob API and custom branch is honored', async t => {
  const m = await fixture(t);
  m.large = true;
  m.set('tournament-v6.json', tournament(1));
  const g = m.create({ env: { STATE_GITHUB_TOKEN: TOKEN, STATE_GITHUB_REPO: 'REICs550/sheriff-pixel-server', STATE_GITHUB_BRANCH: 'custom-state' } });
  await g.restoreFromGitHub(m.dir);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(m.dir, 'tournament-v6.json'))), tournament(1));
  g.scheduleSync('tournament-v6.json', JSON.stringify(tournament(2)));
  await g.flush();
  assert.equal(m.commits[0].branch, 'custom-state');
});

test('failed writes remain pending and retry; cursor-only updates avoid extra commits', async t => {
  const m = await fixture(t);
  m.set('tournament-v6.json', tournament(1));
  const g = m.create({ deferCursorUpdates: true, retryMs: 40 });
  await g.restoreFromGitHub(m.dir);
  g.scheduleSync('tournament-v6.json', JSON.stringify({ ...tournament(1), lastBlock: 11 }));
  await sleep(60);
  assert.equal(m.commits.length, 0);

  m.failPut = 503;
  g.scheduleSync('tournament-v6.json', JSON.stringify({ ...tournament(2), lastBlock: 12 }));
  await assert.rejects(g.flush(), /HTTP 503/);
  g.scheduleSync('tournament-v6.json', JSON.stringify({ ...tournament(2), lastBlock: 13 }));
  m.failPut = 0;
  await until(() => m.commits.length === 1);
  await g.flush();
  assert.deepEqual(m.value('tournament-v6.json'), { ...tournament(2), lastBlock: 13 });

  g.scheduleSync('tournament-v6.json', JSON.stringify({ ...tournament(2), lastBlock: 14 }));
  await g.flush({ includeDeferred: true });
  assert.equal(m.value('tournament-v6.json').lastBlock, 14);
});

test('HTTP mutation responses wait for durable state', async t => {
  const m = await fixture(t);
  m.set('feedback.json', reports);
  const g = m.create();
  await g.restoreFromGitHub(m.dir, undefined, { localFeedbackFile: 'bug-reports.json' });
  const { createApp, installShutdown } = require('../src/server');
  const app = createApp({ rewards: { cfg: { mode: 'immediate' } }, payer: async () => ({}), feedbackDir: m.dir, githubState: g });
  const srv = app.listen(0, '127.0.0.1');
  await new Promise(r => srv.once('listening', r));
  t.after(() => { if (srv.listening) { srv.close(); srv.closeAllConnections(); } });

  let release;
  m.gate = new Promise(r => { release = r; });
  let responded = false;
  const response = fetch('http://127.0.0.1:' + srv.address().port + '/api/feedback', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: 'bug', message: 'The player could not finish the game.' }),
  }).then(async r => { responded = true; return { status: r.status, body: await r.json() }; });
  await until(() => m.requests.some(r => r.method === 'PUT'));
  assert.equal(responded, false);
  assert.equal(m.value('feedback.json').length, 1);
  m.gate = null; release();
  const result = await response;
  assert.equal(result.status, 200, JSON.stringify(result.body));
  assert.equal(m.value('feedback.json').length, 2);

  const original = process.on;
  let exitCode;
  let stop;
  const done = new Promise(resolve => {
    try {
      process.on = function () { return this; };
      stop = installShutdown(srv, { githubState: g, log: () => {}, exit: code => { exitCode = code; resolve(); } });
    } finally { process.on = original; }
  });
  g.scheduleSync('tournament-v6.json', JSON.stringify(tournament(77)));
  stop('SIGTERM');
  await done;
  assert.equal(exitCode, 0);
  assert.deepEqual(m.value('tournament-v6.json'), tournament(77));
});

test('shutdown exits after the GitHub flush timeout', async () => {
  const srv = http.createServer((req, res) => res.end('ok'));
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const { installShutdown } = require('../src/server');
  const original = process.on;
  const logs = [];
  let code;
  await new Promise(resolve => {
    try {
      process.on = function () { return this; };
      const stop = installShutdown(srv, {
        timeoutMs: 50, flushTimeoutMs: 50, log: x => logs.push(x),
        githubState: { enabled: true, flush: () => new Promise(() => {}) },
        exit: c => { code = c; resolve(); },
      });
      stop('SIGINT');
    } finally { process.on = original; }
  });
  assert.equal(code, 1);
  assert.ok(logs.includes('GitHub state flush timed out'));
});

test('real server restores before listening and flushes on SIGTERM', { timeout: 20000 }, async t => {
  const m = await fixture(t);
  const { ethers } = require('ethers');
  m.set('tournament-v6.json', tournament(321));
  m.set('feedback.json', reports);
  const data = path.join(m.dir, 'server-data');
  const preload = path.join(m.dir, 'preload.cjs');
  fs.writeFileSync(preload, "const original = global.fetch; global.fetch = (url, opts) => { const u = String(url); if (u.startsWith('https://api.github.com/')) return original(u.replace('https://api.github.com', process.env.MOCK_GITHUB), opts); if (u.startsWith('http://127.0.0.1')) return original(url, opts); return Promise.reject(new Error('external network disabled')); };");

  const probe = http.createServer();
  await new Promise(r => probe.listen(0, '127.0.0.1', r));
  const port = probe.address().port;
  await close(probe);
  const env = {
    PATH: process.env.PATH, HOME: m.dir, NODE_ENV: 'test', NETWORK: 'testnet', PAYOUT_BACKEND: 'dogeos',
    PORT: String(port), HOST: '127.0.0.1', DATA_DIR: data, SECRETS_DIR: path.join(m.dir, 'none'),
    RESOLVER_PRIVATE_KEY: ethers.Wallet.createRandom().privateKey,
    VOUCHER_SIGNER_PRIVATE_KEY: ethers.Wallet.createRandom().privateKey,
    SESSION_SECRET: 'test-session', ADMIN_TOKEN: 'test-admin', SWEEP: '0', FINALIZER: '0', SERVE_GAME: '0',
    STATE_GITHUB_TOKEN: TOKEN, STATE_GITHUB_REPO: 'REICs550/sheriff-pixel-server', MOCK_GITHUB: m.apiBase,
  };
  const child = spawn(process.execPath, ['--require', preload, 'src/server.js'], {
    cwd: path.join(__dirname, '..'), env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let out = '';
  child.stdout.on('data', c => out += c); child.stderr.on('data', c => out += c);
  const exited = new Promise(r => child.once('exit', r));
  const submit = message => fetch('http://127.0.0.1:' + port + '/api/feedback', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ category: 'bug', message }),
  });
  try {
    let healthy = false;
    for (let i = 0; i < 100 && !healthy; i++) {
      try { healthy = (await fetch('http://127.0.0.1:' + port + '/health')).ok; } catch {}
      if (!healthy) { if (child.exitCode !== null) break; await sleep(50); }
    }
    assert.ok(healthy, out);
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(data, 'tournament-v6.json'))), tournament(321));
    const admin = await fetch('http://127.0.0.1:' + port + '/api/admin/feedback', { headers: { authorization: 'Bearer test-admin' } });
    assert.equal(admin.status, 200);
    assert.equal((await admin.json()).count, 1);

    const submitted = await submit('Integration test bug report.');
    assert.equal(submitted.status, 200);
    assert.equal(m.value('feedback.json').length, 2);

    let release;
    m.gate = new Promise(r => { release = r; });
    const pending = submit('Report submitted during shutdown.').then(r => r.text()).catch(() => null);
    await until(() => JSON.parse(fs.readFileSync(path.join(data, 'bug-reports.json'))).length === 3);
    child.kill('SIGTERM');
    await sleep(50);
    assert.equal(child.exitCode, null);
    m.gate = null; release();
    await pending;
    const code = await Promise.race([exited, sleep(10000).then(() => 'timeout')]);
    assert.equal(code, 0, out);
    assert.equal(m.value('feedback.json').length, 3);
    assert.ok(!out.includes(TOKEN));
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
  }
});
