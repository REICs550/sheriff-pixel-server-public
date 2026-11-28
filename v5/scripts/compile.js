// Compile SheriffArcadeV5. Default: solc 0.8.26 (the repo's), evmVersion shanghai, for the ganache tests.
// --osaka: solc 0.8.39 with evmVersion osaka (the DogeOS-recommended target) — compile check + size report only (ganache can't run it).
const fs = require('fs'); const path = require('path');
function compile({ osaka = false, file = 'SheriffArcadeV5.sol', name = 'SheriffArcadeV5', evm } = {}) {
  const solc = osaka ? require('solc-osaka') : require('../../node_modules/solc');
  const src = fs.readFileSync(path.join(__dirname, '..', 'contracts', file), 'utf8');
  const input = { language: 'Solidity', sources: { [file]: { content: src } }, settings: { optimizer: { enabled: true, runs: 200 }, evmVersion: evm || (osaka ? 'osaka' : 'shanghai'),
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.deployedBytecode.immutableReferences', 'metadata'] } } } };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errs = (out.errors || []).filter(e => e.severity === 'error'); if (errs.length) throw new Error(errs.map(e => e.formattedMessage).join('\n'));
  const warns = (out.errors || []).filter(e => e.severity === 'warning').map(e => e.formattedMessage);
  const c = out.contracts[file][name];
  return { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object, deployedBytecode: '0x' + c.evm.deployedBytecode.object, immutableReferences: c.evm.deployedBytecode.immutableReferences, runtimeBytes: c.evm.deployedBytecode.object.length / 2, solc: solc.version(), evmVersion: input.settings.evmVersion, warns };
}
module.exports = { compile };
if (require.main === module) {
  const osaka = process.argv.includes('--osaka'); const c = compile({ osaka });
  console.log(`SheriffArcadeV5 solc ${c.solc} evm ${c.evmVersion}: runtime ${c.runtimeBytes} bytes (EIP-170 limit 24576), initcode ${(c.bytecode.length - 2) / 2} bytes, warnings ${c.warns.length}`);
  c.warns.forEach(w => console.log(w));
  // opcode scan: things DogeOS disables/changes
  const code = c.bytecode.slice(2); let i = 0, found = {};
  const names = { 'ff': 'SELFDESTRUCT', '44': 'PREVRANDAO', '49': 'BLOBHASH', '4a': 'BLOBBASEFEE', '5c': 'TLOAD', '5d': 'TSTORE', '5e': 'MCOPY', '5f': 'PUSH0', '1e': 'CLZ' };
  while (i < code.length) { const op = code.slice(i, i + 2); const n = parseInt(op, 16); if (names[op]) found[names[op]] = (found[names[op]] || 0) + 1; i += 2 + (n >= 0x60 && n <= 0x7f ? (n - 0x5f) * 2 : 0); }
  console.log('opcodes of interest (linear scan, includes metadata noise):', JSON.stringify(found));
  fs.mkdirSync(path.join(__dirname, '..', 'build-artifacts'), { recursive: true });
  fs.writeFileSync(path.join(__dirname, '..', 'build-artifacts', `SheriffArcadeV5.${c.evmVersion}.json`), JSON.stringify({ abi: c.abi, bytecode: c.bytecode, solc: c.solc, evmVersion: c.evmVersion }, null, 1));
}
