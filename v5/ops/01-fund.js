// 1) withdraw the retired RewardPool (owned by the v4 hot wallet) to the hot wallet; 2) fund the v5 owner (deploy) / resolver / guardian with gas.
const { ethers, provider, assertTestnet, wallet, addr, logTx, fmt } = require('./lib');
(async () => {
  await assertTestnet(); const hot = wallet('hot'); const POOL = '0x18518D55E095D2A57E32a9cAC799a57cd0367EB1';
  const pool = new ethers.Contract(POOL, ['function owner() view returns (address)', 'function withdraw(uint256)'], hot);
  if ((await pool.owner()) !== hot.address) throw new Error('hot wallet is not the RewardPool owner');
  const pb = await provider.getBalance(POOL);
  if (pb > 0n) { const tx = await pool.withdraw(pb); await tx.wait(); logTx('RewardPool.withdraw ' + fmt(pb) + ' -> hot wallet', tx.hash); }
  const plan = [['v5-owner', '7.5'], ['v5-resolver', '1.2'], ['v5-guardian', '0.1']];
  for (const [n, amt] of plan) { const to = addr(n); if ((await provider.getBalance(to)) > 0n) { console.log(n, 'already funded'); continue; }
    const tx = await hot.sendTransaction({ to, value: ethers.parseEther(amt) }); await tx.wait(); logTx(`fund ${n} ${amt}`, tx.hash, to); }
  for (const n of ['hot', 'v5-owner', 'v5-resolver', 'v5-guardian', 'v5-voucher', 'v5-fees']) console.log(n, addr(n), fmt(await provider.getBalance(addr(n))));
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
