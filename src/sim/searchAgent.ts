// The search bot (docs/simulator.md, "Search bot"): at each main-menu decision it tries every move on copies of the game
// in which the cards it can't see are dealt again (determinise, sampler.ts), plays each copy out to the end with the
// heuristic bot on both sides, and takes the move that wins most often. Flat Monte Carlo: no tree, the same re-dealt
// worlds for every move (so moves are compared on the same luck), and the heuristic bot's own move wins ties. Every
// other question (searches, targets, discards) is the heuristic bot's. heuristicAgent itself is unchanged.
import { heuristicAgent, seeded, type Agent } from './agents';
import { step } from './engine';
import { determinise } from './sampler';
import type { GameState, PlayerId } from './types';

export interface SearchOptions {
  /** Re-dealt worlds per move (default 8). */
  worlds?: number;
  /** Most moves tried at one decision; the heuristic bot's pick is always among them (default 12). */
  maxMoves?: number;
  /** Counts what the search did, for the measurement scripts. */
  stats?: SearchStats;
}
export interface SearchStats { decisions: number; playouts: number; ms: number; changed: number }

/** Plays a copy out to the end with heuristic bots; the result from `p`'s side (1 win, 0 loss, 0.5 draw). */
function playout(d: GameState, p: PlayerId, seed: number): number {
  const agents = [heuristicAgent(seed * 2 + 1), heuristicAgent(seed * 2 + 2)];
  let n = 0;
  while (d.result === null && d.pending && ++n < 20_000) step(d, agents[d.pending.player](d, d.pending));
  const r = d.result ?? 0.5;
  return p === 0 ? r : 1 - r;
}

export const searchAgent = (seed: number, o: SearchOptions = {}): Agent => {
  const base = heuristicAgent(seed);
  const rand = seeded(seed ^ 0x5bd1e995);
  const worlds = o.worlds ?? 8, maxMoves = o.maxMoves ?? 12;
  return (s, c) => {
    const picks = base(s, c);
    if (c.kind !== 'main' || s.phase !== 'main' || s.stack.length || s.cur !== c.player || c.options.length < 2) return picks;
    const t0 = performance.now();
    const p = c.player;
    const moves = [picks[0], ...c.options.map((_, i) => i).filter(i => i !== picks[0])].slice(0, maxMoves);
    const seeds = Array.from({ length: worlds }, () => Math.floor(rand() * 2 ** 31));
    const score = moves.map(() => 0);
    for (const [w, ws] of seeds.entries()) {
      const world = determinise(s, p, ws);
      for (const [k, i] of moves.entries()) {
        const d = structuredClone(world);
        step(d, [i]);
        score[k] += playout(d, p, ws + w);
      }
    }
    // The heuristic bot's move (first) wins ties.
    let best = 0;
    for (let k = 1; k < moves.length; k++) if (score[k] > score[best]) best = k;
    if (o.stats) {
      o.stats.decisions++;
      o.stats.playouts += worlds * moves.length;
      o.stats.ms += performance.now() - t0;
      if (best !== 0) o.stats.changed++;
    }
    return [moves[best]];
  };
};
