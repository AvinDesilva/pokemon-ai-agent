// The engine's speed-ups (a faster board copy, remembered card lookups) must give exactly what the slow way gave.
import { it, expect, vi } from 'vitest';
import { deepCopy } from '../copy';
import { lookup, pokemon, remembered, withCardIds } from '../cards';
import { reviewOk, realLog } from './reviewed';

/** Objects reached more than once inside v: deepCopy would copy each twice where structuredClone kept one. */
function shared(v: unknown, seen = new Set<object>(), out: object[] = []): object[] {
  if (typeof v !== 'object' || v === null) return out;
  if (seen.has(v)) { out.push(v); return out; }
  seen.add(v);
  for (const x of Array.isArray(v) ? v : Object.values(v)) shared(x, seen, out);
  return out;
}

// Every copy the engine makes during a review (replay boards, and each board the move search tries) goes through this
// spy, which counts inputs that hold an object twice: there deepCopy and structuredClone would differ.
const sharedInputs: unknown[] = [];
let copies = 0;
vi.mock('../copy', async orig => {
  const real = await orig<typeof import('../copy')>();
  return { deepCopy: <T>(v: T): T => { copies++; if (shared(v).length) sharedInputs.push(v); return real.deepCopy(v); } };
});

// Four whole reviews: about 2 s alone, but near vitest's default 5 s when the suite's other files share the CPU.
it('never asks the engine to copy a board that holds an object twice', () => {
  for (const n of [1, 2] as const) for (const swap of [false, true]) reviewOk(realLog(n), '', swap);
  expect(copies).toBeGreaterThan(10000);
  expect(sharedInputs).toEqual([]);
}, 30_000);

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

it('hands out a frozen Basic Energy card for an Energy name the data lacks, so no caller can change it for the next', () => {
  const c = lookup('Fire Energy');
  expect(c).toEqual({ n: 'Fire Energy', s: 'E', k: 'Basic' });
  expect(Object.isFrozen(c)).toBe(true);
  expect(lookup('Fire Energy')).toBe(c);
});

it('forgets remembered answers past its cap, and answers the same after', () => {
  let calls = 0;
  const f = remembered((k: number) => { calls++; return k * 2; }, 3);
  expect([1, 2, 3, 1].map(f)).toEqual([2, 4, 6, 2]);
  expect(calls).toBe(3);
  expect(f(4)).toBe(8);
  expect(f(1)).toBe(2);
  expect(calls).toBe(5);
});
