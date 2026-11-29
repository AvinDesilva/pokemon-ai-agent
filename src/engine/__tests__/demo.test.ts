import { it, expect } from 'vitest';
import { analyze } from '../analyze';
import { logHealth } from '../health';
import { winCurve, luck } from '../summary';
import { DEMO_LOG, DEMO_DECKLIST } from '../../sample/demoGame';

// The home page's sample game: it should read cleanly, and show a full review (a win, swings, and more than one label).
it('reads the demo game cleanly, and the player wins a game that swings', () => {
  const a = analyze(DEMO_LOG, DEMO_DECKLIST);
  if ('error' in a) throw new Error(a.error);
  for (const t of a.reviews) console.log(`T${t.turn}`, t.label, t.gap, '|', t.plan.map(x => x.text).join(' > '), '::', t.reason, '|', t.notes.join(' '));
  const curve = winCurve(a);
  console.log('win curve', curve.map(p => Math.round(100 * p.p)).join(' '), 'luck', luck(a, DEMO_DECKLIST).score);
  expect(a.user).toBe('Kestrel');
  expect(a.confidence).toBeGreaterThanOrEqual(0.5);
  expect(a.winner).toBe('Kestrel');
  expect(a.reviews.length).toBe(6);
  const h = logHealth(a);
  expect(h.unread).toEqual([]);
  expect(h.unknownCards).toEqual([]);
  const last = a.snaps[a.snaps.length - 1];
  expect(last.sides.Kestrel.prizesLeft).toBe(0);
  expect(last.sides.Morrow.prizesLeft).toBe(3);
  // The lead changes hands: the opponent is ahead at some point, and the player finishes on top.
  expect(Math.min(...curve.map(p => p.p))).toBeLessThan(0.35);
  expect(curve[curve.length - 1].p).toBe(1);
  expect(new Set(a.reviews.map(r => r.label)).size).toBeGreaterThan(1);
});
