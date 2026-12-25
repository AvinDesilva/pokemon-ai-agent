// Stepping two lines at once (Compare.tsx). A line of n steps stands anywhere from -1 (the board before its first step)
// to n - 1 (its last). Kept apart from the component so it can be tested without rendering it.

/** Where each line stands: the player's own, and the engine's. */
export interface Pair { mine: number; engine: number }

/**
 * Both lines at the same step, counted from the one further along: a line stepped by itself falls back in with the other
 * on the next step taken together, and the shorter line waits on its last board while the longer one finishes.
 */
export function stepBoth(at: Pair, by: number, lengths: Pair): Pair {
  const n = Math.max(-1, Math.max(at.mine, at.engine) + by);
  return { mine: Math.min(n, lengths.mine - 1), engine: Math.min(n, lengths.engine - 1) };
}

/** Whether both lines have played out. */
export const bothDone = (at: Pair, lengths: Pair) => at.mine >= lengths.mine - 1 && at.engine >= lengths.engine - 1;
