// Single network config for Sheriff Pixel. Default is testnet (current live behavior).
// Mainnet values are placeholders (TBD). The reward server and page build refuse to
// run in mainnet mode until every required field is set and a *separate* prize
// wallet key is provided — the testnet hot wallet must never be reused.
'use strict';
const fs = require('fs');
const path = require('path');

const KOINU = 1e8;
const TERMS_VERSION = '2026-12-22t'; // b = v5 contract (entry pass, settle, refund of unresolved runs, daily cap, timelock) // bump when terms.html changes materially: players must re-accept
const SECRETS = process.env.SECRETS_DIR || path.join(__dirname, '..', '.secrets');
const TESTNET_WALLET_FILE = path.resolve(path.join(SECRETS, 'dogeos-wallet.json'));
// v5 hot keys (testnet). Each role has its own key; mainnet must use different files (see assertNetworkReady).
const TESTNET_RESOLVER_FILE = path.resolve(path.join(SECRETS, 'dogeos-v5-resolver.json'));
const TESTNET_VOUCHER_FILE = path.resolve(path.join(SECRETS, 'dogeos-v5-voucher.json'));
const TESTNET_KEY_FILES = [TESTNET_WALLET_FILE, TESTNET_RESOLVER_FILE, TESTNET_VOUCHER_FILE,
  ...['dogeos-v5-owner.json', 'dogeos-v5-guardian.json', 'dogeos-v5-fees.json', 'dogeos-recipient.json'].map(f => path.resolve(path.join(SECRETS, f)))];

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
    arcadeAddress: '0x861051870A41d444831E3964a51B7e6b573E29E0', // v5 (2026-11-28: split roles, vouchers, daily cap, timelock)
    arcadeVersion: 5,
    previousArcadeAddress: '0xf24E5251ad3DcB4bB66C1d669d9c6E5191CFE49a', // v4, paused + drained into v5. v3 0x5F86…04A4 paused + drained
    // v5 role addresses (public). Keys live in .secrets/dogeos-v5-*.json (mode 600, never printed).
    ownerAddress: '0xd36D70C0FACE3657417154bFE80139D8c9885a6E', // box key for now; hand off to a hardware wallet / Safe before mainnet
    resolverAddress: '0x9A09a665582b690481a149D99335eD350126aB09',
    voucherSignerAddress: '0xAa1F183ED17b102D5947197AC19d90f06e1E03B1',
    pauseGuardianAddress: '0x92d2670f3adC230C4037b576B1E680a4A71C0866',
    dailyCapDoge: '20', timelockDelaySec: 3600, settleDelay: 86400, refundGrace: 259200,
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
    feeRecipient: '0x5496e08d5e1DccC38Bcb67356aE46299Ab008DD6', // v5: separate fee wallet (v4 used the hot wallet) (env FEE_RECIPIENT)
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
    arcadeAddress: null, // TBD: deploy a new SheriffArcadeV5; never reuse the testnet contract
    arcadeVersion: 5,
    ownerAddress: null, // TBD: hardware wallet or Safe — never a box key
    resolverAddress: null, voucherSignerAddress: null, pauseGuardianAddress: null, // TBD: new mainnet-only keys
    dailyCapDoge: null, timelockDelaySec: 86400, settleDelay: 86400, refundGrace: 259200,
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
  'ownerAddress', 'resolverAddress', 'voucherSignerAddress', 'pauseGuardianAddress', 'dailyCapDoge',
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
  if (process.env.ARCADE_VERSION) out.arcadeVersion = Number(process.env.ARCADE_VERSION);
  if (![4, 5].includes(Number(out.arcadeVersion || 4))) throw new Error('invalid ARCADE_VERSION (4|5)');
  out.rewardPoolAddress = env('REWARD_POOL_ADDRESS', out.rewardPoolAddress);
  out.prizeWalletAddress = env('PRIZE_WALLET_ADDRESS', out.prizeWalletAddress);
  out.ownerAddress = env('ARCADE_OWNER_ADDRESS', out.ownerAddress); out.resolverAddress = env('RESOLVER_ADDRESS', out.resolverAddress);
  out.voucherSignerAddress = env('VOUCHER_SIGNER_ADDRESS', out.voucherSignerAddress); out.pauseGuardianAddress = env('PAUSE_GUARDIAN_ADDRESS', out.pauseGuardianAddress);
  out.dailyCapDoge = env('DAILY_CAP_DOGE', out.dailyCapDoge);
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

/** v5 resolver (posts results) and voucher-signer key files. Testnet has defaults; mainnet must set RESOLVER_KEY_FILE / VOUCHER_KEY_FILE. */
function resolverKeyPath(net = loadNetwork()) {
  if (net.id === 'testnet') return path.resolve(env('RESOLVER_KEY_FILE', TESTNET_RESOLVER_FILE));
  const p = env('RESOLVER_KEY_FILE', null); return p ? path.resolve(p) : null;
}
function voucherKeyPath(net = loadNetwork()) {
  if (net.id === 'testnet') return path.resolve(env('VOUCHER_KEY_FILE', TESTNET_VOUCHER_FILE));
  const p = env('VOUCHER_KEY_FILE', null); return p ? path.resolve(p) : null;
}

// ---- Cloud hosting (Railway / Render / Fly.io): keys and state location from env vars ----
// Role keys: RESOLVER_PRIVATE_KEY / VOUCHER_SIGNER_PRIVATE_KEY (hex, with or without 0x) win when set; otherwise the local
// .secrets/*.json key files are used exactly as before. Only these two least-privilege roles are ever needed by the server.
// Errors never include key material.
function normalizePrivateKey(v, label) {
  let k = String(v || '').trim();
  if (!k) return null;
  if (!/^0x/i.test(k)) k = '0x' + k;
  if (!/^0x[0-9a-fA-F]{64}$/.test(k)) throw new Error(label + ' is not a valid 32-byte hex private key');
  return k;
}
const ROLE_ENV = { resolver: 'RESOLVER_PRIVATE_KEY', voucher: 'VOUCHER_SIGNER_PRIVATE_KEY' };
/** -> { privateKey, source: 'env'|'file' } for 'resolver' | 'voucher'. */
function roleKey(role, net = loadNetwork()) {
  const envName = ROLE_ENV[role]; if (!envName) throw new Error('unknown role ' + role);
  const fromEnv = normalizePrivateKey(process.env[envName], envName);
  if (fromEnv) return { privateKey: fromEnv, source: 'env' };
  const f = role === 'resolver' ? resolverKeyPath(net) : voucherKeyPath(net);
  if (!f || !fs.existsSync(f)) throw new Error('missing ' + role + ' key: set ' + envName + ' (cloud) or provide the local ' + role + ' key file');
  let j; try { j = JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { throw new Error('cannot read ' + role + ' key file'); }
  const k = normalizePrivateKey(j.privateKey, role + ' key file');
  if (!k) throw new Error(role + ' key file has no privateKey');
  return { privateKey: k, source: 'file' };
}
/** Where runtime state lives. DATA_DIR (e.g. /data on a cloud volume) or ./data. Created if missing. */
const renderDataFallbacks = new Map();
function dataDir() {
  const d = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(__dirname, '..', 'data');
  const allowFallback = process.env.RENDER === 'true' && (process.env.NETWORK || 'testnet') === 'testnet';
  if (!allowFallback) { fs.mkdirSync(d, { recursive: true }); return d; }
  if (renderDataFallbacks.has(d)) return renderDataFallbacks.get(d);
  try {
    fs.mkdirSync(d, { recursive: true });
    fs.accessSync(d, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
    return d;
  } catch (e) {
    if (!['EACCES', 'EPERM', 'EROFS', 'ENOENT', 'ENOTDIR'].includes(e.code)) throw e;
    const fallback = '/tmp/sheriff-data';
    if (d === fallback) throw e;
    fs.mkdirSync(fallback, { recursive: true, mode: 0o700 });
    const info = fs.lstatSync(fallback);
    if (!info.isDirectory() || info.isSymbolicLink() || (process.getuid && info.uid !== process.getuid())) throw new Error('unsafe fallback data directory: ' + fallback);
    fs.accessSync(fallback, fs.constants.R_OK | fs.constants.W_OK | fs.constants.X_OK);
    renderDataFallbacks.set(d, fallback);
    console.warn('Render testnet: ' + d + ' is not writable (' + e.code + '); using ephemeral ' + fallback);
    return fallback;
  }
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
  // v5 role keys: must be set, distinct from each other, and never a testnet key file or a testnet role address
  if (Number(net.arcadeVersion) === 5) {
    const testAddrs = [PROFILES.testnet.prizeWalletAddress, PROFILES.testnet.resolverAddress, PROFILES.testnet.voucherSignerAddress, PROFILES.testnet.pauseGuardianAddress,
      PROFILES.testnet.ownerAddress, PROFILES.testnet.feeRecipient].map(a => String(a).toLowerCase());
    for (const k of ['ownerAddress', 'resolverAddress', 'voucherSignerAddress', 'pauseGuardianAddress', 'feeRecipient'])
      if (testAddrs.includes(String(net[k]).toLowerCase())) throw new Error('refusing to start in mainnet mode: ' + k + ' reuses a testnet address');
    const files = { resolver: resolverKeyPath(net), voucher: voucherKeyPath(net) };
    for (const [role, f] of Object.entries(files)) {
      if (!f) throw new Error('refusing to start in mainnet mode: set ' + role.toUpperCase() + '_KEY_FILE (see MAINNET.md)');
      if (TESTNET_KEY_FILES.map(real).includes(real(f))) throw new Error('refusing to start in mainnet mode: ' + role + ' key reuses a testnet key file');
    }
    if (real(files.resolver) === real(files.voucher) || real(files.resolver) === real(wp)) throw new Error('refusing to start in mainnet mode: resolver, voucher and prize keys must be separate');
    if (requireWalletFile) for (const [role, f] of Object.entries(files)) {
      if (!fs.existsSync(f)) throw new Error('refusing to start in mainnet mode: ' + role + ' key file missing: ' + f);
      const a = String(JSON.parse(fs.readFileSync(f, 'utf8')).address || '').toLowerCase();
      const want = String(net[role === 'resolver' ? 'resolverAddress' : 'voucherSignerAddress']).toLowerCase();
      if (a && a !== want) throw new Error('refusing to start in mainnet mode: ' + role + ' key file address does not match the configured ' + role + ' address');
    }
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
    arcadeVersion: Number(net.arcadeVersion || 4),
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
    capDoge: net.rewardCapDoge, parTime: net.parTime, zeroTime: net.zeroTime, minTime: net.minTime, runTtl: net.runTtl, maxOrbs: net.maxOrbs, maxHits: net.maxHits,
    ...(Number(net.arcadeVersion) === 5 ? { settleDelay: net.settleDelay, refundGrace: net.refundGrace, dailyCapDoge: net.dailyCapDoge } : {}) };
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
  PROFILES, TESTNET_WALLET_FILE, TESTNET_RESOLVER_FILE, TESTNET_VOUCHER_FILE, REQUIRED_MAINNET, KOINU,
  loadNetwork, applyEnv, walletPath, resolverKeyPath, voucherKeyPath, roleKey, dataDir, assertNetworkReady, missingMainnetFields,
  forPage, formulaOf, rewardsOpts, stateFileName, isFilled, dogeToKoinu, publicTiers, TERMS_VERSION,
};
