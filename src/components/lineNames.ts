// How the turn page names its lines, and the draw check's own line (drawCheck.ts) as one of them.
import type { TurnReview } from '../engine/policy';
import type { Row } from './talkScenes';

// A line is named by its most telling step: the attack, then a gust, an evolution, a Trainer, Energy, a Benched Pokemon.
const STEP_RANK: RegExp[] = [/ uses /, /Boss's Orders|Counter Catcher|Prime Catcher|on .* to the Active|gust/i, /Evolve|Rare Candy/i, /^[A-Z][^:]*:/, /^Attach/i, /^Bench/i];

/** Is this the line the turn's rating recommends? The draw check can put another line in the place of the engine's best. */
export const recommended = (review: TurnReview, plan: { text: string }[]) =>
  plan.map(x => x.text).join('|') === review.plan.map(x => x.text).join('|');

/**
 * The draw check's line ("Better: ...") as a line of its own, when it isn't one of the engine's lines already: the check
 * judges a draw Supporter before the draw, so its line can end at the draw, with no cards nobody could know.
 */
export function drawRow(review: TurnReview): Row | null {
  const line = review.draw?.line;
  if (!line || !review.engineBetter || review.alternatives.some(x => recommended(review, x.plan))) return null;
  const last = review.plan[review.plan.length - 1]?.text ?? '';
  const named = last.startsWith('Then the best play')
    ? { name: review.plan.slice(0, -1).map((p, i) => i ? p.text.replace(/^(Attach|Evolve|Retreat|Bench) /, v => v.toLowerCase()) : p.text).join(', then '), rest: 'Then the best play for what you draw' }
    : lineName(review.plan);
  return { key: 'draw', ...named, accuracy: 100, label: 'Best', plan: review.plan, hl: {}, ...(line.from === undefined ? {} : { from: line.from }) };
}

/**
 * The rows with the line the rating recommends first, so it's the one Rotom offers: the draw check's own, or one of the
 * review's that it chose over the first pass's best.
 */
export function offeredFirst(review: TurnReview, rows: Row[]): Row[] {
  const first = drawRow(review) ?? (review.engineBetter ? rows.find(r => !r.yours && recommended(review, r.plan ?? [])) : undefined);
  return first ? [first, ...rows.filter(r => r !== first)] : rows;
}

/** A line's short name (its most telling step) and the rest of its steps. */
export function lineName(plan: { text: string }[]): { name: string; rest: string } {
  const steps = plan.length ? plan : [{ text: 'Pass' }];
  const rank = (t: string) => { const i = STEP_RANK.findIndex(r => r.test(t)); return i < 0 ? STEP_RANK.length : i; };
  const key = [...steps].sort((p, q) => rank(p.text) - rank(q.text))[0];
  const m = key.text.match(/ uses (.+?)(?: \(| for | on |:|$)/);
  return { name: m ? m[1] : key.text, rest: steps.filter(p => p !== key).map(p => p.text).join(' · ') };
}
