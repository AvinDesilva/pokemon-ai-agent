// The engine's speed-ups (a faster board copy, remembered card lookups) must give exactly what the slow way gave.
import { it, expect } from 'vitest';
import { deepCopy } from '../copy';
import { pokemon, withCardIds } from '../cards';
import { reviewOk, realLog } from './reviewed';

/** Objects reached more than once inside v: deepCopy would copy each twice where structuredClone kept one. */
function shared(v: unknown, seen = new Set<object>(), out: object[] = []): object[] {
  if (typeof v !== 'object' || v === null) return out;
  if (seen.has(v)) { out.push(v); return out; }
  seen.add(v);
  for (const x of Array.isArray(v) ? v : Object.values(v)) shared(x, seen, out);
  return out;
}

it('copies every board of a real game the same as structuredClone, sharing nothing with it', () => {
  const a = reviewOk(realLog(2));
  expect(a.snaps.length).toBeGreaterThan(20);
  for (const s of a.snaps) {
    expect(shared(s)).toEqual([]);
    const c = deepCopy(s);
    expect(c).toStrictEqual(structuredClone(s));
    const side = Object.values(c.sides)[0];
    expect(side).not.toBe(Object.values(s.sides)[0]);
    if (side.active) expect(side.active.energy).not.toBe(Object.values(s.sides)[0].active!.energy);
  }
});

it('copies what isn\'t a plain object or array with structuredClone', () => {
  const v = { m: new Map([[1, [2]]]), d: new Date(0), u: undefined, n: null, a: [{ x: 1 }] };
  const c = deepCopy(v);
  expect(c).toStrictEqual(structuredClone(v));
  expect(c.m).not.toBe(v.m);
  expect(c.a[0]).not.toBe(v.a[0]);
  expect('u' in c).toBe(true);
});

it('answers a lookup by the printing each game\'s log names, whichever game asked first', () => {
  // Metang: sv05-114 has Metal Maker, me04-60 has none.
  const ability = { metang: 'sv5_114' }, plain = { metang: 'me4_60' };
  for (let round = 0; round < 2; round++) {
    expect(withCardIds(ability, () => pokemon('Metang')?.ab?.[0]?.n)).toBe('Metal Maker');
    expect(withCardIds(plain, () => pokemon('Metang')?.ab)).toBeUndefined();
    expect(pokemon('Metang', ability)?.ab?.[0]?.n).toBe('Metal Maker');
  }
});
