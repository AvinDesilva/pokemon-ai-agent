// The draw-Supporter check (docs/draw-supporter-plan.md): a draw Supporter (Lillie's Determination, Professor's
// Research, Iono, Judge) is valued by every hand it could draw, never by the one it did. For each hand sampled from the
// cards the player couldn't see, the engine finds the best way to finish the turn, and the Supporter's value is the
// average. The Supporter choice is judged before the draw; what the player did after drawing is judged on the real hand.
// Like the order check it is slow, so the app runs it in the background worker (orderWorker.ts) and the turn's label
// updates when it finishes. The scoring lives in reviewGame (policy.ts, checkDrawSupporters); this file holds the types,
// the card reading and the text.
import { trainer } from './cards';
import type { Label, PlanStep } from './policy';

export const DRAW = {
  /** Hands sampled per draw Supporter (merged when they hold the same cards a line can use). */
  samples: 16,
  /** At most this many draw Supporters are tried per turn (the ones that draw most first). */
  maxOptions: 3,
  /** Blind placements tried before a Supporter whose cost takes the hand: the player's board as it is, and the best few. */
  placements: 2,
  /** A hand "beats" the best other play when its finish scores more than this above it (the Best gap). */
  edge: 15,
};

/** What a draw Supporter does to the hand before it draws: nothing, sends it to the discard pile, or shuffles it away. */
export type DrawCost = 'none' | 'discard' | 'shuffle';

export function drawCost(card: string): DrawCost {
  const t = (trainer(card)?.t ?? '').replace(/\s+/g, ' ');
  if (/^Discard your hand/i.test(t)) return 'discard';
  if (/shuffles? (?:your|their|his or her) hand (?:into|and puts it on the bottom of)/i.test(t)) return 'shuffle';
  return 'none';
}

/** One draw Supporter the turn could have played (or did), valued over its possible draws. */
export interface DrawOption {
  card: string;
  /** How it reached the hand: 'Meowth ex' when Last-Ditch Catch would fetch it from the deck. */
  via?: string;
  /** How many cards it draws. */
  draws: number;
  /** Its value: the average, over the sampled hands, of the best finish of the turn (points, like a line's score). */
  value: number;
  /** Distinct hands scored (sampled hands that hold the same useful cards are merged), out of DRAW.samples. */
  hands: number;
  /** Share (0-1) of the sampled hands whose best finish beats the best play without a draw Supporter by DRAW.edge. */
  beats: number;
  /** The steps played before it (a Supporter whose cost takes the hand: the cards worth placing first). */
  before: string[];
  /** Its value played from the board as the player left it (no cards placed first): the player's own choice. */
  asPlayed?: number;
}

/** What the draw-Supporter check found on one turn (TurnReview.draw). */
export interface DrawCheck {
  /** 'supporter': judged when the player played their draw Supporter (the board and hand just before it); 'start': at
   *  the start of the turn, when they played none. */
  at: 'start' | 'supporter';
  /** The draw Supporter the player played, if any. */
  played?: string;
  options: DrawOption[];
  /** The best play from the same point without a draw Supporter (Boss's Orders, Crispin, or no Supporter). */
  other: number;
  /** Where the player played a draw Supporter: how far the best line that played it too (with the cards it really drew)
   *  beats theirs (judged on the real hand), and how far the best other choice beats its average (judged before the
   *  draw). */
  finishGap?: number;
  choiceGap?: number;
  /** Where the player played no draw Supporter: their line's score, and the share (0-1) of the best option's sampled
   *  hands whose finish beats it by DRAW.edge. */
  yours?: number;
  beatsYours?: number;
  /** Where the choice cost points: the better choice, in words, and its value. */
  better?: { what: string; value: number };
  /** Set when the check's own line is the review's plan. from: the log event whose board it starts from (the moment the
   *  player played their draw Supporter); unset, the start of the turn. */
  line?: { from?: number };
  /** The review's gap before the check, and after. */
  gapBefore: number;
  gap: number;
  labelBefore: Label;
  label: Label;
  /** The cards came from a saved deck list, or one the meta guesser completed. */
  pool: 'list' | 'guessed';
  /** The cards the draws were sampled from: the list less what the player could see (their deck and unknown Prizes). */
  unseen: Record<string, number>;
  /** The check's sentence for the turn (always shown when the check ran). */
  text: string;
}

/** The plan the review shows when a draw Supporter is the engine's line. */
export function drawPlan(o: DrawOption, beatsUser: number | null): PlanStep[] {
  const steps: PlanStep[] = o.before.map(text => ({ text }));
  if (o.via) steps.push({ text: `Bench ${o.via}` }, { text: `${o.via}: Last-Ditch Catch; you get ${o.card}` });
  steps.push({ text: `${o.card}: draw ${o.draws} card${o.draws === 1 ? '' : 's'}` });
  steps.push({ text: `Then the best play for what you draw${beatsUser === null ? '' : ` (better than your line in ${Math.round(beatsUser * DRAW.samples)} of ${DRAW.samples} possible draws)`}` });
  return steps;
}

const pts = (n: number) => `${Math.round(n)} point${Math.round(n) === 1 ? '' : 's'}`;
const of16 = (p: number) => `${Math.round(p * DRAW.samples)} of ${DRAW.samples}`;

/** The check's sentence for a turn. */
export function drawText(c: Omit<DrawCheck, 'text'>): string {
  const guess = c.pool === 'guessed' ? ' (Draws sampled from a guessed deck list: save your deck list for exact odds.)' : '';
  const name = (o: DrawOption) => (o.via ? `${o.card} (from ${o.via}'s Last-Ditch Catch)` : o.card);
  if (c.played) {
    const mine = c.options.find(o => o.card === c.played && !o.via);
    if (!mine) return '';
    const value = mine.asPlayed ?? mine.value;
    const out: string[] = [];
    if ((c.choiceGap ?? 0) > DRAW.edge && c.better) {
      out.push(`Playing ${c.played} when you did was worth ${pts(value)} on average over its possible draws. Better: ${c.better.what}, worth ${pts(c.better.value)}. The choice cost ${pts(c.choiceGap!)} before you saw the draw.`);
    } else if (value < c.other - DRAW.edge) {
      out.push(`${c.played} is not marked down: the best play without a draw Supporter scores ${pts(c.other - value)} more on average, but it takes no more Prize cards, and the score doesn't count the extra cards a draw gives you beyond next turn's attack.`);
    } else {
      out.push(`${c.played} was a good choice before the draw: on average it was worth ${pts(value)}, against ${pts(c.other)} for the best play without a draw Supporter, and its draws beat that play in ${of16(mine.beats)} possible hands.`);
    }
    if ((c.finishGap ?? 0) > DRAW.edge) out.push(`With the cards it really drew, the best finish beat yours by ${pts(c.finishGap!)}.`);
    return `${out.join(' ')}${guess}`;
  }
  const top = [...c.options].sort((a, b) => b.value - a.value)[0];
  if (!top || c.yours === undefined) return '';
  if (top.value > c.yours + DRAW.edge) {
    return `${name(top)} was worth ${pts(top.value)} on average over its possible draws, ${pts(top.value - c.yours)} more than your line: its draws beat your line in ${of16(c.beatsYours ?? 0)} possible hands.${guess}`;
  }
  return `Drawing with ${name(top)} was worth ${pts(top.value)} on average over its possible draws, no better than your line (${pts(c.yours)}).${guess}`;
}
