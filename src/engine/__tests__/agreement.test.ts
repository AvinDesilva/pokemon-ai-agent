import { it, expect } from 'vitest';
import { agreement, confusion, distance, type Pair } from '../agreement';
import type { HumanLabel, LabelRecord } from '../../library';

it('computes exact, within-one and quadratic-weighted kappa', () => {
  // By hand: Best/Best, Good/Good, Inaccuracy/Mistake, Mistake/Mistake.
  // Weighted observed disagreement = (1/9)/4 = 1/36; expected = 1/3; kappa = 1 - (1/36)/(1/3) = 11/12.
  const pairs: Pair[] = [
    { human: 'Best', engine: 'Best' }, { human: 'Good', engine: 'Good' },
    { human: 'Inaccuracy', engine: 'Mistake' }, { human: 'Mistake', engine: 'Mistake' },
    { human: 'Unsure', engine: 'Good' }, { human: 'Best', engine: 'Unrated' },
  ];
  const a = agreement(pairs);
  expect(a.n).toBe(4);
  expect(a.exact).toBe(0.75);
  expect(a.withinOne).toBe(1);
  expect(a.kappa).toBeCloseTo(11 / 12, 10);
  expect(a.unsure).toBe(1);
  expect(a.unrated).toBe(1);
});

it('returns null agreement when nothing is comparable', () => {
  expect(agreement([{ human: 'Unsure', engine: 'Best' }])).toMatchObject({ n: 0, exact: null, kappa: null });
  // One pair: kappa is undefined.
  expect(agreement([{ human: 'Best', engine: 'Best' }]).kappa).toBeNull();
});

it('builds a human x engine confusion matrix including Unsure and Unrated', () => {
  const m = confusion([
    { human: 'Best', engine: 'Best' }, { human: 'Best', engine: 'Mistake' },
    { human: 'Unsure', engine: 'Unrated' },
  ]);
  expect(m[0]).toEqual([1, 0, 0, 1, 0]);
  expect(m[4]).toEqual([0, 0, 0, 0, 1]);
  expect(distance({ human: 'Best', engine: 'Mistake' })).toBe(3);
  expect(distance({ human: 'Unsure', engine: 'Best' })).toBeNull();
});

it('compares two labelers on the turns both labeled', async () => {
  const { raterPairs, raterAgreement, raterConfusion, busiestPair } = await import('../agreement');
  const rec = (labeler: string, seq: number, label: HumanLabel, gameId = 'g1'): LabelRecord => ({
    gameId, seq, turn: seq, labeler, label, confidence: 2, at: '2026-11-28T00:00:00Z', engine: { label: 'Best', gap: 0, version: 8 },
  });
  const labels = [
    rec('me', 1, 'Best'), rec('me', 2, 'Good'), rec('me', 3, 'Inaccuracy'), rec('me', 4, 'Mistake'), rec('me', 5, 'Unsure'), rec('me', 6, 'Good'),
    rec('claude', 1, 'Best'), rec('claude', 2, 'Good'), rec('claude', 3, 'Mistake'), rec('claude', 4, 'Mistake'), rec('claude', 5, 'Good'),
    rec('claude', 6, 'Good', 'g2'), // another game's turn 6: not shared
    rec('friend', 1, 'Good'),
  ];
  const pairs = raterPairs(labels, 'me', 'claude');
  expect(pairs.map(p => p.seq)).toEqual([1, 2, 3, 4, 5]);
  // The same four ordinal pairs as the first test, so the same kappa.
  const r = raterAgreement(pairs);
  expect(r).toMatchObject({ n: 4, exact: 0.75, withinOne: 1, unsure: 1 });
  expect(r.kappa).toBeCloseTo(11 / 12, 10);
  expect(raterConfusion(pairs)[4][1]).toBe(1); // me Unsure x claude Good
  expect(raterPairs(labels, 'me', 'me')).toEqual([]);
  expect(busiestPair(labels)).toEqual(['claude', 'me']);
  expect(busiestPair([rec('me', 1, 'Best')])).toBeNull();
});
