// If the Electrs indexer is down: node scripts/import-funding.js <faucet txid>  (reads outputs via Tatum RPC)
require('../src/wallet').importFunding(process.argv[2]).then(u => console.log('imported', u)).catch(e => { console.error(e.message); process.exit(1); });
