// Deploy SheriffTournamentV6 to DogeOS Chikyu TESTNET (chain 6281971) from the v5 owner key; reuses the v5 split roles. Keys never printed.
const fs = require('fs'); const path = require('path');
const { ethers, provider, assertTestnet, wallet, addr, fmt, ROOT } = require('../../v5/ops/lib');
const { compile } = require('../scripts/compile');
const OUT = path.join(__dirname, 'tournament-v6-deployment.json'); const LOG = path.join(__dirname, 'txlog.md'); const CHAIN = 6281971;
const ROLES = { resolver: addr('v5-resolver'), voucherSigner: addr('v5-voucher'), pauseGuardian: addr('v5-guardian'), feeRecipient: addr('v5-fees') };
function logTx(what, hash, extra = '') { if (!fs.existsSync(LOG)) fs.writeFileSync(LOG, '| time (UTC) | action | tx | note |\n|---|---|---|---|\n'); fs.appendFileSync(LOG, '| ' + new Date().toISOString() + ' | ' + what + ' | ' + hash + ' | ' + extra + ' |\n'); console.log(what, hash, extra); }
async function verify(address, art) {
  const code = (await provider.getCode(address)).slice(2); let exp = art.deployedBytecode.slice(2); const imm = [];
  if (code.length !== exp.length) throw new Error('runtime length mismatch');
  let masked = code;
  for (const refs of Object.values(art.immutableReferences || {})) for (const r of refs) { const a = r.start * 2, b = a + r.length * 2; imm.push('0x' + code.slice(a, b)); masked = masked.slice(0, a) + '0'.repeat(b - a) + masked.slice(b); exp = exp.slice(0, a) + '0'.repeat(b - a) + exp.slice(b); }
  if (masked !== exp) throw new Error('runtime bytecode mismatch');
  const C = new ethers.Contract(address, art.abi, provider); const k = {};
  k.bytecode = true; k.chainId = (await C.expectedChainId()) === BigInt(CHAIN);
  k.domainSeparator = (await C.domainSeparator()) === ethers.TypedDataEncoder.hashDomain({ name: 'SheriffTournament', version: '6', chainId: CHAIN, verifyingContract: address });
  k.roles = (await C.owner()) === addr('v5-owner') && (await C.resolver()) === ROLES.resolver && (await C.voucherSigner()) === ROLES.voucherSigner && (await C.pauseGuardian()) === ROLES.pauseGuardian && (await C.feeRecipient()) === ROLES.feeRecipient;
  k.fees = (await C.entryFee(0)) === ethers.parseEther('1') && (await C.entryFee(1)) === ethers.parseEther('5');
  k.notPaused = !(await C.paused());
  const blk = await provider.getBlock('latest');
  k.roundIds = Number(await C.currentRoundId(0)) === Math.floor(blk.timestamp / 86400) && Number(await C.currentRoundId(1)) === Math.floor(blk.timestamp / 604800);
  return k;
}
(async () => {
  await assertTestnet(); if (process.env.NETWORK && process.env.NETWORK !== 'testnet') throw new Error('refusing: NETWORK must be testnet');
  const art = compile(); const owner = wallet('v5-owner');
  if (fs.existsSync(OUT)) { const d = JSON.parse(fs.readFileSync(OUT)); console.log('already deployed at', d.address, JSON.stringify(await verify(d.address, art))); return; }
  const F = new ethers.ContractFactory(art.abi, art.bytecode, owner);
  const args = [CHAIN, ROLES, ethers.parseEther('1'), ethers.parseEther('5')];
  const dtx = await F.getDeployTransaction(...args);
  const gas = await provider.estimateGas({ ...dtx, from: owner.address }); const bal = await provider.getBalance(owner.address);
  console.log('estimated gas', gas.toString(), 'owner balance', fmt(bal));
  if (process.argv.includes('--dry-run')) return;
  const b0 = bal; const k = await F.deploy(...args); const tx = k.deploymentTransaction(); const rc = await tx.wait(); const address = await k.getAddress();
  logTx('deploy SheriffTournamentV6 (solc ' + art.solc.split('+')[0] + ', shanghai, viaIR)', tx.hash, address + ' gas ' + rc.gasUsed + ' cost ' + fmt(b0 - await provider.getBalance(owner.address)));
  const checks = await verify(address, art);
  fs.writeFileSync(OUT, JSON.stringify({ chainId: CHAIN, version: 6, address, deployTx: tx.hash, block: rc.blockNumber, deployedAt: new Date().toISOString(), solc: art.solc, evmVersion: 'shanghai', viaIR: true,
    owner: owner.address, roles: ROLES, entryFeesDoge: { daily: '1', weekly: '5' }, houseFeeBps: 500, verified: checks }, null, 1));
  console.log('deployed', address, JSON.stringify(checks));
})().catch(e => { console.error(e.shortMessage || e.message); process.exit(1); });
