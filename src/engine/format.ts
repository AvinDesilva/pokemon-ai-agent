// The Standard format's rules and card lists that the engine reasons with. Review this file at each rotation.
// - One Supporter per turn, so the opponent's reply can use at most one Supporter gust (Boss's Orders). A reply that
//   would need two Supporters (Crispin for Energy, then Boss's Orders) can't happen in one turn.
// - One ACE SPEC per deck (Prime Catcher, Unfair Stamp): once it is seen, it is spent.
// - The gust cards: anything that switches in one of the opponent's Benched Pokemon.
// - Comeback cards: cards a Knock Out can make playable for the opponent (Unfair Stamp, Special Red Card, Briar,
//   Counter Catcher). Iono has rotated out.
import { trainer } from './cards';

export const FORMAT = {
  /** Supporters a player may play in one turn. */
  supportersPerTurn: 1,
  /** ACE SPEC cards a deck may hold. */
  aceSpecsPerDeck: 1,
  /** Copies of one card (other than Basic Energy) a deck may hold. */
  copiesPerCard: 4,
};

const GUST_NAMES = ["Boss's Orders", 'Counter Catcher', 'Prime Catcher'];

const text = (c: string) => trainer(c)?.t ?? '';
export const isSupporter = (c: string) => trainer(c)?.k === 'Supporter';
export const isAceSpec = (c: string) => !!trainer(c)?.ace;
/** Brings up one of the opponent's Benched Pokemon. */
export const isGust = (c: string) => /switch in 1 of your opponent's benched/i.test(text(c)) || GUST_NAMES.includes(c);
/** A gust that can only bring up a Basic. */
export const gustBasicOnly = (c: string) => /opponent's benched basic/i.test(text(c));

/** Most copies of a card a deck may hold: 1 for an ACE SPEC, 4 otherwise (Basic Energy has no limit). */
export function maxCopies(c: string): number {
  if (/^basic \w+ energy$/i.test(c)) return Infinity;
  return isAceSpec(c) ? FORMAT.aceSpecsPerDeck : FORMAT.copiesPerCard;
}

/** Can one turn play all these Trainer cards? At most one Supporter, and at most one ACE SPEC. */
export function legalTurn(cards: string[]): boolean {
  return cards.filter(isSupporter).length <= FORMAT.supportersPerTurn && cards.filter(isAceSpec).length <= FORMAT.aceSpecsPerDeck;
}

/**
 * The most gusts the opponent's reply can play in one turn: one Supporter gust, plus Item gusts. `items`: how many
 * Item gusts they might hold (the engine assumes at most one until Phase C counts their cards).
 */
export function replyGusts(items = 1): number {
  return FORMAT.supportersPerTurn + items;
}

/** The board around a Knock Out: each side's Prize cards left before and after it, and the user's hand after the turn. */
export interface PrizeState { meBefore: number; meAfter: number; oppLeft: number; myHand: number }

/** Unfair Stamp is noted only when it costs the user something: a hand of at least this many cards drops to 2. */
export const STAMP_HAND = 4;

export interface Comeback {
  card: string;
  /** Typical in decks today, so it counts without being seen (until spent). Otherwise it must have been seen. */
  typical: boolean;
  /** Does a Knock Out that leaves this Prize state make the card playable for the opponent (when it wasn't before), and
   *  would it hurt? */
  turnsOn: (p: PrizeState) => boolean;
  /** Why, for the note. */
  why: (p: PrizeState) => string;
}

/** Cards the opponent can play only after the user's Knock Out, or once the user is close to winning. */
export const COMEBACK: Comeback[] = [
  { card: 'Unfair Stamp', typical: true, turnsOn: p => p.myHand >= STAMP_HAND,
    why: p => `they can shuffle both hands away, and your ${p.myHand} cards become 2 while they draw 5` },
  { card: 'Special Red Card', typical: false, turnsOn: p => p.meAfter <= 3 && p.meBefore > 3,
    why: p => `you'd be on ${p.meAfter} Prize card${p.meAfter === 1 ? '' : 's'}, so they can send your hand to the bottom of your deck (you draw 3)` },
  { card: 'Briar', typical: false, turnsOn: p => p.meAfter === 2 && p.meBefore !== 2,
    why: () => "you'd be on exactly 2 Prize cards, so their Tera Pokémon can take an extra Prize card" },
  { card: 'Counter Catcher', typical: false, turnsOn: p => p.oppLeft > p.meAfter && p.oppLeft <= p.meBefore,
    why: () => "they'd be behind on Prize cards, so they can gust with an Item" },
];

/**
 * Comeback cards a Knock Out turns on. `seen`: the opponent's cards seen before this turn (most copies at once);
 * a card is left out once all its copies are seen (an ACE SPEC after one).
 */
export function comebacksTurnedOn(p: PrizeState, seen: Record<string, number>): Comeback[] {
  if (p.meAfter >= p.meBefore || p.meAfter <= 0) return [];
  return COMEBACK.filter(c => {
    const n = seen[c.card] ?? 0;
    if (n >= maxCopies(c.card)) return false;
    return (c.typical || n > 0) && c.turnsOn(p);
  });
}
