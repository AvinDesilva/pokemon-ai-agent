// What each decision of a turn cost (docs/realistic-draws-plan.md, "Verdicts on single steps"): the best finish from the
// board before a step, less the best finish from the board after it. The scoring is in reviewGame (policy.ts, checkSteps),
// in the same background run as the draw check. Notes only: a turn's label, gap and score never read it.

export const STEP = {
  /** A step is marked when it cost more than this, clear of two standard errors where draws are sampled (the Best gap). */
  edge: 15,
};

/** One of the player's steps that cost points. */
export interface StepCost {
  /** The log event of the step. */
  idx: number;
  /** Points it cost: the best finish before it, less the best finish after it. */
  cost: number;
  /** The better choice from the board just before it. */
  better: string;
}
