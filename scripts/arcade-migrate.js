// One-off TESTNET migration v2 -> v3: pause old arcade, expire stale runs, withdraw its free funds, fund the new arcade, top up the test player.
const fs = require('fs'); const { ethers } = require('ethers'); const d = require('../src/dogeos');
(async () => {
  const OLD = process.argv[2], extraFund = ethers.parseEther(process.argv[3] || '0'), top = ethers.parseEther(process.argv[4] || '0');
  const p = new ethers.JsonRpcProvider(d.RPC); await d.assertChain(p);
  const w = new ethers.Wallet(JSON.parse(fs.readFileSync(d.WALLET_FILE, 'utf8')).privateKey, p);
  const NEW = require('../contracts/build/arcade-deployment.json').address;
  const o = new ethers.Contract(OLD, ['function setPaused(bool)', 'function paused() view returns (bool)', 'function withdraw(uint256)', 'function available() view returns (uint256)',
    'function nextRunId() view returns (uint256)', 'function isOpen(uint256) view returns (bool)', 'function runs(uint256) view returns (address,uint64,uint8,uint8,uint128)', 'function expire(uint256)'], w);
  const step = async (n, tx) => { const t = await tx; await t.wait(); console.log(n, t.hash); };
  if (!(await o.paused())) await step('pause old', o.setPaused(true));
  const n = Number(await o.nextRunId());
  for (let i = 1; i < n; i++) { const r = await o.runs(i); if (Number(r[2]) === 1 && !(await o.isOpen(i))) await step('expire old run ' + i, o.expire(i)); }
  const av = await o.available(); let moved = 0n;
  if (av > 0n) { await step('withdraw old ' + ethers.formatEther(av), o.withdraw(av)); moved = av; }
  if (moved + extraFund > 0n) await step('fund new ' + ethers.formatEther(moved + extraFund), w.sendTransaction({ to: NEW, value: moved + extraFund }));
  if (top) await step('top up player ' + ethers.formatEther(top), w.sendTransaction({ to: JSON.parse(fs.readFileSync(d.WALLET_FILE.replace('dogeos-wallet', 'dogeos-recipient'))).address, value: top }));
  for (const a of [w.address, OLD, NEW]) console.log(a, ethers.formatEther(await p.getBalance(a)));
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
