// Meta weighting (docs/format-rotation.md): how likely an opponent is to be on each deck, and how often each card is
// played, from dated deck lists (tournament results, the user's own lists). Recent lists count more; lists from before a
// rotation, or holding cards that weren't legal yet, don't count at all; and a card from a new set starts from a small
// prior that data then replaces.
//
// Card shares only count lists dated after the card became legal. A list from before a set came out says nothing about
// that set's cards, so a new card with a few lists behind it moves quickly to what those lists show, while an old card
// nobody plays stays near zero.
import { printings } from '../engine/cards';
import { illegalCards, legalSince, type Platform } from './legality';

export interface MetaList {
  /** The day the list was played or published (YYYY-MM-DD). */
  date: string;
  /** 60 TCGdex keys. */
  cards: string[];
  /** The deck's name ("dragapult"), to group lists by archetype. */
  deck?: string;
  /** How much the list counts before decay (default 1): a Regional's top 8 list might count more than a ladder list. */
  weight?: number;
  source?: string;
}

export interface MetaOptions {
  /** The day the model is for: the game's date. Lists after it are ignored (no peeking at the future). */
  date: string;
  platform?: Platform;
  /** Days for a list's weight to halve (default 30). */
  halfLifeDays?: number;
  /** A card's play rate before any list since it became legal (default 0.02). */
  prior?: number;
  /** How many full-weight lists the prior counts as (default 2). */
  priorStrength?: number;
}

export interface WeightedList { list: MetaList; w: number }

export interface CardStat {
  /** Weighted share of lists that play it, smoothed by the prior. */
  share: number;
  /** Copies in the lists that play it (weighted mean); 0 when no list does. */
  copies: number;
  /** The list weight its share stands on (lists since it became legal). */
  evidence: number;
}

export interface MetaModel {
  date: string;
  platform: Platform;
  /** The lists that count, with their decayed weights. */
  lists: WeightedList[];
  /** Lists left out: from after the date, or with cards not legal on it (rotated out, or not out yet). */
  dropped: { list: MetaList; why: string }[];
  /** Each deck's share of the weight (lists without a deck name count as "other"). */
  decks: Record<string, number>;
  /** Share and copies of a card (any printing). */
  card(key: string): CardStat;
}

/** The key all printings of a card share: its first-listed printing, so reprints count as one card. */
export const canonical = (key: string) => printings(key)[0] ?? key;

const days = (a: string, b: string) => (Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 864e5;

export function buildMeta(all: MetaList[], o: MetaOptions): MetaModel {
  const platform = o.platform ?? 'live';
  const half = o.halfLifeDays ?? 30;
  const prior = o.prior ?? 0.02;
  const strength = o.priorStrength ?? 2;
  const lists: WeightedList[] = [];
  const dropped: MetaModel['dropped'] = [];
  for (const list of all) {
    if (list.date > o.date) { dropped.push({ list, why: 'after the date' }); continue; }
    // The sampler deals from exactly 60 cards.
    if (list.cards.length !== 60) { dropped.push({ list, why: `${list.cards.length} cards, not 60` }); continue; }
    const bad = illegalCards(list.cards, o.date, platform);
    if (bad.length) { dropped.push({ list, why: `not legal on ${o.date}: ${bad.join(', ')}` }); continue; }
    lists.push({ list, w: (list.weight ?? 1) * 0.5 ** (days(list.date, o.date) / half) });
  }
  const total = lists.reduce((n, l) => n + l.w, 0);
  const decks: Record<string, number> = {};
  for (const l of lists) decks[l.list.deck ?? 'other'] = (decks[l.list.deck ?? 'other'] ?? 0) + (total ? l.w / total : 0);

  // Per card: the weight of lists that play it and the copies they play.
  const counts = lists.map(l => {
    const m = new Map<string, number>();
    for (const k of l.list.cards) { const c = canonical(k); m.set(c, (m.get(c) ?? 0) + 1); }
    return m;
  });
  const cache = new Map<string, CardStat>();
  const card = (key: string): CardStat => {
    const c = canonical(key);
    let stat = cache.get(c);
    if (stat) return stat;
    const since = legalSince(c, o.date, platform);
    if (!since) {
      stat = { share: 0, copies: 0, evidence: 0 };
    } else {
      let evidence = 0; let playing = 0; let copies = 0;
      lists.forEach((l, i) => {
        if (l.list.date < since) return;
        evidence += l.w;
        const n = counts[i].get(c) ?? 0;
        if (n) { playing += l.w; copies += l.w * n; }
      });
      stat = { share: (playing + strength * prior) / (evidence + strength), copies: playing ? copies / playing : 0, evidence };
    }
    cache.set(c, stat);
    return stat;
  };
  return { date: o.date, platform, lists, dropped, decks, card };
}
