// Single network config for Sheriff Pixel. Default is testnet (current live behavior).
// Mainnet values are placeholders (TBD). The reward server and page build refuse to
// run in mainnet mode until every required field is set and a *separate* prize
// wallet key is provided — the testnet hot wallet must never be reused.
'use strict';
const fs = require('fs');
const path = require('path');

const KOINU = 1e8;
const TERMS_VERSION = '2026-11-28'; // bump when terms.html changes materially: players must re-accept
const SECRETS = process.env.SECRETS_DIR || path.join(__dirname, '..', '.secrets');
const TESTNET_WALLET_FILE = path.resolve(path.join(SECRETS, 'dogeos-wallet.json'));

// Public, already-shipped testnet values. Do not change these defaults: a testnet
// rebuild must stay functionally identical to the live Chikyu site.
const PROFILES = {
  testnet: {
    id: 'testnet',
    name: 'dogeos-chikyu-testnet',
    label: 'DogeOS Chikyu Testnet',
    chainId: 6281971,
    chainIdHex: '0x5fdaf3',
    rpcUrl: 'https://rpc.testnet.dogeos.com/',
    explorer: 'https://blockscout.testnet.dogeos.com',
    altExplorer: 'https://dogeos-testnet.l2scan.co',
    faucet: 'https://faucet.testnet.dogeos.com',
    arcadeAddress: '0xf24E5251ad3DcB4bB66C1d669d9c6E5191CFE49a', // v4 (tiers + 1% fee). v3 0x5F86…04A4 paused + drained
    rewardPoolAddress: '0x18518D55E095D2A57E32a9cAC799a57cd0367EB1',
    prizeWalletAddress: '0x443d46F05622590890b89866817B10Db6d233a2E',
    dogeosClientId: '7Nr07afT6bwKEdGR39mfz5YN7UH2d7TEPsam10cgG23V6yxmcFrQCHLd6lvTrSWNoO6xqenWL70NuRPjl6hLUTDJ',
    entryFeeDoge: '1',
    rewardCapDoge: '2',
    baseRewardDoge: '0.5',
    perOrbDoge: '0.03',
    maxTimeBonusDoge: '0.6',
    hitPenaltyDoge: '0.2',
    parTime: 120,
    zeroTime: 300,
    minTime: 60,
    runTtl: 1800,
    maxOrbs: 30,
    maxHits: 2,
    // Entry tiers (v4 arcade). fee = entry in DOGE; mult = reward multiplier; difficulty = client game speed-up.
    // Sized for a ~35 test DOGE pool: the top tier reserves 10 per open run (cap 2 x5).
    tiers: [
      { name: 'Deputy', feeDoge: '1', mult: 1, enemySpeed: 1, aggro: 1, drawWindow: 1, fakeOut: 0.65 },
      { name: 'Sheriff', feeDoge: '2', mult: 2, enemySpeed: 1.25, aggro: 1.2, drawWindow: 0.88, fakeOut: 0.72 },
      { name: 'Marshal', feeDoge: '5', mult: 5, enemySpeed: 1.5, aggro: 1.4, drawWindow: 0.76, fakeOut: 0.8 },
    ],
    maxTier: 2, // responsible-play cap: highest tier index offered (env ARCADE_MAX_TIER)
    houseFeeBps: 100, // 1% fee on winnings (env HOUSE_FEE_BPS); contract ceiling 5%
    feeRecipient: '0x443d46F05622590890b89866817B10Db6d233a2E', // testnet: the hot wallet (env FEE_RECIPIENT)
    arcadeEntriesPerAddressDaily: 20, // responsible-play daily entry limit per wallet; 0 = off (env ARCADE_ENTRIES_PER_ADDRESS_DAILY)
    geoMode: 'monitor', // off | monitor | enforce (env GEO_MODE). Testnet: report only (test DOGE has no value).
    geoLookup: 'ipwho', // none | ipwho (env GEO_LOOKUP): free keyless HTTPS IP lookup, used only if no country header is present
    perPayoutMaxDoge: '10', // raised from 2 for v4 tiers: top tier max net payout is 9.9
    perAddressDailyDoge: '1',
    globalDailyDoge: '20',
    arcadeRunsPerAddressDaily: 10,
    arcadeRunsGlobalDaily: 60,
    isTestnet: true,
  },
  mainnet: {
    id: 'mainnet',
    name: 'dogeos-mainnet',
    label: 'DogeOS Mainnet',
    chainId: null, // TBD: official DogeOS mainnet chain id (not live yet)
    chainIdHex: null,
    rpcUrl: null, // TBD
    explorer: null, // TBD
    altExplorer: null, // TBD
    faucet: null,
    arcadeAddress: null, // TBD: deploy a new SheriffArcade; never reuse the testnet contract
    rewardPoolAddress: null, // TBD: only if the RewardPool path is used
    prizeWalletAddress: null, // TBD: NEW mainnet prize wallet; never the testnet hot wallet
    dogeosClientId: null, // TBD: a production DogeOS client id (do not reuse testnet if the console issues a new one)
    entryFeeDoge: null, // TBD
    rewardCapDoge: null, // TBD
    baseRewardDoge: null, // TBD
    perOrbDoge: null, // TBD
    maxTimeBonusDoge: null, // TBD
    hitPenaltyDoge: null, // TBD
    parTime: 120,
    zeroTime: 300,
    minTime: 60,
    runTtl: 1800,
    maxOrbs: 30,
    maxHits: 2,
    tiers: null, // TBD: entry tiers sized to the mainnet pool (see MAINNET.md)
    maxTier: null, // TBD
    houseFeeBps: 100,
    feeRecipient: null, // TBD: mainnet fee wallet (never the testnet hot wallet)
    arcadeEntriesPerAddressDaily: null, // TBD
    geoMode: 'enforce', // mainnet must enforce region blocking (legal review required)
    geoLookup: 'ipwho',
    perPayoutMaxDoge: null, // TBD: hard cap on a single payout
    perAddressDailyDoge: null, // TBD
    globalDailyDoge: null, // TBD
    arcadeRunsPerAddressDaily: null, // TBD
    arcadeRunsGlobalDaily: null, // TBD
    isTestnet: false,
  },
};

const REQUIRED_MAINNET = [
  'chainId', 'rpcUrl', 'explorer', 'arcadeAddress', 'prizeWalletAddress',
  'dogeosClientId', 'entryFeeDoge', 'rewardCapDoge', 'perPayoutMaxDoge',
  'perAddressDailyDoge', 'globalDailyDoge', 'arcadeRunsPerAddressDaily', 'arcadeRunsGlobalDaily',
  'tiers', 'maxTier', 'feeRecipient', 'arcadeEntriesPerAddressDaily',
];

const isFilled = v => v !== null && v !== undefined && String(v).trim() !== '' && !/^(tbd|todo|placeholder)$/i.test(String(v).trim());

const env = (name, fallback) => {
  const v = process.env[name];
  return (v === undefined || v === '') ? fallback : v;
};

const dogeToKoinu = d => {
  if (!isFilled(d)) return null;
  const n = Number(d);
  if (!Number.isFinite(n) || n < 0) throw new Error('invalid DOGE amount ' + d);
  return Math.round(n * KOINU);
};

function applyEnv(p) {
  const out = { ...p };
  out.rpcUrl = env('DOGEOS_RPC_URL', out.rpcUrl);
  out.explorer = env('DOGEOS_EXPLORER', out.explorer);
  if (process.env.DOGEOS_ALT_EXPLORER) out.altExplorer = process.env.DOGEOS_ALT_EXPLORER;
  out.arcadeAddress = env('ARCADE_ADDRESS', out.arcadeAddress);
  out.rewardPoolAddress = env('REWARD_POOL_ADDRESS', out.rewardPoolAddress);
  out.prizeWalletAddress = env('PRIZE_WALLET_ADDRESS', out.prizeWalletAddress);
  out.dogeosClientId = env('DOGEOS_CLIENT_ID', out.dogeosClientId);
  if (process.env.DOGEOS_CHAIN_ID) {
    const id = Number(process.env.DOGEOS_CHAIN_ID);
    if (!Number.isInteger(id) || id <= 0) throw new Error('invalid DOGEOS_CHAIN_ID');
    out.chainId = id;
  }
  const dogeVars = {
    entryFeeDoge: 'ENTRY_FEE_DOGE',
    rewardCapDoge: 'REWARD_CAP_DOGE',
    baseRewardDoge: 'BASE_REWARD_DOGE',
    perOrbDoge: 'PER_ORB_DOGE',
    maxTimeBonusDoge: 'MAX_TIME_BONUS_DOGE',
    hitPenaltyDoge: 'HIT_PENALTY_DOGE',
    perPayoutMaxDoge: 'PER_PAYOUT_MAX_DOGE',
    perAddressDailyDoge: 'PER_ADDRESS_DAILY_DOGE',
    globalDailyDoge: 'GLOBAL_DAILY_DOGE',
  };
  for (const [k, e] of Object.entries(dogeVars)) if (process.env[e]) out[k] = process.env[e];
  if (process.env.ARCADE_RUNS_PER_ADDRESS_DAILY) out.arcadeRunsPerAddressDaily = Number(process.env.ARCADE_RUNS_PER_ADDRESS_DAILY);
  if (process.env.ARCADE_RUNS_GLOBAL_DAILY) out.arcadeRunsGlobalDaily = Number(process.env.ARCADE_RUNS_GLOBAL_DAILY);
  if (process.env.ARCADE_TIERS) out.tiers = JSON.parse(process.env.ARCADE_TIERS); // JSON array, same shape as the profile
  if (process.env.ARCADE_MAX_TIER) out.maxTier = Number(process.env.ARCADE_MAX_TIER);
  if (process.env.HOUSE_FEE_BPS) out.houseFeeBps = Number(process.env.HOUSE_FEE_BPS);
  out.feeRecipient = env('FEE_RECIPIENT', out.feeRecipient);
  if (process.env.ARCADE_ENTRIES_PER_ADDRESS_DAILY) out.arcadeEntriesPerAddressDaily = Number(process.env.ARCADE_ENTRIES_PER_ADDRESS_DAILY);
  out.geoMode = env('GEO_MODE', out.geoMode); out.geoLookup = env('GEO_LOOKUP', out.geoLookup);
  if (!['off', 'monitor', 'enforce'].includes(out.geoMode)) throw new Error('invalid GEO_MODE ' + out.geoMode);
  if (out.houseFeeBps != null && !(Number.isInteger(out.houseFeeBps) && out.houseFeeBps >= 0 && out.houseFeeBps <= 500)) throw new Error('invalid HOUSE_FEE_BPS (0..500)');
  if (Array.isArray(out.tiers)) out.tiers.forEach((t, i) => { if (!(Number(t.feeDoge) > 0) || !(Number(t.mult) >= 1)) throw new Error('invalid tier ' + i); });
  if (isFilled(out.chainId)) out.chainIdHex = '0x' + Number(out.chainId).toString(16);
  if (isFilled(out.explorer)) out.explorer = String(out.explorer).replace(/\/$/, '');
  if (isFilled(out.altExplorer)) out.altExplorer = String(out.altExplorer).replace(/\/$/, '');
  if (isFilled(out.rpcUrl) && !String(out.rpcUrl).endsWith('/')) out.rpcUrl = out.rpcUrl + '/';
  out.perPayoutMaxKoinu = dogeToKoinu(out.perPayoutMaxDoge);
  out.perAddressDailyKoinu = dogeToKoinu(out.perAddressDailyDoge);
  out.globalDailyKoinu = dogeToKoinu(out.globalDailyDoge);
  return out;
}

function loadNetwork(id = process.env.NETWORK || 'testnet') {
  const key = String(id || 'testnet').trim().toLowerCase();
  if (!PROFILES[key]) throw new Error('unknown NETWORK "' + id + '" (use testnet|mainnet)');
  return applyEnv({ ...PROFILES[key] });
}

/** Path to the prize/hot wallet key file. Mainnet has no default: it must be set explicitly. */
function walletPath(net = loadNetwork()) {
  if (net.id === 'testnet') return path.resolve(env('DOGEOS_WALLET_FILE', TESTNET_WALLET_FILE));
  const p = env('DOGEOS_MAINNET_WALLET_FILE', env('PRIZE_WALLET_FILE', null));
  return p ? path.resolve(p) : null;
}

function real(p) {
  try { return fs.realpathSync(p); } catch { return path.resolve(p); }
}

function missingMainnetFields(net) {
  return REQUIRED_MAINNET.filter(k => !isFilled(net[k]));
}

/**
 * Testnet: profile is already complete (wallet presence is checked by dogeos.loadWallet).
 * Mainnet: every required value must be set, and a prize-wallet key path must be provided
 * that is not the testnet hot wallet (path or address).
 * @param {{requireWalletFile?: boolean}} opts  requireWalletFile (default true) also demands the key file exist.
 */
function assertNetworkReady(net = loadNetwork(), opts = {}) {
  const requireWalletFile = opts.requireWalletFile !== false;
  if (net.id !== 'mainnet') return net;
  const missing = missingMainnetFields(net);
  if (net.geoMode !== 'enforce') missing.push('geoMode=enforce');
  if (isFilled(net.feeRecipient) && String(net.feeRecipient).toLowerCase() === String(PROFILES.testnet.prizeWalletAddress).toLowerCase()) missing.push('feeRecipient (must not be the testnet hot wallet)');
  if (missing.length) {
    throw new Error('refusing to start in mainnet mode: unset/TBD fields: ' + missing.join(', ') + ' (see MAINNET.md)');
  }
  const wp = walletPath(net);
  if (!wp) {
    throw new Error('refusing to start in mainnet mode: set DOGEOS_MAINNET_WALLET_FILE or PRIZE_WALLET_FILE to a key file that is NOT the testnet hot wallet (see MAINNET.md)');
  }
  if (real(wp) === real(TESTNET_WALLET_FILE)) {
    throw new Error('refusing to start in mainnet mode: prize wallet path reuses the testnet hot wallet; provide a separate mainnet key');
  }
  if (requireWalletFile) {
    if (!fs.existsSync(wp)) throw new Error('refusing to start in mainnet mode: prize wallet key file missing: ' + wp);
    let w;
    try { w = JSON.parse(fs.readFileSync(wp, 'utf8')); } catch (e) { throw new Error('refusing to start in mainnet mode: cannot read prize wallet: ' + e.message); }
    const addr = (w.address || '').toLowerCase();
    if (addr && addr === String(PROFILES.testnet.prizeWalletAddress).toLowerCase()) {
      throw new Error('refusing to start in mainnet mode: prize wallet address is the testnet hot wallet; generate a new mainnet key');
    }
    if (isFilled(net.prizeWalletAddress) && addr && addr !== String(net.prizeWalletAddress).toLowerCase()) {
      throw new Error('refusing to start in mainnet mode: prize wallet file address does not match PRIZE_WALLET_ADDRESS');
    }
    if (w.chainId != null && Number(w.chainId) !== Number(net.chainId)) {
      throw new Error('refusing to start in mainnet mode: wallet chainId ' + w.chainId + ' != configured ' + net.chainId);
    }
  }
  return net;
}

/** Public subset injected into the dApp page. Never includes key paths. */
function forPage(net = loadNetwork()) {
  return {
    id: net.id,
    name: net.name,
    label: net.label,
    chainId: net.chainId,
    chainIdHex: net.chainIdHex,
    chainName: net.label,
    rpcUrl: net.rpcUrl,
    explorer: net.explorer,
    altExplorer: net.altExplorer,
    faucet: net.faucet,
    arcadeAddress: net.arcadeAddress,
    dogeosClientId: net.dogeosClientId,
    isTestnet: !!net.isTestnet,
    tiers: publicTiers(net),
    houseFeeBps: net.houseFeeBps,
    termsVersion: TERMS_VERSION,
    formula: formulaOf(net),
  };
}

/** Reward formula shown to players (must match the deployed contract; the page re-reads cfg() on-chain and prefers it). */
function formulaOf(net = loadNetwork()) {
  return { baseDoge: net.baseRewardDoge, perOrbDoge: net.perOrbDoge, maxTimeBonusDoge: net.maxTimeBonusDoge, hitPenaltyDoge: net.hitPenaltyDoge,
    capDoge: net.rewardCapDoge, parTime: net.parTime, zeroTime: net.zeroTime, minTime: net.minTime, runTtl: net.runTtl, maxOrbs: net.maxOrbs, maxHits: net.maxHits };
}

/** Tiers the page may offer (index <= maxTier), with max payouts derived from the reward cap. */
function publicTiers(net = loadNetwork()) {
  if (!Array.isArray(net.tiers)) return [];
  const cap = Number(net.rewardCapDoge || 0), base = Number(net.baseRewardDoge || 0), bps = Number(net.houseFeeBps || 0), max = isFilled(net.maxTier) ? Number(net.maxTier) : net.tiers.length - 1;
  return net.tiers.map((t, i) => {
    const maxGross = +(cap * t.mult).toFixed(8), minGross = +(base * t.mult).toFixed(8);
    return { index: i, name: t.name, feeDoge: String(t.feeDoge), mult: t.mult, maxGrossDoge: maxGross, maxNetDoge: +(maxGross * (1 - bps / 10000)).toFixed(8),
      minGrossDoge: minGross, minNetDoge: +(minGross * (1 - bps / 10000)).toFixed(8),
      difficulty: { enemySpeed: t.enemySpeed || 1, aggro: t.aggro || 1, drawWindow: t.drawWindow || 1, fakeOut: t.fakeOut == null ? 0.65 : t.fakeOut }, offered: i <= max };
  });
}

function rewardsOpts(net = loadNetwork()) {
  const o = {};
  if (isFilled(net.perPayoutMaxKoinu)) o.perPayoutMaxKoinu = net.perPayoutMaxKoinu;
  if (isFilled(net.perAddressDailyKoinu)) o.perAddressDailyKoinu = net.perAddressDailyKoinu;
  if (isFilled(net.globalDailyKoinu)) o.globalDailyKoinu = net.globalDailyKoinu;
  if (isFilled(net.arcadeRunsPerAddressDaily)) o.arcadeRunsPerAddressDaily = net.arcadeRunsPerAddressDaily;
  if (isFilled(net.arcadeRunsGlobalDaily)) o.arcadeRunsGlobalDaily = net.arcadeRunsGlobalDaily;
  if (isFilled(net.arcadeEntriesPerAddressDaily)) o.arcadeEntriesPerAddressDaily = net.arcadeEntriesPerAddressDaily;
  if (Array.isArray(net.tiers)) o.tiers = publicTiers(net);
  return o;
}

function stateFileName(backend, net = loadNetwork()) {
  // Keep the existing testnet state path so a default rebuild does not reset caps/used tokens.
  if (net.id === 'testnet') return 'state-' + backend + '.json';
  return 'state-' + backend + '-' + net.id + '.json';
}

module.exports = {
  PROFILES, TESTNET_WALLET_FILE, REQUIRED_MAINNET, KOINU,
  loadNetwork, applyEnv, walletPath, assertNetworkReady, missingMainnetFields,
  forPage, formulaOf, rewardsOpts, stateFileName, isFilled, dogeToKoinu, publicTiers, TERMS_VERSION,
};
