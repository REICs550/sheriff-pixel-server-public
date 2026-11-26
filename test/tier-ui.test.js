// Picker / pay-error copy for prize-pool, daily-budget, offline, and low-balance states.
const test = require('node:test'); const assert = require('assert');
const ui = require('../game/tier-ui');

const T = (over = {}) => ([
  { index: 0, name: 'Deputy', feeDoge: '1', mult: 1, maxGrossDoge: 2, maxNetDoge: 1.98, offered: true, allowed: true, reason: null, ...over[0] },
  { index: 1, name: 'Sheriff', feeDoge: '2', mult: 2, maxGrossDoge: 4, maxNetDoge: 3.96, offered: true, allowed: true, reason: null, ...over[1] },
  { index: 2, name: 'Marshal', feeDoge: '5', mult: 5, maxGrossDoge: 10, maxNetDoge: 9.9, offered: true, allowed: true, reason: null, ...over[2] },
]);
const hide = (reason) => ({ allowed: false, reason });
const elig = (tiers, extra = {}) => ({ ok: true, eligible: tiers.some(t => t.allowed), reason: tiers.some(t => t.allowed) ? null : 'no_tier_available', tiers, pool: { availableDoge: 27, houseFeeBps: 100, paused: false }, ...extra });

test('normal: all tiers open, current pool can cover Marshal, Pay is offered', () => {
  const st = ui.pickerState({ elig: elig(T()), selected: T()[2], balanceDoge: 8 });
  assert.equal(st.kind, 'ready'); assert.equal(st.pay, true); assert.equal(st.selected.name, 'Marshal');
  assert.deepEqual(st.notes, []); assert.equal(st.refresh, false);
});

test('all tiers hidden because the pool is low: friendly paused card, free-game link, Refresh', () => {
  // simulated pool of 0.5 test DOGE (below Deputy's 2 reserve)
  const st = ui.pickerState({ elig: elig(T({ 0: hide('pool_low'), 1: hide('pool_low'), 2: hide('pool_low') }), { pool: { availableDoge: 0.5, paused: false }, reason: 'no_tier_available', eligible: false }) });
  assert.equal(st.kind, 'paused');
  assert.equal(st.body, 'The prize pool is refilling, so paid games are paused for now. Failed runs and top-ups refill it. Play the free game meanwhile!');
  assert.equal(st.pay, false);
  assert.equal(st.refresh, true);
  assert.equal(st.freeHref, 'https://reics550.github.io/sheriff-pixel/');
});

test('all tiers hidden because the daily prize budget is used up', () => {
  const st = ui.pickerState({ elig: elig(T({ 0: hide('daily_budget'), 1: hide('daily_budget'), 2: hide('daily_budget') }), { payoutBudgetLeftDoge: 0, reason: 'no_tier_available', eligible: false }) });
  assert.equal(st.kind, 'paused');
  assert.match(st.body, /prize budget is used up/);
  assert.match(st.body, /until tomorrow/);
  assert.equal(st.pay, false); assert.equal(st.refresh, true);
  assert.equal(st.freeHref, ui.FREE_GAME);
});

test('arcade paused by the owner', () => {
  const st = ui.pickerState({ elig: elig(T({ 0: hide('paused'), 1: hide('paused'), 2: hide('paused') }), { pool: { availableDoge: 27, paused: true }, reason: 'paused', eligible: false }) });
  assert.equal(st.kind, 'paused');
  assert.match(st.body, /paused by the owner/);
});

test('only Marshal hidden (mocked pool of 6): note says it unlocks when the pool has more DOGE; Deputy and Sheriff stay payable', () => {
  const st = ui.pickerState({ elig: elig(T({ 2: hide('pool_low') }), { pool: { availableDoge: 6, paused: false } }), selected: { index: 2, name: 'Marshal', feeDoge: '5' }, balanceDoge: 10 });
  assert.equal(st.kind, 'ready'); assert.equal(st.pay, true);
  assert.ok(st.allowed.map(t => t.name).includes('Sheriff'));
  assert.ok(st.allowed.map(t => t.name).includes('Deputy'));
  assert.notEqual(st.selected.name, 'Marshal'); // auto-falls back from the hidden Marshal
  assert.deepEqual(st.notes, ['Marshal unlocks when the pool has more DOGE']);
  assert.equal(ui.whyTier(st.hidden[0]), 'Marshal unlocks when the pool has more DOGE');
});

test('Sheriff and Marshal hidden by pool: joint note, Deputy still payable', () => {
  const st = ui.pickerState({ elig: elig(T({ 1: hide('pool_low'), 2: hide('pool_low') }), { pool: { availableDoge: 2.5 } }), balanceDoge: 5 });
  assert.equal(st.kind, 'ready'); assert.equal(st.selected.name, 'Deputy');
  assert.deepEqual(st.notes, ['Sheriff and Marshal unlock when the pool has more DOGE']);
});

test('only Marshal hidden by daily budget: short note, lower tiers stay payable', () => {
  const st = ui.pickerState({ elig: elig(T({ 2: hide('daily_budget') }), { payoutBudgetLeftDoge: 5 }), selected: T()[0], balanceDoge: 10 });
  assert.equal(st.kind, 'ready'); assert.equal(st.pay, true); assert.equal(st.selected.name, 'Deputy');
  assert.deepEqual(st.notes, ['Marshal: daily prize budget reached, back tomorrow']);
});

test('reward server / tunnel unreachable: offline card, no Pay, Refresh, free-game link', () => {
  const st = ui.pickerState({ elig: { ok: false, offline: true, at: Date.now() }, balanceDoge: 10 });
  assert.equal(st.kind, 'offline');
  assert.match(st.body, /reward server is offline, try again shortly/i);
  assert.match(st.body, /No entry will be taken/);
  assert.equal(st.pay, false); assert.equal(st.refresh, true);
  assert.equal(st.freeHref, 'https://reics550.github.io/sheriff-pixel/');
});

test('loading (no eligibility yet) does not show a payable picker', () => {
  for (const e of [null, { loading: true, at: 0 }]) {
    const st = ui.pickerState({ elig: e, balanceDoge: 10 });
    assert.equal(st.kind, 'loading'); assert.equal(st.pay, false);
  }
});

test('wallet short of the selected tier: clear message, Pay hidden, cheaper tier suggested', () => {
  const st = ui.pickerState({ elig: elig(T()), selected: T()[1], balanceDoge: 1.2 });
  assert.equal(st.kind, 'low-balance'); assert.equal(st.pay, false); assert.equal(st.selected.name, 'Sheriff');
  assert.match(st.lowMsg, /has 1\.2 test DOGE/);
  assert.match(st.lowMsg, /Sheriff tier needs 2/);
  assert.match(st.lowMsg, /Pick Deputy/);
});

test('wallet short of every tier: faucet, no cheaper-tier suggestion', () => {
  const st = ui.pickerState({ elig: elig(T()), selected: T()[0], balanceDoge: 0.2 });
  assert.equal(st.kind, 'low-balance'); assert.equal(st.pay, false);
  assert.match(st.lowMsg, /Get test DOGE from the faucet to play/);
  assert.doesNotMatch(st.lowMsg, /Pick /);
});

test('pay-time errors never imply funds were taken', () => {
  const drop = ui.payError('execution reverted: pool low');
  assert.equal(drop.kind, 'pool-dropped');
  assert.match(drop.text, /no DOGE was spent/i);
  assert.match(drop.text, /prize pool dipped/i);
  assert.equal(ui.payError('elig:pool_low').kind, 'pool-dropped');
  const off = ui.payError('elig:unreachable');
  assert.equal(off.kind, 'offline');
  assert.match(off.text, /reward server is offline, try again shortly/i);
  assert.match(off.text, /No entry was taken/);
  const low = ui.payError('insufficient funds for gas * price + value');
  assert.equal(low.kind, 'low-balance');
  assert.match(low.text, /no DOGE was spent/i);
  assert.match(low.text, /faucet/);
});

test('region / daily-entry blocks stay blocked (not the empty-pool card)', () => {
  const r = ui.pickerState({ elig: elig(T(), { eligible: false, reason: 'region_blocked' }), balanceDoge: 10 });
  assert.equal(r.kind, 'blocked'); assert.equal(r.pay, false); assert.match(r.blocked, /region/);
  const d = ui.pickerState({ elig: elig(T(), { eligible: false, reason: 'daily_entry_limit' }), balanceDoge: 10 });
  assert.equal(d.kind, 'blocked'); assert.match(d.blocked, /Daily entry limit/);
});
