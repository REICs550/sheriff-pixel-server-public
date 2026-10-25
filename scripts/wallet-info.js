// Prints the hot wallet PUBLIC address + balance (never the key).
const w = require('../src/wallet');
w.balance().then(b => console.log(JSON.stringify({ ...b, doge: b.koinu / 1e8 }))).catch(e => { console.log('address', w.ensureWallet().address, '| balance lookup failed:', e.message); });
