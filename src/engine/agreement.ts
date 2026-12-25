// How well human turn labels agree with the engine's, and labelers with each other (Phase 4). Labels are ordinal: Best < Good < Inaccuracy < Mistake.
// "Unsure" (human) and "Unrated" (engine) are counted but left out of the agreement numbers.
import type { Label } from './policy';
import type { HumanLabel, LabelRecord } from '../library';

export const ORDINAL = ['Best', 'Good', 'Inaccuracy', 'Mistake'] as const;
type Ord = (typeof ORDINAL)[number];
const rank = (l: string) => ORDINAL.indexOf(l as Ord);

export interface Pair { human: HumanLabel; engine: Label }

export const HUMAN_ROWS: HumanLabel[] = ['Best', 'Good', 'Inaccuracy', 'Mistake', 'Unsure'];
export const ENGINE_COLS: Label[] = ['Best', 'Good', 'Inaccuracy', 'Mistake', 'Unrated'];

/** counts[row][col]: human label (rows, HUMAN_ROWS order) x engine label (cols, ENGINE_COLS order). */
export function confusion(pairs: Pair[]): number[][] {
  const m = HUMAN_ROWS.map(() => ENGINE_COLS.map(() => 0));
  for (const p of pairs) m[HUMAN_ROWS.indexOf(p.human)][ENGINE_COLS.indexOf(p.engine)]++;
  return m;
}

export interface Agreement {
  /** Pairs where both sides gave an ordinal label. */
  n: number;
  exact: number | null;
  withinOne: number | null;
  /** Quadratic-weighted Cohen's kappa; null when it's undefined (fewer than 2 pairs or no expected disagreement). */
  kappa: number | null;
  unsure: number;
  unrated: number;
}

/** Agreement on any pairs of labels (a, b): only pairs where both sides gave an ordinal label count. */
export function ordinalAgreement(pairs: { a: string; b: string }[]): Omit<Agreement, 'unsure' | 'unrated'> {
  const ord = pairs.filter(p => rank(p.a) >= 0 && rank(p.b) >= 0);
  const n = ord.length;
  if (!n) return { n, exact: null, withinOne: null, kappa: null };
  const exact = ord.filter(p => p.a === p.b).length / n;
  const withinOne = ord.filter(p => Math.abs(rank(p.a) - rank(p.b)) <= 1).length / n;
  const K = ORDINAL.length;
  const w = (i: number, j: number) => ((i - j) ** 2) / ((K - 1) ** 2);
  const h = ORDINAL.map(() => 0); const e = ORDINAL.map(() => 0);
  let obs = 0;
  for (const p of ord) {
    const i = rank(p.a); const j = rank(p.b);
    h[i]++; e[j]++; obs += w(i, j);
  }
  obs /= n;
  let exp = 0;
  for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) exp += (h[i] / n) * (e[j] / n) * w(i, j);
  const kappa = n >= 2 && exp > 0 ? 1 - obs / exp : null;
  return { n, exact, withinOne, kappa };
}

export function agreement(pairs: Pair[]): Agreement {
  return {
    ...ordinalAgreement(pairs.map(p => ({ a: p.human, b: p.engine }))),
    unsure: pairs.filter(p => p.human === 'Unsure').length,
    unrated: pairs.filter(p => p.engine === 'Unrated').length,
  };
}

/** How far apart two labels are (ordinal steps), or null when either side has no ordinal label. */
export function distance(p: Pair): number | null {
  const a = rank(p.human); const b = rank(p.engine);
  return a < 0 || b < 0 ? null : Math.abs(a - b);
}

/** Two labelers' labels on the same turn. */
export interface RaterPair { a: HumanLabel; b: HumanLabel; gameId: string; seq: number; turn: number }

/** The turns both labelers labeled, matched on game and turn. */
export function raterPairs(labels: LabelRecord[], a: string, b: string): RaterPair[] {
  const theirs = new Map(labels.filter(l => l.labeler === b).map(l => [`${l.gameId}#${l.seq}`, l]));
  return labels.flatMap(l => {
    const o = l.labeler === a && a !== b ? theirs.get(`${l.gameId}#${l.seq}`) : undefined;
    return o ? [{ a: l.label, b: o.label, gameId: l.gameId, seq: l.seq, turn: l.turn }] : [];
  });
}

/** Agreement between two labelers, with how many shared turns either marked Unsure. */
export function raterAgreement(pairs: RaterPair[]): Omit<Agreement, 'unrated'> {
  return { ...ordinalAgreement(pairs), unsure: pairs.filter(p => p.a === 'Unsure' || p.b === 'Unsure').length };
}

/** counts[row][col]: labeler A (rows) x labeler B (cols), both in HUMAN_ROWS order. */
export function raterConfusion(pairs: RaterPair[]): number[][] {
  const m = HUMAN_ROWS.map(() => HUMAN_ROWS.map(() => 0));
  for (const p of pairs) m[HUMAN_ROWS.indexOf(p.a)][HUMAN_ROWS.indexOf(p.b)]++;
  return m;
}

/** The pair of labelers with the most turns in common (null with fewer than two labelers). */
export function busiestPair(labels: LabelRecord[]): [string, string] | null {
  const names = [...new Set(labels.map(l => l.labeler))].sort();
  let best: [string, string] | null = null; let most = -1;
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    const n = raterPairs(labels, names[i], names[j]).length;
    if (n > most) { most = n; best = [names[i], names[j]]; }
  }
  return best;
}

/**
 * A labeler's track record of calls against the engine, in the order they were made: how many agreed exactly or within
 * one step, the current and best runs of exact agreement, and the same for the last `recentN` calls. Each call is judged
 * against the engine's label when it was made (LabelRecord.engine), the answer the labeler was guessing. Unsure labels
 * and turns the engine couldn't rate aren't calls, and don't break a run.
 */
export interface CallRecord {
  calls: number; agreed: number; close: number;
  /** Exact agreements in a row, ending with the latest call; the longest such run. */
  streak: number; best: number;
  recent: { calls: number; agreed: number };
  /** When the latest call was made (LabelRecord.at), so a streak is only told about on that call. */
  lastAt?: string;
  /**
   * The share of each run of TREND_WINDOW calls that matched, from the TREND_WINDOW-th call on (one point per call), and
   * how far the latest point is above the one TREND_WINDOW calls before it (null until there are two windows' worth).
   */
  rolling: number[]; trend: number | null;
  /** Instinct's share of the player's experience (callXp), in total and from the latest call. */
  xp: number; gain: number;
}
/** A call on Instinct's scale: 100 for a match, 50 one step off, 0 further (instinctScore averages these). */
export const callValue = (d: number) => (d === 0 ? 100 : d === 1 ? 50 : 0);
/**
 * Experience per point a call beats the player's Instinct so far. Every turn rated before Rotom says is a call, so with
 * this rate Instinct earns several times what the other skill chart axes do, which earn per game (profile.ts SKILL_EXP).
 */
export const INSTINCT_EXP = 1;
/**
 * The experience a call earns, like a Pokémon's after a battle, but for getting better: the points by which it beats the
 * average of the player's earlier calls (`before`, 50 before any). A call at or under that average earns nothing, and
 * nothing is ever taken away.
 */
export const callXp = (d: number, before = 50) => Math.round(INSTINCT_EXP * Math.max(0, callValue(d) - before));
/** The experience a level starts at: 50 for level 2, then each level needs 50 more than the last (150, 300, 500, …). */
export const levelXp = (level: number) => 25 * level * (level - 1);
/** The level for an amount of experience, and how far into it: `into` of `span` points toward the next. */
export function expLevel(xp: number): { level: number; into: number; span: number } {
  let level = 1;
  while (levelXp(level + 1) <= xp) level++;
  return { level, into: xp - levelXp(level), span: levelXp(level + 1) - levelXp(level) };
}
/**
 * The title that goes with a level, from Bulbapedia's list of trainer classes: each starts at its level, so a new player
 * is a Youngster and a long-time one a Master Class. Classes that name a place or point to the games outright (Gym
 * Leader, Pokémon Breeder, a team's Grunt) are left out.
 */
export const TRAINER_CLASSES: readonly (readonly [fromLevel: number, name: string])[] = [
  [1, 'Youngster'], [4, 'Bug Catcher'], [7, 'Camper'], [10, 'Fisher'], [13, 'Hiker'], [16, 'Gentleman'], [19, 'Psychic'],
  [22, 'Scientist'], [25, 'Black Belt'], [28, 'Expert'], [31, 'Veteran'], [36, 'Sage'], [45, 'Master Class'],
];
export const trainerClass = (level: number) => [...TRAINER_CLASSES].reverse().find(([from]) => level >= from)![1];
/** Fewest calls before Instinct (the track record as a skill chart axis) says anything. */
export const INSTINCT_MIN_CALLS = 10;
/**
 * Instinct: how well the player's own rating of a turn, made before Rotom said, matches Rotom's. The average of the share
 * of calls that matched exactly and the share within one step, out of 100; null until INSTINCT_MIN_CALLS calls.
 */
export const instinctScore = (r: CallRecord) => (r.calls >= INSTINCT_MIN_CALLS ? Math.round(100 * (r.agreed + r.close) / (2 * r.calls)) : null);
/** A letter for Instinct. A call is harder to match than a turn is to play well, so the bands sit lower than the turn axes'. */
export const instinctGrade = (x: number | null) => (x === null ? '–' : x >= 90 ? 'S' : x >= 80 ? 'A' : x >= 70 ? 'B' : x >= 60 ? 'C' : 'D');
/** How many calls each point of the track record's trend covers. */
export const TREND_WINDOW = 10;
/**
 * How far a label was from the engine's when it was made, or null when it isn't a call (Unsure, or a turn the engine
 * couldn't rate, or one first rated after the engine's view was shown: engine.shown). A label changed after that view
 * counts as the call first made (engine.call).
 */
export const callDistance = (l: LabelRecord) => l.engine.shown ? null : distance({ human: l.engine.call ?? l.label, engine: l.engine.label });
/** A labeler's calls in the order they were made, each with the experience it earned (callXp). */
function callsInOrder(labels: LabelRecord[]): { gameId: string; at: string; d: number; xp: number }[] {
  let sum = 0;
  return labels
    .map(l => ({ gameId: l.gameId, at: l.at, d: callDistance(l) }))
    .filter((x): x is { gameId: string; at: string; d: number } => x.d !== null)
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .map((c, i) => { const xp = callXp(c.d, i ? sum / i : 50); sum += callValue(c.d); return { ...c, xp }; });
}
/** The experience one game's calls earned, out of all the labeler's calls (callRecord's xp is the sum over every game). */
export const gameCallXp = (labels: LabelRecord[], gameId: string) =>
  callsInOrder(labels).reduce((s, c) => s + (c.gameId === gameId ? c.xp : 0), 0);
export function callRecord(labels: LabelRecord[], recentN = 20): CallRecord {
  const calls = callsInOrder(labels);
  let run = 0, best = 0;
  for (const c of calls) { run = c.d === 0 ? run + 1 : 0; best = Math.max(best, run); }
  const recent = calls.slice(-recentN);
  const rolling: number[] = [];
  for (let i = TREND_WINDOW; i <= calls.length; i++) rolling.push(calls.slice(i - TREND_WINDOW, i).filter(c => c.d === 0).length / TREND_WINDOW);
  const trend = rolling.length > TREND_WINDOW ? rolling[rolling.length - 1] - rolling[rolling.length - 1 - TREND_WINDOW] : null;
  return {
    rolling, trend, xp: calls.reduce((s, c) => s + c.xp, 0), gain: calls.at(-1)?.xp ?? 0,
    calls: calls.length, agreed: calls.filter(c => c.d === 0).length, close: calls.filter(c => c.d <= 1).length,
    streak: run, best, recent: { calls: recent.length, agreed: recent.filter(c => c.d === 0).length }, lastAt: calls.at(-1)?.at,
  };
}
