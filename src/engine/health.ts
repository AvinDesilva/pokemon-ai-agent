// Log checks for Phase 3b: what in a game the engine couldn't read or rate, and whether a deck's labels can be trusted yet.
import { tryAnalyze, type Analysis, type AnalyzeOptions } from './analyze';
import { type EventKind, isUnread } from './parser';
import { lookup, nameKey, idMatch } from './cards';
import type { BoardFix } from './game';

export interface UnknownCard { name: string; logId?: string; /** Found by card number in a set whose code isn't known yet. */ matched?: string }
export interface UnratedTurn { turn: number; seq: number; reasons: string[] }

export interface LogHealth {
  /** Log lines no parser rule matched. */
  unread: { line: number; raw: string }[];
  /** Cards the log names that the card data doesn't have (often a set newer than the card data). */
  unknownCards: UnknownCard[];
  /** Set ids the log printed that don't find the named card, for cards found by name instead (usually a set code
   * missing from LOG_SETS in cards.ts, or mapped wrong; the name may then pick a different printing). */
  unmatchedIds: UnknownCard[];
  /** Cards this log printed with more than one set id. The engine uses one per name (the last), so a printing may be off. */
  mixedIds: { name: string; logIds: string[] }[];
  turns: number;
  unrated: UnratedTurn[];
  /** Places where a later line proved the replay's board wrong and it corrected it (a missed draw, the wrong copy of two
   * same-named Pokemon, a line naming the wrong owner). The boards after them are right; the turns before may not be. */
  fixes: BoardFix[];
}

// Event fields that name a card, by kind. Other fields (a status, "their hand") aren't cards.
const CARD_FIELDS: Partial<Record<EventKind, ('card' | 'target' | 'from' | 'cards')[]>> = {
  draw: ['card'], drawToBench: ['card'], playToSpot: ['card'], playStadium: ['card'], playTrainer: ['card'],
  attach: ['card', 'target'], evolve: ['card', 'from'], retreat: ['card'], nowActive: ['card'], switch: ['card', 'target'],
  ability: ['card'], attack: ['card', 'target'], damageCounters: ['target'], moveCounters: ['card', 'target'], ko: ['card'], addedToHand: ['cards'],
  discardFrom: ['card', 'target'], discard: ['cards'], shuffle: ['card'], moveTo: ['card', 'cards'], heal: ['card'], discardedFromMon: ['target'],
  openingHand: ['cards'], activated: ['card'],
};

// Places and phrases that fill a card field on some lines ("Ultra Ball was discarded from Me's hand.") but aren't cards.
const NOT_A_CARD = /^(their |the )?(hand|deck|discard pile|bench|active spot|prize cards?|lost zone|stadium)$|^(a|an|\d+|all|the) cards?\b/i;

/** Notes the policy writes when a turn used something it can't simulate. */
export const isBlindReason = (n: string) => /can't simulate|doesn't know what it does/.test(n);

export function logHealth(a: Analysis): LogHealth {
  const unread = a.parsed.events.filter(isUnread).map(e => ({ line: e.line, raw: e.raw }));
  const names = new Set<string>();
  for (const e of a.parsed.events) {
    for (const f of CARD_FIELDS[e.kind] ?? []) {
      const v = e[f];
      for (const n of Array.isArray(v) ? v : v ? [v] : []) names.add(n);
    }
  }
  const unknownCards = [...names].filter(n => !NOT_A_CARD.test(n) && !lookup(n, a.parsed.cardIds)).sort()
    .map(name => ({ name, logId: a.parsed.cardIds[nameKey(name)] }));
  const unmatchedIds = [...names].filter(n => !unknownCards.some(u => u.name === n))
    .flatMap(name => {
      const logId = a.parsed.cardIds[nameKey(name)];
      if (!logId) return [];
      const m = idMatch(logId, name);
      return !m ? [{ name, logId }] : m.how === 'number' ? [{ name, logId, matched: m.key }] : [];
    }).sort((x, y) => x.name.localeCompare(y.name));
  const unrated = a.reviews.filter(r => r.label === 'Unrated').map(r => ({ turn: r.turn, seq: r.seq, reasons: r.notes.filter(isBlindReason) }));
  const mixedIds = Object.entries(a.parsed.cardIdsSeen).filter(([, v]) => v.length > 1)
    .map(([k, logIds]) => ({ name: [...names].find(n => nameKey(n) === k) ?? k, logIds })).sort((x, y) => x.name.localeCompare(y.name));
  const fixes = a.snaps.flatMap(s => s.fixes ?? []);
  return { unread, unknownCards, unmatchedIds, mixedIds, turns: a.reviews.length, unrated, fixes };
}

/** A deck's labels aren't trusted until no more than this share of its turns are Unrated. */
export const TRUST_MAX_UNRATED = 0.15;

export interface DeckReadiness { deck: string; games: number; turns: number; unrated: number; unread: number; unknownCards: string[]; share: number; trusted: boolean }

/** Unrated share per deck the user played, over every saved game (labeled or not). */
export function deckReadiness(games: { deck: string; health: LogHealth }[]): DeckReadiness[] {
  const by = new Map<string, DeckReadiness>();
  for (const { deck, health: h } of games) {
    const d = by.get(deck) ?? { deck, games: 0, turns: 0, unrated: 0, unread: 0, unknownCards: [], share: 0, trusted: false };
    d.games++; d.turns += h.turns; d.unrated += h.unrated.length; d.unread += h.unread.length;
    d.unknownCards = [...new Set([...d.unknownCards, ...h.unknownCards.map(c => c.name)])].sort();
    by.set(deck, d);
  }
  return [...by.values()].map(d => {
    const share = d.turns ? d.unrated / d.turns : 0;
    return { ...d, share, trusted: d.turns > 0 && share <= TRUST_MAX_UNRATED };
  }).sort((x, y) => y.turns - x.turns);
}

// One entry per game: a new deck list or Swap replaces the game's entry instead of adding one.
const cache = new Map<string, { key: string; a: Analysis | { error: string } }>();
/** analyze() for a saved game, memoised: the review is deterministic for a given log, deck list and swap. */
export function analyzeSaved(g: { id: string; log: string; deck: string; swap: boolean }, opts: AnalyzeOptions = {}) {
  const key = `${g.swap}|${g.deck}|${!!opts.checkWorlds}`;
  const hit = cache.get(g.id);
  if (hit?.key === key) return hit.a;
  // A saved game that breaks the engine shows as an error for that game, not a crash of the screen listing it.
  const a = tryAnalyze(g.log, g.deck ?? '', !!g.swap, opts);
  cache.set(g.id, { key, a });
  return a;
}

/** Drops cached analyses of games no longer in the library. */
export function forgetSaved(keep: Iterable<string>) {
  const ids = new Set(keep);
  for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
}
