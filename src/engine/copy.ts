/**
 * A deep copy of plain data (objects, arrays, numbers, strings...), the same as structuredClone gives for it but several
 * times faster: the engine copies boards hundreds of thousands of times per game (each move it tries starts from a copy).
 * Anything that isn't a plain object or array (a Map, a Set, a Date) is handed to structuredClone, so it copies as before.
 *
 * Differences, none of which engine boards (Snapshot, Side, Mon: plain data, no loops) run into:
 * - structuredClone keeps two references to one object as one shared copy; this copies it twice. engine-speed.test.ts
 *   checks, on real games, that nothing the engine copies holds an object twice.
 * - An object that leads back to itself overflows the stack here; structuredClone copied it.
 * - A function is kept by reference here; structuredClone threw.
 */
export function deepCopy<T>(v: T): T {
  if (typeof v !== 'object' || v === null) return v;
  if (Array.isArray(v)) {
    const out = new Array(v.length);
    for (let i = 0; i < v.length; i++) out[i] = deepCopy(v[i]);
    return out as T;
  }
  const proto = Object.getPrototypeOf(v);
  if (proto !== Object.prototype && proto !== null) return structuredClone(v);
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(v)) out[k] = deepCopy((v as Record<string, unknown>)[k]);
  return out as T;
}
