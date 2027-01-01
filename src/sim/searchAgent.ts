// The search bot (docs/simulator.md, "Search bot"): at each main-menu decision it tries every move on copies of the game
// in which the cards it can't see are dealt again (determinise, sampler.ts), plays each copy out to the end with the
// heuristic bot on both sides, and takes the move that wins most often. Flat Monte Carlo: no tree, the same re-dealt
// worlds for every move (so moves are compared on the same luck), and the heuristic bot's own move wins ties. When the
// move it takes places damage counters (Phantom Dive), it plays out the ways to split them the same way. Every other
// question (searches, targets, discards) is the heuristic bot's.
import { counterScore, countersLeft, counterSplits, counterTarget, heuristicAgent, seeded, type Agent } from './agents';
import { opp, step } from './engine';
import { determinise } from './sampler';
import type { GameState, PlayerId } from './types';

export interface SearchOptions {
  /** Re-dealt worlds per move (default 8). */
  worlds?: number;
  /** Most moves tried at one decision; the heuristic bot's pick is always among them (default 12). */
  maxMoves?: number;
  /** Most ways to split an attack's damage counters tried (default 12; 1 leaves them to the heuristic bot). */
  maxSplits?: number;
  /** Counts what the search did, for the measurement scripts. */
  stats?: SearchStats;
}
export interface SearchStats {
  decisions: number; playouts: number; ms: number; changed: number;
  /** Counter placements searched, and those that differ from the heuristic bot's. */
  splits?: number; splitsChanged?: number;
  /** The last placement chosen: counters by the uid of each Pokémon's bottom card. */
  lastSplit?: Record<number, number>;
}

/** Plays a copy out to the end with heuristic bots; the result from `p`'s side (1 win, 0 loss, 0.5 draw). */
export function playout(d: GameState, p: PlayerId, seed: number): number {
  const agents = [heuristicAgent(seed * 2 + 1), heuristicAgent(seed * 2 + 2)];
  let n = 0;
  while (d.result === null && d.pending && ++n < 20_000) step(d, agents[d.pending.player](d, d.pending));
  const r = d.result ?? 0.5;
  return p === 0 ? r : 1 - r;
}

/**
 * Plays move `i` of `d` up to its first question about damage counters, with the heuristic bot answering anything
 * before it; false when the move asks none.
 */
function toCounters(d: GameState, p: PlayerId, i: number, seed: number): boolean {
  const bot = heuristicAgent(seed);
  step(d, [i]);
  while (d.result === null && d.pending && d.pending.player === p && d.pending.kind !== 'main') {
    if (d.pending.kind === 'counter') return true;
    step(d, bot(d, d.pending));
  }
  return false;
}
/** The Benched Pokémon a counter question offers, by the uid of their bottom card. */
export const benchUids = (s: GameState, p: PlayerId) => s.pending!.options.map(o => s.p[opp(p)].bench[o.v[0]].stack[0]);
/** Places the counters of the pending questions as `split` says (counters per bottom-card uid). */
export function place(d: GameState, p: PlayerId, split: Map<number, number>): void {
  const left = new Map(split);
  while (d.result === null && d.pending?.kind === 'counter' && d.pending.player === p) {
    const uids = benchUids(d, p), i = Math.max(0, uids.findIndex(u => (left.get(u) ?? 0) > 0));
    left.set(uids[i], (left.get(uids[i]) ?? 0) - 1);
    step(d, [i]);
  }
}

export const searchAgent = (seed: number, o: SearchOptions = {}): Agent => {
  const base = heuristicAgent(seed);
  const rand = seeded(seed ^ 0x5bd1e995);
  const worlds = o.worlds ?? 8, maxMoves = o.maxMoves ?? 12, maxSplits = o.maxSplits ?? 12;
  // Where the attack just chosen puts its counters, by the uid of the bottom card.
  let split: Map<number, number> | null = null;
  return (s, c) => {
    const picks = base(s, c);
    if (c.kind === 'counter' && split) {
      const uids = benchUids(s, c.player), i = uids.findIndex(u => (split!.get(u) ?? 0) > 0);
      if (i >= 0) { split.set(uids[i], split.get(uids[i])! - 1); return [i]; }
    }
    if (c.kind !== 'main' || s.phase !== 'main' || s.stack.length || s.cur !== c.player || c.options.length < 2) return picks;
    const t0 = performance.now();
    const p = c.player;
    split = null;
    const moves = [picks[0], ...c.options.map((_, i) => i).filter(i => i !== picks[0])].slice(0, maxMoves);
    const seeds = Array.from({ length: worlds }, () => Math.floor(rand() * 2 ** 31));
    const score = moves.map(() => 0);
    const deals = seeds.map(ws => determinise(s, p, ws));
    if (moves.length > 1) for (const [w, ws] of seeds.entries()) {
      const world = deals[w];
      for (const [k, i] of moves.entries()) {
        const d = structuredClone(world);
        step(d, [i]);
        score[k] += playout(d, p, ws + w);
      }
    }
    // The heuristic bot's move (first) wins ties.
    let best = 0;
    for (let k = 1; k < moves.length; k++) if (score[k] > score[best]) best = k;
    // The counters of the attack chosen: the best splits by `counterScore` (the heuristic bot's own first), played out
    // on the same worlds, so a split is judged by the Knock Outs it leads to in later turns.
    const at = deals.map((world, w) => { const d = structuredClone(world); return maxSplits > 1 && toCounters(d, p, moves[best], seeds[w]) ? d : null; });
    const first = at.find(d => d); // a Confused attacker's coin can stop the attack in some worlds
    if (first && first.pending!.options.length > 1) {
      const uids = benchUids(first, p);
      const on = first.pending!.options.map(x => counterTarget(first, first.p[opp(p)].bench[x.v[0]]));
      const splits = counterSplits(countersLeft(first.pending!), on.length).map(put => ({ put, k: counterScore(on, put) }))
        .sort((x, y) => y.k - x.k).slice(0, maxSplits).map(x => new Map(uids.map((u, i) => [u, x.put[i]])));
      const won = splits.map(() => 0);
      for (const [w, d0] of at.entries()) for (const [k, x] of d0 ? splits.entries() : []) {
        const d = structuredClone(d0!);
        place(d, p, x);
        won[k] += playout(d, p, seeds[w] + w);
      }
      let top = 0;
      for (let k = 1; k < splits.length; k++) if (won[k] > won[top]) top = k;
      split = splits[top];
      if (o.stats) {
        o.stats.playouts += at.filter(d => d).length * splits.length;
        o.stats.splits = (o.stats.splits ?? 0) + 1;
        o.stats.lastSplit = Object.fromEntries(split);
        if (top !== 0) o.stats.splitsChanged = (o.stats.splitsChanged ?? 0) + 1;
      }
    }
    if (o.stats) {
      o.stats.decisions++;
      o.stats.playouts += worlds * moves.length;
      o.stats.ms += performance.now() - t0;
      if (best !== 0) o.stats.changed++;
    }
    return [moves[best]];
  };
};
