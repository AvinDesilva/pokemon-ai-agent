import { it, expect } from 'vitest';
import { agreement, confusion, distance, type Pair } from '../agreement';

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
