// Opening plans (src/sim/setup.ts): the heuristic bot searches and benches toward the board each deck's real players
// build in their first turns (docs/simulator.md, "Opening plans").
import { describe, expect, it } from 'vitest';
import { DECKS, heuristicAgent, newGame, step } from '../index';
import { monName } from '../engine';
import { planGap, planOf } from '../setup';
import { board, pick } from './board';

describe('opening plans', () => {
  it('fits each simulator deck to its own plan', () => {
    for (const name of Object.keys(DECKS)) {
      const s = newGame({ deckA: DECKS[name], deckB: DECKS.dragapult, seed: 1 });
      expect(planOf(s, 0)?.source, name).toBeTruthy();
    }
  });

  it('takes Precious Trolley with Team Rocket\'s Petrel, then benches 3 Beldum, 2 Drilbur and Genesect ex', () => {
    const s = board({ deckA: DECKS.excadrill, a: ['me05-46'], b: ['me01-54'], hand: ["sv10-176"] });
    pick(s, "Play Team Rocket's Petrel");
    const bot = heuristicAgent(1);
    const found = s.pending!.options[bot(s, s.pending!)[0]].label;
    expect(found).toBe('Precious Trolley');
    step(s, bot(s, s.pending!));
    pick(s, 'Play Precious Trolley');
    step(s, bot(s, s.pending!));
    const names = s.p[0].bench.map(m => monName(s, m)).sort();
    expect(names).toEqual(['Beldum', 'Beldum', 'Beldum', 'Drilbur', 'Genesect ex']);
  });

  it('goes second with Excadrill (a Supporter on its first turn), first with Alakazam', () => {
    const choice = (deck: string) => {
      const s = newGame({ deckA: DECKS[deck], deckB: DECKS[deck], seed: 7 });
      const bots = [heuristicAgent(1), heuristicAgent(2)];
      while (s.pending && s.pending.kind !== 'first') step(s, bots[s.pending.player](s, s.pending));
      return s.pending!.options[bots[s.pending!.player](s, s.pending!)[0]].label;
    };
    expect(choice('excadrill')).toBe('Go second');
    expect(choice('alakazam')).toBe('Go first');
  });

  it("wants Lillie's Clefairy ex only against a deck with Dragon Pokémon, and nothing after the third turn", () => {
    const vs = (opp: string) => newGame({ deckA: DECKS.kangaskhanOgerpon, deckB: DECKS[opp], seed: 1 });
    const s = vs('dragapult');
    s.turn = 3;
    expect(planGap(s, 0, "Lillie's Clefairy ex")).toBeGreaterThan(0);
    const z = vs('zoroark');
    z.turn = 3;
    expect(planGap(z, 0, "Lillie's Clefairy ex")).toBe(0);
    s.turn = 9;
    expect(planGap(s, 0, 'Latias ex')).toBe(0);
  });
});
