// DRAFT (v5): resolver housekeeping loop. Every 5 min: close runs that went stale without a result (expire -> counts as a loss),
// so players can't rely on refundUnresolved by simply closing the tab, and pool capacity is released (griefing defence).
// Scans RunStarted logs in <=10k-block windows (DogeOS eth_getLogs limit).
async function sweepOnce({ arcade, provider, fromBlock, log = console.log }) {
  const latest = await provider.getBlockNumber(); const C = arcade.contract; let from = fromBlock, closed = 0;
  while (from <= latest) { const to = Math.min(from + 9999, latest);
    for (const l of await C.queryFilter(C.filters.RunStarted(), from, to)) {
      const r = await arcade.getRun(l.args.runId); if (r.status === 1 && r.chainNow > r.expiresAt) { await arcade.expire(l.args.runId); closed++; log('expired stale run ' + l.args.runId); }
    }
    from = to + 1; }
  return { nextFrom: Math.max(fromBlock, latest - 20000), closed }; // re-scan a window covering runTtl
}
module.exports = { sweepOnce };
