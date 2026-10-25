// One real DogeOS TESTNET payout to .secrets/dogeos-recipient.json: node scripts/dogeos-test-payout.js [amountDoge=0.1]
const fs = require('fs'); const path = require('path'); const d = require('../src/dogeos');
const to = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '.secrets', 'dogeos-recipient.json'), 'utf8')).address;
const amt = Math.round(parseFloat(process.argv[2] || '0.1') * 1e8);
(async () => { const b = await d.balance(); if (b.wei === '0') { console.log('hot wallet', b.address, 'unfunded; nothing sent'); return; }
  console.log(JSON.stringify({ to, ...(await d.createPayer()([{ address: to, value: amt }])) })); })().catch(e => { console.error('payout failed:', e.message); process.exit(1); });
