// Replay-only decks (docs/training-loop-mac.md, P1-Q7, Q8): lists for the decks real games play that the simulator's
// bots don't, so the rules check (replayCheck.ts) can replay those games. They stay out of DECKS, so the bots' meta model
// (beliefs.ts SIM_META_LISTS) and the calibration pairs don't change.
//
// The lists are made by scripts/replay-decks.ts, never by hand: for each fullbench deck name the train games show often
// enough, the online tournament list (Limitless, scripts/limitless-fetch.ts) that holds the most of the cards those games
// showed, or a list from the games' own cards when no tournament list comes close. The rules check then adds every card
// a game showed on top (deckFor), so a list only decides the cards a game never shows.
import { cardByKey, nameKey } from '../engine/cards';
import { canonicalName } from '../engine/prizes';
import { deckKeys } from './deckList';
import data from './replay-decks.json';

export interface ReplayDeck {
  /** fullbench deck names (games.jsonl playerDeck / opponentDeck) this list stands for. */
  fullbench: string[];
  /** 60 TCGdex keys. */
  list: string[];
  /** Where the list came from: "limitless <tournament id> #<placing> <date> (<deck id>)" or "logs <n> games". */
  source: string;
  /** Share of the train games' shown cards the list holds (before deckFor adds them), 0 to 1. */
  coverage: number;
  /** Train-game sides the list was picked on. */
  games: number;
}

export const REPLAY_DECKS = data as Record<string, ReplayDeck>;

/** The replay-only deck for a fullbench deck name, or null. A DECKS deck always wins (fullbench-prep.ts simDeck). */
export function replayDeckFor(fullbenchName: string, decks: Record<string, ReplayDeck> = REPLAY_DECKS): string | null {
  for (const [k, d] of Object.entries(decks)) if (d.fullbench.includes(fullbenchName)) return k;
  return null;
}

/** A key for a fullbench deck name: "Ogerpon Meganium Hydrapple" is "ogerpon-meganium-hydrapple". */
export const replayKey = (name: string) => name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

// ---------- Building (scripts/replay-decks.ts) ----------

/** One card line of a Limitless decklist. */
export interface LimitlessCard { count: number; set: string; number: string; name: string }

/** A tournament list as scripts/limitless-fetch.ts saves it (no player names). */
export interface LimitlessList {
  tournament: string;
  date: string;
  players: number;
  placing: number | null;
  deck?: { id: string; name: string };
  cards: LimitlessCard[];
}

/** A Limitless list as TCGdex keys, through the TCG Live export reader (Limitless uses the same set codes). */
export function limitlessKeys(cards: LimitlessCard[]): { keys: string[]; problems: string[] } {
  return deckKeys(cards.map(c => `${c.count} ${c.name} ${c.set} ${c.number}`).join('\n'));
}

/** Copies of each card name in a list of keys. */
export function byName(keys: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const k of keys) { const c = cardByKey(k); if (c) m.set(nameKey(c.n), (m.get(nameKey(c.n)) ?? 0) + 1); }
  return m;
}

/** Copies of each card name a side's log showed (a decks.jsonl floor). */
export function floorByName(floor: Record<string, number>): Map<string, number> {
  const m = new Map<string, number>();
  for (const [n, v] of Object.entries(floor)) { const k = nameKey(canonicalName(n)); m.set(k, Math.max(m.get(k) ?? 0, v)); }
  return m;
}

/** The share of the shown copies, over all the floors, that a list holds. */
export function coverage(list: Map<string, number>, floors: Map<string, number>[]): number {
  let held = 0, shown = 0;
  for (const f of floors) for (const [n, v] of f) { shown += v; held += Math.min(v, list.get(n) ?? 0); }
  return shown ? held / shown : 0;
}

/**
 * The median day of a deck's train sides (the earlier of the middle two): the day its tournament list must be legal on.
 * The first day would let one early game rule out every list with a later set's cards (Mew Box, me06).
 */
export function medianDate(dates: string[]): string {
  return [...dates].sort()[Math.floor((dates.length - 1) / 2)];
}

export interface Pick { index: number; coverage: number }

/**
 * The candidate that holds the most of the floors' shown cards. Ties go to the better placing, then the bigger event,
 * then the later date.
 */
export function pickList(candidates: { keys: string[]; placing: number | null; players: number; date: string }[], floors: Map<string, number>[]): Pick | undefined {
  let best: Pick | undefined;
  const better = (i: number, j: number) => {
    const a = candidates[i], b = candidates[j];
    return (a.placing ?? 1e9) - (b.placing ?? 1e9) || b.players - a.players || b.date.localeCompare(a.date);
  };
  candidates.forEach((c, i) => {
    if (c.keys.length !== 60) return;
    const cov = coverage(byName(c.keys), floors);
    if (!best || cov > best.coverage + 1e-9 || (Math.abs(cov - best.coverage) <= 1e-9 && better(i, best.index) < 0)) best = { index: i, coverage: cov };
  });
  return best;
}

/**
 * A list from the games' own cards, for a deck no tournament list comes close to: each card seen in at least `share` of
 * the floors, at the median of its counts where seen (at most 4 unless Basic Energy), filled to 60 with the Basic Energy
 * the floors show most. Under 60 cards of evidence and over-full lists are cut from the rarest card down.
 */
export function logsList(floors: Record<string, number>[], keyOf: (name: string) => string | undefined, share = 0.3): string[] {
  const seen = new Map<string, number[]>();
  for (const f of floors) for (const [n, v] of Object.entries(f)) if (v > 0) seen.set(n, [...(seen.get(n) ?? []), v]);
  const rows: { key: string; n: number; freq: number; basic: boolean }[] = [];
  for (const [name, counts] of seen) {
    const freq = counts.length / Math.max(1, floors.length);
    if (freq < share) continue;
    const key = keyOf(name);
    const c = key ? cardByKey(key) : undefined;
    if (!key || !c) continue;
    const basic = c.s === 'E' && c.k === 'Basic';
    const sorted = [...counts].sort((a, b) => a - b);
    const med = sorted[Math.floor((sorted.length - 1) / 2)];
    rows.push({ key, n: basic ? med : Math.min(4, med), freq, basic });
  }
  rows.sort((a, b) => b.freq - a.freq || a.key.localeCompare(b.key));
  const keys: string[] = [];
  for (const r of rows) for (let i = 0; i < r.n && keys.length < 60; i++) keys.push(r.key);
  const energy = rows.filter(r => r.basic).sort((a, b) => b.freq - a.freq || b.n - a.n)[0]?.key;
  while (energy && keys.length < 60) keys.push(energy);
  return keys;
}
