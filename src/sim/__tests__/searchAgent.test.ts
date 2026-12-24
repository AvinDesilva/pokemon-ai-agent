// The search bot (src/sim/searchAgent.ts): tries each main-menu move on re-dealt copies and plays them out.
import { describe, expect, it } from 'vitest';
import { heuristicAgent } from '../agents';
import { DECKS, newGame, step } from '../index';
import { searchAgent, type SearchStats } from '../searchAgent';
import { board } from './board';

describe('searchAgent', () => {
  it('takes the Knock Out that wins the game', () => {
    // Dragapult ex with Phantom Dive's Energy against a lone Abra: attacking wins on the spot.
    const s = board({ a: ['sv06-128', 'sv06-129', 'sv06-130'], energyA: ['mee-10', 'mee-13'], b: ['me01-54'] });
    const c = s.pending!;
    const [i] = searchAgent(3, { worlds: 2 })(s, c);
    expect(c.options[i].label).toMatch(/^Attack: /);
    step(s, [i]);
    while (s.result === null && s.pending?.player === 0 && s.pending.kind !== 'main') step(s, heuristicAgent(1)(s, s.pending));
    expect(s.result).toBe(1);
  });

  it("searches where Phantom Dive's counters go, and places all six as chosen", () => {
    const s = board({ a: ['sv06-128', 'sv06-129', 'sv06-130'], energyA: ['mee-10', 'mee-13'], b: ['me01-104'], benchB: [['sv08-76'], ['me06-84']] });
    const stats: SearchStats = { decisions: 0, playouts: 0, ms: 0, changed: 0 };
    const bot = searchAgent(3, { worlds: 2, maxMoves: 1, maxSplits: 4, stats });
    for (let k = 0; k < 20 && s.pending?.player === 0; k++) step(s, bot(s, s.pending));
    expect(stats.splits).toBe(1);
    expect(s.p[1].bench.reduce((n, m) => n + m.dmg, 0)).toBe(60);
  });

  it('plays a whole game, the same way from the same seed', () => {
    const run = () => {
      const stats: SearchStats = { decisions: 0, playouts: 0, ms: 0, changed: 0 };
      const s = newGame({ deckA: DECKS.excadrill, deckB: DECKS.dragapult, seed: 4, maxTurns: 12 });
      const agents = [searchAgent(9, { worlds: 1, maxMoves: 4, stats }), heuristicAgent(10)];
      while (s.result === null && s.pending) step(s, agents[s.pending.player](s, s.pending));
      return { s, stats };
    };
    const a = run(), b = run();
    expect(a.s.result).not.toBeNull();
    expect(a.stats.decisions).toBeGreaterThan(5);
    expect(a.stats.playouts).toBeLessThanOrEqual(a.stats.decisions * 4);
    expect(b.s.result).toBe(a.s.result);
    expect(b.s.turn).toBe(a.s.turn);
  });
});
