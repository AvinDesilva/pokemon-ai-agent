// The hidden-card sampler (determiniser) for search under hidden information (docs/simulator.md, "Sampling hidden
// cards"). The simulator's state knows every card; a player doesn't. `determinise(s, p, seed)` returns a copy of the
// game in which every card player `p` can't see has been re-dealt at random among the places it could be, so search
// can play on the copy without peeking at real draws, Prize cards or the opponent's hand.
//
// What stays fixed is exactly what `observe(s, p)` shows: both boards and discard piles, the Stadium, p's hand, the
// cards in the opponent's hand that p has seen, p's Prize cards once p has looked through their deck, and the cards p
// put on the top or bottom of their deck. Everything else (p's deck order, p's unseen Prize cards, the opponent's deck, Prize
// cards and unseen hand) is shuffled together per player and dealt back into zones of the same sizes. The random seed
// in the state is replaced too, or search would know the outcome of future shuffles and coin flips.
//
// Each sample is uniform over the deals consistent with what p has seen. It doesn't weigh deals by how the opponent
// played (a player holding Boss's Orders would likely have used it); that belief model is the engine policy's to add,
// and it plugs in as `oppList` today (a guessed deck list) or as weights over samples later.
import { cardByKey } from '../engine/cards';
import { cardsOf, knownBottom, knownTop, mainOptions, opp, shuffle } from './engine';
import type { GameState, Player, PlayerId } from './types';

export interface DeterminiseOptions {
  /**
   * The opponent's 60-card list as `p` believes it (TCGdex keys). Defaults to their real list, which is what a player
   * facing a known archetype assumes. With a guess, the opponent's hidden cards become the guess minus every card of
   * theirs `p` has seen; it throws if the guess can't explain what has been seen.
   */
  oppList?: string[];
}

/** Every card of a player's that the other player can see: in play, in the discard pile, a Stadium, revealed in the hand. */
export function publicCards(s: GameState, owner: PlayerId): number[] {
  const pl = s.p[owner];
  return [
    ...(pl.active ? cardsOf(pl.active) : []), ...pl.bench.flatMap(cardsOf), ...pl.discard, ...pl.shown,
    ...(s.stadium?.owner === owner ? [s.stadium.uid] : []),
  ];
}

/** The uids in `hand` that aren't in `shown` (each shown uid accounts for one copy in the hand). */
function unseen(hand: number[], shown: number[]): number[] {
  const seen = new Set(shown);
  return hand.filter(u => !seen.has(u));
}

/**
 * A copy of `s` with every card hidden from player `p` re-dealt at random. Call it at a main-menu decision (the one
 * place search branches from); other questions can list hidden cards as options, which a re-deal would invalidate.
 */
export function determinise(s: GameState, p: PlayerId, seed: number, o: DeterminiseOptions = {}): GameState {
  if (s.result !== null) return structuredClone(s);
  if (s.phase !== 'main' || s.pending?.kind !== 'main' || s.stack.length) {
    throw new Error('determinise works at a main-menu decision (other questions can list hidden cards)');
  }
  const d = structuredClone(s);
  delete d.log;
  // A fresh random stream: the real one would tell search the outcome of every future shuffle and flip.
  d.rng = (Math.imul(seed | 0, 0x9e3779b1) ^ s.turn) | 0;

  // ---- p's own cards: the hand is known; the deck order (bar the known bottom) and unseen Prize cards are not.
  const me = d.p[p];
  const bottom = knownBottom(me);
  const known = knownTop(me);
  const deckTop = me.deck.slice(known.length, me.deck.length - bottom.length);
  if (me.prizesSeen) {
    shuffle(d, deckTop);
  } else {
    const pool = [...deckTop, ...me.prizes];
    shuffle(d, pool);
    me.prizes = pool.splice(0, me.prizes.length);
    deckTop.splice(0, deckTop.length, ...pool);
  }
  me.deck = [...known, ...deckTop, ...bottom];
  me.bottom = bottom;
  me.top = known;

  // ---- The opponent's cards: only what p has seen of their hand stays; the rest of the hand, the deck and the Prize
  // cards are one pool.
  const q = opp(p);
  const them: Player = d.p[q];
  const hidden = unseen(them.hand, them.shown);
  const pool = [...hidden, ...them.deck, ...them.prizes];
  if (o.oppList) relabel(d, q, pool, o.oppList);
  shuffle(d, pool);
  them.hand = [...them.shown, ...pool.splice(0, hidden.length)];
  them.prizes = pool.splice(0, them.prizes.length);
  them.deck = pool;
  // p doesn't know what the opponent knows about their own deck; in this world the opponent hasn't seen it either.
  them.bottom = [];
  them.top = [];

  // The menu's options name cards in the hand of the player to act, which may have just been re-dealt.
  d.pending = { ...d.pending!, options: mainOptions(d) };
  return d;
}

/**
 * Gives the opponent's hidden cards (`pool`) the keys a guessed deck list leaves once every card of theirs that p has
 * seen is taken out. The uids stay; only what they are changes (keys live in the copied state, not the card data).
 */
function relabel(d: GameState, q: PlayerId, pool: number[], list: string[]) {
  if (list.length !== 60) throw new Error(`oppList has ${list.length} cards, not 60`);
  const left = new Map<string, number>();
  for (const k of list) {
    if (!cardByKey(k)) throw new Error(`No card ${k} in the card data`);
    left.set(k, (left.get(k) ?? 0) + 1);
  }
  for (const u of publicCards(d, q)) {
    const k = d.keys[u];
    const n = left.get(k) ?? 0;
    if (n <= 0) throw new Error(`oppList can't explain a seen ${k}`);
    left.set(k, n - 1);
  }
  const keys = [...left].flatMap(([k, n]) => Array<string>(n).fill(k));
  if (keys.length !== pool.length) throw new Error(`oppList leaves ${keys.length} hidden cards, not ${pool.length}`);
  d.keys = [...d.keys];
  pool.forEach((u, i) => { d.keys[u] = keys[i]; });
}

/** `n` determinised copies (seeds seed, seed+1, ...): the worlds a search averages over. */
export function sampleWorlds(s: GameState, p: PlayerId, n: number, seed: number, o: DeterminiseOptions = {}): GameState[] {
  return Array.from({ length: n }, (_, i) => determinise(s, p, seed + i, o));
}
