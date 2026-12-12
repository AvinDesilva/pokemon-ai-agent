// The simulator's bots (src/sim/agents.ts): the heuristic bot picks its attacker and decks out far less than the
// scripted beginner.
import { describe, expect, it } from 'vitest';
import { DECKS, heuristicAgent, newGame, scriptedAgent, step } from '../index';
import { board } from './board';

const deckOuts = (make: typeof scriptedAgent, names: string[]) => {
  let n = 0, games = 0;
  for (const a of names) for (const b of names) for (let g = 1; g <= 4; g++) {
    const s = newGame({ deckA: DECKS[a], deckB: DECKS[b], seed: g * 13 + a.length });
    const ag = [make(g), make(g + 50)];
    let k = 0;
    while (s.result === null && s.pending) { step(s, ag[s.pending.player](s, s.pending)); if (++k > 30_000) throw new Error('runaway'); }
    games++;
    if (s.reason === 'no card to draw') n++;
  }
  return n / games;
};

describe('heuristicAgent', () => {
  it('decks out far less often than the scripted beginner', () => {
    const names = ['dragapult', 'zoroark', 'festival', 'excadrill'];
    const h = deckOuts(heuristicAgent, names), sc = deckOuts(scriptedAgent, names);
    expect(h).toBeLessThan(sc / 2);
  });

  it('retreats into a Benched Pokémon that can attack, and promotes the strongest ready one', () => {
    // Dreepy (no Energy) Active, Dragapult ex on the Bench with Fire and Psychic: retreat (Dreepy's cost is paid) into it.
    const s = board({ a: ['sv06-128'], b: ['me01-54'], benchA: [['sv06-128', 'sv06-129', 'sv06-130'], ['sv06-128']], energyA: ['mee-10'] });
    s.p[0].bench[0].energy.push(s.keys.push('mee-10') - 1, s.keys.push('mee-13') - 1);
    const bot = heuristicAgent(1);
    const pick = () => step(s, bot(s, s.pending!));
    pick();
    expect(s.pending!.kind).toBe('retreatTo');
    pick();
    if (s.pending?.kind === 'retreatEnergy') pick();
    expect(s.p[0].active!.stack.length).toBe(3); // Dragapult ex
  });
});
