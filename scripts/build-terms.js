// Build terms.html (Terms of Use, Official Rules, privacy note, responsible play) from the selected network profile.
// Usage: node scripts/build-terms.js OUT.html   (NETWORK=testnet default). NEEDS ATTORNEY REVIEW before mainnet (COMPLIANCE.md).
const fs = require('fs'); const n = require('../src/network'); const { DEFAULT_BLOCKED_COUNTRIES, DEFAULT_BLOCKED_REGIONS } = require('../src/geo');
const net = n.loadNetwork(); const pg = n.forPage(net); const out = process.argv[2] || 'terms.html';
const tiers = pg.tiers.filter(t => t.offered), pct = (pg.houseFeeBps / 100) + '%', coin = net.isTestnet ? 'test DOGE' : 'DOGE';
const v5 = Number(net.arcadeVersion) === 5;
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
// Reward math from the profile (the same numbers the contract was deployed with; the game page re-checks them on-chain).
const F = { base: +net.baseRewardDoge, perOrb: +net.perOrbDoge, tb: +net.maxTimeBonusDoge, hp: +net.hitPenaltyDoge, cap: +net.rewardCapDoge, par: +net.parTime, zero: +net.zeroTime };
const r4 = v => +(+v).toFixed(4), mmss = t => Math.floor(t / 60) + ':' + String(t % 60).padStart(2, '0'), bps = +pg.houseFeeBps;
const formula = (orbs, t, hits) => { const tb = t <= F.par ? F.tb : t < F.zero ? F.tb * (F.zero - t) / (F.zero - F.par) : 0; return Math.min(F.cap, Math.max(F.base, F.base + F.perOrb * orbs + tb - F.hp * hits)); };
const example = (tier, orbs, t, hits) => { const f = formula(orbs, t, hits), g = f * tier.mult, fee = g * bps / 10000; return { f: r4(f), g: r4(g), fee: r4(fee), net: r4(g - fee) }; };
// Boss duel DRAW timing: the fixed sequence published in game/game.js (same for every player and run).
const gameSrc = fs.readFileSync(require('path').join(__dirname, '..', 'game', 'game.js'), 'utf8');
const waits = JSON.parse((gameSrc.match(/DRAW_WAITS = (\[[^\]]*\])/) || [, '[]'])[1]);
if (!waits.length) throw new Error('DRAW_WAITS not found in game/game.js');
const sheriff = tiers.find(t => t.mult === 2) || tiers[0], deputy = tiers[0], exA = example(sheriff, 20, 180, 1), exLow = example(deputy, 0, F.zero, 1);
const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Sheriff Pixel — Terms of Use &amp; Official Rules</title><link rel="icon" type="image/png" href="icon-192.png">
<style>body{background:#1b1424;color:#f3eefa;font:15px/1.55 "Courier New",monospace;margin:0;padding:18px}main{max-width:760px;margin:auto}
h1{color:#ffe29a;font-size:22px}h2{color:#ffd23f;font-size:17px;margin-top:26px;border-bottom:1px solid #4a4256}a{color:#ffe29a}
table{border-collapse:collapse;margin:8px 0}td,th{border:1px solid #4a4256;padding:4px 8px;text-align:left}.warn{background:#7d1f30;color:#ffe29a;padding:8px 10px;border-radius:8px}
code{color:#a8d4ff}small{color:#a8a0b8}</style></head><body><main>
<p><a href="play-dapp.html">← Back to the game</a></p>
<h1>🤠 Sheriff Pixel — Terms of Use &amp; Official Rules</h1>
<p><small>Version ${esc(n.TERMS_VERSION)} · Network: ${esc(net.label)}${net.isTestnet ? '' : ' (chain ' + esc(net.chainId) + ')'}</small></p>
${net.isTestnet ? `<p class="warn"><b>TESTNET.</b> The pay-to-play mode currently runs on the ${esc(net.label)} (chain ${net.chainId}). Test DOGE has <b>no monetary value</b>, cannot be bought from us, and cannot be redeemed for anything. These terms describe how the game works today and how it is intended to work if it launches on DogeOS mainnet. Any mainnet launch will publish updated terms first.</p>` : ''}
<p>By paying an entry fee you agree to these Terms and Official Rules. If you do not agree, don't play the paid mode. The free version of the game needs no wallet and has no entry fee.</p>

<h2 id="eligibility">1. Who can play</h2>
<ul><li>You must be <b>18 or older</b> (or the age of majority where you live, if higher). The page asks you to confirm this before your first paid game.</li>
<li>You must be in a place where paid-entry games of skill are legal for you. Paid play is <b>not offered</b> in these regions (list under legal review, may change): countries ${esc(DEFAULT_BLOCKED_COUNTRIES.join(', '))}; US states/regions ${esc(DEFAULT_BLOCKED_REGIONS.join(', '))}. ${net.isTestnet ? 'On testnet the region check only shows a notice; on mainnet entries from blocked regions are refused.' : 'Entries from blocked regions are refused.'} Don't use a VPN or other means to hide your location.</li>
<li>One person, one wallet. Don't play on behalf of someone else.</li></ul>

<h2 id="rules">2. Official Rules — how a paid run works</h2>
<ol><li>Connect a wallet on ${esc(net.label)} and pick an <b>entry tier</b>. You pay the tier's entry fee to the SheriffArcade smart contract (<a href="${esc(net.explorer)}/address/${esc(pg.arcadeAddress)}">${esc(pg.arcadeAddress)}</a>). The fee you pay must equal the tier's fee exactly; the contract and the server both check it.</li>
<li>Play one run of Pixel Gulch. To win you must reach the end of the level and <b>beat the High Noon boss</b> (best-of-3 quick-draw). <b>Duel timing is fixed, not random:</b> the DRAW signal comes after ${waits.slice(0, 4).map(w => w + ' s').join(', ')} in rounds 1–4 (the sequence then repeats: ${esc(waits.join(', '))} s). It is the same for every player and every run. Decoy messages during the wait are cosmetic; pressing before DRAW loses the round.</li>
<li>If you win, our server checks the result against the game's limits (time, orbs, hits) and posts it on-chain. The contract computes the reward. Nothing is paid until <b>you sign</b> <code>acceptReward</code> with the exact terms shown.</li>
<li>If you die, quit, restart, leave the page or run out of time, the run fails. <b>Your entry fee stays in the prize pool. There are no refunds on failed runs.</b> You sign <code>acknowledgeForfeit</code> to confirm; unsigned unfinished runs forfeit automatically after ${Math.round(net.runTtl / 60)} minutes${v5 ? ' (our server closes them on-chain as losses)' : ''}.</li>
<li>One unsigned run per wallet: you can't start a new paid game until your last result is signed.</li>${v5 ? `
<li><b>Entry pass:</b> before you pay, our server checks eligibility (region, limits, 18+ and terms acceptance) and gives your wallet a short-lived signed entry pass for one tier; the contract only accepts an entry with a valid pass.</li>
<li><b>Your win is protected:</b> if you don't sign a posted win, anyone (including you) can call <code>settle</code> after ${Math.round(net.settleDelay / 3600)} hours and the contract pays it <b>to your wallet</b>. If a payment to your wallet fails, it is kept for you and you can withdraw it any time.</li>
<li><b>If we never resolve your run</b> (no result and no loss recorded) within ${Math.round(net.runTtl / 60)} minutes plus ${Math.round(net.refundGrace / 86400)} days, you can take your entry fee back with <code>refundUnresolved</code>.</li>
<li>The contract limits total prizes to <b>${esc(net.dailyCapDoge)} ${coin} per day (UTC)</b>. Rule or limit changes and withdrawals from the pool are time-locked (announced on-chain ${Math.round(net.timelockDelaySec / 3600)} hour(s) before they can take effect) and never change a run already paid for.</li>` : ''}</ol>

<h2 id="tiers">3. Entry tiers</h2>
<table><tr><th>Tier</th><th>Entry</th><th>Reward multiplier</th><th>Difficulty</th><th>A win pays (after fee)</th></tr>
${tiers.map(t => `<tr><td>${esc(t.name)}</td><td>${esc(t.feeDoge)} ${coin}</td><td>×${t.mult}</td><td>bandits ${t.difficulty.enemySpeed}× speed, quick-draw window ${Math.round(t.difficulty.drawWindow * 100)}%</td><td>${t.minNetDoge}–${t.maxNetDoge} ${coin}</td></tr>`).join('\n')}
</table>
<p>A higher tier is a faster, harder game (faster and more aggressive bandits, a shorter reaction window in the boss duel, more fake-outs) and multiplies the reward by the tier multiplier. The operator may cap the highest tier offered, and a tier can be unavailable when the prize pool or the daily prize budget can't cover its maximum payout.</p>

<h2 id="rewards">4. How rewards are calculated</h2>
<p>Only a run that beats the boss earns a reward. Before the tier multiplier:</p>
<p><code>formula = ${esc(net.baseRewardDoge)} base + ${esc(net.perOrbDoge)} per orb collected (${net.maxOrbs} in the level) + time bonus − ${esc(net.hitPenaltyDoge)} per hit taken</code>, limited to at least ${esc(net.baseRewardDoge)} and at most ${esc(net.rewardCapDoge)}.<br>
Time bonus: ${esc(net.maxTimeBonusDoge)} if you finish within ${Math.floor(net.parTime / 60)}:${String(net.parTime % 60).padStart(2, '0')}, fading evenly to 0 at ${Math.floor(net.zeroTime / 60)}:${String(net.zeroTime % 60).padStart(2, '0')}.</p>
<p><code>winnings = formula × tier multiplier</code><br><code>house fee = ${pct} of winnings</code><br><code>you receive = winnings − house fee</code></p>
<p>Example (${esc(sheriff.name)} tier ×${sheriff.mult}): 20 orbs, 3:00, 1 hit → formula ${exA.f} → winnings ${exA.g} → fee ${exA.fee} → you receive ${exA.net} ${coin}.</p>
<p><b>A low-scoring win can pay back less than your entry.</b> Example (${esc(deputy.name)}, entry ${esc(deputy.feeDoge)} ${coin}): 0 orbs, ${mmss(F.zero)} or slower, 1 hit → formula ${exLow.f} (the minimum) → you receive ${exLow.net} ${coin}. Each tier's full range is in the table above.</p>
<p>The <b>${pct} fee on winnings</b> is taken only from a win. A failed run costs only its entry fee. The fee is sent to the operator's fee address. Results the server can't verify (impossible times, orb or hit counts) earn nothing; all limits are also enforced by the contract.</p>

<h2 id="odds">5. Odds and risk</h2>
<p>This is designed as a <b>game of skill</b>: no random prize draws, the reward formula is fixed and public, and the boss duel uses the same fixed timing for everyone. Your result depends on how you play; your device, screen and connection can also affect reaction-based play. There are no fixed odds. You can lose your <b>whole entry fee</b> on any run, and a low-scoring win can pay back less than you paid. Higher tiers are harder, so you are more likely to lose. Rewards depend on the prize pool having funds; the contract reserves the maximum payout of every open run, so a win that was posted can always be paid.</p>

<h2 id="responsible">6. Responsible play</h2>
<ul><li>Only play with what you can afford to lose. Never chase losses.</li>
<li>Limits: at most ${net.arcadeEntriesPerAddressDaily || 'unlimited'} paid entries per wallet per day${net.arcadeEntriesPerAddressDaily ? '' : ''}, ${net.arcadeRunsPerAddressDaily} rewarded runs per wallet per day, a daily prize budget, and a maximum single payout of ${esc(net.perPayoutMaxDoge)} ${coin}.</li>
<li>You can set your <b>own daily limit</b> on the page ("Set my daily limit"). It's stored on your device.</li>
<li>If gaming stops being fun, take a break. In the US you can call or text <b>1-800-GAMBLER</b> or visit <a href="https://www.ncpgambling.org/">ncpgambling.org</a>; elsewhere, look for a local support service.</li></ul>

<h2 id="privacy">7. Privacy note</h2>
<ul><li>We don't ask for your name, email or password. Sign-in with X, Google or email is handled by DogeOS's wallet service under its own terms; we only receive your public wallet address.</li>
<li>Our reward server sees your wallet address, run ids, game results (orbs, time, hits), and your IP address. The IP address is used only to check the blocked-region list (it may be sent to the free <a href="https://ipwho.is/">ipwho.is</a> lookup service) and for rate limiting; we don't store it with your results.</li>
<li>Entries, results and payouts are <b>public on the blockchain</b> forever, linked to your wallet address.</li>
<li>Your browser stores your terms acceptance, chosen tier and self-limit locally (localStorage). Clearing site data removes them.</li>
<li>We don't sell data or use ad trackers.</li></ul>

<h2 id="fair">8. Fair play</h2>
<p>Cheating, bots, modified clients, exploiting bugs, or multiple wallets to dodge limits are not allowed. Suspicious results may be refused, and we may refund an entry fee instead of paying a reward (the contract allows refunds of open runs). We can pause the arcade at any time${v5 ? '; while paused, new entries, results and payouts wait, but refunds still work, and a posted win can be held at most 30 days past the settle delay' : ''}.</p>

<h2 id="other">9. Other terms</h2>
<ul><li>The game is provided "as is". Blockchain networks, wallets and our server can fail; we're not responsible for network fees, lost keys or wallet issues.</li>
<li>You are responsible for any taxes on winnings where you live.</li>
<li>We may change these terms; the page asks you to accept again when the version changes.</li>
<li>Contact: <a href="https://github.com/REICs550/sheriff-pixel/issues">github.com/REICs550/sheriff-pixel/issues</a>.</li></ul>
<p><small>Sheriff Pixel is an independent game and isn't operated by DogeOS or MyDoge.</small></p>
<p><a href="play-dapp.html">← Back to the game</a> · <a href="index.html">Free version</a></p>
</main></body></html>
`;
fs.writeFileSync(out, html); console.log(out, html.length, 'network=' + net.id);
