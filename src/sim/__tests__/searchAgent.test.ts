// The search bot (src/sim/searchAgent.ts): tries each main-menu move on re-dealt copies and plays them out.
import { describe, expect, it, vi } from 'vitest';
import { heuristicAgent } from '../agents';
import { DECKS, newGame, step } from '../index';
import { searchAgent, type SearchStats } from '../searchAgent';
import { board } from './board';

// Whole games: seconds each on a busy CI runner, over the 5 s default (2026-12-30).
vi.setConfig({ testTimeout: 30_000 });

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

  it("follows the split it chose, also where the heuristic bot would place the counters elsewhere", () => {
    const stats: SearchStats = { decisions: 0, playouts: 0, ms: 0, changed: 0 };
    // Seeds where the search soon changes the bot's placement; it stops at the first one that does.
    for (const seed of [56, 78, 75, 33]) {
      if (stats.splitsChanged) break;
      const s = newGame({ deckA: DECKS.dragapult, deckB: DECKS.kangaskhanRayquaza, seed });
      const search = searchAgent(seed, { worlds: 2, maxMoves: 1, stats }), other = heuristicAgent(seed);
      while (s.result === null && s.pending && !stats.splitsChanged) {
        const dives = stats.splits ?? 0;
        step(s, (s.pending.player === 0 ? search : other)(s, s.pending));
        if ((stats.splits ?? 0) === dives) continue;
        // The attack was just chosen: where each counter goes from here.
        const put: Record<number, number> = {};
        while (s.pending?.player === 0 && s.pending.kind === 'counter') {
          const [i] = search(s, s.pending), uid = s.p[1].bench[s.pending.options[i].v[0]].stack[0];
          put[uid] = (put[uid] ?? 0) + 1;
          step(s, [i]);
        }
        // The split lists every Benched Pokémon; put only those that got a counter.
        if (Object.keys(put).length) expect(put).toEqual(Object.fromEntries(Object.entries(stats.lastSplit!).filter(([, n]) => n > 0)));
      }
    }
    expect(stats.splitsChanged).toBeGreaterThan(0);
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
    // Two whole games: about 3 s alone, over vitest's default 5 s on a busy CI runner.
  }, 30_000);
});
