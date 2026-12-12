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
   * checked against its real one (REAL_WIN_RATES; 50% when unknown): a deck far off is one the bots misplay, and its
   * matchups are flagged.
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
  /** Each opponent's win rate against the other opponents with these bots (calibration), when run. */
  oppStrength?: Record<string, number>;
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
  const oppStrength = o.calibrate ? calibrate(oppsOk, o.calibrate, seed0, make) : undefined;
  const misplayed = new Set(Object.entries(oppStrength ?? {}).filter(([n, r]) => Math.abs(r - targetRate(n)) > realGap(n)).map(([n]) => n));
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
    t.reasons.push(`With the bots, ${[...misplayed].map(n => `${n} wins ${pct(oppStrength![n])} against the other meta decks (real: ${pct(targetRate(n))})`).join('; ')}. The bots misplay ${misplayed.size > 1 ? 'those decks' : 'that deck'}, so results against ${misplayed.size > 1 ? 'them' : 'it'} are flagged.`);
  }
  return { games: o.games, agent: o.agent ?? 'heuristic', ...(oppStrength ? { oppStrength } : {}), decks, diff, trust: t };
}

/** How far from 50% an opponent's win rate against the other meta decks may be before its matchups are flagged. */
export const MISPLAY_GAP = 0.15;

/**
 * Real win rates of the simulator's meta decks: fullbench replays (docs/fullbench-dataset.md) played 2026-10-14 to
 * 2026-12-01, both sides of each game, by the archetype the prepared data maps to each DECKS list (decks.jsonl simDeck).
 * The held-out test games (from 2026-12-02) are left out. Against the whole field, not only these decks, and uploaders
 * win a little more than half their games, so a target, not an exact match.
 */
export const REAL_WIN_RATES: Record<string, { rate: number; games: number }> = {
  dragapult: { rate: 0.458, games: 131 }, zoroark: { rate: 0.681, games: 69 }, festival: { rate: 0.523, games: 44 },
  kangaskhanRayquaza: { rate: 0.509, games: 53 }, alakazam: { rate: 0.591, games: 22 }, excadrill: { rate: 0.587, games: 46 },
  kangaskhanOgerpon: { rate: 0.448, games: 29 },
};
/** How far the bots' win rate with a deck may be from its real one: 10 points, or the real rate's own 95% margin. */
export const realGap = (deck: string) => {
  const r = REAL_WIN_RATES[deck];
  return r ? Math.max(0.1, 1.96 * Math.sqrt(r.rate * (1 - r.rate) / r.games)) : MISPLAY_GAP;
};
/** The win rate a deck should have against the meta: its real one when known, else even. */
export const targetRate = (deck: string) => REAL_WIN_RATES[deck]?.rate ?? 0.5;

/** Each opponent's win rate against the others (round robin, `n` games a pair, seats alternating). */
function calibrate(opps: Opponent[], n: number, seed0: number, make: (seed: number) => Agent): Record<string, number> {
  const score: Record<string, number> = {}, games: Record<string, number> = {};
  for (let i = 0; i < opps.length; i++) for (let j = i + 1; j < opps.length; j++) {
    for (let g = 0; g < n; g++) {
      const r = play(opps[i].keys, opps[j].keys, (g % 2) as 0 | 1, seed0 + 7_000_003 + i * 1_009 + j * 101 + g, make).result;
      score[opps[i].name] = (score[opps[i].name] ?? 0) + r;
      score[opps[j].name] = (score[opps[j].name] ?? 0) + 1 - r;
      games[opps[i].name] = (games[opps[i].name] ?? 0) + 1;
      games[opps[j].name] = (games[opps[j].name] ?? 0) + 1;
    }
  }
  return Object.fromEntries(opps.map(x => [x.name, games[x.name] ? score[x.name] / games[x.name] : 0.5]));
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
