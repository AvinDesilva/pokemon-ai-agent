// The last open Bench spot's measurement (src/sim/benchRoom.ts, docs/bench-room-value.md).
import { describe, expect, it } from 'vitest';
import { benchMax } from '../engine';
import { roomEvents, roomValue, withFiller, withoutSpot, type RoomEvent } from '../benchRoom';
import { DECKS } from '../index';
import { board } from './board';

describe('open Bench spot value', () => {
  it('takes a spot away on a copy, and fills it from the deck on another, leaving the game as it was', () => {
    const s = board({ a: ['sv09-97'], b: ['sv09-97'], benchA: [['sv09-97'], ['sv09-97'], ['sv09-97'], ['sv09-97']] });
    const put = (key: string) => s.p[0].deck.push(s.keys.push(key) - 1);
    s.p[0].deck = [];
    put('me02.5-142'); // Fezandipiti ex: never the filler
    expect(withFiller(s, 0, 1)).toBeNull();
    put('sv06-95'); // Munkidori
    const before = structuredClone(s);
    expect([benchMax(withoutSpot(s, 0), 0), benchMax(withoutSpot(s, 0), 1)]).toEqual([4, 5]);
    const f = withFiller(s, 0, 1)!;
    expect([f.filler, f.s.p[0].bench.length, f.s.p[0].deck.length]).toEqual(['Munkidori', 5, 1]);
    expect(s).toEqual(before);
  });

  it('finds the turns that end with one spot open', () => {
    const es = Array.from({ length: 8 }, (_, g) => roomEvents(DECKS.zoroark, DECKS.excadrill, 100 + g, 0)).flat();
    expect(es.length).toBeGreaterThan(3);
    expect(es.some(e => e.fill !== undefined)).toBe(true);
    expect(es.every(e => e.turn >= 1 && !['Fezandipiti ex', 'Meowth ex'].includes(e.filler ?? ''))).toBe(true);
  }, 20_000);

  it('weighs both against a Prize card', () => {
    const e = (game: number, open: number, full: number, fill: number, prize: number): RoomEvent => ({ game, turn: 1, hidden: [], held: [], basics: 1, open, full, fill, prize });
    const v = roomValue([e(1, 1, 0, 0, 1), e(2, 0, 0, 0, 1), e(3, 0, 0, 0, 1), e(4, 1, 1, 1, 1)]);
    expect(v).toMatchObject({ events: 4, spot: { mean: 0.25 }, fill: { mean: -0.25 }, prize: { mean: 0.5 }, ratio: { mean: 0.5 }, fillRatio: { mean: -0.5 } });
  });
});
