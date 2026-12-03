// Opponent deck beliefs for search (docs/format-rotation.md): sampled worlds that spread over the decks the opponent
// could be on, given the meta on the game's date, instead of assuming their real list. Each world draws one guessed list
// (src/meta/guess.ts) by its weight and re-deals the opponent's hidden cards from it (determinise's oppList).
import { guessOppLists, pickGuess, type GuessOptions, type OppGuess } from '../meta/guess';
import { buildMeta, type MetaList, type MetaModel } from '../meta/meta';
import { DECKS } from './decks';
import { opp, seenMax } from './engine';
import { determinise } from './sampler';
import type { GameState, PlayerId } from './types';

/**
 * The opponent's cards player `p` has seen (TCGdex keys, one entry per copy), the input to deck guessing. This counts
 * cards seen and since shuffled back into hiding (the most copies of each seen at once, `seenMax`), so evidence isn't
 * forgotten when a hand is reshuffled. The sampler still checks lists against only what is public now.
 */
export function oppSeen(s: GameState, p: PlayerId): string[] {
  return Object.entries(seenMax(s, opp(p))).sort().flatMap(([k, n]) => Array<string>(n).fill(k));
}

/** Guessed lists for the opponent of `p`, from what `p` has seen. */
export function oppGuesses(s: GameState, p: PlayerId, meta: MetaModel, o?: GuessOptions): OppGuess[] {
  return guessOppLists(oppSeen(s, p), meta, o);
}

/** A uniform number in [0, 1) from a seed (murmur3's finaliser), so nearby seeds pick lists independently. */
function unit(seed: number): number {
  let h = (seed ^ 0x5bd1e995) | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32;
}

export interface WorldOptions extends GuessOptions {
  /**
   * With no usable meta lists, deal from the opponent's real list instead of throwing. Off by default: search would
   * then know their exact 60, which inflates self-play and evaluation results without anyone noticing.
   */
  realListFallback?: boolean;
}

/**
 * `n` worlds for search, each with the opponent's hidden cards drawn from a list guessed from the meta. With no lists
 * that can be used (a date before every list) it throws, unless `realListFallback` allows the real list.
 */
export function metaWorlds(s: GameState, p: PlayerId, n: number, seed: number, meta: MetaModel, o: WorldOptions = {}): GameState[] {
  const guesses = s.result === null ? oppGuesses(s, p, meta, o) : [];
  if (s.result === null && !guesses.length && !o.realListFallback) {
    throw new Error(`No meta lists usable on ${meta.date}: import lists, or pass realListFallback to deal from the real list`);
  }
  return Array.from({ length: n }, (_, i) => {
    const g = pickGuess(guesses, unit(seed + i));
    return determinise(s, p, seed + i, g ? { oppList: g.list } : {});
  });
}

/**
 * The simulator's decks as meta lists: Avin's averaged lists of 2026-11-30 (Dragapult, Zoroark) and 2026-12-01 (the
 * rest). A stand-in until tournament lists are imported.
 */
export const SIM_META_LISTS: MetaList[] = Object.entries(DECKS).map(([deck, cards]) => ({
  deck, cards, date: deck === 'dragapult' || deck === 'zoroark' ? '2026-11-30' : '2026-12-01', source: "Avin's lists",
}));

/** A meta model from the simulator's decks, for a game on `date`. */
export const simMeta = (date: string) => buildMeta(SIM_META_LISTS, { date });
