// The Item lock measurement (src/sim/itemLock.ts, docs/item-lock-value.md).
import { describe, expect, it } from 'vitest';
import { cardByKey } from '../../engine/cards';
import { DECKS } from '../index';
import { lockEvents, lockValue, withoutLock, withPrize, type LockEvent } from '../itemLock';
import { board, labels, pick } from './board';

const none = { items: 0, evolved: 0, supporter: 0, attacked: 0, prizes: 0 };
const event = (game: number, lock: number, free: number, prize: number): LockEvent =>
  ({ game, turn: 2, held: 1, lock, free, prize, used: { lock: none, free: none } });

describe('Item lock value', () => {
  it('lifts the lock on a copy, and gives a Prize card on another, leaving the game as it was', () => {
    const s = board({ a: ['me02.5-16'], b: ['sv09-97'], benchB: [['sv09-97']] });
    s.p[1].hand.push(s.keys.push('me03-81') - 1); // Poké Pad
    pick(s, 'Attack: Itchy Pollen');
    expect(labels(s)).not.toContain('Play Poké Pad');
    const free = withoutLock(s);
    expect(labels(free)).toContain('Play Poké Pad');
    expect({ ...free, itemLock: 0, pending: 0 }).toEqual({ ...s, itemLock: 0, pending: 0 });
    const left = s.p[0].prizes.length, hand = s.p[0].hand.length;
    const prized = withPrize(s, 0)!;
    expect([prized.p[0].prizes.length, prized.p[0].hand.length]).toEqual([left - 1, hand + 1]);
    expect(s.p[0].prizes).toHaveLength(left);
    expect(labels(s)).not.toContain('Play Poké Pad');
    s.p[0].prizes.length = 1;
    expect(withPrize(s, 0)).toBeNull();
  });

  it('finds the locks bots make, with no Item played on a locked turn', () => {
    const es = Array.from({ length: 12 }, (_, g) => lockEvents(DECKS.dragapult, DECKS.excadrill, 100 + g, 0)).flat();
    expect(es.length).toBeGreaterThan(3);
    expect(es.every(e => e.used.lock.items === 0 && e.turn >= 2)).toBe(true);
    expect(es.some(e => e.used.free.items > 0)).toBe(true);
  });

  it('is worth nothing against a deck without Items', () => {
    const noItems = DECKS.excadrill.map(k => { const c = cardByKey(k); return c?.s === 'T' && c.k === 'Item' ? 'mee-8' : k; });
    const es = Array.from({ length: 12 }, (_, g) => lockEvents(DECKS.dragapult, noItems, 100 + g, 0)).flat();
    expect(es.length).toBeGreaterThan(3);
    for (const e of es) expect([e.free, e.used.free]).toEqual([e.lock, e.used.lock]);
  });

  it('weighs the lock against a Prize card, with a margin over whole games', () => {
    // Over 4 games: the lock turns 1 loss into a win, a Prize card 2.
    const v = lockValue([event(1, 1, 0, 1), event(2, 0, 0, 1), event(3, 0, 0, 1), event(4, 1, 1, 1)]);
    expect(v).toMatchObject({ events: 4, games: 4, lock: { mean: 0.25 }, prize: { mean: 0.5 }, ratio: { mean: 0.5 } });
    expect(v.lock.lo).toBe(0);
    expect(v.lock.hi).toBeGreaterThan(0.25);
  });
});
