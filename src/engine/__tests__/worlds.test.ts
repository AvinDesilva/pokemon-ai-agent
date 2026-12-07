import { describe, expect, it } from 'vitest';
import type { Mon, Snapshot } from '../game';
import { otherWorlds, swapped } from '../worlds';

const mon = (uid: number, name: string, energy: string[] = [], damage = 0): Mon => ({ uid, name, line: [name], energy, tools: [], damage, enteredTurn: 1 });
const side = (name: string, active: Mon | null, bench: Mon[]) => ({
  name, active, bench, prizesLeft: 6, handKnown: [], handUnknown: 0, deck: 40, discard: [], seen: {}, prizeCardsSeen: [], supporterPlayed: false, energyAttached: false,
});
const snap = (active: Mon | null, bench: Mon[]): Snapshot => ({ eventIdx: 0, turn: 1, seq: 1, sides: { A: side('A', active, bench), B: side('B', null, []) } });

describe('worlds: boards an uncertain turn allows', () => {
  it('swaps the doubted copies, and gives up when a twin has left play', () => {
    const s = snap(mon(1, 'Pikachu'), [mon(2, 'Metang', ['Metal']), mon(3, 'Metang')]);
    const w = otherWorlds(s, ['A: Metang']);
    expect(w).toEqual([new Map([[2, 3], [3, 2]])]);
    const alt = swapped([s], w![0], 0, 0);
    expect(alt[0].sides.A.bench.map(m => m.energy)).toEqual([[], ['Metal']]);
    expect(s.sides.A.bench[0].energy).toEqual(['Metal']);
    expect(otherWorlds(snap(mon(1, 'Pikachu'), [mon(2, 'Metang', ['Metal'])]), ['A: Metang'])).toBeNull();
  });
});
