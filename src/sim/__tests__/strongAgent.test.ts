// The strong bot (src/sim/strongAgent.ts): every move a candidate, questions inside cards searched, changes confirmed.
import { describe, expect, it } from 'vitest';
import { heuristicAgent } from '../agents';
import { copyGame, step } from '../engine';
import { DECKS, newGame } from '../index';
import { candidates, noStrongStats, redealAt, strongAgent } from '../strongAgent';
import type { Choice, PlayerId } from '../types';
import { board, pick } from './board';

const choice = (labels: string[], min: number, max: number): Choice => ({ player: 0, kind: 'search', prompt: '', options: labels.map((label, i) => ({ label, v: [i] })), min, max, cont: { fn: '' } });

describe('candidates', () => {
  it('keeps the attacks and End turn, which the menu lists last, when there are too many moves', () => {
    const c = choice([...Array.from({ length: 20 }, (_, i) => `Play ${i}`), 'Attack: A', 'Attack: B', 'End turn'], 1, 1);
    const labels = candidates(c, [3], 10).map(x => c.options[x[0]].label);
    expect(labels).toHaveLength(10);
    expect(labels[0]).toBe('Play 3');
    expect(labels).toEqual(expect.arrayContaining(['Attack: A', 'Attack: B', 'End turn']));
    expect(new Set(labels).size).toBe(10);
  });
  it('changes one card at a time in a question for several, within its limits', () => {
    const tries = candidates(choice(['A', 'B', 'C', 'C'], 2, 2), [0, 1], 24);
    expect(tries[0]).toEqual([0, 1]);
    expect(tries.every(x => x.length === 2)).toBe(true);
    expect(tries).toHaveLength(3); // AB, AC, BC: the second C is the same card
  });
});

describe('redealAt', () => {
  it('deals hidden cards again inside a turn, and keeps every card and what the player has seen', () => {
    const kinds = new Set<string>();
    let moved = 0;
    for (const seed of [1, 2, 3]) {
      const s = newGame({ deckA: DECKS.dragapult, deckB: DECKS.kangaskhanOgerpon, seed });
      const bots = [heuristicAgent(seed), heuristicAgent(seed + 9)];
      while (s.result === null && s.pending) {
        const c = s.pending, p = c.player, q = (1 - p) as PlayerId;
        if (s.phase === 'main' && (c.kind !== 'main' || s.cur === p)) {
          const before = JSON.stringify(s), d = redealAt(s, p, seed * 31 + s.turn);
          expect(JSON.stringify(s)).toBe(before);
          if (d) {
            kinds.add(c.kind);
            for (const r of [0, 1] as const) {
              const all = (x: typeof s) => [...x.p[r].deck, ...x.p[r].hand, ...x.p[r].prizes].sort((m, n) => m - n);
              expect(all(d)).toEqual(all(s));
              for (const z of ['deck', 'hand', 'prizes'] as const) expect(d.p[r][z]).toHaveLength(s.p[r][z].length);
            }
            expect(d.p[p].hand).toEqual(s.p[p].hand);
            if (s.p[p].prizesSeen) expect([...d.p[p].prizes].sort()).toEqual([...s.p[p].prizes].sort());
            expect(d.p[q].hand).toEqual(expect.arrayContaining(s.p[q].shown));
            expect(d.pending!.options.map(o => o.label)).toEqual(c.options.map(o => o.label));
            if (d.p[q].hand.join() !== s.p[q].hand.join()) moved++;
          }
        }
        step(s, bots[c.player](s, c));
      }
    }
    expect([...kinds]).toEqual(expect.arrayContaining(['main', 'search', 'target', 'promote']));
    expect(moved).toBeGreaterThan(100);
  });
});

describe('copyGame', () => {
  it('plays on exactly as the original, and leaves it alone', () => {
    const s = newGame({ deckA: DECKS.zoroark, deckB: DECKS.excadrill, seed: 5 });
    const bots = [heuristicAgent(1), heuristicAgent(2)];
    for (let n = 0; n < 60 && s.pending; n++) step(s, bots[s.pending.player](s, s.pending));
    const before = JSON.stringify(s), a = copyGame(s), b = structuredClone(s);
    expect(a).toEqual(b);
    for (const d of [a, b]) { const x = [heuristicAgent(3), heuristicAgent(4)]; while (d.result === null && d.pending) step(d, x[d.pending.player](d, d.pending)); }
    expect(a).toEqual(b);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('strongAgent', () => {
  const play = (s: ReturnType<typeof board>, bot: ReturnType<typeof strongAgent>) => { while (s.result === null && s.pending?.player === 0 && s.turn === 3) step(s, bot(s, s.pending)); };

  it('takes the Knock Out that wins the game', () => {
    const s = board({ a: ['sv06-128', 'sv06-129', 'sv06-130'], energyA: ['mee-10', 'mee-13'], b: ['me01-54'] });
    play(s, strongAgent(3, { rounds: [2], confirm: 2 }));
    expect(s.result).toBe(1);
  });

  it('says yes to the extra damage that wins the game, even when its playouts win either way', () => {
    for (let seed = 1; seed <= 8; seed++) {
      const s = board({ a: ['me04-59', 'sv05-114', 'me04-61'], energyA: ['mee-16', 'mee-16', 'mee-16', 'mee-16'], b: ['sv09-97', 'sv09-98'] });
      pick(s, 'Attack: Metallic Hammer');
      expect(s.pending!.prompt).toMatch(/^Metallic Hammer/);
      play(s, strongAgent(seed, { rounds: [1], confirm: 0 }));
      expect(s.result).toBe(1);
    }
  });

  it('searches the questions inside a card, and where counters go', () => {
    const s = board({ a: ['sv06-128', 'sv06-129', 'sv06-130'], energyA: ['mee-10', 'mee-13'], b: ['me01-104'], benchB: [['sv08-76'], ['me06-84']] });
    const stats = noStrongStats();
    play(s, strongAgent(3, { rounds: [1], confirm: 0, maxMoves: 4, stats }));
    expect(stats.kinds.counter.decisions).toBe(1);
    expect(stats.failed).toBe(0);
    expect(s.p[1].bench.reduce((n, m) => n + m.dmg, 0)).toBe(60);
  });

  it('plays the same way from the same seed', () => {
    const run = () => {
      const s = newGame({ deckA: DECKS.excadrill, deckB: DECKS.dragapult, seed: 4, maxTurns: 6 });
      const bots = [strongAgent(9, { rounds: [1], confirm: 1, maxMoves: 4 }), heuristicAgent(10)];
      while (s.result === null && s.pending) step(s, bots[s.pending.player](s, s.pending));
      return JSON.stringify(s);
    };
    expect(run()).toBe(run());
  }, 30_000);
});
