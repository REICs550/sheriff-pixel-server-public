// Shared serialized transaction queue for the Resolver wallet (0x9A09a665582b690481a149D99335eD350126aB09 on testnet).
// The v6 round finalizer (finalizeRound) and bug-bounty payouts (POST /api/admin/feedback/:id/bounty) both sign with the Resolver key.
// Running them through one queue means each transaction is sent AND mined before the next one asks for a nonce, so they can never
// collide ("nonce too low" / replacement underpriced). A failed task never blocks the ones queued after it.
function createResolverQueue() {
  let tail = Promise.resolve();
  let pending = 0;
  function run(fn) {
    pending++;
    const result = tail.then(() => fn());
    tail = result.then(() => {}, () => {}).then(() => { pending--; });
    return result;
  }
  return { run, pending: () => pending };
}
const sharedResolverQueue = createResolverQueue();
module.exports = { createResolverQueue, sharedResolverQueue };
