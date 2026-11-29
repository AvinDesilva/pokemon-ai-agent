// The training pool's rules for trusting a labeler (docs/training-pool-plan.md, section 3). The calibration page shows
// these to players. The checker job (part 4) reads them when it sets tiers, and its decisions go in this file too.

/** When a labeler's gold agreement sets their tier. */
export const TIERS = {
  /** Gold turns needed before a tier is set. A turn doesn't count when either side said Unsure. */
  minTurns: 15,
  /** Weighted kappa against the gold labels at or above which a labeler is trusted... */
  trusted: 0.5,
  /** ...and below which they're demoted. In between, they're asked to label more gold turns. */
  demoted: 0.3,
} as const;

/** AI model names one account can calibrate (the database enforces this too). */
export const MAX_CALIBRATION_MODELS = 3;

/** How often a trusted labeler is offered a gold game when they start labeling one of their own: 1 in 10. */
export const RECHECK_ODDS = 0.1;

/** The gold set the plan aims for before calibration opens: about this many games and of the admin's turns. */
export const GOLD_TARGET = { games: 5, turns: 40 } as const;

export type Tier = 'calibrating' | 'trusted' | 'demoted';
