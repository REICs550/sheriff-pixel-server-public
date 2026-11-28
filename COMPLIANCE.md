# Sheriff Pixel — compliance checklist (pay-to-play)

> **An attorney review is required before any mainnet launch.** Nothing here is legal advice. Paying real DOGE to enter and winning DOGE
> can be treated as gambling, a sweepstakes/contest, or money transmission depending on the jurisdiction, and crypto adds securities,
> sanctions and tax questions. Today the game runs on DogeOS Chikyu **testnet** only; test DOGE has no value.

Status key: ✅ built · 🟡 built, needs legal sign-off or config for mainnet · ⬜ not done

## 1. Game design (skill, not chance)
- ✅ Reward only for beating the boss; amount depends on player skill (orbs, time, damage). No random prize draws. Formula is on-chain (`quote`, `quoteTier`) and published in the Terms.
- ✅ Entry tiers 1 / 2 / 5 test DOGE (x1 / x2 / x5). Higher tier = harder game (faster bandits, shorter quick-draw window, more fake-outs).
- 🟡 The boss duel's random wait/fake-outs add a chance element; the attorney should confirm the game still qualifies as "predominantly skill" (dominant-factor vs. material-element tests differ by state).
- 🟡 Anti-cheat is plausibility-based (time, orbs, hits checked server- and contract-side; client difficulty isn't server-verified). Before real value: replay verification or an authoritative server.

## 2. Fees and payouts
- ✅ 1% house fee on winnings only (`houseFeeBps`=100, contract ceiling 5%). Failed runs lose only the entry fee, which stays in the prize pool.
- ✅ Fee shown in the rules, tier picker, result screen ("House fee (1% of winnings)") and Terms. Player signs the exact net amount.
- ✅ Pool solvency: each entry reserves its tier's max payout; unswept fees and reserves can't be withdrawn.
- ✅ Per-payout cap (net) and daily prize budget; tiers that would break them aren't offered.
- ✅ Refunds of open runs (`refund(runId)`, `POST /admin/refund`) for blocked regions, cap hits or server faults.
- 🟡 Legal: does a house fee make the operator a gambling operator / require a license? Does holding player funds in a contract count as money transmission?
- ⬜ Tax reporting (e.g. US 1099-MISC thresholds for prizes) and KYC, if required for mainnet.

## 3. Eligibility
- ✅ 18+ confirmation and Terms acceptance before the first paid game, remembered locally and re-asked when `TERMS_VERSION` changes. The server requires `{termsVersion, ageConfirmed}` at `/session` and records them per run.
- 🟡 Age is self-declared. The attorney should decide whether stronger age verification is needed.
- ✅ Region blocking: `src/geo.js`, `GEO_MODE=off|monitor|enforce`. Location comes from a trusted CDN header (`GEO_COUNTRY_HEADERS`) or the free ipwho.is IP lookup (country + US state). `GET /eligibility` blocks before payment; `/session` blocks as a backstop. Unknown location fails closed in `enforce`.
- 🟡 Testnet runs in `monitor` (shows a notice, doesn't block). **Mainnet refuses to start unless `GEO_MODE=enforce`.**
- 🟡 **Default blocked lists need legal review** (`src/geo.js`):
  - Countries: OFAC-sanctioned/embargoed (CU, IR, KP, SY, RU, BY, MM, VE, AF, IQ, LY, SD, SS, YE, SO, CF, CD, ZW) and countries that broadly ban online real-money games or crypto payments (CN, DZ, BD, NP, MA, EG, QA, SA, KW, AE, PK, TR, ID).
  - US states that commonly restrict paid-entry skill contests: AZ, AR, CT, DE, LA, MT, SC, SD, TN, WA, IN, ME.
  - Sanctioned regions: Crimea (UA-43), Donetsk (UA-14), Luhansk (UA-09).
- 🟡 IP geolocation is bypassable with a VPN; Terms forbid it. Through the Pinggy tunnel no country header is trusted (a client could forge it). For mainnet, put the server behind a CDN that sets the header, or use a paid geo-IP service.
- ⬜ Sanctions screening of wallet addresses (e.g. OFAC SDN list / Chainalysis free API) before accepting entries.

## 4. Responsible play
- ✅ Highest tier offered is capped (`ARCADE_MAX_TIER`).
- ✅ Daily paid-entry limit per wallet (`ARCADE_ENTRIES_PER_ADDRESS_DAILY`, testnet 20), plus 10 rewarded runs/wallet/day.
- ✅ Player-set daily limit on the page ("Set my daily limit", stored on the device).
- ✅ Clear odds and risk text: no fixed odds, you can lose your whole entry, higher tiers are harder; testnet win history in the Terms. Help line (1-800-GAMBLER / ncpgambling.org).
- ⬜ Self-exclusion list (server-side, by wallet) and cool-off periods, if the attorney requires them.

## 5. Terms, privacy, disclosures
- ✅ `terms.html` (built by `scripts/build-terms.js` from the network profile): eligibility, Official Rules, tiers, reward math, 1% fee, no refunds on failed runs, odds/risk, responsible play, privacy note, fair play, testnet disclaimer. Linked from the start screen and the footer of `play-dapp.html`.
- ✅ Privacy: no names/emails collected; IP used only for the region check and rate limiting (sent to ipwho.is), not stored with results; on-chain data is public; local storage disclosed.
- 🟡 Attorney to review and rewrite the Terms for mainnet (governing law, dispute resolution, operator identity and contact, sweepstakes "no purchase necessary" question, prize tax language).
- ⬜ Operator identity / business entity and a real contact address.

## 6. DogeOS / MyDoge listing requirements (docs.dogeos.com, checked 2026-11-26)
- ✅ Public HTTPS origin (`https://reics550.github.io`), SDK runs on that origin; wallet flows stay on one origin.
- 🟡 MyDoge in-app test (Allow unlisted dApps / test link) still to be done by Eric on his phone; connect button is visible on first load; chain `0x5fdaf3`.
- ✅ `personal_sign` verified (wallet check), transactions sent and receipts awaited, rejections treated as cancel, wrong network handled.
- ✅ Inside MyDoge, sign-in uses the injected wallet (no popup or Google dependency). Terms/privacy links are ordinary `https` links.
- 🟡 For mainnet: register production origins on the **Live** client ID, use it in the production build, tell the DogeOS team the networks and every origin, and tell them before any domain change.
- ⬜ The public docs don't publish a content policy for real-money games; ask the DogeOS team in Discord whether paid-entry skill games are allowed on the mainnet listing / homepage before launch.

## 6b. v5 on-chain protections (testnet since 2026-11-28)
- [x] **Entry pass (voucher):** the server signs an EIP-712 entry pass only after its eligibility checks (region list, entry limits, tier/pool, daily
  budget, 18+ confirmation and the current terms version). The pass carries `flags` (eligible, age OK), the region code, a ≤ 1 h expiry and a
  per-wallet nonce; the contract rejects missing flags, blocked regions, expired or replayed passes. Separate voucher key.
- [x] **Player refund rights:** a posted win is paid to the player by anyone after 1 day (`settle`) — the operator can't sit on a win; a run the
  operator never resolves can be refunded by the player after runTtl + 3 days (`refundUnresolved`), even while paused.
- [x] **Daily payout ceiling** (20 test DOGE/day) enforced by the contract, in addition to the server budget.
- [x] **Timelocked rule changes and withdrawals** (1 h on testnet; ≥ 24 h planned for mainnet), never applied to runs already paid for.
- [x] Terms version `2026-11-28b` describes the above; players must accept again.
- [ ] Owner on a hardware wallet / Safe (MAINNET.md §2b) before mainnet.

## 7. Before mainnet (sign-off)
1. ⬜ Written attorney review of sections 1–5 (game classification, fee, license needs, blocked lists, Terms, tax/KYC).
2. ⬜ Update `src/geo.js` lists and `terms.html` per that review; bump `TERMS_VERSION`.
3. ⬜ `GEO_MODE=enforce`, stable server behind a CDN with trusted geo headers.
4. ⬜ Separate mainnet fee wallet (`FEE_RECIPIENT`) and prize wallet; conservative tiers (`ARCADE_MAX_TIER` low) and caps.
5. ⬜ DogeOS team confirms the listing is acceptable for a paid-entry game.
6. ⬜ Complete MAINNET.md.
