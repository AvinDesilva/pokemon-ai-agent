// Prize checking: which cards are in the user's Prize cards at a moment of the game, as far as the whole log can show.
//
// In a real game the player learns this by searching their deck: whatever is in neither the deck nor sight is prized. The
// log doesn't list the deck, so the check works from the rest of the game instead:
// - a card the user takes as a Prize later, and the log names, is in the Prizes now ("sure");
// - a copy that shows up in any other way, before or after, isn't ("not prized");
// - any other copy could be. With a full deck list, each has the same odds of filling a Prize not yet named.
// It is for showing, not rating: it reads later turns, so the view offers it once the user has searched their deck (and
// so could have known), or when they ask for it anyway.
import type { Analysis } from './analyze';
import { lookup } from './cards';
import { visibleCounts, type Snapshot } from './game';
import type { LogEvent, ParsedLog } from './parser';
import { canonicalName } from './prizes';

export interface PrizeFacts {
  prizesLeft: number;
  /** Cards in the Prizes for sure: the user takes them later. */
  sure: Record<string, number>;
  /** Copies that aren't in the Prizes for sure: they show up without being taken as a Prize from here on. */
  notPrized: Record<string, number>;
  /** Prizes the log doesn't name: never taken, or taken unnamed. */
  unnamed: number;
  /** Of `unnamed`, how many the user takes later without the log naming them. */
  takenUnnamed: number;
  /** The first event where the user looked through their whole deck with these Prizes set aside, if before this moment. */
  search?: LogEvent;
}
export interface MaybePrized { name: string; copies: number; pAtLeastOne: number }

const total = (r: Record<string, number>) => Object.values(r).reduce((a, n) => a + n, 0);
const countOf = (cards: string[]) => {
  const out: Record<string, number> = {};
  for (const c of cards) if (c !== '(card)') out[c] = (out[c] ?? 0) + 1;
  return out;
};

/** The text of what an event used: a Trainer, an Ability, an attack or an Energy card. */
function textOf(e: LogEvent, parsed: ParsedLog): string {
  const c = e.card ? lookup(e.card, parsed.cardIds) : undefined;
  if (!c) return '';
  if (c.s === 'P') return e.kind === 'ability' || e.kind === 'attack' ? [...(c.ab ?? []), ...c.at].filter(x => x.n === e.attack).map(x => x.t ?? '').join(' ') : '';
  return e.kind === 'playTrainer' || e.kind === 'activated' || e.kind === 'attach' ? c.t ?? '' : '';
}

/**
 * Events where the user saw their whole deck (or their Prizes): the card's text says to search the deck, and the log
 * shows it happened. Stricter than deckSearchEvents (prizes.ts), which the engine's ratings use and which also counts
 * cards that only draw or look at the top of the deck.
 */
export function wholeDeckSearches(parsed: ParsedLog, user: string): number[] {
  const evs = parsed.events;
  return evs.filter(e => {
    if (e.player !== user || e.sub) return false;
    const text = textOf(e, parsed);
    if (/look at your face-down Prize cards/i.test(text)) return true;
    if (!/search your deck|that player may search their deck/i.test(text)) return false; // the second: a Stadium's
    for (let j = e.idx + 1; j < evs.length && evs[j].sub; j++) {
      const s = evs[j];
      if (s.player === user && ['shuffle', 'draw', 'drawToBench', 'drawManyToBench'].includes(s.kind)) return true;
    }
    return false;
  }).map(e => e.idx);
}

/** Snapshots from which the user's Prizes are a new set: a card went into them, they were swapped, or Sudden Death. */
function newPrizes(e: LogEvent, before: Snapshot, after: Snapshot, user: string): boolean {
  if (e.kind === 'suddenDeath' || after.sides[user].prizesLeft > before.sides[user].prizesLeft) return true;
  if (e.kind === 'playTrainer' && e.player === user && e.card === 'Redeemable Ticket') return true;
  return e.kind === 'playTrainer' && e.player !== user && e.card === "Team Rocket's Bother-Bot"; // it may switch one
}

/** What the whole log shows about the user's Prize cards at snapshot `at`. */
export function prizeFacts(a: Pick<Analysis, 'parsed' | 'snaps' | 'user'>, at: number): PrizeFacts {
  const { parsed, snaps, user } = a;
  const side = (i: number) => snaps[i].sides[user];
  const changes = (i: number) => newPrizes(parsed.events[i - 1], snaps[i - 1], snaps[i], user); // between i - 1 and i
  let from = at, to = at;
  while (from > 0 && !changes(from)) from--;
  while (to < snaps.length - 1 && !changes(to + 1)) to++;

  const takenBy = (i: number) => countOf(side(i).prizeCardsSeen);
  // The log counts a take first and names its cards on later lines of the same turn, so the Prizes taken by now are read
  // at the last moment of the turn before another take.
  let read = at;
  while (read < to && parsed.events[read].kind !== 'turn' && side(read + 1).prizesLeft === side(at).prizesLeft) read++;
  const now = takenBy(read), end = takenBy(to);
  const sure: Record<string, number> = {};
  for (const [c, n] of Object.entries(end)) if (n > (now[c] ?? 0)) sure[c] = n - (now[c] ?? 0);
  // The copies out of the deck at any one time, less those taken as Prizes by then, were never prized; those taken
  // before this moment no longer are.
  // From an unnamed take on, a copy that shows up may be the Prize it took, so those moments prove nothing. (A take whose
  // card is named a few lines later is unnamed only until then.)
  const never: Record<string, number> = {};
  for (let i = from; i <= to; i++) {
    const taken = takenBy(i);
    if (i > read && side(at).prizesLeft - side(i).prizesLeft > total(taken) - total(now)) continue;
    for (const [c, n] of Object.entries(visibleCounts(side(i), snaps[i].stadium))) never[c] = Math.max(never[c] ?? 0, n - (taken[c] ?? 0));
  }
  const notPrized: Record<string, number> = {};
  for (const c of new Set([...Object.keys(never), ...Object.keys(now)])) {
    const n = (never[c] ?? 0) + (now[c] ?? 0);
    if (n > 0) notPrized[c] = n;
  }
  const prizesLeft = side(at).prizesLeft;
  const search = wholeDeckSearches(parsed, user).find(i => i >= from && i < at);
  return {
    prizesLeft, sure, notPrized, unnamed: Math.max(0, prizesLeft - total(sure)),
    takenUnnamed: Math.max(0, prizesLeft - side(to).prizesLeft - total(sure)),
    ...(search !== undefined ? { search: parsed.events[search] } : {}),
  };
}

const keyOf = (name: string) => canonicalName(name).toLowerCase();

/**
 * With a deck list: the copies that could still be in the Prizes the log doesn't name, most likely first. Every card of
 * the 60 not settled either way is as likely as the next, so a list short of 60 cards still gets fair odds.
 */
export function maybePrized(deck: { name: string; count: number }[], f: PrizeFacts): MaybePrized[] {
  if (!f.unnamed) return [];
  const settled: Record<string, number> = {};
  for (const r of [f.sure, f.notPrized]) for (const [c, n] of Object.entries(r)) settled[keyOf(c)] = (settled[keyOf(c)] ?? 0) + n;
  const list = deck.map(d => ({ name: d.name, copies: d.count - (settled[keyOf(d.name)] ?? 0) })).filter(c => c.copies > 0);
  const pool = Math.max(60 - total(settled), total(Object.fromEntries(list.map(c => [c.name, c.copies]))), 1);
  // None of its copies among the unnamed Prizes: hypergeometric.
  const pNone = (copies: number) => {
    let p = 1;
    for (let i = 0; i < f.unnamed; i++) p *= Math.max(0, pool - copies - i) / Math.max(1, pool - i);
    return p;
  };
  return list.map(c => ({ ...c, pAtLeastOne: 1 - pNone(c.copies) })).sort((x, y) => y.pAtLeastOne - x.pAtLeastOne || x.name.localeCompare(y.name));
}
