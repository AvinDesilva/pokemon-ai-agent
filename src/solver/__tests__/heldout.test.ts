// The shared held-out list (src/solver/heldout.ts): clean turns, the hash, and the staleness check.
import { describe, expect, it } from 'vitest';
import { buildList, cleanTurns, hashInput, listHash, staleness } from '../heldout';

const recorded = { registryDigest: 'r', simCommit: 'c' };

describe('held-out list', () => {
  it('counts the rows whose turn ends before the first divergence', () => {
    const rowEndLines = [10, 20, 30, 40];
    expect(cleanTurns({ id: 'a', rowEndLines, simulated: true })).toBe(4);
    // The turn the divergence happens in doesn't count.
    expect(cleanTurns({ id: 'a', rowEndLines, simulated: true, divergedFrom: 25 })).toBe(2);
    expect(cleanTurns({ id: 'a', rowEndLines, simulated: true, divergedFrom: 30 })).toBe(2);
    // A simulator error reports line 0: nothing is clean.
    expect(cleanTurns({ id: 'a', rowEndLines, simulated: true, divergedFrom: 0 })).toBe(0);
    expect(cleanTurns({ id: 'a', rowEndLines, simulated: false })).toBe(0);
  });

  it('hashes the engine version, the sorted ids and the clean turns, as fit_value.py does', async () => {
    expect(hashInput(37, ['b', 'a', 'c'], { c: 2, a: 5 })).toBe('[37,["a","b","c"],[["a",5],["c",2]]]');
    // solver/tests/test_solver.py checks the same value from fit_value.list_hash.
    expect(await listHash(37, ['b', 'a', 'c'], { c: 2, a: 5 })).toBe('92128d036ffcc2c5d04c004edf504413d090794a4dcff8121a152ad9b764e145');
  });

  it('lists every val game and scores only those with clean turns', async () => {
    const l = await buildList(37, [
      { id: 'fullbench-b', rowEndLines: [5, 9], simulated: true },
      { id: 'a', rowEndLines: [5, 9], simulated: true, divergedFrom: 7 },
      { id: 'c', rowEndLines: [5], simulated: false },
      { id: 'd', rowEndLines: [5], simulated: true, divergedFrom: 3 },
    ], recorded);
    expect(l.ids).toEqual(['a', 'b', 'c', 'd']);
    expect(l.turns).toEqual({ a: 1, b: 2 });
    expect(l.fullyReplayed).toEqual(['b']);
    expect(l.engineVersion).toBe(37);
    expect(l.hash).toBe(await listHash(37, l.ids, l.turns));
  });

  it('says why a saved list is stale, and leaves the recorded fields out of the hash', async () => {
    const base = [{ id: 'a', rowEndLines: [5, 9], simulated: true }, { id: 'b', rowEndLines: [5], simulated: false }];
    const saved = await buildList(37, base, recorded);
    expect(staleness(saved, await buildList(37, base, { registryDigest: 'other', simCommit: 'other' }))).toBe('');
    expect(staleness(saved, await buildList(38, base, recorded))).toContain('engine 37 → 38');
    const moved = await buildList(37, [{ ...base[0], divergedFrom: 7 }, base[1]], recorded);
    expect(staleness(saved, moved)).toContain("1 games' clean turns changed");
    // Same hash, but the full-replay result would be measured on other games.
    const late = { ...base[0], divergedFrom: 12 };
    const partly = await buildList(37, [late, base[1]], recorded);
    expect(partly.hash).toBe(saved.hash);
    expect(staleness(saved, partly)).toContain('1 games changed whether they replay fully');
    const added = await buildList(37, [...base, { id: 'c', rowEndLines: [], simulated: false }], recorded);
    expect(staleness(saved, added)).toContain('1 new, 0 gone');
  });
});
