// Deck comparison (docs/simulator.md, "Deck comparison"): plays two or more deck lists against the same opponent decks
// with the same seeds, and reports each matchup's win rate with a 95% interval, the difference between the lists, and how
// far the numbers can be trusted: cards the simulator can't play or plays by another card's text, and how far the bots'
// games are from real ones (they deck out far more often, docs/simulator.md "Realism").
//
// Results only: no board and no moves leave this module. The simulator stays a headless tool (Avin, 2026-12-01).
import { newGame, step } from './engine';
import { heuristicAgent, scriptedAgent, type Agent } from './agents';
import { unsupported } from './cards';
import { ALIASES } from './aliases';
import { cardByKey, type Card, type PokemonCard } from '../engine/cards';
import type { GameState } from './types';

export interface CompareDeck { name: string; keys: string[] }
export interface Opponent extends CompareDeck { /** Share of the meta (any scale; normalised). */ weight: number }

export interface CompareOptions {
  /** The lists to compare (two, usually). */
  decks: CompareDeck[];
  opponents: Opponent[];
  /** Games per list per opponent. */
  games: number;
  seed?: number;
  /** The bots on both sides (default heuristic: docs/simulator.md, "Deck comparison"). */
  agent?: 'heuristic' | 'scripted';
  /**
   * Games per pair of opponents for the calibration check (0: skip). Each opponent's win rate against the others is
   * checked against its real record against them (REAL_RECORDS, `realTarget`; 50% when unknown): a deck far off is
   * one the bots misplay, and its matchups are flagged.
   */
  calibrate?: number;
  /** Called every few games, for a progress bar. */
  onProgress?: (done: number, total: number) => void;
}

/** The shape of real games (fullbench, 2026-12-03, games between decks we simulate; docs/simulator.md "Realism"). */
export const REAL_GAMES = { deckOutShare: 0, medianTurns: 11, medianFirstKO: 4 };

export interface Interval { rate: number; lo: number; hi: number }

export interface Matchup extends Interval {
  opp: string;
  /** The bots play this opponent deck badly (calibration): its win rate here is not to be trusted. */
  oppMisplayed?: boolean;
  games: number; wins: number; losses: number; draws: number;
  /** Share of games that ended with a deck running out (either side), and with the turn limit. */
  deckOutShare: number;
  /** Wins because the opponent's deck ran out, and losses because this list's did. */
  winsByDeckOut: number;
  lossesByDeckOut: number;
  turnLimitShare: number;
  /** Median game turns (half-turns) and the median turn of the first Knock Out. */
  medianTurns: number;
  medianFirstKO: number | null;
}

export interface Coverage {
  /** Cards and effects the simulator can't play: the list can't be rated while there are any. */
  unsupported: string[];
  /** Effects played as another card's effect because the text is the same (src/sim/aliases.ts). */
  aliased: string[];
  /** Simplifications that touch cards in the list. */
  gaps: string[];
}

export interface DeckReport {
  name: string;
  coverage: Coverage;
  matchups: Matchup[];
  /** Win rate over the opponents, weighted by their meta share. */
  overall: Interval | null;
  /** The same over the opponents the bots play evenly (calibration), when any were flagged. */
  overallEven?: Interval | null;
}

export interface Difference extends Interval { opp: string; /** The interval leaves out 0. */ clear: boolean }

export type TrustLevel = 'low' | 'medium' | 'high';
export interface Trust { level: TrustLevel; reasons: string[]; bots: { deckOutShare: number; medianTurns: number; medianFirstKO: number | null } }

export interface CompareReport {
  games: number;
  /**
   * Calibration, when run: each opponent's win rate against the other opponents with these bots (weighted like its
   * real record, `botRate`), the real record it is checked against, and the bots' rate for each pair.
   */
  oppStrength?: Record<string, number>;
  oppTarget?: Record<string, Target>;
  oppVs?: Record<string, Record<string, number>>;
  agent: 'heuristic' | 'scripted';
  decks: DeckReport[];
  /** decks[0] minus decks[1], per opponent and overall (only with two rated lists). */
  diff: Difference[];
  trust: Trust;
}

/**
 * Simplifications the simulator makes that change how a card plays, by card name. Shown with any list that holds the
 * card. Keep in step with docs/simulator.md "Simplifications".
 */
export const SIM_GAPS: Record<string, string> = {
  Meganium: "Wild Growth: a Basic Grass Energy still pays 1, not 2, toward a Retreat Cost.",
  'Mega Venusaur ex': 'Solar Transfer: the bots only move Grass Energy from the Bench to an Active Pokémon that can\'t attack yet.',
};

const Z = 1.96;
/** Wilson score interval for a share `p` of `n` games. */
export function wilson(p: number, n: number): Interval {
  if (!n) return { rate: 0, lo: 0, hi: 1 };
  const d = 1 + Z * Z / n;
  const c = (p + Z * Z / (2 * n)) / d;
  const h = (Z * Math.sqrt(p * (1 - p) / n + Z * Z / (4 * n * n))) / d;
  return { rate: p, lo: Math.max(0, Math.min(p, c - h)), hi: Math.min(1, Math.max(p, c + h)) };
}
/** A difference of two independent shares, with a normal 95% interval. */
function difference(a: Interval & { n: number }, b: Interval & { n: number }): Interval {
  const d = a.rate - b.rate;
  const se = Math.sqrt(a.rate * (1 - a.rate) / a.n + b.rate * (1 - b.rate) / b.n);
  return { rate: d, lo: d - Z * se, hi: d + Z * se };
}
const median = (xs: number[]) => { if (!xs.length) return NaN; const a = [...xs].sort((x, y) => x - y); const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; };

/** What the simulator can't play in a list, plays by another card's text, or simplifies. */
export function coverage(keys: string[]): Coverage {
  const aliased = new Set<string>();
  const gaps = new Set<string>();
  for (const k of new Set(keys)) {
    const c: Card | undefined = cardByKey(k);
    if (!c) continue;
    const names = c.s === 'P' ? [...((c as PokemonCard).ab ?? []).map(a => a.n), ...(c as PokemonCard).at.filter(a => a.t).map(a => a.n)] : [c.n];
    for (const n of names) if (ALIASES.has(n)) aliased.add(`${c.n}: ${n} plays as ${ALIASES.get(n)}`);
    if (SIM_GAPS[c.n]) gaps.add(SIM_GAPS[c.n]);
  }
  return { unsupported: unsupported(keys), aliased: [...aliased], gaps: [...gaps] };
}

/** The simulator's reason when a player can't draw at the start of their turn (engine.ts startTurn). */
const DECK_OUT = 'no card to draw';

interface GameOut { result: number; turns: number; firstKO: number | null; reason: string }

/** One game, `mine` as player `seat`. Returns the result from `mine`'s side (1 win, 0 loss, 0.5 draw). */
function play(mine: string[], theirs: string[], seat: 0 | 1, seed: number, make: (seed: number) => Agent): GameOut {
  const s: GameState = newGame({ deckA: seat === 0 ? mine : theirs, deckB: seat === 0 ? theirs : mine, seed });
  const agents: [Agent, Agent] = [make(seed * 2 + 1), make(seed * 2 + 2)];
  let firstKO: number | null = null;
  let n = 0;
  while (s.result === null && s.pending) {
    if (++n > 50_000) throw new Error('Too many decisions in one game');
    step(s, agents[s.pending.player](s, s.pending));
    if (firstKO === null && (s.p[0].koTurn >= 0 || s.p[1].koTurn >= 0)) firstKO = s.turn;
  }
  const r = s.result ?? 0.5;
  return { result: seat === 0 ? r : 1 - r, turns: s.turn, firstKO, reason: s.reason ?? '' };
}

/** Plays the comparison. Synchronous: run it in a worker in the app. */
export function compareDecks(o: CompareOptions): CompareReport {
  const seed0 = o.seed ?? 1;
  const make = o.agent === 'scripted' ? scriptedAgent : heuristicAgent;
  const rated = o.decks.map(d => ({ d, cov: coverage(d.keys) }));
  const oppsOk = o.opponents.filter(x => !unsupported(x.keys).length);
  const vs = o.calibrate ? calibrate(oppsOk, o.calibrate, seed0, make) : undefined;
  const names = oppsOk.map(x => x.name);
  const oppStrength = vs && Object.fromEntries(names.map(n => [n, botRate(n, names, vs)]));
  const oppTarget = vs && Object.fromEntries(names.map(n => [n, realTarget(n, names)]));
  const misplayed = new Set(names.filter(n => oppStrength && oppTarget && Math.abs(oppStrength[n] - oppTarget[n].rate) > oppTarget[n].gap));
  const total = rated.filter(r => !r.cov.unsupported.length).length * oppsOk.length * o.games;
  let done = 0;
  const all: GameOut[] = [];
  const decks: DeckReport[] = rated.map(({ d, cov }) => {
    if (cov.unsupported.length) return { name: d.name, coverage: cov, matchups: [], overall: null };
    const matchups = oppsOk.map((opp, oi) => {
      const outs: GameOut[] = [];
      for (let g = 0; g < o.games; g++) {
        // The same seeds for every list, so lists meet the same shuffles as far as their cards allow.
        outs.push(play(d.keys, opp.keys, (g % 2) as 0 | 1, seed0 + oi * 100_003 + g, make));
        if (++done % 25 === 0) o.onProgress?.(done, total);
      }
      all.push(...outs);
      const wins = outs.filter(x => x.result === 1).length;
      const draws = outs.filter(x => x.result === 0.5).length;
      const kos = outs.map(x => x.firstKO).filter((x): x is number => x !== null);
      return {
        opp: opp.name, ...(misplayed.has(opp.name) ? { oppMisplayed: true } : {}), games: outs.length, wins, draws, losses: outs.length - wins - draws,
        ...wilson((wins + draws / 2) / outs.length, outs.length),
        deckOutShare: outs.filter(x => x.reason === DECK_OUT).length / outs.length,
        winsByDeckOut: outs.filter(x => x.reason === DECK_OUT && x.result === 1).length,
        lossesByDeckOut: outs.filter(x => x.reason === DECK_OUT && x.result === 0).length,
        turnLimitShare: outs.filter(x => x.reason.startsWith('turn limit')).length / outs.length,
        medianTurns: median(outs.map(x => x.turns)),
        medianFirstKO: kos.length ? median(kos) : null,
      };
    });
    const even = oppsOk.map((x, i) => [x, matchups[i]] as const).filter(([x]) => !misplayed.has(x.name));
    return {
      name: d.name, coverage: cov, matchups, overall: weighted(matchups, oppsOk),
      ...(misplayed.size ? { overallEven: weighted(even.map(e => e[1]), even.map(e => e[0])) } : {}),
    };
  });
  o.onProgress?.(total, total);

  const diff: Difference[] = [];
  const [a, b] = decks;
  if (decks.length === 2 && a.overall && b.overall) {
    a.matchups.forEach((m, i) => {
      const x = difference({ ...m, n: m.games }, { ...b.matchups[i], n: b.matchups[i].games });
      diff.push({ opp: m.opp, ...x, clear: x.lo > 0 || x.hi < 0 });
    });
    const x = weightedDiff(a.matchups, b.matchups, oppsOk);
    diff.push({ opp: 'overall', ...x, clear: x.lo > 0 || x.hi < 0 });
    const keep = oppsOk.map((_, i) => i).filter(i => !misplayed.has(oppsOk[i].name));
    if (misplayed.size && keep.length) {
      const y = weightedDiff(keep.map(i => a.matchups[i]), keep.map(i => b.matchups[i]), keep.map(i => oppsOk[i]));
      diff.push({ opp: 'overall, evenly played decks', ...y, clear: y.lo > 0 || y.hi < 0 });
    }
  }
  const t = trust(o, decks, o.opponents.filter(x => !oppsOk.includes(x)).map(x => x.name), all);
  if (misplayed.size) {
    if (t.level === 'high') t.level = 'medium';
    t.reasons.push(`With the bots, ${[...misplayed].map(n => `${n} wins ${pct(oppStrength![n])} against the other meta decks (real: ${pct(oppTarget![n].rate)} in ${oppTarget![n].games} games)`).join('; ')}. The bots misplay ${misplayed.size > 1 ? 'those decks' : 'that deck'}, so results against ${misplayed.size > 1 ? 'them' : 'it'} are flagged.`);
  }
  return { games: o.games, agent: o.agent ?? 'heuristic', ...(oppStrength && oppTarget ? { oppStrength, oppTarget, oppVs: vs } : {}), decks, diff, trust: t };
}

/** How far from 50% an opponent's win rate against the other meta decks may be before its matchups are flagged. */
export const MISPLAY_GAP = 0.15;

/** Basic Energy types the Crispin build of Kangaskhan/Ogerpon splits its Energy over, besides Grass. */
const CRISPIN_ENERGY = ['Fighting', 'Lightning', 'Psychic', 'Water'].map(t => `Basic ${t} Energy`);
/**
 * Whether a real deck, by the cards a game showed (names, as in decks.jsonl `floor`), plays the build the simulator has.
 * Only Kangaskhan/Ogerpon has two: the simulator's Crispin build, and one with Tera Orb, Bug Catching Set and Prism
 * Energy that wins far more. A game that showed neither Crispin nor Tera Orb counts as Crispin when it showed two or
 * more of that build's Energy types and no Bug Catching Set.
 */
export function sameList(deck: string, cards: Record<string, number>): boolean {
  if (deck !== 'kangaskhanOgerpon') return true;
  if (cards['Tera Orb']) return false;
  return !!cards['Crispin'] || (!cards['Bug Catching Set'] && CRISPIN_ENERGY.filter(e => cards[e]).length >= 2);
}

/**
 * Kangaskhan/Ogerpon's Crispin games on fullbench from 2026-12-20 to 12-24, after the crawl REAL_RECORDS comes from:
 * part of REAL_RECORDS. They have been used here, so they can't be held-out test games in a later crawl's split.
 */
export const LATER_RECORDS: Record<string, [number, number]> = { alakazam: [0, 1], dragapult: [2, 5], excadrill: [0, 4], festival: [3, 5], kangaskhanRayquaza: [2, 4], zoroark: [1, 4] };

/**
 * Real records of the simulator's meta decks against each other: fullbench replays (docs/fullbench-dataset.md) in the
 * train window of the 2026-12-19 crawl's split (played 2026-10-14 to 2026-12-13, Standard only), both sides of each
 * game, by the archetype the prepared data maps to each DECKS list (games.jsonl playerSimDeck/opponentSimDeck; mirrors
 * left out). The validation (2026-12-14 to 12-15) and held-out test games (2026-12-15 to 12-19) are left out.
 * `[wins, games]` for the first deck against the second; 196 games. Made by scripts/fullbench-split.ts
 * (splits/sim-records.json `vs`), plus LATER_RECORDS. Kangaskhan/Ogerpon counts only games with the list the simulator
 * plays (`sameList`; Avin, 2026-12-24). Few games a pair, so the check uses a deck's whole record against the decks in the
 * comparison, with its margin.
 */
export const REAL_RECORDS: Record<string, Record<string, [number, number]>> = {
  dragapult: { alakazam: [7, 11], excadrill: [3, 17], festival: [6, 8], kangaskhanOgerpon: [8, 19], kangaskhanRayquaza: [11, 16], zoroark: [10, 20] },
  zoroark: { alakazam: [3, 8], dragapult: [10, 20], excadrill: [5, 11], festival: [1, 7], kangaskhanOgerpon: [5, 7], kangaskhanRayquaza: [5, 8] },
  festival: { alakazam: [2, 3], dragapult: [2, 8], excadrill: [2, 3], kangaskhanOgerpon: [3, 9], kangaskhanRayquaza: [1, 10], zoroark: [6, 7] },
  kangaskhanRayquaza: { alakazam: [3, 5], dragapult: [5, 16], excadrill: [4, 10], festival: [9, 10], kangaskhanOgerpon: [4, 8], zoroark: [3, 8] },
  alakazam: { dragapult: [4, 11], excadrill: [2, 6], festival: [1, 3], kangaskhanOgerpon: [1, 3], kangaskhanRayquaza: [2, 5], zoroark: [5, 8] },
  excadrill: { alakazam: [4, 6], dragapult: [14, 17], festival: [1, 3], kangaskhanOgerpon: [6, 7], kangaskhanRayquaza: [6, 10], zoroark: [6, 11] },
  kangaskhanOgerpon: { alakazam: [2, 3], dragapult: [11, 19], excadrill: [1, 7], festival: [6, 9], kangaskhanRayquaza: [4, 8], zoroark: [2, 7] },
};
/**
 * Win rates against the whole field (the same window, every opponent, mirrors left out; sim-records.json `field`): for
 * context only. In the records before 2026-12-02, decks the simulator lacks (Mew Box, Slowking, Ogerpon/Hydrapple) pulled
 * Dragapult's down to 46% while it went 16–16 against the sim's decks.
 */
export const REAL_WIN_RATES: Record<string, { rate: number; games: number }> = {
  dragapult: { rate: 0.499, games: 397 }, zoroark: { rate: 0.557, games: 228 }, festival: { rate: 0.556, games: 99 },
  kangaskhanRayquaza: { rate: 0.536, games: 220 }, alakazam: { rate: 0.532, games: 111 }, excadrill: { rate: 0.546, games: 194 },
  kangaskhanOgerpon: { rate: 0.551, games: 156 },
};

/** What a deck's bot win rate is checked against. */
export interface Target {
  /** Its real win rate against the decks in the comparison (50% with no real games). */
  rate: number;
  /** The real games behind it. */
  games: number;
  /** How far the bots may be from it: 10 points, or the real rate's own 95% margin; 15 points with no real games. */
  gap: number;
}
/** A deck's real record against `others` (the other decks in the comparison). */
export function realTarget(deck: string, others: string[]): Target {
  let w = 0, n = 0;
  for (const o of others) { const r = REAL_RECORDS[deck]?.[o]; if (r && o !== deck) { w += r[0]; n += r[1]; } }
  if (!n) return { rate: 0.5, games: 0, gap: MISPLAY_GAP };
  const rate = w / n;
  return { rate, games: n, gap: Math.max(0.1, 1.96 * Math.sqrt(Math.max(rate * (1 - rate), 0.25 / n) / n)) };
}
/**
 * The real records the gate checks the bots against (`P2-Q5`, src/sim/gate.ts; Avin, 2026-12-24): matches at the Regional
 * Championships in Stuttgart (2026-11-28 to 11-29) and Las Vegas (2026-12-04 to 12-06), by the archetype
 * labs.limitlesstcg.com gives each list (events 0082 and 0083). `[wins, losses, ties]` for the first deck against the
 * second; best of three. A sample of 26 of those lists shares 48 to 59 of its 60 cards with the simulator's
 * (docs/simulator.md, "Regionals as a second target").
 */
export const REGIONAL_RECORDS: Record<string, Record<string, [number, number, number]>> = {
  dragapult: { zoroark: [167, 214, 82], festival: [107, 37, 18], kangaskhanRayquaza: [149, 96, 45], alakazam: [146, 83, 58], excadrill: [180, 202, 76], kangaskhanOgerpon: [222, 305, 104] },
  zoroark: { festival: [9, 52, 12], kangaskhanRayquaza: [72, 12, 4], alakazam: [48, 39, 26], excadrill: [50, 73, 15], kangaskhanOgerpon: [125, 81, 13] },
  festival: { kangaskhanRayquaza: [23, 23, 7], alakazam: [22, 15, 7], excadrill: [17, 27, 11], kangaskhanOgerpon: [28, 55, 7] },
  kangaskhanRayquaza: { alakazam: [20, 19, 15], excadrill: [39, 49, 4], kangaskhanOgerpon: [60, 71, 8] },
  alakazam: { excadrill: [48, 34, 23], kangaskhanOgerpon: [58, 58, 25] },
  excadrill: { kangaskhanOgerpon: [110, 79, 15] },
};
/**
 * The same matchups in online tournaments on play.limitlesstcg.com, since Delta Reign came out (2026-11-06), read on 2026-12-28
 * from `/decks/<deck>/matchups?format=standard&rotation=2026&set=DLR`. `[wins, losses, ties]`. These are best of one (96% of the
 * players in the 120 largest since November played best-of-one rounds; only top cuts are longer), so a rate is a single-game rate as it
 * stands. The gate uses them only where Regionals has few matches (`THIN_MATCHES`, gate.ts; docs/simulator.md, "The online check").
 */
export const ONLINE_RECORDS: Record<string, Record<string, [number, number, number]>> = {
  dragapult: { zoroark: [311, 352, 20], festival: [177, 105, 16], kangaskhanRayquaza: [458, 330, 6], alakazam: [289, 217, 19], excadrill: [265, 302, 8], kangaskhanOgerpon: [320, 406, 16] },
  zoroark: { festival: [40, 93, 2], kangaskhanRayquaza: [272, 129, 9], alakazam: [155, 151, 8], excadrill: [150, 212, 5], kangaskhanOgerpon: [242, 195, 5] },
  festival: { kangaskhanRayquaza: [92, 96, 3], alakazam: [74, 45, 5], excadrill: [68, 92, 2], kangaskhanOgerpon: [83, 80, 1] },
  kangaskhanRayquaza: { alakazam: [202, 201, 2], excadrill: [171, 186, 1], kangaskhanOgerpon: [270, 276, 9] },
  alakazam: { excadrill: [146, 90, 3], kangaskhanOgerpon: [174, 145, 4] },
  excadrill: { kangaskhanOgerpon: [184, 192, 5] },
};
/** What `a`'s win rate against `b` was in online tournaments (ties left out), and how many games that rests on. Null for an unknown pair. */
export function onlineRate(a: string, b: string): { rate: number; games: number } | null {
  const r = ONLINE_RECORDS[a]?.[b];
  const [w, l] = r ?? [...(ONLINE_RECORDS[b]?.[a] ?? [0, 0])].slice(0, 2).reverse();
  return w + l ? { rate: w / (w + l), games: w + l } : null;
}
/** The chance to win one game that gives a chance `match` to win a best of three (`p²(3 − 2p)`, inverted). */
export function gameRate(match: number): number {
  let lo = 0, hi = 1;
  for (let i = 0; i < 40; i++) { const p = (lo + hi) / 2; if (p * p * (3 - 2 * p) < match) lo = p; else hi = p; }
  return (lo + hi) / 2;
}
/**
 * What `a`'s single-game win rate against `b` was at the Regionals (ties left out), how many matches that rests on, and
 * how far the bots may be from it: 10 points, or the rate's own margin when that is wider. Null for an unknown pair.
 */
export function regionalTarget(a: string, b: string): Target | null {
  const r = REGIONAL_RECORDS[a]?.[b];
  const [w, l] = r ?? [...(REGIONAL_RECORDS[b]?.[a] ?? [0, 0])].slice(0, 2).reverse();
  const n = w + l;
  if (!n) return null;
  const m = w / n, se = 1.96 * Math.sqrt(m * (1 - m) / n);
  return { rate: gameRate(m), games: n, gap: Math.max(0.1, (gameRate(Math.min(1, m + se)) - gameRate(Math.max(0, m - se))) / 2) };
}
/** `deck`'s Regionals rate over `others`, and the bots' over the same mix of opponents (by matches played). */
export function regionalDeck(deck: string, others: string[], vs: Record<string, Record<string, number>>): { target: Target; bots: number } | null {
  let real = 0, bots = 0, n = 0;
  for (const o of others) {
    const t = o === deck || vs[deck]?.[o] === undefined ? null : regionalTarget(deck, o);
    if (t) { real += t.rate * t.games; bots += vs[deck][o] * t.games; n += t.games; }
  }
  return n ? { target: { rate: real / n, games: n, gap: Math.max(0.1, 0.98 / Math.sqrt(n)) }, bots: bots / n } : null;
}
/**
 * The bots' win rate for `deck` against `others`, weighted like its real record (by real games a pair), so both
 * numbers face the same mix of opponents; an even mix when it has no real games.
 */
export function botRate(deck: string, others: string[], vs: Record<string, Record<string, number>>): number {
  const opps = others.filter(o => o !== deck && vs[deck]?.[o] !== undefined);
  const real = opps.map(o => REAL_RECORDS[deck]?.[o]?.[1] ?? 0);
  const total = real.reduce((a, b) => a + b, 0);
  const w = total ? real.map(x => x / total) : opps.map(() => 1 / Math.max(1, opps.length));
  return opps.reduce((n, o, i) => n + w[i] * vs[deck][o], 0);
}

/** Each opponent's win rate against each other one (round robin, `n` games a pair, seats alternating). */
function calibrate(opps: Opponent[], n: number, seed0: number, make: (seed: number) => Agent): Record<string, Record<string, number>> {
  const vs: Record<string, Record<string, number>> = Object.fromEntries(opps.map(x => [x.name, {}]));
  for (let i = 0; i < opps.length; i++) for (let j = i + 1; j < opps.length; j++) {
    let score = 0;
    for (let g = 0; g < n; g++) score += play(opps[i].keys, opps[j].keys, (g % 2) as 0 | 1, seed0 + 7_000_003 + i * 1_009 + j * 101 + g, make).result;
    vs[opps[i].name][opps[j].name] = score / n;
    vs[opps[j].name][opps[i].name] = 1 - score / n;
  }
  return vs;
}

const shares = (opps: Opponent[]) => { const t = opps.reduce((n, x) => n + x.weight, 0) || 1; return opps.map(x => x.weight / t); };
function weighted(ms: Matchup[], opps: Opponent[]): Interval | null {
  if (!ms.length) return null;
  const w = shares(opps);
  const rate = ms.reduce((n, m, i) => n + w[i] * m.rate, 0);
  const se = Math.sqrt(ms.reduce((n, m, i) => n + w[i] ** 2 * m.rate * (1 - m.rate) / m.games, 0));
  return { rate, lo: Math.max(0, rate - Z * se), hi: Math.min(1, rate + Z * se) };
}
function weightedDiff(a: Matchup[], b: Matchup[], opps: Opponent[]): Interval {
  const w = shares(opps);
  const rate = a.reduce((n, m, i) => n + w[i] * (m.rate - b[i].rate), 0);
  const se = Math.sqrt(a.reduce((n, m, i) => n + w[i] ** 2 * (m.rate * (1 - m.rate) / m.games + b[i].rate * (1 - b[i].rate) / b[i].games), 0));
  return { rate, lo: rate - Z * se, hi: rate + Z * se };
}

/** How far the numbers can be trusted, in words a player can read. */
function trust(o: CompareOptions, decks: DeckReport[], unratedOpps: string[], games: GameOut[]): Trust {
  const reasons: string[] = [
    o.agent === 'scripted'
      ? "Both sides are played by beginner bots: they develop, power up whatever is Active and hit as hard as they can, with random targets."
      : "Both sides are played by rule-of-thumb bots: they power up their hardest hitter, keep the strongest ready Pokémon Active and use Boss's Orders for Knock Outs, but don't plan turns ahead or hold cards back.",
  ];
  let level: TrustLevel = 'high';
  const lower = (to: TrustLevel) => { if (to === 'low' || (to === 'medium' && level === 'high')) level = to; };
  for (const d of decks) if (d.coverage.unsupported.length) { lower('low'); reasons.push(`${d.name} can't be rated: the simulator doesn't play ${d.coverage.unsupported.join(', ')}.`); }
  if (unratedOpps.length) reasons.push(`Left out (cards not simulated): ${unratedOpps.join(', ')}.`);
  const deckOutShare = games.length ? games.filter(x => x.reason === DECK_OUT).length / games.length : 0;
  const kos = games.map(x => x.firstKO).filter((x): x is number => x !== null);
  const bots = { deckOutShare, medianTurns: median(games.map(x => x.turns)), medianFirstKO: kos.length ? median(kos) : null };
  if (games.length) {
    if (deckOutShare > 0.25) { lower('low'); reasons.push(`${pct(deckOutShare)} of simulated games ended with a deck running out; real games almost never do. The bots play like beginners, so these win rates say more about which list is easier to play badly than which is stronger.`); }
    else if (deckOutShare > 0.1) { lower('medium'); reasons.push(`${pct(deckOutShare)} of simulated games ended with a deck running out (real games: about 0%).`); }
    if (bots.medianTurns > REAL_GAMES.medianTurns * 1.5) { lower('medium'); reasons.push(`Simulated games last ${bots.medianTurns} turns at the median; real ones about ${REAL_GAMES.medianTurns}.`); }
    if (bots.medianFirstKO !== null && bots.medianFirstKO > REAL_GAMES.medianFirstKO * 1.5) { lower('medium'); reasons.push(`The first Knock Out comes on turn ${bots.medianFirstKO} at the median; in real games turn ${REAL_GAMES.medianFirstKO}.`); }
  }
  for (const d of decks) {
    if (d.coverage.gaps.length) { lower('medium'); reasons.push(`${d.name}: ${d.coverage.gaps.join(' ')}`); }
    if (d.coverage.aliased.length) reasons.push(`${d.name} plays ${d.coverage.aliased.length} effect${d.coverage.aliased.length > 1 ? 's' : ''} by another card's identical text (${d.coverage.aliased.join('; ')}).`);
  }
  return { level, reasons, bots };
}
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** Card names of a list, for display: "4 Teal Mask Ogerpon ex". */
export function listNames(keys: string[]): string[] {
  const n = new Map<string, number>();
  for (const k of keys) { const c = cardByKey(k); const name = c?.n ?? k; n.set(name, (n.get(name) ?? 0) + 1); }
  return [...n].map(([k, v]) => `${v} ${k}`);
}
