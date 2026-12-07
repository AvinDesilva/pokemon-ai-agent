// The win curve's board features: who has an Active Pokemon ready to attack.
import { it, expect } from 'vitest';
import { winFeatures } from '../summary';
import type { Mon, Side, Snapshot } from '../game';

const mon = (name: string, energy: string[] = []): Mon => ({ uid: 1, name, line: [name], energy, tools: [], damage: 0, enteredTurn: 0 });
const side = (name: string, active: Mon): Side => ({
  name, active, bench: [], prizesLeft: 6, handKnown: [], handUnknown: 0, deck: 40, discard: [], seen: {}, prizeCardsSeen: [],
  supporterPlayed: false, energyAttached: false,
});
const ready = (me: Mon, opp: Mon) => {
  const snap: Snapshot = { eventIdx: 0, turn: 1, seq: 1, sides: { me: side('me', me), opp: side('opp', opp) } };
  return winFeatures(snap, 'me', 'opp')!.activeReady;
};

it('counts an Active ready when it can pay for an attack', () => {
  // Munkidori's Mind Bend costs Psychic and Colorless: one Energy isn't enough.
  expect(ready(mon('Munkidori', ['Basic Psychic Energy', 'Basic Darkness Energy']), mon('Munkidori', ['Basic Psychic Energy']))).toBe(1);
  expect(ready(mon('Munkidori', ['Basic Darkness Energy']), mon('Munkidori', ['Basic Psychic Energy', 'Basic Darkness Energy']))).toBe(-1);
});

it('takes a Pokemon the card data lacks as ready only once it has Energy', () => {
  expect(ready(mon('Not A Real Pokemon'), mon('Munkidori'))).toBe(0);
  expect(ready(mon('Not A Real Pokemon', ['Basic Darkness Energy']), mon('Munkidori'))).toBe(1);
});
