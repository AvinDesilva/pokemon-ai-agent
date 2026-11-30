import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze, type Analysis } from '../analyze';
import { winCurve, winChance, luck, keyTurns, turnSwings, halfTurns, keyTurnList } from '../summary';
import { SAMPLE_LOG, SAMPLE_DECKLIST } from '../../sample/sampleLog';

// These tests review real games: up to ~9 s each on a fast machine and ~21 s on the Amplify
// build box (measured 2026-11-30), past Vitest's 5 s default. A test that needs longer still
// says so itself.
vi.setConfig({ testTimeout: 30_000 });

const run = (log: string, deck = ''): Analysis => {
  const a = analyze(log, deck);
  if ('error' in a) throw new Error(a.error);
  return a;
};
const real1 = () => readFileSync(new URL('../../sample/realLog1.txt', import.meta.url), 'utf8');

it('charts one point after setup, one per half-turn, and ends at the result', () => {
  const a = run(SAMPLE_LOG);
  const c = winCurve(a);
  const turns = a.parsed.events.filter(e => e.kind === 'turn').length;
  expect(c).toHaveLength(turns + 1);
  expect(c[0]).toMatchObject({ seq: 0, userPrizes: 6, oppPrizes: 6 });
  expect(c[0].p).toBeGreaterThan(0.4); expect(c[0].p).toBeLessThan(0.6);
  expect(c[c.length - 1].p).toBe(0); // RivalM won
  for (const p of c) { expect(p.p).toBeGreaterThanOrEqual(0); expect(p.p).toBeLessThanOrEqual(1); }
});

it('rises with the Prize lead', () => {
  const a = run(SAMPLE_LOG);
  const s = structuredClone(a.snaps[a.snaps.length - 1]);
  s.winner = undefined;
  s.sides[a.user].prizesLeft = 2; s.sides[a.opponent].prizesLeft = 5;
  const ahead = winChance(s, a.user, a.opponent);
  s.sides[a.user].prizesLeft = 5; s.sides[a.opponent].prizesLeft = 2;
  expect(ahead).toBeGreaterThan(0.75);
  expect(winChance(s, a.user, a.opponent)).toBeLessThan(0.25);
});

it('scores your own coin flips, and mulligans and Supporters against the deck list', () => {
  // realLog1: the user flipped 6 coins for 3 heads, and mulliganed twice; no deck list.
  const l1 = luck(run(real1()));
  expect(l1.parts.find(p => p.key === 'coins')).toMatchObject({ z: 0 });
  expect(l1.parts.find(p => p.key === 'mulligans')?.z).toBeUndefined();
  expect(l1.score).toBe(50);
  expect(l1.caveats.join(' ')).toMatch(/deck list/);

  // The sample list without Radiant Greninja, which the card data doesn't have, so every card can be counted.
  const known = SAMPLE_DECKLIST.replace(/^1 Radiant Greninja.*\n/m, '');
  const l2 = luck(run(SAMPLE_LOG, known), known);
  const sup = l2.parts.find(p => p.key === 'supporters')!;
  expect(sup.detail).toMatch(/opening hand 7, turn draws 4, Prize cards 1/);
  expect(l2.parts.find(p => p.key === 'mulligans')!.z).toBeGreaterThan(0); // no mulligan is a little lucky
  expect(l2.score).toBeGreaterThanOrEqual(0); expect(l2.score).toBeLessThanOrEqual(100);
});

it("gives no mulligan odds when the card data lacks a Pokémon in the list, and never a NaN score", () => {
  // Radiant Greninja isn't in the card data, so whether the list's Basics are counted right can't be known.
  const mull = SAMPLE_LOG.replace('AshK drew 7 cards for the opening hand.', 'AshK took a mulligan.\nAshK drew 7 cards for the opening hand.');
  const l = luck(run(mull, SAMPLE_DECKLIST), SAMPLE_DECKLIST);
  const m = l.parts.find(p => p.key === 'mulligans')!;
  expect(m.z).toBeUndefined();
  expect(m.detail).toMatch(/doesn't have Radiant Greninja/);
  expect(Number.isFinite(l.score ?? 0)).toBe(true);
  // A list whose Pokémon are all unknown: before, the odds of no Basic were 100% and the score was NaN.
  const unknown = 'Pokémon: 20\n20 Made Up Mon ZZZ 1\nTrainer: 30\n30 Arven SVI 166\nEnergy: 10\n10 Basic Psychic Energy SVE 5';
  const u = luck(run(mull, unknown), unknown);
  expect(u.parts.find(p => p.key === 'mulligans')!.z).toBeUndefined();
  expect(Number.isFinite(u.score ?? 0)).toBe(true);
});

it("doesn't count coin-flip lines in a wording it hasn't seen", () => {
  const log = SAMPLE_LOG.replace('AshK played Arven.', 'AshK played Arven.\n- AshK flipped a coin and it was heads.');
  const l = luck(run(log));
  expect(l.parts.find(p => p.key === 'coins')).toBeUndefined();
  expect(l.caveats.join(' ')).toMatch(/1 coin-flip line had a wording not seen before/);
});

it('picks the best turns by their gain and the turns to improve by their gap', () => {
  const a = run(real1());
  const c = winCurve(a);
  const sw = turnSwings(a, c);
  expect(sw).toHaveLength(a.reviews.length);
  const k = keyTurns(a, c);
  expect(k.improve.length).toBeGreaterThan(0);
  for (let i = 1; i < k.improve.length; i++) expect(k.improve[i - 1].review.gap).toBeGreaterThanOrEqual(k.improve[i].review.gap);
  expect(k.improve.every(t => t.review.label === 'Inaccuracy' || t.review.label === 'Mistake')).toBe(true);
  expect(k.best.every(t => t.review.label === 'Best' || t.review.label === 'Good')).toBe(true);
  expect(k.turningPoint).toBeDefined();
});

it('names each half-turn by its main play and stops it before Pokemon Checkup', () => {
  const a = run(SAMPLE_LOG);
  const t = halfTurns(a);
  expect(t).toHaveLength(a.parsed.events.filter(e => e.kind === 'turn').length);
  const t4 = t.find(x => x.mine && x.turn === 4)!;
  expect(t4).toMatchObject({ move: 'Miracle Force', title: 'You used Miracle Force on Charmander' });
  expect(t.find(x => !x.mine && x.turn === 4)!.title).toBe('They used Burning Darkness on Drifloon');
  for (const x of t) expect(x.end).toBeGreaterThanOrEqual(x.start);
  // Each user turn page covers the same events as the engine's review of it.
  for (const r of a.reviews) expect(t.find(x => x.seq === r.seq)).toMatchObject({ start: r.startEvent, end: r.endEvent });
});

it('lists key turns in game order with a phrase each, and the engine keeps its top lines', () => {
  const a = run(real1());
  const items = keyTurnList(a, winCurve(a));
  expect(items.length).toBeGreaterThan(0);
  for (let i = 1; i < items.length; i++) expect(items[i].review.seq).toBeGreaterThan(items[i - 1].review.seq);
  for (const it of items) expect(it.tone === 'good' ? ['Best', 'Good'] : ['Inaccuracy', 'Mistake']).toContain(it.review.label);
  const better = a.reviews.find(r => r.engineBetter)!;
  expect(better.alternatives.length).toBeGreaterThan(0);
  expect(better.alternatives.length).toBeLessThanOrEqual(3);
  expect(better.alternatives[0].plan.map(p => p.text)).toEqual(better.plan.map(p => p.text));
  expect(better.alternatives[0].accuracy).toBe(100);
  for (let i = 1; i < better.alternatives.length; i++) expect(better.alternatives[i].score).toBeLessThanOrEqual(better.alternatives[i - 1].score);
});

it("doesn't list the user's own line again as one of the engine's", () => {
  // realLog2 turn 1: the engine scored a line leaving the same board as the user's, for the same score.
  const a = run(readFileSync(new URL('../../sample/realLog2.txt', import.meta.url), 'utf8'));
  const t1 = a.reviews.find(r => r.turn === 1)!;
  expect(t1.alternatives.length).toBeGreaterThan(0);
  // The user benched Pecharunt ex and put the Darkness Energy on Munkidori. (Another board can tie it on score: Darkness on
  // Pecharunt ex readies an attacker as Darkness on Munkidori switches Adrena-Brain on.)
  const own = /^Bench Pecharunt ex > Attach Basic Darkness Energy to Munkidori$/;
  expect(t1.alternatives.some(x => own.test(x.plan.map(p => p.text).join(' > ')))).toBe(false);
});
