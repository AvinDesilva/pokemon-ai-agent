// What Budew's Item lock is worth (docs/item-lock-value.md), measured with the simulator's bots. Each time a bot uses
// Itchy Pollen, the game is copied at the moment the lock begins and the copies are played out by the same bots on the
// same shuffles:
//   - lock: as it happened;
//   - free: the opponent may play Items after all (everything else about Budew's attack stays, its 10 damage too);
//   - prize: as `lock`, but the attacking side has also just taken one Prize card.
// lock − free is what the lock adds to the chance to win; prize − lock is what a Prize card adds from the same positions.
// Their ratio puts the lock on the engine's scale, where a Prize card is W.prizes points (src/engine/policy.ts).
import { cardByKey } from '../engine/cards';
import { heuristicAgent } from './agents';
import { mainOptions, opp, step } from './engine';
import { newGame } from './index';
import type { GameState, PlayerId } from './types';

/** What a player did in one turn. */
export interface TurnUse { items: number; evolved: number; supporter: number; attacked: number; prizes: number }

export interface LockEvent {
  /** Which game it came from: a game's locks aren't independent, so margins are taken over games. */
  game: number;
  /** The locked player's own turn number (2 = their second turn of the game). */
  turn: number;
  /** Item cards in the locked player's hand as the turn begins. */
  held: number;
  /** The locking side's result in each copy: 1 win, 0 loss, 0.5 draw. */
  lock: number; free: number; prize: number;
  /** The locked player's turn, as it went under the lock and without it. */
  used: { lock: TurnUse; free: TurnUse };
}

/** A copy in which the player whose turn it is may play Items after all. */
export function withoutLock(s: GameState): GameState {
  const d = structuredClone(s);
  d.itemLock[d.cur] = -1;
  if (d.pending?.kind === 'main') d.pending = { ...d.pending, options: mainOptions(d) };
  return d;
}

/** A copy in which player `p` has just taken one more Prize card. Null when it would be their last (the game would be over). */
export function withPrize(s: GameState, p: PlayerId): GameState | null {
  if (s.p[p].prizes.length < 2) return null;
  const d = structuredClone(s);
  d.p[p].hand.push(d.p[p].prizes.pop()!);
  return d;
}

const cardOf = (s: GameState, uid: number) => cardByKey(s.keys[uid]);
const isTrainer = (s: GameState, uid: number, k: string) => { const c = cardOf(s, uid); return c?.s === 'T' && c.k === k; };

/** Plays `s` out with fresh bots. Returns the result from `p`'s side and what the player to move did with this turn. */
export function playOn(s: GameState, p: PlayerId, seed: number): { result: number; used: TurnUse } {
  const agents = [heuristicAgent(seed * 2 + 1), heuristicAgent(seed * 2 + 2)];
  const { turn, cur } = s, prizes = s.p[cur].prizes.length;
  const used: TurnUse = { items: 0, evolved: 0, supporter: 0, attacked: 0, prizes: 0 };
  for (let n = 0; s.result === null && s.pending; n++) {
    if (n > 50_000) throw new Error('Too many decisions in one game');
    const c = s.pending, picks = agents[c.player](s, c), here = s.turn === turn;
    if (here && c.kind === 'main') {
      const { label, v } = c.options[picks[0]];
      if (label.startsWith('Play ')) { used.items += +isTrainer(s, v[1], 'Item'); used.supporter += +isTrainer(s, v[1], 'Supporter'); }
      else if (label.startsWith('Evolve ')) used.evolved++;
      else if (label.startsWith('Attack: ')) used.attacked = 1;
    }
    step(s, picks);
    // The turn's Knock Outs are paid out within the step that ends it.
    if (here) used.prizes = Math.max(used.prizes, prizes - s.p[cur].prizes.length);
  }
  const r = s.result ?? 0.5;
  return { result: p === 0 ? r : 1 - r, used };
}

/** One game between two lists; an event for each Itchy Pollen either side of it lands with the game still going. */
export function lockEvents(deckA: string[], deckB: string[], seed: number, locker: PlayerId): LockEvent[] {
  const s = newGame({ deckA, deckB, seed });
  const agents = [heuristicAgent(seed * 2 + 1), heuristicAgent(seed * 2 + 2)];
  const q = opp(locker), out: LockEvent[] = [];
  for (let n = 0; s.result === null && s.pending; n++) {
    if (n > 50_000) throw new Error('Too many decisions in one game');
    const before = s.itemLock[q];
    step(s, agents[s.pending.player](s, s.pending));
    // The step that attacks also ends the turn, so the lock is first seen as the locked turn begins.
    if (s.itemLock[q] === before || s.itemLock[q] !== s.turn || s.cur !== q || s.result !== null || s.pending?.kind !== 'main') continue;
    const prized = withPrize(s, locker);
    if (!prized) continue;
    const play = (d: GameState) => playOn(d, locker, seed + 500_000_000 + s.turn);
    const lock = play(structuredClone(s)), free = play(withoutLock(s)), prize = play(prized);
    out.push({
      game: seed, turn: Math.ceil(s.turn / 2), held: s.p[q].hand.filter(u => isTrainer(s, u, 'Item')).length,
      lock: lock.result, free: free.result, prize: prize.result, used: { lock: lock.used, free: free.used },
    });
  }
  return out;
}

export interface Estimate { mean: number; lo: number; hi: number }
export interface LockValue {
  events: number; games: number;
  /** Added to the chance to win: by the lock, and by a Prize card from the same positions. */
  lock: Estimate; prize: Estimate;
  /** The lock's worth in Prize cards (lock / prize). */
  ratio: Estimate;
}

/** The lock's value over some events, with 95% intervals from resampling whole games. */
export function lockValue(events: LockEvent[], resamples = 1000, seed = 1): LockValue {
  const by = new Map<number, [number, number, number]>();
  for (const e of events) {
    const g = by.get(e.game) ?? [0, 0, 0];
    by.set(e.game, [g[0] + 1, g[1] + e.lock - e.free, g[2] + e.prize - e.lock]);
  }
  const rows = [...by.values()];
  const of = (pick: () => Iterable<[number, number, number]>) => {
    let n = 0, l = 0, z = 0;
    for (const r of pick()) { n += r[0]; l += r[1]; z += r[2]; }
    return [l / n, z / n, l / z];
  };
  let x = seed >>> 0;
  const rand = () => { x = (x + 0x6d2b79f5) >>> 0; let t = Math.imul(x ^ (x >>> 15), 1 | x); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
  const point = of(() => rows);
  const boots = Array.from({ length: resamples }, () => of(function* () { for (let i = 0; i < rows.length; i++) yield rows[Math.floor(rand() * rows.length)]; }));
  const est = (k: number): Estimate => {
    const v = boots.map(b => b[k]).sort((a, b) => a - b);
    return { mean: point[k], lo: v[Math.floor(0.025 * v.length)], hi: v[Math.ceil(0.975 * v.length) - 1] };
  };
  return { events: events.length, games: rows.length, lock: est(0), prize: est(1), ratio: est(2) };
}
