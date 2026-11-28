// How well human turn labels agree with the engine's (Phase 4). Labels are ordinal: Best < Good < Inaccuracy < Mistake.
// "Unsure" (human) and "Unrated" (engine) are counted but left out of the agreement numbers.
import type { Label } from './policy';
import type { HumanLabel } from '../library';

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

export function agreement(pairs: Pair[]): Agreement {
  const ord = pairs.filter(p => rank(p.human) >= 0 && rank(p.engine) >= 0);
  const unsure = pairs.filter(p => p.human === 'Unsure').length;
  const unrated = pairs.filter(p => p.engine === 'Unrated').length;
  const n = ord.length;
  if (!n) return { n, exact: null, withinOne: null, kappa: null, unsure, unrated };
  const exact = ord.filter(p => p.human === p.engine).length / n;
  const withinOne = ord.filter(p => Math.abs(rank(p.human) - rank(p.engine)) <= 1).length / n;
  const K = ORDINAL.length;
  const w = (i: number, j: number) => ((i - j) ** 2) / ((K - 1) ** 2);
  const h = ORDINAL.map(() => 0); const e = ORDINAL.map(() => 0);
  let obs = 0;
  for (const p of ord) {
    const i = rank(p.human); const j = rank(p.engine);
    h[i]++; e[j]++; obs += w(i, j);
  }
  obs /= n;
  let exp = 0;
  for (let i = 0; i < K; i++) for (let j = 0; j < K; j++) exp += (h[i] / n) * (e[j] / n) * w(i, j);
  const kappa = n >= 2 && exp > 0 ? 1 - obs / exp : null;
  return { n, exact, withinOne, kappa, unsure, unrated };
}

/** How far apart two labels are (ordinal steps), or null when either side has no ordinal label. */
export function distance(p: Pair): number | null {
  const a = rank(p.human); const b = rank(p.engine);
  return a < 0 || b < 0 ? null : Math.abs(a - b);
}
