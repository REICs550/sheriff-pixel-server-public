const test = require('node:test'); const assert = require('node:assert/strict');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { spawnSync } = require('node:child_process');
const ROOT = path.join(__dirname, '..');

function resolveDir(dir, extra = {}) {
  return spawnSync(process.execPath, ['-e', "const n=require('./src/network'); console.log(JSON.stringify([n.dataDir(),n.dataDir()]));"], {
    cwd: ROOT, encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: os.tmpdir(), SECRETS_DIR: path.join(os.tmpdir(), 'sheriff-no-secrets'), NETWORK: 'testnet', DATA_DIR: dir, ...extra }
  });
}

test('Render testnet uses writable DATA_DIR and falls back only when it is unwritable', t => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sheriff-render-'));
  const fallback = '/tmp/sheriff-data';
  const existed = fs.existsSync(fallback);
  const locked = path.join(tmp, 'locked'); fs.mkdirSync(locked); fs.chmodSync(locked, 0o500);
  t.after(() => {
    fs.chmodSync(locked, 0o700);
    fs.rmSync(tmp, { recursive: true, force: true });
  });
  const good = path.join(tmp, 'good');
  let r = resolveDir(good, { RENDER: 'true' });
  assert.equal(r.status, 0, r.stderr); assert.deepEqual(JSON.parse(r.stdout), [good, good]);

  r = resolveDir(locked);
  assert.equal(r.status, 0, 'Fly/local behavior preserves the configured directory');
  assert.deepEqual(JSON.parse(r.stdout), [locked, locked]);

  if (process.getuid && process.getuid() === 0) return t.skip('root bypasses directory permissions');
  if (existed) return t.skip('fallback directory already exists; leaving it untouched');
  try {
    r = resolveDir(locked, { RENDER: 'true' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), [fallback, fallback]);
    assert.match(r.stderr, /using ephemeral/);
    fs.rmSync(fallback, { recursive: true, force: true });

    const missing = '/sheriff-render-missing-' + process.pid;
    r = resolveDir(missing, { RENDER: 'true' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), [fallback, fallback]);
  } finally { fs.rmSync(fallback, { recursive: true, force: true }); }
});

test('Render blueprint is free, has no persistent disk, and binds publicly', () => {
  const y = fs.readFileSync(path.join(ROOT, 'render.yaml'), 'utf8');
  assert.match(y, /^\s+plan: free\b/m);
  assert.doesNotMatch(y, /^\s+disk:/m);
  assert.doesNotMatch(y, /^\s+plan:\s*(starter|standard|pro)/m);
  assert.match(y, /healthCheckPath: \/health/);
  assert.match(y, /key: HOST\s+value: 0\.0\.0\.0/);
  assert.match(y, /key: PORT\s+value: "10000"/);
});
