// TESTNET: pause v4, sweep its fees, withdraw its free pool to the hot wallet (v4 owner) and fund v5. Aborts if any v4 run is still open
// (reserved != 0), so no player's entry/reward can be stranded. Keys are read from .secrets and never printed.
const { ethers, provider, assertTestnet, wallet, logTx, fmt } = require('./lib');
const V4 = '0xf24E5251ad3DcB4bB66C1d669d9c6E5191CFE49a', V5 = '0x861051870A41d444831E3964a51B7e6b573E29E0';
const ABI = ['function paused() view returns (bool)', 'function setPaused(bool)', 'function available() view returns (uint256)', 'function reserved() view returns (uint256)', 'function feesAccrued() view returns (uint256)', 'function sweepFees() returns (uint256)', 'function withdraw(uint256)', 'function owner() view returns (address)', 'function nextRunId() view returns (uint256)'];
(async () => {
  await assertTestnet(); const hot = wallet('hot'); const k = new ethers.Contract(V4, ABI, hot);
  if ((await k.owner()).toLowerCase() !== hot.address.toLowerCase()) throw new Error('hot wallet is not v4 owner');
  if (await k.reserved() !== 0n) throw new Error('v4 has open runs (reserved=' + fmt(await k.reserved()) + ') — wait them out first');
  const step = async (what, p) => { const tx = await p; const rc = await tx.wait(); if (rc.status !== 1) throw new Error(what + ' reverted'); logTx(what, tx.hash); console.log(what, tx.hash); };
  if (!(await k.paused())) await step('v4 setPaused(true)', k.setPaused(true));
  if (await k.reserved() !== 0n) throw new Error('run opened before pause; stop'); // pause blocks new entries from here on
  if (await k.feesAccrued() > 0n) await step('v4 sweepFees -> hot (v4 feeRecipient)', k.sweepFees());
  const av = await k.available(); if (av > 0n) await step('v4 withdraw ' + fmt(av), k.withdraw(av));
  const bal = await provider.getBalance(hot.address), keep = ethers.parseEther('0.5'), send = bal - keep;
  if (send <= 0n) throw new Error('nothing to move');
  await step('fund v5 pool ' + fmt(send), hot.sendTransaction({ to: V5, value: send }));
  console.log(JSON.stringify({ v4bal: fmt(await provider.getBalance(V4)), v4reserved: fmt(await k.reserved()), v5bal: fmt(await provider.getBalance(V5)), hot: fmt(await provider.getBalance(hot.address)) }));
})().catch(e => { console.error('FAILED', e.shortMessage || e.message); process.exit(1); });
