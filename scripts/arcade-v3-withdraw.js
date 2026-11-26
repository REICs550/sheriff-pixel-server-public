// TESTNET: pause SheriffArcade v3 and withdraw its free pool to the hot wallet (owner). Prints only public data.
const fs = require('fs'); const { ethers } = require('ethers'); const d = require('/workspace/sheriff-rewards/src/dogeos');
(async () => {
  const p = new ethers.JsonRpcProvider(d.RPC); await d.assertChain(p);
  const w = new ethers.Wallet(JSON.parse(fs.readFileSync(d.WALLET_FILE, 'utf8')).privateKey, p);
  const o = new ethers.Contract('0x5F8660474854ac0113ca7eFa9f279f0F6c6904A4', ['function setPaused(bool)', 'function paused() view returns (bool)', 'function withdraw(uint256)', 'function available() view returns (uint256)', 'function reserved() view returns (uint256)'], w);
  if (!(await o.paused())) { const t = await o.setPaused(true); await t.wait(); console.log('paused v3', t.hash); }
  const av = await o.available(); console.log('v3 available', ethers.formatEther(av), 'reserved', ethers.formatEther(await o.reserved()));
  if (av > 0n) { const t = await o.withdraw(av); await t.wait(); console.log('withdrew', ethers.formatEther(av), t.hash); }
  console.log('hot wallet', ethers.formatEther(await p.getBalance(w.address)));
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
