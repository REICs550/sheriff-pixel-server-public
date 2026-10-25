// Prints DogeOS hot wallet PUBLIC address + balance (never the key).
require('../src/dogeos').balance().then(b => console.log(JSON.stringify(b))).catch(e => { console.error(e.message); process.exit(1); });
