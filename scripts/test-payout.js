// One real TESTNET payout to a second generated test address: node scripts/test-payout.js [amountDoge=0.1]
const fs = require('fs'); const path = require('path'); const doge = require('../src/doge'); const wallet = require('../src/wallet');
const f = path.join(__dirname, '..', '.secrets', 'recipient.json');
if (!fs.existsSync(f)) { const kp = doge.newKeyPair(); fs.writeFileSync(f, JSON.stringify({ network: 'dogecoin-testnet', address: doge.addressOf(kp), wif: kp.toWIF() }), { mode: 0o600 }); }
const to = JSON.parse(fs.readFileSync(f, 'utf8')).address;
const amt = Math.round(parseFloat(process.argv[2] || '0.1') * 1e8);
wallet.pay([{ address: to, value: amt }], { dryRun: process.env.DRY_RUN === '1' }).then(r => console.log(JSON.stringify({ to, ...r }))).catch(e => { console.error('payout failed:', e.message); process.exit(1); });
