import { it, expect } from 'vitest';
import { KEYS, addSeen, loadSeen, seenKey, type Store } from '../../library';

const memory = (): Store & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: k => data.get(k) ?? null, setItem: (k, v) => { data.set(k, v); } };
};

it('remembers turns shown unrated across a reload, apart for each labeler and side', () => {
  const store = memory();
  const me = seenKey('g', false, 'me');
  addSeen(store, addSeen(store, {}, me, [1, 3]), me, [3, 5]);
  expect(loadSeen(store)).toEqual({ [me]: [1, 3, 5] });
  expect(loadSeen(store)[seenKey('g', false, 'friend')]).toBeUndefined();
  expect(loadSeen(store)[seenKey('g', true, 'me')]).toBeUndefined();
});

it('keeps what another tab saved, and works when storage is broken or blocked', () => {
  const store = memory();
  addSeen(store, {}, 'a', [1]);
  // This tab read nothing before the other one saved.
  expect(addSeen(store, {}, 'b', [2])).toEqual({ a: [1], b: [2] });
  store.data.set(KEYS.seen, '{"a":"x","b":[2]}');
  expect(loadSeen(store)).toEqual({ b: [2] });
  store.data.set(KEYS.seen, 'nonsense');
  expect(loadSeen(store)).toEqual({});
  const blocked: Store = { getItem: () => null, setItem: () => { throw new Error('blocked'); } };
  expect(addSeen(blocked, {}, 'a', [1])).toEqual({ a: [1] });
});
