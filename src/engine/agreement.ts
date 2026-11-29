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
