// Deploy SheriffArcadeV5 to DogeOS Chikyu TESTNET (chain 6281971) from the v5 owner key, osaka build (solc 0.8.39), then verify on-chain:
// runtime bytecode == compiled (immutables masked, then checked by value), config, tiers, roles, daily cap, timelock delay.
const fs = require('fs'); const path = require('path');
const { ethers, provider, assertTestnet, wallet, addr, logTx, fmt, ROOT } = require('./lib');
const { compile } = require('../scripts/compile'); const V4 = require('../../scripts/arcade-contract');
const OUT = path.join(ROOT, 'contracts', 'build', 'arcade-v5-deployment.json');
const CONFIG = { ...V4.cfgArg(V4.CONFIG), settleDelay: 86400, refundGrace: 3 * 86400 };
const TIERS = V4.CONFIG.tiers.map(t => ({ fee: t.fee, multX100: t.multX100, enabled: t.enabled }));
const ROLES = { resolver: addr('v5-resolver'), voucherSigner: addr('v5-voucher'), pauseGuardian: addr('v5-guardian'), feeRecipient: addr('v5-fees') };
const DAILY = ethers.parseEther('20'), DELAY = 3600, CHAIN = 6281971;
async function verify(address, art) {
  const code = (await provider.getCode(address)).slice(2); let exp = art.deployedBytecode.slice(2); const imm = {};
  if (code.length !== exp.length) throw new Error('runtime length mismatch');
  let masked = code;
  for (const [id, refs] of Object.entries(art.immutableReferences || {})) for (const r of refs) {
    const a = r.start * 2, b = a + r.length * 2; imm[id] = '0x' + code.slice(a, b); masked = masked.slice(0, a) + '0'.repeat(b - a) + masked.slice(b); exp = exp.slice(0, a) + '0'.repeat(b - a) + exp.slice(b); }
  if (masked !== exp) throw new Error('runtime bytecode mismatch');
  const C = new ethers.Contract(address, art.abi, provider); const checks = {};
  checks.bytecode = true;
  checks.chainId = (await C.expectedChainId()) === BigInt(CHAIN);
  const ds = ethers.TypedDataEncoder.hashDomain({ name: 'SheriffArcade', version: '5', chainId: CHAIN, verifyingContract: address });
  checks.domainSeparator = (await C.domainSeparator()) === ds && Object.values(imm).includes(ds);
  const c = await C.cfg(); checks.config = Object.keys(CONFIG).every(k => BigInt(c[k]) === BigInt(CONFIG[k]));
  checks.tiers = Number(await C.tierCount()) === TIERS.length && (await Promise.all(TIERS.map(async (t, i) => { const x = await C.tierInfo(i); return x.fee === t.fee && Number(x.multX100) === t.multX100 && x.enabled === t.enabled; }))).every(Boolean);
  checks.roles = (await C.owner()) === addr('v5-owner') && (await C.resolver()) === ROLES.resolver && (await C.voucherSigner()) === ROLES.voucherSigner && (await C.pauseGuardian()) === ROLES.pauseGuardian && (await C.feeRecipient()) === ROLES.feeRecipient;
  checks.dailyCap = (await C.dailyCap()) === DAILY; checks.timelock = Number(await C.timelockDelay()) === DELAY; checks.notPaused = !(await C.paused());
  return checks;
}
(async () => {
  await assertTestnet(); if (process.env.NETWORK && process.env.NETWORK !== 'testnet') throw new Error('refusing: NETWORK must be testnet');
  const art = compile({ osaka: true }); const owner = wallet('v5-owner');
  if (fs.existsSync(OUT) && !process.argv.includes('--verify-only')) { const d = JSON.parse(fs.readFileSync(OUT)); console.log('already deployed at', d.address, '- verifying'); console.log(await verify(d.address, art)); return; }
  if (process.argv.includes('--verify-only')) { const d = JSON.parse(fs.readFileSync(OUT)); console.log(await verify(d.address, art)); return; }
  const F = new ethers.ContractFactory(art.abi, art.bytecode, owner);
  const dtx = await F.getDeployTransaction(CHAIN, CONFIG, TIERS, ROLES, DAILY, DELAY);
  const gas = await provider.estimateGas({ ...dtx, from: owner.address }); console.log('estimated gas', gas.toString(), 'owner balance', fmt(await provider.getBalance(owner.address)));
  const b0 = await provider.getBalance(owner.address);
  const k = await F.deploy(CHAIN, CONFIG, TIERS, ROLES, DAILY, DELAY); const tx = k.deploymentTransaction(); const rc = await tx.wait(); const address = await k.getAddress();
  const cost = b0 - await provider.getBalance(owner.address);
  logTx('deploy SheriffArcadeV5 (osaka, solc ' + art.solc.split('+')[0] + ')', tx.hash, address + ' gas ' + rc.gasUsed + ' cost ' + fmt(cost));
  const checks = await verify(address, art);
  fs.writeFileSync(OUT, JSON.stringify({ chainId: CHAIN, version: 5, address, previous: '0xf24E5251ad3DcB4bB66C1d669d9c6E5191CFE49a', deployTx: tx.hash, block: rc.blockNumber, deployedAt: new Date().toISOString(),
    solc: art.solc, evmVersion: art.evmVersion, owner: owner.address, roles: ROLES, dailyCapDoge: '20', timelockDelaySec: DELAY,
    config: Object.fromEntries(Object.entries(CONFIG).map(([k, v]) => [k, v.toString()])), tiers: TIERS.map(t => ({ fee: t.fee.toString(), multX100: t.multX100, enabled: t.enabled })), verified: checks }, null, 1));
  fs.writeFileSync(path.join(ROOT, 'contracts', 'build', 'SheriffArcadeV5.json'), JSON.stringify({ abi: art.abi, bytecode: art.bytecode, solc: art.solc, evmVersion: art.evmVersion }, null, 1));
  console.log('deployed', address, JSON.stringify(checks));
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
