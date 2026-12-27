// The opponent's card counts (docs/engine-evaluation-roadmap.md, Phase C). Strong players count what the opponent has
// left: "they're out of Boss", "no Fire left". This file holds a starting count per deck type and, from it, a ledger of
// what the opponent may still hold or draw at the start of a turn.
// - Starting counts: the deck types below, from Limitless. Each is a starting value, not a fact: ladder lists differ.
// - Deck type: named only from Pokemon the opponent had shown before the turn (never from later in the log).
// - Cards left: the starting count (raised to the most copies the game has shown at once) less the copies visible now
//   (their known hand, board and discard pile). Zero means zero: a card their deck type doesn't play is not there.
// - Known hand: cards the log named going to their hand (a search: "Opp drew Boss's Orders") stay known until played,
//   discarded or shuffled away. The cards they drew without the log naming them are the unknown part of the hand.
// - Without a deck type, the counts are the engine's old defaults: about 3 gusts and 12 Energy, of whatever type helps.
// Review this file at each rotation, and when a new Regional changes the lists.
import { trainer, pokemon, canPay, energyOn, givesType, type TypeLetter } from './cards';
import { isGust } from './format';
import { type Side, visibleCounts } from './game';
import { type Stadium, exactCounterKO, discardAttack } from './effects';

export interface DeckPrior {
  key: string;
  name: string;
  /** Pokemon that name the deck on their own: its main attackers and their evolution lines, which other decks don't play. */
  main: string[];
  /** Pokemon that together, all of them shown, name the deck though each alone doesn't (Applin with Teal Mask Ogerpon
   *  ex). Only pairs specific to the deck: common staples (Latias ex, Lillie's Clefairy ex) never name one. */
  combos: string[][];
  /** Copies of each card the engine reasons about (gusts, Energy, switching, Stadiums, recovery, disruption). Averages
   *  may be fractional. A card not listed is taken to be absent unless the game shows it. */
  cards: Record<string, number>;
  source: string;
}

const LAIC = 'Limitless, LAIC 2026-27 São Paulo (2026-11-20)';

/**
 * Starting counts per deck type. Order breaks ties in deckTypeOf. Only the roles above are listed; the engine uses gusts
 * and Energy so far (the rest is for later phases).
 */
export const DECKS: DeckPrior[] = [
  {
    key: 'dragapult', name: 'Dragapult ex', main: ['Dragapult ex', 'Drakloak', 'Dreepy'], combos: [],
    cards: {
      "Boss's Orders": 3, 'Basic Fire Energy': 3, 'Basic Psychic Energy': 3, 'Basic Darkness Energy': 2.4,
      'Risky Ruins': 1.8, "Team Rocket's Watchtower": 0.2, 'Jamming Tower': 0.1, 'Night Stretcher': 2.9, Judge: 1,
      'Unfair Stamp': 1, 'Special Red Card': 0.1, 'Crushing Hammer': 3.8, Crispin: 2,
    },
    source: `${LAIC}: averages over 109 lists`,
  },
  {
    key: 'zoroark', name: "N's Zoroark ex", main: ["N's Zoroark ex", "N's Zorua"], combos: [],
    cards: {
      "Boss's Orders": 3, 'Basic Darkness Energy': 8, "Team Rocket's Watchtower": 2, 'Gravity Mountain': 1, "N's Castle": 1,
      'Night Stretcher': 2, Judge: 2, 'Special Red Card': 1,
    },
    source: `${LAIC}: the 1st-place list (47 lists in the event)`,
  },
  {
    key: 'hydrapple', name: 'Hydrapple ex', main: ['Hydrapple ex', 'Dipplin'], combos: [['Applin', 'Teal Mask Ogerpon ex']],
    cards: {
      "Boss's Orders": 2, 'Basic Grass Energy': 13, 'Forest of Vitality': 3, 'Night Stretcher': 2, Judge: 1, 'Unfair Stamp': 1,
    },
    source: `${LAIC}: the 29th-place list (23 lists in the event)`,
  },
  {
    key: 'crustle', name: 'Crustle', main: ['Crustle', 'Dwebble'], combos: [],
    cards: {
      "Boss's Orders": 4, 'Basic Fighting Energy': 1, 'Growing Grass Energy': 4, 'Mist Energy': 4, 'Spiky Energy': 3,
      Switch: 2, 'Festival Grounds': 1, 'Prism Tower': 1, 'Lumiose City': 1, "Xerosic's Machinations": 1,
    },
    source: `${LAIC}: the 11th-place list (24 lists in the event)`,
  },
  {
    key: 'basics', name: 'Mega Kangaskhan ex box', main: ['Mega Kangaskhan ex'], combos: [],
    cards: {
      "Boss's Orders": 2, 'Basic Grass Energy': 6, 'Basic Lightning Energy': 2, 'Basic Fighting Energy': 2,
      'Basic Psychic Energy': 2, 'Basic Water Energy': 1, 'Energy Switch': 4, Crispin: 4, 'Area Zero Underdepths': 2,
      'Night Stretcher': 2, Judge: 1, 'Special Red Card': 1,
    },
    source: `${LAIC}: the 12th-place list (54 lists in the event)`,
  },
];

/** The old defaults, used without a deck type: about 3 gusts (at least 1 until 4 are seen) and 12 Energy (at least 2). */
export const DEFAULT_COUNTS = { gusts: 3, gustsMax: 4, energy: 12, energyMin: 2 };

/**
 * The opponent's deck type from their Pokemon seen as of the start of the turn under review (`seen`). A deck is named by
 * one of its main Pokemon, or by one of its combos shown whole. Shared techs and staples (Lillie's Clefairy ex, Latias ex,
 * a lone Applin) name nothing, however many show, since a wrong deck type would zero out cards the real deck plays. The
 * deck with more main Pokemon shown wins, then one named by a combo, then the earlier one. Null until one is named.
 */
export function deckTypeOf(seen: Record<string, number>): DeckPrior | null {
  let best: DeckPrior | null = null; let most = 0;
  for (const d of DECKS) {
    const has = (p: string) => (seen[p] ?? 0) > 0;
    const main = d.main.filter(has).length;
    const combo = d.combos.some(c => c.every(has));
    if (!main && !combo) continue;
    const score = 10 * main + (combo ? 1 : 0);
    if (score > most) { best = d; most = score; }
  }
  return best;
}

export const isEnergyCard = (c: string) => /energy$/i.test(c) && !trainer(c);
const BASIC_KINDS = ['Grass', 'Fire', 'Water', 'Lightning', 'Psychic', 'Fighting', 'Darkness', 'Metal'].map(t => `Basic ${t} Energy`);

/** What the opponent may hold or draw: their deck type's cards left among the cards the log hasn't named. */
export interface OppCards {
  deck: DeckPrior | null;
  /** With a deck type: copies of each card still among the unknown cards (deck, Prize cards, unnamed hand cards). */
  left: Record<string, number>;
  /** Cards the log hasn't named: deck + Prize cards + unnamed hand cards. */
  unknown: number;
  handKnown: string[];
  handUnknown: number;
  /** Copies of each card in play, discarded or taken from the Prize cards at the start of the turn: a Pokémon the user's
   *  line Knocks Out is still among them. */
  out: Record<string, number>;
  /** Without a deck type: gusts and Energy shown so far (most at once), for the old defaults. */
  shownGusts: number;
  shownEnergy: number;
  /** Claw of Darkness took the gust they showed: the unnamed hand cards hold no gust. */
  noHiddenGust?: boolean;
}

/** The ledger for `side` as it stands (the opponent at the start of the turn under review). */
export function oppCards(side: Side, stadium: Stadium, deck: DeckPrior | null): OppCards {
  const vis = visibleCounts(side, stadium);
  const left: Record<string, number> = {};
  if (deck) {
    for (const c of new Set([...Object.keys(deck.cards), ...Object.keys(side.seen)])) {
      const n = Math.max(deck.cards[c] ?? 0, side.seen[c] ?? 0) - (vis[c] ?? 0);
      if (n > 0) left[c] = n;
    }
  }
  const out = { ...vis };
  for (const c of side.handKnown) out[c]--;
  const shown = (f: (c: string) => boolean) => Object.entries(side.seen).reduce((n, [c, v]) => n + (f(c) ? v : 0), 0);
  return {
    deck, left, unknown: Math.max(1, side.deck + side.handUnknown + side.prizesLeft),
    handKnown: [...side.handKnown], handUnknown: side.handUnknown, out,
    shownGusts: shown(isGust), shownEnergy: shown(isEnergyCard),
  };
}

/** P(at least one of `g` special cards among `k` drawn from `n`): hypergeometric, for a fractional `g` too. */
export function pAny(n: number, g: number, k: number): number {
  if (g <= 0 || k <= 0 || n <= 0) return 0;
  let none = 1;
  for (let i = 0; i < Math.min(k, n); i++) none *= Math.max(0, (n - g - i) / (n - i));
  return 1 - none;
}

/**
 * P(at least `m` of `g` special cards among `k` drawn from `n`), for a fractional `g` too: each draw is special with
 * chance (specials still undrawn) / (cards still undrawn).
 */
export function pAtLeast(n: number, g: number, k: number, m: number): number {
  if (m <= 0) return 1;
  if (m === 1) return pAny(n, g, k);
  let p = Array(m + 1).fill(0); p[0] = 1;
  for (let i = 0; i < Math.min(k, n); i++) {
    const q = p.slice();
    for (let s = 0; s < m; s++) {
      const hit = Math.min(1, Math.max(0, (g - s) / (n - i)));
      q[s] -= p[s] * hit; q[s + 1] += p[s] * hit;
    }
    p = q;
  }
  return p[m];
}

/** Gusts among the unknown cards. */
export function gustsLeft(o: OppCards): number {
  if (o.deck) return Object.entries(o.left).reduce((n, [c, v]) => n + (isGust(c) ? v : 0), 0);
  return o.shownGusts >= DEFAULT_COUNTS.gustsMax ? 0 : Math.max(1, DEFAULT_COUNTS.gusts - o.shownGusts);
}

/** Odds they can gust next turn: one they are known to hold, or one among their unnamed hand cards and next draw. */
export function gustChance(o: OppCards): number {
  if (o.handKnown.some(isGust)) return 1;
  return pAny(o.unknown, gustsLeft(o), (o.noHiddenGust ? 0 : o.handUnknown) + 1);
}

/** Energy cards they could attach next turn: with a deck type, those left or known in hand; else any Basic Energy. */
export function energyKinds(o: OppCards): string[] {
  if (!o.deck) return BASIC_KINDS;
  return [...new Set([...Object.keys(o.left).filter(isEnergyCard), ...o.handKnown.filter(isEnergyCard)])];
}

/** Odds they hold `m` (1 by default) of these Energy cards next turn: known in hand, or among the unnamed hand cards and
 *  next draw. `share`: with no deck type, the part of their Energy taken to be of these kinds. */
export function energyChance(o: OppCards, kinds: string[], m = 1, share = 1): number {
  const need = m - o.handKnown.filter(c => kinds.includes(c)).length;
  if (need <= 0) return 1;
  const e = o.deck
    ? kinds.reduce((n, c) => n + (o.left[c] ?? 0), 0)
    : kinds.length ? Math.max(DEFAULT_COUNTS.energyMin, DEFAULT_COUNTS.energy - o.shownEnergy) * share : 0;
  return pAtLeast(o.unknown, e, o.handUnknown + 1, need);
}

/** After a card gives them a new random hand of `n`: the hand they knew goes back among the unknown cards (both the
 *  copies left and the size of the pool they are drawn from). */
export function refreshHand(o: OppCards, n: number): OppCards {
  const left = { ...o.left };
  if (o.deck) for (const c of o.handKnown) left[c] = (left[c] ?? 0) + 1;
  // Without a deck type the old defaults count down from what was shown: the known hand's gusts and Energy are shown no
  // longer.
  const back = (f: (c: string) => boolean) => o.handKnown.filter(f).length;
  return {
    ...o, left, unknown: o.unknown + o.handKnown.length, handKnown: [], handUnknown: n, noHiddenGust: false,
    shownGusts: Math.max(0, o.shownGusts - back(isGust)), shownEnergy: Math.max(0, o.shownEnergy - back(isEnergyCard)),
  };
}

/**
 * After the user's attack reveals their hand and discards `card` from it (Claw of Darkness). The user saw the whole hand
 * but the log names only some of it, so every outcome makes one assumption: the unnamed cards hold no gust the user would
 * rather have taken (noHiddenGust). A card they were known to hold leaves the known hand. Otherwise it is one of the
 * unnamed cards: `card` when the log names it as discarded (the user's own line), or undefined for "an unnamed card" (an
 * engine line), which removes a card the engine doesn't count.
 */
export function discardFromHand(o: OppCards, card?: string): OppCards {
  const i = card === undefined ? -1 : o.handKnown.indexOf(card);
  if (i >= 0) return { ...o, handKnown: o.handKnown.filter((_, j) => j !== i), out: { ...o.out, [card!]: (o.out[card!] ?? 0) + 1 }, noHiddenGust: true };
  // No unnamed card to take (an empty hand): nothing leaves it.
  if (o.handUnknown <= 0) return { ...o, noHiddenGust: true };
  const left = { ...o.left };
  if (card && left[card]) left[card] = Math.max(0, left[card] - 1);
  return { ...o, left, unknown: Math.max(1, o.unknown - 1), handUnknown: Math.max(0, o.handUnknown - 1), noHiddenGust: true };
}

/**
 * Everything the odds read from the ledger (gustChance, energyChance, energyKinds, and replyEvolutions in policy.ts): two ledgers with
 * the same key give the same odds for every attacker, so a line scored with one needn't be scored again with the other.
 */
export function oddsKey(o: OppCards): string {
  const held = o.handKnown.filter(c => isGust(c) || isEnergyCard(c) || !!pokemon(c)?.ef).sort();
  return JSON.stringify([o.deck?.key ?? null, held, o.left, o.unknown, o.handUnknown, !!o.noHiddenGust, o.shownGusts, o.shownEnergy]);
}

/** An attack's printed damage; one that discards its own Energy for it (Voltaic Hammer), for all it could discard. */
const hit = (a: { d: string; t?: string }, m: { name: string; energy: string[] }) => {
  if (exactCounterKO(a.t)) return 300;
  const printed = parseInt(a.d, 10) || 0;
  const d = discardAttack(a.t);
  if (d?.from !== 'self') return printed;
  const cards = m.energy.filter(e => (!d.basic || /^Basic /.test(e)) && (!d.type || givesType(m, e, d.type))).length;
  return (a.d.endsWith('+') ? printed : 0) + d.each * Math.min(d.max, cards);
};

/**
 * The Energy a Pokemon of theirs wants next turn: of the kinds they could attach, those that let it pay for its
 * hardest-hitting attack (`extra`: Energy their Abilities add too). `kinds` is all of them when one more Energy doesn't
 * change what it can do, and empty when they have no Energy left to attach.
 */
export function wantedEnergy(name: string, energy: string[], kinds: string[], boost: TypeLetter[] = [], extra: string[] = []): { kinds: string[]; matters: boolean } {
  // Cached by the printing the name resolves to in this game (withCardIds), so another game's printing never answers.
  const card = pokemon(name);
  if (!card) return { kinds, matters: false };
  let byCard = wantCache.get(card);
  if (!byCard) wantCache.set(card, (byCard = new Map()));
  const key = [energy.join(','), kinds.join(','), boost.join(''), extra.join(',')].join('|');
  let w = byCard.get(key);
  if (!w) {
    if (byCard.size > 500) byCard.clear();
    w = wanted(name, card.at, energy, kinds, boost, extra);
    byCard.set(key, w);
  }
  return w;
}
const wantCache = new WeakMap<object, Map<string, { kinds: string[]; matters: boolean }>>();

function wanted(name: string, at: { c: string; d: string; t?: string }[], energy: string[], kinds: string[], boost: TypeLetter[], extra: string[]): { kinds: string[]; matters: boolean } {
  if (!kinds.length || !at.length) return { kinds, matters: false };
  const best = (energy: string[]) => { const m = { name, energy }; return Math.max(0, ...at.filter(a => canPay(a.c, energyOn(m), boost)).map(a => hit(a, m))); };
  const now = best([...energy, ...extra]);
  const by = kinds.map(k => [k, best([...energy, k, ...extra])] as const);
  const top = Math.max(...by.map(([, d]) => d));
  if (top <= now) return { kinds, matters: false };
  return { kinds: by.filter(([, d]) => d === top).map(([k]) => k), matters: true };
}
