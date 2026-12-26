// The draw-Supporter check (docs/draw-supporter-plan.md): a draw Supporter (Lillie's Determination, Professor's
// Research, Iono, Judge) is valued by every hand it could draw, never by the one it did. For each hand sampled from the
// cards the player couldn't see, the engine finds the best way to finish the turn, and the Supporter's value is the
// average. The Supporter choice is judged before the draw; what the player did after drawing is judged on the real hand.
// Like the order check it is slow, so the app runs it in the background worker (orderWorker.ts) and the turn's label
// updates when it finishes. The scoring lives in reviewGame (policy.ts, checkDrawSupporters); this file holds the types,
// the card reading and the text. The draws of Abilities and Items (Trade, Run Errand) are judged the same way, one by one
// (checkStageDraws; docs/realistic-draws-plan.md, step 3).
import { trainer } from './cards';
import type { Label, PlanStep } from './policy';

export const DRAW = {
  /** Hands sampled per draw Supporter (merged when they hold the same cards a line can use). */
  samples: 16,
  /** At most this many draw Supporters are tried per turn (the ones that draw most first). */
  maxOptions: 3,
  /** Blind placements tried before a Supporter whose cost takes the hand: the player's board as it is, and the best few. */
  placements: 2,
  /** The other draws (Trade, Run Errand): the most hands the chosen alternative is scored on, when the gap stays within two
   *  standard errors of a label's boundary; other cards tried for the draw's cost; cards dealt per hand, for the draws after. */
  most: 64,
  costs: 2,
  deep: 24,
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

/** One draw of the turn by an Ability or an Item, judged before its cards were known (checkStageDraws in policy.ts). */
export interface StageDraw {
  /** The Ability or Item, the Pokémon or card it is on, its event, and how many cards it drew. */
  what: string; card?: string; idx: number; draws: number;
  /** What the player's choice was worth: the average, over sampled hands, of the best finish after it. */
  value: number;
  /** Hands sampled, and the standard error of the gap over the hands that scored it. */
  hands: number; se: number;
  /** How far the best other choice beats it over the same hands. */
  gap: number;
  better?: { what: string; value: number };
  /** The card whose draw helps most, and the odds of drawing one. */
  finds?: { card: string; p: number };
}

/** The mean of paired differences, and its standard error. */
export function meanDiff(xs: number[]): { mean: number; se: number } {
  const n = xs.length || 1;
  const mean = xs.reduce((a, x) => a + x, 0) / n;
  const v = xs.reduce((a, x) => a + (x - mean) ** 2, 0) / Math.max(1, n - 1);
  return { mean, se: Math.sqrt(v / n) };
}

/** The odds of at least one of `k` cards among `n` drawn from `total`. */
export function chance(k: number, total: number, n: number): number {
  let none = 1;
  for (let i = 0; i < Math.min(n, total); i++) none *= Math.max(0, total - k - i) / (total - i);
  return 1 - none;
}

/** A hand's different cards, the one worth least to it first: what a draw's cost (Trade's discard) should take. */
export function leastWorth(hand: string[], playable: (c: string) => boolean, gust: (c: string) => boolean, evolvesInPlay: (c: string) => boolean): string[] {
  const n = new Map<string, number>();
  for (const c of hand) n.set(c, (n.get(c) ?? 0) + 1);
  const worth = (c: string) => (gust(c) ? 6 : evolvesInPlay(c) ? 5 : !trainer(c) ? 4 : playable(c) || trainer(c)?.k === 'Supporter' ? 3 : 1) - (n.get(c)! > 1 ? 2 : 0);
  return [...n.keys()].sort((a, b) => worth(a) - worth(b) || a.localeCompare(b));
}

/** What the draw check found on one turn (TurnReview.draw). */
export interface DrawCheck {
  /** 'supporter': judged when the player played their draw Supporter (the board and hand just before it); 'start': at
   *  the start of the turn, when they played none; 'draw': the turn had no draw Supporter to play, only other draws. */
  at: 'start' | 'supporter' | 'draw';
  /** The draw Supporter the player played, if any. */
  played?: string;
  options: DrawOption[];
  /** The best play from the same point without a draw Supporter (Boss's Orders, Crispin, or no Supporter). */
  other?: number;
  /** The turn's other draws, in order, and how far the best line after the last draw beats the player's (on the real hand). */
  stages?: StageDraw[];
  tailGap?: number;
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

/** The other draws' sentences: what each was worth before its cards were known. */
function stageText(c: Omit<DrawCheck, 'text'>): string {
  const out = (c.stages ?? []).map((d, i, all) => {
    const same = all.filter(x => x.what === d.what).length > 1;
    const name = same ? `${d.what} ${all.slice(0, i + 1).filter(x => x.what === d.what).length}` : d.what;
    const finds = d.finds ? ` (finds ${d.finds.card} ${Math.round(d.finds.p * 100)}% of the time)` : '';
    const what = `${name}: draw ${d.draws}${finds}.`;
    return d.better ? `${what} Worth ${pts(d.value)} on average before you saw the cards. Better: ${d.better.what}, worth ${pts(d.better.value)}.` : `${what} The choice cost nothing.`;
  });
  if (c.at === 'draw' && (c.tailGap ?? 0) > DRAW.edge) out.push(`With the cards you really drew, the best finish beat yours by ${pts(c.tailGap!)}.`);
  return out.join(' ');
}

/** The check's sentence for a turn. */
export function drawText(c: Omit<DrawCheck, 'text'>): string {
  const guess = c.pool === 'guessed' ? ' (Draws sampled from a guessed deck list: save your deck list for exact odds.)' : '';
  const main = [supporterText(c), stageText(c)].filter(Boolean).join(' ');
  return main && `${main}${guess}`;
}

function supporterText(c: Omit<DrawCheck, 'text'>): string {
  const name = (o: DrawOption) => (o.via ? `${o.card} (from ${o.via}'s Last-Ditch Catch)` : o.card);
  if (c.played) {
    const mine = c.options.find(o => o.card === c.played && !o.via);
    if (!mine || c.other === undefined) return '';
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
    return out.join(' ');
  }
  const top = [...c.options].sort((a, b) => b.value - a.value)[0];
  if (!top || c.yours === undefined) return '';
  if (top.value > c.yours + DRAW.edge) {
    return `${name(top)} was worth ${pts(top.value)} on average over its possible draws, ${pts(top.value - c.yours)} more than your line: its draws beat your line in ${of16(c.beatsYours ?? 0)} possible hands.`;
  }
  return `Drawing with ${name(top)} was worth ${pts(top.value)} on average over its possible draws, no better than your line (${pts(c.yours)}).`;
}
