// The order check's parts that don't need the engine's scoring (order.ts): step tags, the turn script, seeded sampling,
// deepening and the note's wording. The check on a whole turn is in order-check.test.ts.
import { it, expect } from 'vitest';
import type { LogEvent } from '../parser';
import { tagStep, turnScript, rng, drawFrom, sampleHands, poolWithout, settled, valueOfWaiting, verdictOf, orderText, ORDER, type OrderLevel } from '../order';

const ev = (kind: LogEvent['kind'], extra: Partial<LogEvent> = {}): LogEvent =>
  ({ idx: 0, line: 0, raw: '', sub: false, kind, turn: 1, seq: 1, player: 'A', ...extra });
const at = (...evs: LogEvent[]) => evs.map((e, i) => ({ ...e, idx: i }));

it('tags commitments, draws, searches and cards whose cost commits first', () => {
  expect(tagStep(ev('attach', { card: 'Basic Fire Energy' }))?.kind).toBe('commit');
  expect(tagStep(ev('playToSpot', { card: 'Dreepy', spot: 'bench' }))?.what).toBe('bench');
  expect(tagStep(ev('playTrainer', { card: 'Nest Ball' }))).toMatchObject({ kind: 'reveal', how: 'search' });
  // Research and Lillie's: a reveal whose cost (the whole hand) commits first.
  expect(tagStep(ev('playTrainer', { card: "Professor's Research" }))).toMatchObject({ kind: 'mixed', how: 'draw', cost: 'hand' });
  expect(tagStep(ev('playTrainer', { card: "Lillie's Determination" }))).toMatchObject({ kind: 'mixed', how: 'draw', cost: 'hand' });
  // Ultra Ball: a search with a two-card discard.
  expect(tagStep(ev('playTrainer', { card: 'Ultra Ball' }))).toMatchObject({ kind: 'mixed', how: 'search', cost: 'some' });
  expect(tagStep(ev('playTrainer', { card: "Boss's Orders" }))).toMatchObject({ kind: 'commit', what: 'trainer' });
  expect(tagStep(ev('draw', { card: 'Ralts' }))).toBeNull();
});

it('reads a turn script: what each draw drew and what its cost took, up to the attack', () => {
  const evs = at(
    ev('attach', { card: 'Basic Fighting Energy', target: 'Riolu' }),
    ev('playTrainer', { card: "Lillie's Determination" }),
    ev('shuffleN', { sub: true, count: 1, cards: ['Mega Lucario ex'] }),
    ev('drawHidden', { sub: true, count: 2, cards: ['Switch', 'Riolu'] }),
    ev('playToSpot', { card: 'Riolu', spot: 'bench' }),
    ev('attack', { card: 'Riolu', attack: 'Punch' }),
    ev('playToSpot', { card: 'Makuhita', spot: 'bench' }),
  );
  const s = turnScript(evs, 0, evs.length - 1, 'A');
  expect(s.map(x => x.kind)).toEqual(['commit', 'mixed', 'commit']);
  expect(s[1]).toMatchObject({ drew: 2, got: ['Switch', 'Riolu'], lost: ['Mega Lucario ex'] });
});

it('samples the same hands from the same seed, without replacement', () => {
  const pool = { 'Basic Fire Energy': 3, Switch: 1, 'Nest Ball': 2 };
  const a = drawFrom(pool, 6, rng(7)), b = drawFrom(pool, 6, rng(7));
  expect(a).toEqual(b);
  expect(a.sort()).toEqual(['Basic Fire Energy', 'Basic Fire Energy', 'Basic Fire Energy', 'Nest Ball', 'Nest Ball', 'Switch']);
  expect(drawFrom(pool, 10, rng(1))).toHaveLength(6);
  expect(poolWithout(pool, ['Switch', 'Switch'])).toEqual({ 'Basic Fire Energy': 3, Switch: 0, 'Nest Ball': 2 });
});

it('merges sampled hands that hold the same useful cards, keeping the weights', () => {
  const pool = { 'Basic Fire Energy': 10, 'Nest Ball': 10 };
  // Only Energy is useful: every 1-card hand is "an Energy" or "nothing useful".
  const hs = sampleHands(pool, 1, 16, rng(3), c => /Energy/.test(c));
  expect(hs.length).toBeLessThanOrEqual(2);
  expect(hs.reduce((n, h) => n + h.w, 0)).toBeCloseTo(1);
});

const lv = (depth: number, played: number, other: number): OrderLevel => ({ depth, played, other, hands: 16, otherWins: 0 });

it('stops deepening only when the verdict holds and the value of waiting moved by no more than the Best gap', () => {
  expect(valueOfWaiting(lv(1, 100, 180), 'commit')).toBe(80);
  expect(valueOfWaiting(lv(1, 100, 180), 'reveal')).toBe(-80);
  expect(verdictOf(80)).toBe('wait'); expect(verdictOf(-80)).toBe('commit'); expect(verdictOf(10)).toBe('same');
  expect(settled(lv(1, 100, 180), lv(2, 100, 190), 'commit')).toBe(true);
  expect(settled(lv(1, 100, 180), lv(2, 100, 200), 'commit')).toBe(false); // moved 20
  expect(settled(lv(1, 100, 110), lv(2, 100, 125), 'commit')).toBe(false); // same -> wait
});

it('words the note as the same cards in a better order, and says when the deck list was guessed', () => {
  const base = { reveal: "Professor's Research", commits: [{ what: 'attach', card: 'Basic Fire Energy', idx: 3 }], pool: 'list' as const, levels: [{ ...lv(1, 0, 0), otherWins: 0.375 }] };
  expect(orderText({ ...base, playedFirst: 'commit', value: 90 }))
    .toBe(`Same cards, better order: play Professor's Research first, then attach Basic Fire Energy. Seeing the new cards first was worth about 90 points; in about 6 of ${ORDER.samples[0]} possible draws a different choice was better.`);
  expect(orderText({ ...base, playedFirst: 'reveal', value: -70 })).toBe("Same cards, better order: attach Basic Fire Energy before Professor's Research. It was worth about 70 points to commit first.");
  expect(orderText({ ...base, playedFirst: 'commit', value: -70 })).toBeUndefined(); // the player's order was the better one
  expect(orderText({ ...base, playedFirst: 'commit', value: 10 })).toBeUndefined();
  expect(orderText({ ...base, pool: 'guessed', playedFirst: 'commit', value: 90 })).toMatch(/guessed deck list/);
});
