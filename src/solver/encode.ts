// What the app sends the learned solver (docs/solver-aws.md): numbers only, never the log, card names or player names.
// One row per line the engine scored for a turn (the user's own line and the engine's alternatives), each the board at
// the start of the turn (the win chart's inputs) plus the line's own terms and look-ahead parts. The server's model
// lists the features it was fitted on, in this order; a model fitted on another schema is refused, not misread.
import type { Analysis } from '../engine/analyze';
import { withCardIds } from '../engine/cards';
import type { LookParts, Terms, TurnReview } from '../engine/policy';
import { winFeatures, WIN_KEYS } from '../engine/summary';

/**
 * Bump when SOLVER_FEATURES changes, or when what a feature is worked out from does, and fit a new model for it: until
 * then the server refuses the request, so an old model never gets inputs it wasn't fitted on.
 * 2: the look-ahead no longer reads their damage from later turns (docs/realistic-draws-plan.md, step 0).
 * 3: without a deck list, nor the player's own cards that first show in later turns.
 * 4: the look-ahead's odds for the user's next turn count the draws of the Abilities they keep in play (step 2).
 * 5: a line's terms no longer count an Ignition Energy, which is discarded at the end of the turn, and count its 3 Energy
 *    on an Evolution Pokémon.
 * 6: the same terms count what every Special Energy's text says it provides (Neo Upper Energy: 2 of any type on a Stage 2).
 * 7: "attackers ready" counts a Special Energy the line keeps in hand, as next turn's attachment.
 * 8: the added terms count a full Bench while Fezandipiti ex or Meowth ex is still to come (docs/bench-room-value.md).
 * 9: a line's terms count both Benches for Full Moon Rondo, and the Weakness Fairy Zone gives Dragon Pokémon.
 * 10: a Benched Tera Pokémon takes no attack damage in the look-ahead, and every Tera Pokémon counts for what asks for one
 *    (Jewel Breaker's damage, the Bench of 8 under Area Zero Underdepths).
 */
export const SOLVER_SCHEMA = 10;

const BOARD = WIN_KEYS.filter(k => k !== 'intercept');
const TERMS: (keyof Terms)[] = ['prizes', 'win', 'reply', 'followUp', 'exposure', 'readyNext', 'pressure', 'evolution', 'bench', 'energy', 'added'];
const LOOK: (keyof LookParts)[] = ['replyPrizes', 'replyWin', 'followPrizes', 'followWin'];

export const SOLVER_FEATURES: string[] = [...BOARD.map(k => `board.${k}`), ...TERMS.map(k => `term.${k}`), ...LOOK.map(k => `look.${k}`)];

export interface SolverLine { key: string; x: number[] }
export interface SolverRequest { schema: number; engineVersion: number; features: string[]; lines: SolverLine[] }
export interface SolverValue { key: string; pWin: number }
export interface SolverResponse { model: string; values: SolverValue[] }

/** The board's features from the user's side at the start of a turn (all 0 when the board can't be read). */
export function boardAt(a: Analysis, r: TurnReview): number[] {
  return withCardIds(a.parsed.cardIds, () => {
    const snap = a.snaps[Math.min(r.startEvent, a.snaps.length - 1)];
    // Who went first, with the win curve's own fallback (the first turn's player), so the inputs match it.
    const first = a.firstPlayer ?? a.parsed.events.find(e => e.kind === 'turn')?.player;
    const f = snap ? winFeatures(snap, a.user, a.opponent, a.user, first) : null;
    return BOARD.map(k => f?.[k] ?? 0);
  });
}

export const lineFeatures = (board: number[], terms: Terms, look: LookParts): number[] =>
  [...board, ...TERMS.map(k => terms[k] ?? 0), ...LOOK.map(k => look[k] ?? 0)];

/**
 * The request for one rated turn: `you` is the user's line, `e0`, `e1`... the engine's alternatives in the order the
 * review lists them. Null for an Unrated turn (its terms don't describe what the user did).
 */
export function turnRequest(a: Analysis, r: TurnReview, engineVersion: number): SolverRequest | null {
  if (r.label === 'Unrated') return null;
  const board = boardAt(a, r);
  const lines: SolverLine[] = [
    { key: 'you', x: lineFeatures(board, r.actualTerms, r.actualLook) },
    ...r.alternatives.map((alt, i) => ({ key: `e${i}`, x: lineFeatures(board, alt.terms, alt.look) })),
  ];
  return { schema: SOLVER_SCHEMA, engineVersion, features: SOLVER_FEATURES, lines };
}
