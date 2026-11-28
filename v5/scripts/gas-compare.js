// Gas comparison v4 vs v5 on local ganache (shanghai). Same EVM gas schedule as DogeOS for these opcodes; on DogeOS each tx also
// pays an L1 data fee (~0.03 test DOGE measured on v4) that depends on calldata size, so v5's 65-byte voucher adds a little there.
const { start, E, DAY } = require('../test/_harness');
(async () => {
  const H = await start(18603, 12); const rows = [];
  const g = async (tx) => Number((await (await tx).wait()).gasUsed);
  const ev = async (C, tx) => { const r = await (await tx).wait(); return [r.logs.map(l => { try { return C.interface.parseLog(l); } catch { return null; } }).find(e => e?.name === 'RunStarted').args.runId, Number(r.gasUsed)]; };
  const C4 = await H.deploy4(E('50')); const C5 = await H.deploy5({ fund: E('50') });
  const dep4 = Number((await C4.deploymentTransaction().wait()).gasUsed), dep5 = Number((await C5.deploymentTransaction().wait()).gasUsed);
  const m = { deploy: [dep4, dep5] };
  for (const [label, wi] of [['first', 0], ['repeat', 0]]) {
    const w = H.players[wi];
    // win path
    const [i4, e4] = await ev(C4, C4.connect(w).enter(1, { value: E('2') }));
    const v = await H.voucher(C5, w.address, 1); const [i5, e5] = await ev(C5, C5.connect(w).enter(...v, { value: E('2') }));
    await H.warp(100);
    const s4 = await g(C4.submitResult(i4, 20, 100, 0)), s5 = await g(C5.connect(H.resolver).submitResult(i5, 20, 100, 0));
    const r4 = await C4.runs(i4), r5 = await C5.getRun(i5);
    const a4 = await g(C4.connect(w).acceptReward(i4, 20, 100, 0, r4.reward)), a5 = await g(C5.connect(w).acceptReward(i5, 20, 100, 0, r5.reward));
    m[`enter (${label} run of a wallet)`] = [e4, e5]; m[`submitResult (${label})`] = [s4, s5]; m[`acceptReward (${label})`] = [a4, a5];
  }
  { const w = H.players[1];
    const [i4] = await ev(C4, C4.connect(w).enter(0, { value: E('1') })); const v = await H.voucher(C5, w.address, 0); const [i5] = await ev(C5, C5.connect(w).enter(...v, { value: E('1') }));
    m['acknowledgeForfeit'] = [await g(C4.connect(w).acknowledgeForfeit(i4)), await g(C5.connect(w).acknowledgeForfeit(i5))];
    const [j4] = await ev(C4, C4.connect(w).enter(0, { value: E('1') })); const [j5] = await ev(C5, C5.connect(w).enter(...(await H.voucher(C5, w.address, 0)), { value: E('1') }));
    m['refund (operator)'] = [await g(C4.refund(j4)), await g(C5.connect(H.resolver).refund(j5))];
    const [k4] = await ev(C4, C4.connect(w).enter(0, { value: E('1') })); const [k5] = await ev(C5, C5.connect(w).enter(...(await H.voucher(C5, w.address, 0)), { value: E('1') }));
    await H.warp(1801); m['expire (stale run)'] = [await g(C4.expire(k4)), await g(C5.connect(H.resolver).expire(k5))];
    const [l5] = await ev(C5, C5.connect(w).enter(...(await H.voucher(C5, w.address, 0)), { value: E('1') })); await H.warp(100); await (await C5.connect(H.resolver).submitResult(l5, 10, 100, 0)).wait(); await H.warp(DAY);
    m['settle (v5 only, third party)'] = [null, await g(C5.connect(H.players[2]).settle(l5))];
    const [n5] = await ev(C5, C5.connect(w).enter(...(await H.voucher(C5, w.address, 0)), { value: E('1') })); await H.warp(1800 + 3 * DAY + 1);
    m['refundUnresolved (v5 only)'] = [null, await g(C5.connect(H.players[2]).refundUnresolved(n5))];
    m['submitLoss (v5 only)'] = [null, await (async () => { const [x] = await ev(C5, C5.connect(w).enter(...(await H.voucher(C5, w.address, 0)), { value: E('1') })); return g(C5.connect(H.resolver).submitLoss(x)); })()];
  }
  const fmt = n => n == null ? '—' : n.toLocaleString('en-US');
  console.log('| Operation | v4 gas | v5 gas | change |\n|---|---:|---:|---:|');
  for (const [k, [a, b]] of Object.entries(m)) console.log(`| ${k} | ${fmt(a)} | ${fmt(b)} | ${a ? ((b - a) / a * 100).toFixed(1) + '%' : 'new'} |`);
  console.log('\nAt the v4 testnet gas price (0.01568 gwei) execution gas is negligible: 200k gas = 0.0000031 DOGE; the ~0.03 DOGE per tx is the L1 data fee.');
  await H.g.close();
})().catch(e => { console.error(e); process.exit(1); });
