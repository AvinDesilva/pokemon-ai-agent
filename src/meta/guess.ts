// Guessing the opponent's 60 cards from what they've shown (docs/format-rotation.md). Each meta list is a candidate,
// weighed by how much the meta plays it and by how well it explains the cards seen; each is then patched to hold every
// seen card in the exact printing seen, which the hidden-card sampler requires (src/sim/sampler.ts oppList). Search
// draws a list per sampled world, so worlds spread over the decks the opponent could be on rather than betting on one.
//
// It reads only cards the user has seen. Hidden cards never enter, so a guess can't leak them.
import { cardByKey } from '../engine/cards';
import { canonical, type MetaModel } from './meta';

export interface OppGuess {
  /** 60 TCGdex keys: the candidate list, patched to hold every seen card. */
  list: string[];
  /** Posterior weight (all guesses sum to 1). */
  w: number;
  deck?: string;
  /** Seen copies the candidate list didn't have (added by the patch). */
  missing: number;
}

export interface GuessOptions {
  /** How much each seen copy the list doesn't have lowers its weight (default 0.05: a ladder list may differ by a tech). */
  miss?: number;
  /** Keep this many guesses, heaviest first (default 8). */
  top?: number;
}

const tally = (keys: string[]) => {
  const m = new Map<string, number>();
  for (const k of keys) m.set(canonical(k), (m.get(canonical(k)) ?? 0) + 1);
  return m;
};

/**
 * Candidate opponent lists for the cards of theirs seen so far (`seen`: TCGdex keys, one per copy seen, the most seen at
 * once). Empty when the model has no lists; the caller then falls back to its old guess.
 */
export function guessOppLists(seen: string[], meta: MetaModel, o: GuessOptions = {}): OppGuess[] {
  const miss = o.miss ?? 0.05;
  const want = tally(seen);
  // Weigh every list first, then patch only the ones kept.
  const guesses = meta.lists.map(({ list, w }) => {
    const have = tally(list.cards);
    let missing = 0;
    for (const [c, n] of want) missing += Math.max(0, n - (have.get(c) ?? 0));
    return { list, w: w * miss ** missing, missing };
  }).filter(g => g.w > 0).sort((a, b) => b.w - a.w).slice(0, o.top ?? 8)
    .map(g => ({ list: patch(g.list.cards, seen, meta), w: g.w, deck: g.list.deck, missing: g.missing }));
  const total = guesses.reduce((n, g) => n + g.w, 0);
  return guesses.map(g => ({ ...g, w: g.w / total }));
}

// Deck-building rules a patch must keep: one ACE SPEC, one Radiant Pokémon, four copies of a name (Basic Energy aside).
const isAce = (k: string) => { const c = cardByKey(k); return c?.s === 'T' && !!c.ace; };
const isRadiant = (k: string) => /^Radiant /.test(cardByKey(k)?.n ?? '');
const nameOf = (k: string) => cardByKey(k)?.n ?? k;
const isBasicEnergy = (k: string) => { const c = cardByKey(k); return c?.s === 'E' && c.k === 'Basic'; };

/**
 * The list with every seen card in it, in the printing seen. Each copy it lacks replaces a card the list can't keep
 * beside it (its own ACE SPEC for a seen ACE SPEC, its Radiant for a seen Radiant, a fifth copy of the name), else the
 * card the meta plays least (the list's most fringe tech). A seen card is never cut.
 */
export function patch(list: string[], seen: string[], meta: MetaModel): string[] {
  const out = [...list];
  const need = tally(seen);
  // Seen printings first: a seen copy takes the place of the list's copy of the same card.
  const byCard = new Map<string, string[]>();
  for (const k of seen) byCard.set(canonical(k), [...(byCard.get(canonical(k)) ?? []), k]);
  const used = new Map<string, number>();
  // Slots holding a seen card: never cut, or the list would lose a card the sampler must find.
  const kept = new Set<number>();
  for (let i = 0; i < out.length; i++) {
    const c = canonical(out[i]);
    const keys = byCard.get(c);
    const u = used.get(c) ?? 0;
    if (keys && u < keys.length) { out[i] = keys[u]; used.set(c, u + 1); kept.add(i); }
  }
  /** The least-played slot that `ok` allows, never a seen card's. */
  const cheapest = (ok: (k: string, i: number) => boolean) => {
    const counts = tally(out);
    let cut = -1; let worst = Infinity;
    out.forEach((k, i) => {
      if (kept.has(i) || !ok(k, i)) return;
      if ((counts.get(canonical(k)) ?? 0) <= (need.get(canonical(k)) ?? 0)) return;
      const share = meta.card(k).share;
      if (share < worst) { worst = share; cut = i; }
    });
    return cut;
  };
  for (const [c, keys] of byCard) {
    for (let u = used.get(c) ?? 0; u < keys.length; u++) {
      const k = keys[u];
      const name = nameOf(k);
      let cut = -1;
      if (isAce(k)) cut = cheapest(isAce);
      if (cut < 0 && isRadiant(k)) cut = cheapest(isRadiant);
      if (cut < 0 && !isBasicEnergy(k) && out.filter(x => nameOf(x) === name).length >= 4) cut = cheapest(x => nameOf(x) === name);
      if (cut < 0) cut = cheapest(() => true);
      if (cut < 0) throw new Error('Seen cards fill more than the list');
      out[cut] = k;
      kept.add(cut);
    }
  }
  return out;
}

/** One guess drawn by weight, with `r` a uniform number in [0, 1). */
export function pickGuess(guesses: OppGuess[], r: number): OppGuess | undefined {
  let acc = 0;
  for (const g of guesses) { acc += g.w; if (r < acc) return g; }
  return guesses.at(-1);
}
