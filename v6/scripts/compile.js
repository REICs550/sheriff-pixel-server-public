const fs = require('fs'); const path = require('path');
function compile({ file = 'SheriffTournamentV6.sol', name = 'SheriffTournamentV6' } = {}) {
  const solc = require('../../node_modules/solc');
  const src = fs.readFileSync(path.join(__dirname, '..', 'contracts', file), 'utf8');
  const input = { language: 'Solidity', sources: { [file]: { content: src } }, settings: { optimizer: { enabled: true, runs: 200 }, viaIR: true, evmVersion: 'shanghai',
    outputSelection: { '*': { '*': ['abi', 'evm.bytecode.object', 'evm.deployedBytecode.object', 'evm.deployedBytecode.immutableReferences'] } } } };
  const out = JSON.parse(solc.compile(JSON.stringify(input)));
  const errs = (out.errors || []).filter(e => e.severity === 'error'); if (errs.length) throw new Error(errs.map(e => e.formattedMessage).join('\n'));
  const c = out.contracts[file][name];
  return { abi: c.abi, bytecode: '0x' + c.evm.bytecode.object, deployedBytecode: '0x' + c.evm.deployedBytecode.object, immutableReferences: c.evm.deployedBytecode.immutableReferences, runtimeBytes: c.evm.deployedBytecode.object.length / 2, solc: solc.version(),
    warns: (out.errors || []).map(e => e.formattedMessage) };
}
module.exports = { compile };
if (require.main === module) { const c = compile(); console.log('runtime', c.runtimeBytes, 'solc', c.solc); c.warns.forEach(w => console.log(w)); }
