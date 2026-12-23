// Cloud smoke test: the server boots from environment variables ONLY (no .secrets/ files), serves /health and
// /api/tournaments, and shuts down cleanly on SIGTERM. Uses throwaway dummy keys generated here, never real keys.
const test = require('node:test'); const assert = require('node:assert/strict');
const { spawn } = require('node:child_process'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const { ethers } = require('ethers');

const ROOT = path.join(__dirname, '..');
const PORT = 18787 + Math.floor(Math.random() * 500);
const sleep = ms => new Promise(r => setTimeout(r, ms));

test('cloud: boots with env vars only, /health + /api/tournaments 200, clean SIGTERM shutdown', { timeout: 90000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sheriff-cloud-'));
  const dataDir = path.join(tmp, 'vol', 'data'); // nested + missing: must be auto-created
  const emptySecrets = path.join(tmp, 'no-secrets'); fs.mkdirSync(emptySecrets);
  const env = {
    PATH: process.env.PATH, HOME: tmp,
    NODE_ENV: 'production', NETWORK: 'testnet', PAYOUT_BACKEND: 'dogeos', PAYOUT_MODE: 'immediate',
    PORT: String(PORT), HOST: '0.0.0.0', TRUST_PROXY: '1', SERVE_GAME: '0',
    DATA_DIR: dataDir, SECRETS_DIR: emptySecrets,
    RESOLVER_PRIVATE_KEY: ethers.Wallet.createRandom().privateKey,
    VOUCHER_SIGNER_PRIVATE_KEY: ethers.Wallet.createRandom().privateKey.slice(2), // without 0x, also accepted
    SESSION_SECRET: 'smoke-session-' + Date.now(), ADMIN_TOKEN: 'smoke-admin-' + Date.now(),
    CORS_ORIGINS: 'https://reics550.github.io,http://localhost:8787',
    SWEEP: '0',
  };
  const child = spawn(process.execPath, ['src/server.js'], { cwd: ROOT, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = ''; child.stdout.on('data', d => out += d); child.stderr.on('data', d => out += d);
  const exited = new Promise(r => child.on('exit', (code, sig) => r({ code, sig })));
  try {
    const base = 'http://127.0.0.1:' + PORT;
    let health = null;
    for (let i = 0; i < 60 && !health; i++) { try { const r = await fetch(base + '/health'); if (r.ok) health = r; } catch {} if (!health) await sleep(500); }
    assert.ok(health, 'server did not become healthy. output: ' + out.slice(-800));
    assert.equal(health.status, 200);
    const h = await health.json(); assert.equal(h.ok, true); assert.equal(h.tournamentVersion, 6);

    let t = null; for (let i = 0; i < 3 && !t; i++) { t = await fetch(base + '/api/tournaments'); if (t.status !== 200) { await sleep(2000); t = null; } }
    assert.ok(t, '/api/tournaments did not return 200');
    const tj = await t.json(); assert.equal(tj.ok, true); assert.equal(tj.pots.length, 2);

    // CORS: allowed origin echoed, others not
    const c1 = await fetch(base + '/health', { headers: { origin: 'https://reics550.github.io' } });
    assert.equal(c1.headers.get('access-control-allow-origin'), 'https://reics550.github.io');
    const c2 = await fetch(base + '/health', { headers: { origin: 'https://evil.example' } });
    assert.equal(c2.headers.get('access-control-allow-origin'), null);

    assert.ok(fs.existsSync(dataDir), 'DATA_DIR auto-created');
    assert.ok(!out.includes(env.RESOLVER_PRIVATE_KEY) && !out.includes(env.VOUCHER_SIGNER_PRIVATE_KEY), 'keys never logged');
    assert.match(out, /tournament=v6/);

    child.kill('SIGTERM');
    const r = await Promise.race([exited, sleep(15000).then(() => 'timeout')]);
    assert.notEqual(r, 'timeout', 'did not exit after SIGTERM');
    assert.equal(r.code, 0, 'exit code after SIGTERM');
    assert.match(out, /SIGTERM received, shutting down/); assert.match(out, /shutdown complete/);
    for (const f of fs.readdirSync(dataDir)) { if (f.endsWith('.json')) JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')); }
  } finally {
    if (child.exitCode === null) child.kill('SIGKILL');
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test('cloud: missing role keys with no .secrets fallback fails with a clear message and no key material', { timeout: 30000 }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sheriff-cloud-nokeys-'));
  const child = spawn(process.execPath, ['src/server.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, HOME: tmp, NETWORK: 'testnet', PAYOUT_BACKEND: 'dogeos', PORT: String(PORT + 600), DATA_DIR: path.join(tmp, 'data'), SECRETS_DIR: path.join(tmp, 'none') } });
  let out = ''; child.stdout.on('data', d => out += d); child.stderr.on('data', d => out += d);
  const code = await new Promise(r => child.on('exit', r));
  assert.notEqual(code, 0); assert.match(out, /missing resolver key: set RESOLVER_PRIVATE_KEY/);
  fs.rmSync(tmp, { recursive: true, force: true });
});
