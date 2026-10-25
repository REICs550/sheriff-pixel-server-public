// One-off TESTNET funding: withdraw N from old RewardPool to hot wallet, fund SheriffArcade with M, top up recipient test wallet.
const fs = require('fs'); const { ethers } = require('ethers'); const d = require('../src/dogeos');
(async () => {
  const [wd, fund, top] = process.argv.slice(2).map(x => ethers.parseEther(x || '0'));
  const p = new ethers.JsonRpcProvider(d.RPC); await d.assertChain(p);
  const w = new ethers.Wallet(JSON.parse(fs.readFileSync(d.WALLET_FILE, 'utf8')).privateKey, p);
  const arcade = require('../contracts/build/arcade-deployment.json').address;
  if (wd) { const pool = new ethers.Contract(d.loadDeployment().address, ['function withdraw(uint256)'], w); const t = await pool.withdraw(wd); await t.wait(); console.log('withdraw old pool', t.hash); }
  if (fund) { const t = await w.sendTransaction({ to: arcade, value: fund }); await t.wait(); console.log('fund arcade', t.hash); }
  if (top) { const t = await w.sendTransaction({ to: JSON.parse(fs.readFileSync(d.WALLET_FILE.replace('dogeos-wallet', 'dogeos-recipient'))).address, value: top }); await t.wait(); console.log('top up recipient', t.hash); }
  for (const a of [w.address, arcade, d.loadDeployment().address]) console.log(a, ethers.formatEther(await p.getBalance(a)));
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
