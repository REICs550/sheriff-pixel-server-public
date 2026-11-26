// Pure UI state for the pay-to-play tier picker (no DOM). Used by game/dapp-client.js and unit tests.
// Covers: all tiers unavailable, some tiers hidden, reward server offline, low wallet balance, and pay-time errors
// (pool dipped after the picker was shown, or the server went away). Never takes an entry in those cases.
'use strict';
const FREE_GAME = 'https://reics550.github.io/sheriff-pixel/';
const FAUCET_DEFAULT = 'https://faucet.testnet.dogeos.com';

const TIER_WHY = {
  pool_low: t => t.name + ' unlocks when the pool has more DOGE',
  daily_budget: () => 'daily prize budget reached, back tomorrow',
  global_budget_exhausted: () => 'daily prize budget reached, back tomorrow',
  tier_over_payout_cap: t => t.name + ' is over the per-payout cap right now',
  tier_disabled: t => t.name + ' is temporarily disabled',
  tier_not_offered: t => t.name + " isn't offered right now",
  not_on_chain: t => t.name + " isn't available on this contract",
  tier_fee_mismatch: t => t.name + " isn't available (config mismatch)",
  paused: () => 'the arcade is paused',
};

function whyTier(t) { const fn = TIER_WHY[t && t.reason]; return fn ? fn(t) : ((t && t.reason) || 'not available'); }

function namesList(names) {
  if (names.length <= 1) return names[0] || '';
  if (names.length === 2) return names[0] + ' and ' + names[1];
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}

/** Short notes for hidden (still-visible-but-disabled) tiers, grouped by reason. */
function hiddenNotes(hidden) {
  if (!hidden || !hidden.length) return [];
  const groups = {};
  for (const t of hidden) (groups[t.reason || 'other'] ||= []).push(t);
  return Object.entries(groups).map(([reason, ts]) => {
    if (reason === 'pool_low') {
      const who = namesList(ts.map(t => t.name));
      return who + (ts.length === 1 ? ' unlocks' : ' unlock') + ' when the pool has more DOGE';
    }
    if (reason === 'daily_budget' || reason === 'global_budget_exhausted') {
      return (ts.length === 1 ? ts[0].name + ': ' : '') + 'daily prize budget reached, back tomorrow';
    }
    return ts.map(whyTier).join('. ');
  });
}

function pausedMessage(elig) {
  const tiers = (elig && elig.tiers) || [];
  const allBudget = tiers.length && tiers.every(t => !t.allowed && (t.reason === 'daily_budget' || t.reason === 'global_budget_exhausted'))
    || (elig && elig.reason === 'global_budget_exhausted' && !tiers.some(t => t.allowed));
  if (elig && (elig.reason === 'paused' || (elig.pool && elig.pool.paused))) {
    return { title: 'Paid games are paused', body: 'The arcade is paused by the owner. Play the free game meanwhile!' };
  }
  if (allBudget) {
    return { title: 'Paid games are paused until tomorrow', body: "Today's prize budget is used up, so paid games are paused until tomorrow. Play the free game meanwhile!" };
  }
  return { title: 'Paid games are paused', body: 'The prize pool is refilling, so paid games are paused for now. Failed runs and top-ups refill it. Play the free game meanwhile!' };
}

/**
 * @param {{ elig: object|null, selected?: object, balanceDoge?: number|null, faucet?: string, freeHref?: string }} opts
 * @returns {{ kind: 'loading'|'offline'|'paused'|'ready'|'low-balance'|'blocked', title?: string, body?: string, notes: string[], pay: boolean, refresh: boolean, freeHref: string, selected?: object, allowed?: object[], hidden?: object[], tiers?: object[], lowMsg?: string, faucet?: string }}
 */
function pickerState(opts) {
  const elig = opts && opts.elig, faucet = (opts && opts.faucet) || FAUCET_DEFAULT, freeHref = (opts && opts.freeHref) || FREE_GAME;
  const empty = { notes: [], pay: false, refresh: true, freeHref, faucet };
  if (!elig || elig.loading) {
    return { ...empty, kind: 'loading', title: 'Checking the prize pool…', body: 'Hang on — seeing which tiers are open.' };
  }
  if (elig.offline) {
    return { ...empty, kind: 'offline', title: 'Reward server offline', body: 'The reward server is offline, try again shortly. No entry will be taken until it is back.' };
  }
  const tiers = (elig.tiers || []).filter(t => t.offered !== false);
  const allowed = tiers.filter(t => t.allowed);
  const hidden = tiers.filter(t => !t.allowed);
  const notes = hiddenNotes(hidden);
  const blockedReason = elig.eligible === false ? elig.reason : null;
  const playerBlocked = blockedReason && ['region_blocked', 'daily_entry_limit', 'address_daily_cap'].includes(blockedReason);
  if (!allowed.length && !playerBlocked) {
    const msg = pausedMessage(elig);
    return { ...empty, kind: 'paused', title: msg.title, body: msg.body, reason: elig.reason, notes: [], tiers, hidden };
  }
  const selectedIn = opts.selected;
  const selected = (selectedIn && allowed.find(t => t.index === selectedIn.index)) || allowed[0] || selectedIn || null;
  const need = selected ? Number(selected.feeDoge) : 0;
  const have = opts.balanceDoge;
  const low = selected && have != null && Number.isFinite(Number(have)) && Number(have) < need;
  let lowMsg = null;
  if (low) {
    const cheaper = allowed.filter(t => Number(t.feeDoge) <= Number(have));
    lowMsg = 'Your wallet has ' + trimAmt(have) + ' test DOGE — the ' + selected.name + ' tier needs ' + selected.feeDoge + ' plus a little for gas. '
      + (cheaper.length ? 'Pick ' + namesList(cheaper.map(t => t.name)) + ', or get test DOGE from the faucet.' : 'Get test DOGE from the faucet to play.');
  }
  const blockedMsg = playerBlocked ? (blockedReason === 'region_blocked' ? "Paid play isn't available in your region."
    : blockedReason === 'daily_entry_limit' ? 'Daily entry limit reached for this wallet — come back tomorrow.'
    : 'Daily run limit reached for this wallet.') : null;
  return {
    kind: blockedMsg ? 'blocked' : (low ? 'low-balance' : 'ready'),
    selected, tiers, allowed, hidden, notes,
    pay: !blockedMsg && !low && !!selected,
    refresh: false, freeHref, faucet,
    lowBalance: !!low, lowMsg, blocked: blockedMsg,
  };
}

function trimAmt(n) {
  const s = Number(n).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  return s === '-0' ? '0' : s;
}

/** Friendly, no-funds-lost copy for a failed Pay attempt. */
function payError(codeOrText, faucet) {
  const m = String((codeOrText && codeOrText.message) || codeOrText || '');
  const f = faucet || FAUCET_DEFAULT;
  if (/pool low/.test(m) || /(^|elig:)pool_low/.test(m)) {
    return { kind: 'pool-dropped', text: 'The prize pool dipped just as you tried to enter — no DOGE was spent. Try a lower tier, or wait for failed runs and top-ups to refill it.' };
  }
  if (m === 'unreachable' || /elig:unreachable/.test(m) || /reward server (is )?offline/i.test(m)) {
    return { kind: 'offline', text: 'The reward server is offline, try again shortly. No entry was taken.' };
  }
  if (/insufficient funds/i.test(m)) {
    return { kind: 'low-balance', text: 'Not enough test DOGE in this wallet for that tier plus gas — no DOGE was spent. Pick a lower tier or <a href="' + f + '" target="_blank" rel="noopener">get some from the faucet</a>.' };
  }
  return null;
}

const api = { FREE_GAME, FAUCET_DEFAULT, whyTier, hiddenNotes, pausedMessage, pickerState, payError, TIER_WHY };
if (typeof module !== 'undefined' && module.exports) module.exports = api;
if (typeof window !== 'undefined') window.SheriffTierUi = api;
