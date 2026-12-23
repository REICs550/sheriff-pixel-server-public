// Tournament v6 scoring (tuned 2026-12-22): 45 colors, second-by-second time bonus, clean-run bonus, -500/hit, Marshal 2x.
const test = require('node:test'); const assert = require('node:assert/strict');
const { computeScore, timeBonus, SCORE } = require('../src/tournament');
const S = (orbs, bossDefeated, timeSec, hits, difficulty) => computeScore({ orbs, bossDefeated, timeSec, hits, difficulty });

test('all 45 colors are counted (no cap at 30)', () => {
  assert.equal(SCORE.maxOrbs, 45);
  assert.equal(S(45, true, 100, 0, 0).breakdown.orbPoints, 4500);
  assert.ok(S(45, true, 100, 0, 0).base > S(30, true, 100, 0, 0).base);
  assert.equal(S(45, true, 100, 0, 0).base - S(30, true, 100, 0, 0).base, 1500);
});

test('continuous time bonus: 84 s scores strictly higher than 119 s (no flat 2:00 cap)', () => {
  assert.equal(timeBonus(84), (300 - 84) * 15);
  assert.equal(timeBonus(119), (300 - 119) * 15);
  assert.equal(timeBonus(120), 2700); assert.equal(timeBonus(60), 3600); assert.equal(timeBonus(300), 0); assert.equal(timeBonus(420), 0);
  for (let t = 60; t < 300; t++) assert.ok(timeBonus(t) > timeBonus(t + 1), 'second ' + t);
  assert.ok(S(45, true, 84, 0, 2).score > S(45, true, 119, 0, 2).score);
  assert.equal(S(45, true, 84, 0, 0).breakdown.timeBonus - S(45, true, 119, 0, 0).breakdown.timeBonus, 35 * 15);
  assert.equal(S(45, false, 84, 0, 0).breakdown.timeBonus, 0); // no boss, no time bonus
});

test('clean-run bonus +1,000 base only on a 0-hit boss win', () => {
  assert.equal(S(40, true, 100, 0, 0).breakdown.cleanBonus, 1000);
  assert.equal(S(40, true, 100, 1, 0).breakdown.cleanBonus, 0);
  assert.equal(S(40, false, 200, 0, 0).breakdown.cleanBonus, 0); // died / did not beat the boss
  assert.equal(S(40, true, 100, 0, 2).score - S(40, true, 100, 0, 2).base * 2, 0);
});

test('hit penalty is -500 x hits', () => {
  assert.equal(SCORE.hitPenalty, 500);
  for (const h of [0, 1, 2, 3]) assert.equal(S(20, true, 150, h, 0).breakdown.hitPenalty, 500 * h);
  // one hit on a boss win: lose 500 penalty + lose 1,000 clean bonus = 1,500 base
  assert.equal(S(30, true, 150, 0, 0).base - S(30, true, 150, 1, 0).base, 1500);
});

test('difficulty multipliers: Deputy 1x, Sheriff 1.5x, Marshal 2x', () => {
  const d = S(45, true, 84, 0, 0), sh = S(45, true, 84, 0, 1), m = S(45, true, 84, 0, 2);
  assert.equal(d.base, 4500 + 5000 + 3240 + 1000);
  assert.equal(d.score, 13740); assert.equal(sh.score, 20610); assert.equal(m.score, 27480);
  // Marshal, 45 colors, 1:24, 1 hit
  assert.equal(S(45, true, 84, 1, 2).score, (4500 + 5000 + 3240 - 500) * 2);
  // Marshal, 45 colors, 1:59, 0 hits
  assert.equal(S(45, true, 119, 0, 2).score, (4500 + 5000 + 2715 + 1000) * 2);
  assert.equal(m.score - S(45, true, 84, 1, 2).score, 3000); // flawless vs 1-hit on Marshal
});

test('base points never go below 0', () => {
  const r = S(0, false, 400, 3, 2); assert.equal(r.base, 0); assert.equal(r.score, 0);
});
