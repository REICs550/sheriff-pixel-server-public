const test = require('node:test'); const assert = require('assert');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { ethers } = require('ethers');
const n = require('../src/network');

function withEnv(vars, fn) {
  const prev = {};
  for (const [k, v] of Object.entries(vars)) { prev[k] = process.env[k]; if (v === undefined) delete process.env[k]; else process.env[k] = String(v); }
  try { return fn(); } finally { for (const [k, v] of Object.entries(prev)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } }
}

test('default NETWORK is testnet with current live Chikyu values', () => {
  const net = withEnv({ NETWORK: undefined, DOGEOS_RPC_URL: undefined, ARCADE_ADDRESS: undefined, DOGEOS_CLIENT_ID: undefined, DOGEOS_EXPLORER: undefined }, () => n.loadNetwork());
  assert.equal(net.id, 'testnet');
  assert.equal(net.name, 'dogeos-chikyu-testnet');
  assert.equal(net.chainId, 6281971);
  assert.equal(net.chainIdHex, '0x5fdaf3');
  assert.equal(net.rpcUrl, 'https://rpc.testnet.dogeos.com/');
  assert.equal(net.explorer, 'https://blockscout.testnet.dogeos.com');
  assert.equal(net.altExplorer, 'https://dogeos-testnet.l2scan.co');
  assert.equal(net.faucet, 'https://faucet.testnet.dogeos.com');
  assert.equal(net.arcadeAddress, '0x861051870A41d444831E3964a51B7e6b573E29E0'); assert.equal(net.arcadeVersion, 5);
  assert.equal(net.previousArcadeAddress, '0xf24E5251ad3DcB4bB66C1d669d9c6E5191CFE49a');
  assert.equal(net.feeRecipient, '0x5496e08d5e1DccC38Bcb67356aE46299Ab008DD6'); assert.equal(net.resolverAddress, '0x9A09a665582b690481a149D99335eD350126aB09');
  assert.equal(net.rewardPoolAddress, '0x18518D55E095D2A57E32a9cAC799a57cd0367EB1');
  assert.equal(net.prizeWalletAddress, '0x443d46F05622590890b89866817B10Db6d233a2E');
  assert.equal(net.dogeosClientId, '7Nr07afT6bwKEdGR39mfz5YN7UH2d7TEPsam10cgG23V6yxmcFrQCHLd6lvTrSWNoO6xqenWL70NuRPjl6hLUTDJ');
  assert.equal(net.entryFeeDoge, '1');
  assert.equal(net.rewardCapDoge, '2');
  assert.equal(net.perPayoutMaxKoinu, 10e8); // v4: top tier (5 DOGE entry) can pay up to 9.9 net
  assert.equal(net.houseFeeBps, 100); assert.equal(net.maxTier, 2); assert.equal(net.geoMode, 'monitor');
  assert.equal(net.perAddressDailyKoinu, 1e8);
  assert.equal(net.globalDailyKoinu, 20e8);
  assert.equal(net.arcadeRunsPerAddressDaily, 10);
  assert.equal(net.arcadeRunsGlobalDaily, 60);
  assert.equal(net.isTestnet, true);
  assert.doesNotThrow(() => n.assertNetworkReady(net, { requireWalletFile: false }));
});

test('unknown NETWORK is rejected; loadNetwork("testnet") ignores a bad env if passed explicitly', () => {
  assert.throws(() => n.loadNetwork('goerli'), /unknown NETWORK/);
});

test('mainnet refuses without enforced region blocking or with the testnet wallet as fee recipient', () => {
  const base = { NETWORK: 'mainnet', DOGEOS_CHAIN_ID: '999999', DOGEOS_RPC_URL: 'https://rpc.example.invalid/', DOGEOS_EXPLORER: 'https://x.invalid', ARCADE_ADDRESS: '0x1111111111111111111111111111111111111111',
    PRIZE_WALLET_ADDRESS: '0x2222222222222222222222222222222222222222', DOGEOS_CLIENT_ID: 'c', ENTRY_FEE_DOGE: '1', REWARD_CAP_DOGE: '2', PER_PAYOUT_MAX_DOGE: '2', PER_ADDRESS_DAILY_DOGE: '1',
    GLOBAL_DAILY_DOGE: '20', ARCADE_RUNS_PER_ADDRESS_DAILY: '5', ARCADE_RUNS_GLOBAL_DAILY: '30', ARCADE_TIERS: '[{"name":"D","feeDoge":"1","mult":1}]', ARCADE_MAX_TIER: '0', ARCADE_ENTRIES_PER_ADDRESS_DAILY: '5' };
  withEnv({ ...base, GEO_MODE: 'monitor', FEE_RECIPIENT: '0x3333333333333333333333333333333333333333' }, () => assert.throws(() => n.assertNetworkReady(n.loadNetwork(), { requireWalletFile: false }), /geoMode=enforce/));
  withEnv({ ...base, GEO_MODE: undefined, FEE_RECIPIENT: n.PROFILES.testnet.prizeWalletAddress }, () => assert.throws(() => n.assertNetworkReady(n.loadNetwork(), { requireWalletFile: false }), /feeRecipient/));
  assert.throws(() => withEnv({ HOUSE_FEE_BPS: '900' }, () => n.loadNetwork('testnet')), /HOUSE_FEE_BPS/);
});

test('mainnet profile is placeholders and is not ready', () => {
  const net = n.loadNetwork('mainnet');
  assert.equal(net.id, 'mainnet');
  assert.equal(net.isTestnet, false);
  assert.equal(net.chainId, null);
  assert.equal(net.arcadeAddress, null);
  assert.ok(n.missingMainnetFields(net).includes('chainId'));
  assert.throws(() => n.assertNetworkReady(net, { requireWalletFile: false }), /unset\/TBD fields/);
});

test('mainnet ready check requires a prize wallet path that is not the testnet hot wallet', () => {
  const filled = {
    NETWORK: 'mainnet',
    DOGEOS_CHAIN_ID: '999999',
    DOGEOS_RPC_URL: 'https://rpc.example.invalid/',
    DOGEOS_EXPLORER: 'https://explorer.example.invalid',
    ARCADE_ADDRESS: '0x1111111111111111111111111111111111111111',
    PRIZE_WALLET_ADDRESS: '0x2222222222222222222222222222222222222222',
    DOGEOS_CLIENT_ID: 'mainnet-client-id',
    ENTRY_FEE_DOGE: '1',
    REWARD_CAP_DOGE: '2',
    PER_PAYOUT_MAX_DOGE: '2',
    PER_ADDRESS_DAILY_DOGE: '1',
    GLOBAL_DAILY_DOGE: '20',
    ARCADE_RUNS_PER_ADDRESS_DAILY: '5',
    ARCADE_RUNS_GLOBAL_DAILY: '30',
    ARCADE_TIERS: JSON.stringify([{ name: 'Deputy', feeDoge: '1', mult: 1 }]),
    ARCADE_MAX_TIER: '0',
    FEE_RECIPIENT: '0x3333333333333333333333333333333333333333',
    ARCADE_ENTRIES_PER_ADDRESS_DAILY: '5',
    ARCADE_OWNER_ADDRESS: '0x4444444444444444444444444444444444444444', PAUSE_GUARDIAN_ADDRESS: '0x5555555555555555555555555555555555555555',
    RESOLVER_ADDRESS: '0x6666666666666666666666666666666666666666', VOUCHER_SIGNER_ADDRESS: '0x7777777777777777777777777777777777777777', DAILY_CAP_DOGE: '20',
  };
  withEnv({ ...filled, DOGEOS_MAINNET_WALLET_FILE: undefined, PRIZE_WALLET_FILE: undefined }, () => {
    assert.throws(() => n.assertNetworkReady(n.loadNetwork(), { requireWalletFile: false }), /PRIZE_WALLET_FILE|DOGEOS_MAINNET_WALLET_FILE/);
  });
  withEnv({ ...filled, PRIZE_WALLET_FILE: n.TESTNET_WALLET_FILE }, () => {
    assert.throws(() => n.assertNetworkReady(n.loadNetwork(), { requireWalletFile: false }), /reuses the testnet hot wallet/);
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sheriff-mn-'));
  const wp = path.join(dir, 'dogeos-mainnet-wallet.json');
  const wallet = ethers.Wallet.createRandom();
  fs.writeFileSync(wp, JSON.stringify({ address: wallet.address, privateKey: wallet.privateKey, chainId: 999999 }));
  try {
    const rk = ethers.Wallet.createRandom(), vk = ethers.Wallet.createRandom(); const rf = path.join(dir, 'res.json'), vf = path.join(dir, 'vou.json');
    fs.writeFileSync(rf, JSON.stringify({ address: rk.address, privateKey: rk.privateKey })); fs.writeFileSync(vf, JSON.stringify({ address: vk.address, privateKey: vk.privateKey }));
    const keys = { RESOLVER_KEY_FILE: rf, VOUCHER_KEY_FILE: vf, RESOLVER_ADDRESS: rk.address, VOUCHER_SIGNER_ADDRESS: vk.address };
    // v5 role keys: required, separate, never a testnet key file or a testnet role address
    withEnv({ ...filled, PRIZE_WALLET_ADDRESS: wallet.address, PRIZE_WALLET_FILE: wp }, () => assert.throws(() => n.assertNetworkReady(n.loadNetwork()), /RESOLVER_KEY_FILE/));
    withEnv({ ...filled, ...keys, PRIZE_WALLET_ADDRESS: wallet.address, PRIZE_WALLET_FILE: wp, RESOLVER_KEY_FILE: n.TESTNET_RESOLVER_FILE }, () => assert.throws(() => n.assertNetworkReady(n.loadNetwork(), { requireWalletFile: false }), /reuses a testnet key file/));
    withEnv({ ...filled, ...keys, PRIZE_WALLET_ADDRESS: wallet.address, PRIZE_WALLET_FILE: wp, VOUCHER_KEY_FILE: rf }, () => assert.throws(() => n.assertNetworkReady(n.loadNetwork(), { requireWalletFile: false }), /must be separate/));
    withEnv({ ...filled, ...keys, PRIZE_WALLET_ADDRESS: wallet.address, PRIZE_WALLET_FILE: wp, PAUSE_GUARDIAN_ADDRESS: n.PROFILES.testnet.pauseGuardianAddress }, () => assert.throws(() => n.assertNetworkReady(n.loadNetwork(), { requireWalletFile: false }), /reuses a testnet address/));
    withEnv({ ...filled, ...keys, PRIZE_WALLET_ADDRESS: wallet.address, PRIZE_WALLET_FILE: wp, RESOLVER_ADDRESS: vk.address }, () => assert.throws(() => n.assertNetworkReady(n.loadNetwork()), /does not match/));
    withEnv({ ...filled, ...keys, PRIZE_WALLET_ADDRESS: wallet.address, PRIZE_WALLET_FILE: wp }, () => {
      const net = n.assertNetworkReady(n.loadNetwork());
      assert.equal(net.chainId, 999999);
      assert.equal(net.chainIdHex, '0x' + (999999).toString(16));
    });
    // address in file must not be the testnet hot wallet
    fs.writeFileSync(wp, JSON.stringify({ address: n.PROFILES.testnet.prizeWalletAddress, privateKey: '0x00', chainId: 999999 }));
    withEnv({ ...filled, ...keys, PRIZE_WALLET_FILE: wp }, () => {
      assert.throws(() => n.assertNetworkReady(n.loadNetwork()), /testnet hot wallet/);
    });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('testnet page export matches the values the live dApp already uses', () => {
  const { tiers, houseFeeBps, termsVersion, formula, ...p } = withEnv({ NETWORK: 'testnet', DOGEOS_RPC_URL: undefined, DOGEOS_CLIENT_ID: undefined, ARCADE_ADDRESS: undefined }, () => n.forPage());
  assert.deepEqual(tiers.map(t => [t.name, t.feeDoge, t.mult, t.maxGrossDoge, t.maxNetDoge, t.offered]),
    [['Deputy', '1', 1, 2, 1.98, true], ['Sheriff', '2', 2, 4, 3.96, true], ['Marshal', '5', 5, 10, 9.9, true]]);
  assert.deepEqual(tiers.map(t => [t.minGrossDoge, t.minNetDoge]), [[0.5, 0.495], [1, 0.99], [2.5, 2.475]]); // a low win can pay less than the entry
  assert.deepEqual(formula, { baseDoge: '0.5', perOrbDoge: '0.03', maxTimeBonusDoge: '0.6', hitPenaltyDoge: '0.2', capDoge: '2', parTime: 120, zeroTime: 300, minTime: 60, runTtl: 1800, maxOrbs: 30, maxHits: 2, settleDelay: 86400, refundGrace: 259200, dailyCapDoge: '20' });
  assert.equal(houseFeeBps, 100); assert.equal(termsVersion, n.TERMS_VERSION);
  assert.deepEqual(p, {
    id: 'testnet', name: 'dogeos-chikyu-testnet', label: 'DogeOS Chikyu Testnet',
    chainId: 6281971, chainIdHex: '0x5fdaf3', chainName: 'DogeOS Chikyu Testnet',
    rpcUrl: 'https://rpc.testnet.dogeos.com/', explorer: 'https://blockscout.testnet.dogeos.com',
    altExplorer: 'https://dogeos-testnet.l2scan.co', faucet: 'https://faucet.testnet.dogeos.com',
    arcadeAddress: '0x861051870A41d444831E3964a51B7e6b573E29E0', arcadeVersion: 5,
    dogeosClientId: '7Nr07afT6bwKEdGR39mfz5YN7UH2d7TEPsam10cgG23V6yxmcFrQCHLd6lvTrSWNoO6xqenWL70NuRPjl6hLUTDJ',
    isTestnet: true,
  });
});

test('testnet state file name is unchanged so existing caps persist', () => {
  assert.equal(n.stateFileName('dogeos', n.loadNetwork('testnet')), 'state-dogeos.json');
  assert.equal(n.stateFileName('dogeos', n.loadNetwork('mainnet')), 'state-dogeos-mainnet.json');
});

test('per-payout cap clamps a claim without changing default testnet rewards', async () => {
  const { createRewards } = require('../src/rewards');
  const doge = require('../src/doge');
  const addr = doge.addressOf(doge.newKeyPair());
  let t = 1_800_000_000_000;
  const r = createRewards({ secret: 's', mode: 'batch', now: () => t });
  const s = r.newSession(); t += 120000;
  const x = await r.claim({ token: s.token, colors: 45, timeMs: 110000, noDamage: true, address: addr });
  assert.equal(x.amountDoge, 0.4); // default cap (2 DOGE) is well above the 0.4 reward
  const r2 = createRewards({ secret: 's', mode: 'batch', now: () => t, perPayoutMaxKoinu: 0.2e8 });
  const s2 = r2.newSession(); t += 120000;
  const y = await r2.claim({ token: s2.token, colors: 45, timeMs: 110000, noDamage: true, address: addr });
  assert.equal(y.amountDoge, 0.2);
});
