import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseLog } from '../parser';
import { replay } from '../game';

// Reader bugs the simulator rules check traced (missed Knock Outs, 2026-12-09).
const fixture = (id: string) => readFileSync(join(__dirname, `../../sim/__tests__/fixtures/rules-check/${id}.txt`), 'utf8');

it("takes an attack's discarded Energy from the Pokémon that had it, when the log lists it under another", () => {
  // t3aP: Bellowing Thunder; the Psychic Energy sat on Mega Kangaskhan ex, the log lists it under Teal Mask Ogerpon ex.
  const parsed = parseLog(fixture('t3aPdQMA0k1k9Alf'));
  const snaps = replay(parsed);
  const turn = parsed.events.find(e => e.line === 102)!;
  const sn = snaps.find(s => s.eventIdx === turn.idx)!;
  const me = sn.sides.Player;
  const kanga = [me.active, ...me.bench].find(m => m?.name === 'Mega Kangaskhan ex')!;
  expect(kanga.energy).toEqual([]);
});

it("flags Adrena-Brain's counters moved onto one of two same-named Pokémon as a guess, settled by a later Knock Out", () => {
  // Iy6o: 2 counters moved onto "Player's Drilbur" (Active or Benched?); the Benched one is Knocked Out later by 3
  // counters, which only adds up with the moved ones on it.
  const parsed = parseLog(fixture('Iy6oV0vfLpS3HSn3'));
  const snaps = replay(parsed);
  const after = parsed.events.find(e => e.line === 102)!;
  const sn = snaps.find(s => s.eventIdx === after.idx)!;
  const bench = sn.sides.Player.bench.find(m => m.name === 'Drilbur')!;
  expect(bench.damage).toBe(40);
});
