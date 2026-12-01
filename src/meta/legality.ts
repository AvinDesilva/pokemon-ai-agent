// Which cards were Standard-legal on a given date (docs/format-rotation.md). Card identity never enters the move
// policy; this only decides which cards the opponent's deck can hold, so deck guessing and the hidden-card sampler never
// put a rotated-out card, or one from a set not out yet, into the opponent's deck.
//
// A card is legal on a date when one of its printings (same name and text) is:
// - its regulation mark is the oldest legal mark on that date or later (src/data/legality.json, from TCGdex), and
// - its set was legal by then: on TCG Live from the set's release date, in tournaments two weeks after (or the date in
//   LEGAL_FROM where Play! Pokémon set another).
// Basic Energy carries no mark and is always legal once its set is out. Any other card with no mark (30th Classic
// Collection reprints) is never Standard-legal.
//
// At each rotation, add a line to ROTATIONS (announced each January). At each new set, re-run
// scripts/build-legality.mjs after the card re-import.
import data from '../data/legality.json';
import { cardByKey, printings } from '../engine/cards';

export type Platform = 'live' | 'tournament';

export interface Rotation {
  /** The oldest regulation mark still legal from this rotation on. */
  oldest: string;
  /** The day it took effect in tournaments, and in TCG Live (about two weeks earlier). YYYY-MM-DD. */
  tournament: string;
  live: string;
  source: string;
}

/**
 * Standard rotations, oldest first. Before the first, the mark isn't checked (the card data starts with Scarlet & Violet,
 * whose marks were all legal then). Bulbapedia, "2025-26 Standard format (TCG)" and "2026-27 Standard format (TCG)".
 */
export const ROTATIONS: Rotation[] = [
  { oldest: 'G', tournament: '2025-04-11', live: '2025-03-27', source: 'F rotated out; announced 2025-01-09' },
  { oldest: 'H', tournament: '2026-04-10', live: '2026-03-26', source: 'G rotated out; announced 2026-01-09' },
];

/**
 * Tournament legality dates that aren't release + 14 days. Since 2026-01-28 a set is legal two weeks after its first
 * booster product; Ascended Heroes' came out late.
 */
export const LEGAL_FROM: Record<string, { tournament?: string; live?: string }> = {
  'me02.5': { tournament: '2026-03-06' },
};

interface SetInfo { released?: string; mark: string; marks?: Record<string, string[]> }
const SETS = (data as { sets: Record<string, SetInfo> }).sets;

const setOf = (key: string) => key.slice(0, key.lastIndexOf('-'));
const numOf = (key: string) => key.slice(key.lastIndexOf('-') + 1);

const addDays = (date: string, days: number) => new Date(Date.parse(`${date}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10);

/** The rotation in force on `date`, or undefined before the first known one. */
export function rotationOn(date: string, platform: Platform = 'live'): Rotation | undefined {
  return ROTATIONS.filter(r => r[platform] <= date).at(-1);
}

/** The next known rotation after `date`, if one has been announced (and added to ROTATIONS). */
export function nextRotation(date: string, platform: Platform = 'live'): Rotation | undefined {
  return ROTATIONS.find(r => r[platform] > date);
}

/** The day a set became legal, or undefined for a set the legality data doesn't have. */
export function setLegalFrom(set: string, platform: Platform = 'live'): string | undefined {
  const fixed = LEGAL_FROM[set]?.[platform];
  if (fixed) return fixed;
  const released = SETS[set]?.released;
  if (!released) return undefined;
  return platform === 'live' ? released : addDays(released, 14);
}

/** The regulation mark printed on this exact printing ('-' for none), or undefined for a key the data doesn't have. */
export function markOf(key: string): string | undefined {
  const s = SETS[setOf(key)];
  if (!s) return undefined;
  const num = numOf(key);
  for (const [m, nums] of Object.entries(s.marks ?? {})) if (nums.includes(num)) return m;
  return s.mark;
}

const isBasicEnergy = (key: string) => {
  const c = cardByKey(key);
  return c?.s === 'E' && c.k === 'Basic';
};

/** Whether this exact printing was legal on `date`: its set was out and its mark not rotated (`oldest` overrides). */
export function printingLegal(key: string, date: string, platform: Platform = 'live', oldest = rotationOn(date, platform)?.oldest): boolean {
  const from = setLegalFrom(setOf(key), platform);
  if (!from || from > date) return false;
  if (isBasicEnergy(key)) return true;
  const mark = markOf(key);
  if (!mark || mark === '-') return false;
  return !oldest || mark >= oldest;
}

// The days legality can change: a set becoming legal, a rotation.
const changes = (platform: Platform) => [...new Set([
  ...Object.keys(SETS).map(s => setLegalFrom(s, platform)!).filter(Boolean),
  ...ROTATIONS.map(r => r[platform]),
])].sort().reverse();

/**
 * The day this card's current run of legality began: legal on every day from then to `date` (Ultra Ball has been legal
 * since 2023 through its reprints, though its first printing rotated). Undefined if it isn't legal on `date`.
 */
export function legalSince(key: string, date: string, platform: Platform = 'live'): string | undefined {
  if (!isLegal(key, date, platform)) return undefined;
  for (const day of changes(platform)) {
    if (day > date) continue;
    if (!isLegal(key, addDays(day, -1), platform)) return day;
  }
  return printings(key).map(k => setLegalFrom(setOf(k), platform)).filter((d): d is string => !!d).sort()[0];
}

/** Whether a deck could play this card on `date`: one of its printings (same name and text) was legal then. */
export function isLegal(key: string, date: string, platform: Platform = 'live'): boolean {
  return printings(key).some(k => printingLegal(k, date, platform));
}

/** The cards of a list that weren't legal on `date` (empty when the whole list was legal). */
export function illegalCards(list: string[], date: string, platform: Platform = 'live'): string[] {
  return [...new Set(list)].filter(k => !isLegal(k, date, platform));
}

/**
 * Cards legal on `date` that the next known rotation takes out: legal now, and no printing with a mark at or after the
 * rotation's oldest. Empty when no rotation has been announced.
 */
export function rotatingOut(keys: string[], date: string, platform: Platform = 'live'): string[] {
  const next = nextRotation(date, platform);
  if (!next) return [];
  return [...new Set(keys)].filter(k => isLegal(k, date, platform)
    && !printings(k).some(p => printingLegal(p, next[platform], platform, next.oldest)));
}
