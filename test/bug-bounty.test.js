// Testnet bug bounty: wallet validation on POST /api/feedback and admin bounty caps.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../src/server');
const { createRewards } = require('../src/rewards');

const PLAYER = '0x' + '11'.repeat(20);
const PLAYER2 = '0x' + '22'.repeat(20);
const RESOLVER = '0x9a09a665582b690481a149d99335ed350126ab09';

function boot(opts = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheriff-bounty-'));
  const sends = [];
  const chain = {
    payoutBackend: () => opts.backend || 'dogeos',
    getChainId: async () => (opts.chainId == null ? 6281971n : opts.chainId),
    getResolverAddress: async () => RESOLVER,
    getBalanceWei: async () => opts.balanceWei == null ? 10n * 10n ** 18n : opts.balanceWei,
    estimateFeeWei: async () => 21000n * 1000000000n,
    send: async ({ to, amountDoge }) => {
      if (opts.failSend) throw new Error('mock send failed');
      sends.push({ to, amountDoge });
      return { txHash: '0x' + 'ab'.repeat(32) };
    },
    explorerTx: h => 'https://blockscout.testnet.dogeos.com/tx/' + h,
    ...(opts.chain || {}),
  };
  const rewards = createRewards({ secret: 'x', mode: 'manual' });
  const srv = createApp({ rewards, payer: async () => ({}), adminToken: 'adm-test', feedbackDir: dir, bountyChain: chain }).listen(0);
  const base = 'http://127.0.0.1:' + srv.address().port;
  const post = b => fetch(base + '/api/feedback', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(b) }).then(async r => ({ s: r.status, j: await r.json().catch(() => null) }));
  const admin = (id, b, token = 'adm-test') => fetch(base + '/api/admin/feedback/' + id + '/bounty', {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(token == null ? {} : { authorization: 'Bearer ' + token }) },
    body: JSON.stringify(b),
  }).then(async r => ({ s: r.status, j: await r.json().catch(() => null) }));
  const read = () => JSON.parse(fs.readFileSync(path.join(dir, 'bug-reports.json'), 'utf8'));
  return { dir, srv, base, post, admin, read, sends };
}

test('POST /api/feedback stores a valid wallet, accepts an empty wallet, and rejects a malformed wallet', async () => {
  const t = boot();
  try {
    const ok = await t.post({ message: 'joystick stuck after release', wallet: '0x' + 'AB'.repeat(20) });
    assert.equal(ok.s, 200);
    assert.equal(t.read()[0].wallet, '0x' + 'ab'.repeat(20));

    const empty = await t.post({ message: 'sound cut out on mobile', wallet: '' });
    assert.equal(empty.s, 200);
    assert.equal(t.read()[1].wallet, null);

    const blank = await t.post({ message: 'blank wallet field here', wallet: '   ' });
    assert.equal(blank.s, 200);
    assert.equal(t.read()[2].wallet, null);

    const bad = await t.post({ message: 'mistyped wallet address', wallet: '0x1234' });
    assert.equal(bad.s, 400);
    assert.equal(bad.j.error, 'invalid_wallet');
    assert.equal(bad.j.message, 'Invalid wallet address (expected 0x...)');
    assert.equal(t.read().length, 3);
  } finally { t.srv.close(); }
});

test('POST /api/admin/feedback/:id/bounty requires ADMIN_TOKEN and can update status without paying', async () => {
  const t = boot();
  try {
    const created = await t.post({ message: 'real bug to review', wallet: PLAYER });
    const id = created.j.id;
    assert.equal((await t.admin(id, { status: 'fixed' }, null)).s, 401);
    assert.equal((await t.admin(id, { status: 'fixed' }, 'wrong')).s, 401);
    const upd = await t.admin(id, { status: 'fixed', note: 'reproduced in code' });
    assert.equal(upd.s, 200);
    assert.equal(upd.j.ok, true);
    assert.equal(upd.j.report.status, 'fixed');
    assert.equal(upd.j.report.note, 'reproduced in code');
    assert.equal(t.sends.length, 0);
    assert.equal(t.read()[0].bounty, undefined);
    assert.equal((await t.admin('fb_missing', { status: 'dismissed' })).s, 404);
    assert.equal((await t.admin(id, { status: 'nope' })).s, 400);
  } finally { t.srv.close(); }
});

test('auto bounty pays the default 0.5 test DOGE and refuses a duplicate payout', async () => {
  const t = boot();
  try {
    const created = await t.post({ message: 'confirmed joystick bug', wallet: PLAYER });
    const id = created.j.id;
    const paid = await t.admin(id, { status: 'fixed', payBounty: true });
    assert.equal(paid.s, 200);
    assert.equal(paid.j.ok, true);
    assert.equal(paid.j.amountDoge, 0.5);
    assert.equal(paid.j.wallet, PLAYER);
    assert.match(paid.j.txHash, /^0x/);
    assert.match(paid.j.explorerUrl, /\/tx\//);
    assert.equal(paid.j.dailyUsedDoge, 0.5);
    assert.equal(paid.j.dailyCapDoge, 3);
    assert.equal(t.sends.length, 1);
    assert.equal(t.read()[0].bounty.status, 'paid');
    assert.equal(t.read()[0].status, 'fixed');
    const dup = await t.admin(id, { payBounty: true });
    assert.equal(dup.s, 409);
    assert.equal(dup.j.error, 'already_paid');
    assert.equal(t.sends.length, 1);
  } finally { t.srv.close(); }
});

test('bounty above the 1 test DOGE per-bug cap needs Eric approval and does not pay', async () => {
  const t = boot();
  try {
    const created = await t.post({ message: 'big ambiguous bug report', wallet: PLAYER });
    const r = await t.admin(created.j.id, { payBounty: true, amountDoge: 1.5 });
    assert.equal(r.s, 200);
    assert.equal(r.j.ok, false);
    assert.equal(r.j.needsEricApproval, true);
    assert.equal(r.j.reason, 'per_bug_cap');
    assert.equal(t.sends.length, 0);
    assert.equal(t.read()[0].bounty.status, 'pending_eric_approval');
    assert.equal(t.read()[0].status, 'notified_eric');
  } finally { t.srv.close(); }
});

test('daily global cap of 3 test DOGE holds further auto-pays for Eric', async () => {
  const t = boot();
  try {
    const ids = [];
    for (let i = 0; i < 3; i++) {
      const w = '0x' + String(i + 3).repeat(40);
      const c = await t.post({ message: 'daily cap bug number ' + i, wallet: w });
      ids.push(c.j.id);
      const paid = await t.admin(c.j.id, { payBounty: true, amountDoge: 1 });
      assert.equal(paid.j.ok, true, 'pay ' + i);
    }
    const extra = await t.post({ message: 'one more confirmed bug', wallet: PLAYER2 });
    const held = await t.admin(extra.j.id, { payBounty: true, amountDoge: 0.5 });
    assert.equal(held.j.ok, false);
    assert.equal(held.j.needsEricApproval, true);
    assert.equal(held.j.reason, 'daily_cap_reached');
    assert.equal(t.sends.length, 3);
  } finally { t.srv.close(); }
});

test('per-wallet daily limit is one paid bug per wallet per UTC day', async () => {
  const t = boot();
  try {
    const a = await t.post({ message: 'first bug from wallet', wallet: PLAYER });
    const b = await t.post({ message: 'second bug from wallet', wallet: PLAYER });
    assert.equal((await t.admin(a.j.id, { payBounty: true })).j.ok, true);
    const second = await t.admin(b.j.id, { payBounty: true });
    assert.equal(second.j.ok, false);
    assert.equal(second.j.needsEricApproval, true);
    assert.equal(second.j.reason, 'wallet_daily_limit');
    assert.equal(t.sends.length, 1);
  } finally { t.srv.close(); }
});

test('bounty payout refuses non-testnet chain, missing wallet, and server wallets', async () => {
  const wrong = boot({ chainId: 1n });
  try {
    const c = await wrong.post({ message: 'chain guard bug report', wallet: PLAYER });
    const r = await wrong.admin(c.j.id, { payBounty: true });
    assert.equal(r.s, 403);
    assert.equal(r.j.error, 'testnet_only');
    assert.equal(wrong.sends.length, 0);
  } finally { wrong.srv.close(); }

  const backend = boot({ backend: 'l1' });
  try {
    const c = await backend.post({ message: 'backend guard bug report', wallet: PLAYER });
    const r = await backend.admin(c.j.id, { payBounty: true });
    assert.equal(r.s, 403);
    assert.equal(backend.sends.length, 0);
  } finally { backend.srv.close(); }

  const t = boot();
  try {
    const none = await t.post({ message: 'report without a wallet' });
    const missing = await t.admin(none.j.id, { payBounty: true });
    assert.equal(missing.s, 400);
    assert.equal(missing.j.error, 'wallet_required');

    const zero = await t.post({ message: 'zero address bounty try', wallet: '0x' + '0'.repeat(40) });
    const z = await t.admin(zero.j.id, { payBounty: true });
    assert.equal(z.s, 400);
    assert.equal(z.j.error, 'blocked_wallet');

    const own = await t.post({ message: 'resolver address bounty', wallet: RESOLVER });
    const o = await t.admin(own.j.id, { payBounty: true });
    assert.equal(o.s, 400);
    assert.equal(o.j.error, 'blocked_wallet');
    assert.equal(t.sends.length, 0);
  } finally { t.srv.close(); }
});

test('auto-pay refuses when it would leave the resolver below the 2 test DOGE reserve', async () => {
  const t = boot({ balanceWei: 2n * 10n ** 18n });
  try {
    const c = await t.post({ message: 'reserve guard bug report', wallet: PLAYER });
    const r = await t.admin(c.j.id, { payBounty: true });
    assert.equal(r.s, 409);
    assert.equal(r.j.error, 'reserve_too_low');
    assert.equal(t.sends.length, 0);
    assert.notEqual(t.read()[0].bounty && t.read()[0].bounty.status, 'paid');
  } finally { t.srv.close(); }
});
