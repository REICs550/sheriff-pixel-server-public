// Single network config for Sheriff Pixel. Default is testnet (current live behavior).
// Mainnet values are placeholders (TBD). The reward server and page build refuse to
// run in mainnet mode until every required field is set and a *separate* prize
// wallet key is provided — the testnet hot wallet must never be reused.
'use strict';
const fs = require('fs');
const path = require('path');

const KOINU = 1e8;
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
    arcadeAddress: '0x5F8660474854ac0113ca7eFa9f279f0F6c6904A4',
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
    perPayoutMaxDoge: '2',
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
  };
}

function rewardsOpts(net = loadNetwork()) {
  const o = {};
  if (isFilled(net.perPayoutMaxKoinu)) o.perPayoutMaxKoinu = net.perPayoutMaxKoinu;
  if (isFilled(net.perAddressDailyKoinu)) o.perAddressDailyKoinu = net.perAddressDailyKoinu;
  if (isFilled(net.globalDailyKoinu)) o.globalDailyKoinu = net.globalDailyKoinu;
  if (isFilled(net.arcadeRunsPerAddressDaily)) o.arcadeRunsPerAddressDaily = net.arcadeRunsPerAddressDaily;
  if (isFilled(net.arcadeRunsGlobalDaily)) o.arcadeRunsGlobalDaily = net.arcadeRunsGlobalDaily;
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
  forPage, rewardsOpts, stateFileName, isFilled, dogeToKoinu,
};
