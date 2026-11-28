// The drafted server voucher signer + adapter work against the v5 contract (local ganache; temp key file deleted after).
const test = require('node:test'); const assert = require('assert'); const fs = require('fs'); const os = require('os'); const path = require('path');
const { start, rev, E } = require('./_harness'); const { createVoucherSigner } = require('../drafts/voucher'); const { createArcadeV5 } = require('../drafts/arcade-v5');
test('draft /voucher signer + v5 adapter: enter with a server voucher, resolve, loss, refusals', async () => {
  const H = await start(18604); const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v5k-'));
  try {
    const C = await H.deploy5(); const kf = path.join(dir, 'k.json'); fs.writeFileSync(kf, JSON.stringify({ privateKey: H.signerWallet.privateKey }));
    const vs2 = createVoucherSigner({ keyFile: kf, contract: C, chainId: 6281971, now: () => Math.floor(Date.now() / 1000) });
    const p = H.players[0]; const blk = await H.now(); const skew = blk - Math.floor(Date.now() / 1000);
    const vsx = createVoucherSigner({ keyFile: kf, contract: C, chainId: 6281971, now: () => Math.floor(Date.now() / 1000) + skew });
    await assert.rejects(vs2.issue({ player: p.address, tier: 0, eligibility: { ok: false, reason: 'region_blocked' }, ageConfirmed: true, termsVersion: 't', expectedTermsVersion: 't' }), /region_blocked/);
    await assert.rejects(vs2.issue({ player: p.address, tier: 0, eligibility: { ok: true }, ageConfirmed: false, termsVersion: 't', expectedTermsVersion: 't' }), /terms_required/);
    const v = await vsx.issue({ player: p.address, tier: 1, eligibility: { ok: true, region: 'US-TX' }, ageConfirmed: true, termsVersion: 't', expectedTermsVersion: 't' });
    const rc = await (await C.connect(p).enter(v.tier, v.flags, v.region, v.expiry, v.sig, { value: E('2') })).wait();
    const id = rc.logs.map(l => { try { return C.interface.parseLog(l); } catch { return null; } }).find(e => e?.name === 'RunStarted').args.runId;
    const A = createArcadeV5({ address: await C.getAddress(), signer: H.resolver }); await H.warp(90);
    const r = await A.getRun(id); assert.equal(r.status, 1); assert.equal(r.multX100, 200);
    await A.submitResult(id, 20, 90, 0); assert.equal((await A.getRun(id)).status, 2);
    const v2 = await vsx.issue({ player: H.players[1].address, tier: 0, eligibility: { ok: true, region: 'US-TX' }, ageConfirmed: true, termsVersion: 't', expectedTermsVersion: 't' });
    const rc2 = await (await C.connect(H.players[1]).enter(v2.tier, v2.flags, v2.region, v2.expiry, v2.sig, { value: E('1') })).wait();
    const id2 = rc2.logs.map(l => { try { return C.interface.parseLog(l); } catch { return null; } }).find(e => e?.name === 'RunStarted').args.runId;
    await A.submitLoss(id2); assert.equal((await A.getRun(id2)).status, 4);
    await rev(assert, C.connect(H.players[2]).enter(v2.tier, v2.flags, v2.region, v2.expiry, v2.sig, { value: E('1') }), /bad voucher/);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); await H.g.close(); }
});
