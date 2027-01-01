// The strong bot (docs/simulator.md, "Strong bot"): a look-ahead bot built to win, beside the average-player bots, which
// stay as they are. Like the search bot (searchAgent.ts) it plays candidate moves out to the end on copies of the game
// whose hidden cards are dealt again, with the heuristic bot on both sides, and starts from the heuristic bot's move.
// What differs:
//  - every move on the menu is a candidate. The search bot tries the first 12, and the menu lists attacks and End turn last;
//  - the questions inside a card or an attack are searched too (what to search for, discard, gust, promote), not only the menu;
//  - playouts go where they matter: weak candidates are dropped round by round (sequential halving), and the best one left
//    must beat the heuristic bot's move on fresh deals before it is played.
import { counterScore, countersLeft, counterSplits, counterTarget, heuristicAgent, seeded, type Agent } from './agents';
import { copyGame, knownBottom, knownTop, opp, shuffle, step } from './engine';
import { determinise } from './sampler';
import { benchUids, place, playout } from './searchAgent';
import type { Choice, GameState, PlayerId } from './types';

export interface StrongOptions {
  /** New deals played in each round of the halving (default 6, 6, 12). */
  rounds?: number[];
  /** Fresh deals on which the best move must beat the heuristic bot's (default 24). */
  confirm?: number;
  /** By how many standard errors it must beat it (default 1). */
  margin?: number;
  /** Most candidates at one decision (default 24); past it, the ones listed last are left out, never attacks or End turn. */
  maxMoves?: number;
  /** Search the questions inside cards and attacks too (default true). */
  inside?: boolean;
  stats?: StrongStats;
}
export interface StrongStats {
  /** Decisions searched, moves changed and playouts, by the kind of question. */
  kinds: Record<string, { decisions: number; changed: number; playouts: number }>;
  ms: number;
  /** Questions left to the heuristic bot because a deal couldn't be played on (a hidden card the question holds). */
  failed: number;
}
export const noStrongStats = (): StrongStats => ({ kinds: {}, ms: 0, failed: 0 });

/** Questions whose options are cards by uid; the others name Pokémon by their place in play, or plain numbers. */
const BY_CARD = new Set(['search', 'recon', 'energy']);
/** Questions left to the heuristic bot: which hold more than one kind of thing, or never matter. */
const SKIP = new Set(['first', 'setupActive', 'setupBench', 'main', 'counter', 'order']);

function numbers(x: unknown, out: Set<number>): void {
  if (typeof x === 'number') out.add(x);
  else if (Array.isArray(x)) for (const y of x) numbers(y, out);
  else if (x && typeof x === 'object') for (const y of Object.values(x)) numbers(y, out);
}

/**
 * `determinise` for a question inside a turn: a copy of the game with every card hidden from `p` dealt again, except the
 * deck cards the question shows `p` (its options), which stay where they are. Null when the question shows cards of the
 * opponent's hand, which the deal can't keep apart from the rest.
 */
export function redealAt(s: GameState, p: PlayerId, seed: number): GameState | null {
  const c = s.pending!;
  if (c.kind === 'main') return determinise(s, p, seed);
  const theirs = s.p[opp(p)];
  if (c.kind === 'discard' && c.options.some(o => o.v.some(u => theirs.hand.includes(u)))) return null;
  const d = copyGame(s);
  d.rng = (Math.imul(seed | 0, 0x9e3779b1) ^ s.turn) | 0;
  const me = d.p[p];
  const keep = new Set<number>();
  if (BY_CARD.has(c.kind)) { for (const o of c.options) numbers(o.v, keep); numbers(c.cont.d, keep); }
  const top = knownTop(me).length, bottom = knownBottom(me).length;
  const free = me.deck.flatMap((u, i) => (i < top || i >= me.deck.length - bottom || keep.has(u) ? [] : [i]));
  const mine = [...free.map(i => me.deck[i]), ...(me.prizesSeen ? [] : me.prizes)];
  shuffle(d, mine);
  for (const i of free) me.deck[i] = mine.pop()!;
  if (!me.prizesSeen) me.prizes = mine;
  const them = d.p[opp(p)];
  const seen = new Set(them.shown);
  const hidden = them.hand.filter(u => !seen.has(u)).length;
  const pool = [...them.hand.filter(u => !seen.has(u)), ...them.deck, ...them.prizes];
  shuffle(d, pool);
  them.hand = [...them.shown, ...pool.splice(0, hidden)];
  them.prizes = pool.splice(0, them.prizes.length);
  them.deck = pool;
  them.bottom = [];
  them.top = [];
  return d;
}

/** The answers worth trying: the heuristic bot's first, then every single option, or its answer with one card changed. */
export function candidates(c: Choice, base: number[], max: number): number[][] {
  const out = [base];
  if (c.max === 1) {
    const rest = c.options.map((_, i) => i).filter(i => i !== base[0]);
    // The menu lists attacks and End turn last: when there are too many moves, the middle goes.
    const room = max - 1;
    const kept = rest.length <= room ? rest : [...rest.slice(0, room - 4), ...rest.slice(-4)];
    out.push(...kept.map(i => [i]));
    if (c.min === 0 && base.length && out.length < max) out.push([]);
    return out;
  }
  const key = (picks: number[]) => picks.map(i => c.options[i].label).sort().join('|');
  const seen = new Set([key(base)]);
  const add = (picks: number[]) => {
    if (picks.length < c.min || picks.length > c.max || seen.has(key(picks)) || out.length >= max) return;
    seen.add(key(picks));
    out.push(picks);
  };
  const others = c.options.map((_, i) => i).filter(i => !base.includes(i));
  for (const o of others) add([...base, o]);
  for (let k = base.length - 1; k >= 0; k--) for (const o of others) add(base.map((b, j) => (j === k ? o : b)));
  for (let k = 0; k < base.length; k++) add(base.filter((_, j) => j !== k));
  return out;
}

export const strongAgent = (seed: number, o: StrongOptions = {}): Agent => {
  const base = heuristicAgent(seed);
  const rand = seeded(seed ^ 0x2f6e2b1);
  const rounds = o.rounds ?? [6, 6, 12], confirm = o.confirm ?? 24, margin = o.margin ?? 1, maxMoves = o.maxMoves ?? 24;
  const inside = o.inside ?? true;
  let split: Map<number, number> | null = null;

  /** The best of `n` candidates (0 is the heuristic bot's): `play(world, k)` makes candidate k's move on a copy. */
  const search = (s: GameState, p: PlayerId, n: number, play: (d: GameState, k: number) => void): { best: number; playouts: number } => {
    let playouts = 0;
    const result = (world: GameState, k: number, ws: number) => {
      const d = copyGame(world);
      play(d, k);
      playouts++;
      if (d.result !== null && (p === 0 ? d.result : 1 - d.result) === 1) wonNow[k]++;
      return playout(d, p, ws);
    };
    const deal = () => { const ws = Math.floor(rand() * 2 ** 31), world = redealAt(s, p, ws); if (!world) throw new Error('No deal'); return { ws, world }; };
    const score = Array<number>(n).fill(0);
    // Deals on which the move itself won the game, with nothing left to play.
    const wonNow = Array<number>(n).fill(0);
    let left = Array.from({ length: n }, (_, k) => k);
    for (const [round, worlds] of rounds.entries()) {
      for (let w = 0; w < worlds; w++) {
        const { ws, world } = deal();
        for (const k of left) score[k] += result(world, k, ws);
      }
      // A move that wins the game now is played now: when the other moves win their playouts too, their scores tie.
      const win = round || !worlds ? -1 : wonNow.indexOf(worlds);
      if (win >= 0) return { best: win, playouts };
      left.sort((a, b) => score[b] - score[a] || a - b);
      if (score[left[0]] === score[left[left.length - 1]]) return { best: 0, playouts }; // nothing to choose between
      left = left.slice(0, Math.max(2, Math.ceil(left.length / 2)));
      if (!left.includes(0)) left.push(0); // the move to beat stays in
    }
    const best = left.filter(k => k !== 0).sort((a, b) => score[b] - score[a] || a - b)[0];
    if (best === undefined || score[best] <= score[0]) return { best: 0, playouts };
    let net = 0, sq = 0;
    for (let w = 0; w < confirm; w++) {
      const { ws, world } = deal();
      const diff = result(world, best, ws) - result(world, 0, ws);
      net += diff; sq += diff * diff;
    }
    return { best: confirm && (net <= 0 || net * net < margin * margin * sq) ? 0 : best, playouts };
  };
  const count = (kind: string, r: { best: number; playouts: number }, t0: number) => {
    if (!o.stats) return;
    const k = (o.stats.kinds[kind] ??= { decisions: 0, changed: 0, playouts: 0 });
    k.decisions++; k.playouts += r.playouts; if (r.best) k.changed++;
    o.stats.ms += performance.now() - t0;
  };

  return (s, c) => {
    const picks = base(s, c), p = c.player;
    const t0 = performance.now();
    if (c.kind === 'counter') {
      const uids = benchUids(s, p);
      if (!split && c.options.length > 1) {
        const on = c.options.map(x => counterTarget(s, s.p[opp(p)].bench[x.v[0]]));
        const splits = counterSplits(countersLeft(c), on.length).map(put => ({ put, k: counterScore(on, put) }))
          .sort((x, y) => y.k - x.k).slice(0, maxMoves).map(x => new Map(uids.map((u, i) => [u, x.put[i]])));
        try {
          const r = search(s, p, splits.length, (d, k) => place(d, p, splits[k]));
          split = splits[r.best];
          count('counter', r, t0);
        } catch { if (o.stats) o.stats.failed++; }
      }
      const i = split ? uids.findIndex(u => (split!.get(u) ?? 0) > 0) : -1;
      if (i < 0) return picks;
      split!.set(uids[i], split!.get(uids[i])! - 1);
      return [i];
    }
    split = null;
    const main = c.kind === 'main';
    if (main ? s.phase !== 'main' || s.stack.length > 0 || s.cur !== p : !inside || SKIP.has(c.kind) || s.phase === 'setup') return picks;
    if (c.options.length < 2 && !(c.min === 0 && c.options.length)) return picks;
    const tries = candidates(c, picks, maxMoves);
    if (tries.length < 2) return picks;
    try {
      const r = search(s, p, tries.length, (d, k) => step(d, main ? [sameMove(c, d.pending!, tries[k][0])] : tries[k]));
      count(c.kind, r, t0);
      return tries[r.best];
    } catch {
      // A question whose continuation holds a card the deal moved: the heuristic bot answers it.
      if (o.stats) o.stats.failed++;
      return picks;
    }
  };
};

/** Where option `i` of the menu is on a dealt copy's menu (the same place: a player's own menu holds no hidden card). */
function sameMove(c: Choice, d: Choice, i: number): number {
  if (d.options[i]?.label === c.options[i].label) return i;
  const j = d.options.findIndex(x => x.label === c.options[i].label);
  if (j < 0) throw new Error(`${c.options[i].label} isn't on the dealt copy's menu`);
  return j;
}
