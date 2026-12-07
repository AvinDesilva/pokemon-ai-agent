import { describe, expect, it } from 'vitest';
import type { Mon, Snapshot } from '../game';
import { applyWorld, otherWorlds } from '../worlds';

const mon = (uid: number, name: string, energy: string[] = [], damage = 0, line = [name]): Mon => ({ uid, name, line, energy, tools: [], damage, enteredTurn: 1 });
const side = (name: string, active: Mon | null, bench: Mon[]) => ({
  name, active, bench, prizesLeft: 6, handKnown: [], handUnknown: 0, deck: 40, discard: [], seen: {}, prizeCardsSeen: [], supporterPlayed: false, energyAttached: false,
});
const snap = (active: Mon | null, bench: Mon[], unsure: string[] = [], twins: Record<number, number[]> = {}): Snapshot =>
  ({ eventIdx: 0, turn: 1, seq: 1, sides: { A: side('A', active, bench), B: side('B', null, []) }, unsure, unsureTwins: twins });

describe('worlds: boards an uncertain turn allows', () => {
  it('swaps same-named copies', () => {
    const s = snap(mon(1, 'Pikachu'), [mon(2, 'Metang', ['Metal']), mon(3, 'Metang')], ['A: Metang'], { 2: [3], 3: [2] });
    const w = otherWorlds([s], 0)!;
    expect(w).toHaveLength(1);
    const alt = applyWorld([s], w[0], 0, 0);
    expect(alt[0].sides.A.bench.map(m => m.energy)).toEqual([[], ['Metal']]);
    expect(s.sides.A.bench[0].energy).toEqual(['Metal']);
  });
  it('swaps a copy with its twin that has evolved since', () => {
    const s = snap(mon(1, 'Metagross', [], 0, ['Beldum', 'Metang', 'Metagross']), [mon(2, 'Metang', ['Metal'], 0, ['Beldum', 'Metang'])], ['A: Metang', 'A: Metagross'], { 1: [2], 2: [1] });
    const w = otherWorlds([s], 0)!;
    expect(w).toHaveLength(1);
    expect(w[0].get(1)?.energy).toEqual(['Metal']);
  });
  it('gives a copy the state its twin had when it left play, plus what happened to it since', () => {
    const before = snap(mon(1, 'Ogerpon', ['Grass', 'Grass']), [mon(2, 'Ogerpon', ['Grass'])]);
    const after = snap(null, [mon(2, 'Ogerpon', ['Grass', 'Grass'], 30)], ['A: Ogerpon'], { 2: [1] });
    const w = otherWorlds([before, after], 1)!;
    expect(w).toHaveLength(1);
    expect(w[0].get(2)).toEqual({ damage: 30, energy: ['Grass', 'Grass', 'Grass'], tools: [] });
  });
  it('moves one Energy between differently named Pokemon', () => {
    const s = snap(mon(1, 'Pikachu', ['Lightning']), [mon(2, 'Raichu', [])], ['A: Pikachu'], { 1: [2], 2: [1] });
    const w = otherWorlds([s], 0)!;
    expect(w).toHaveLength(1);
    expect(w[0].get(1)?.energy).toEqual([]);
    expect(w[0].get(2)?.energy).toEqual(['Lightning']);
  });
});
