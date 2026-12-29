// Stepping two lines at once (Compare.tsx). A line of n steps stands anywhere from -1 (the board before its first step)
// to n - 1 (its last). Kept apart from the component so it can be tested without rendering it.
import type { Mon, Side, Snapshot } from '../engine/game';
import type { LogEvent } from '../engine/parser';

/** Where each line stands: the player's own, and the engine's. */
export interface Pair { mine: number; engine: number }

/** A line at its opening board, before its first step. */
const START: Pair = { mine: -1, engine: -1 };

/**
 * Both lines one step on (or back), counted from the one further along: a line stepped by itself falls back in with the
 * other on the next step taken together, and the shorter line waits on its last board while the longer one finishes.
 * `level` is a place where the two stand side by side (where they split). An engine line that opens "After your Lillie's
 * Determination" is one step in where yours may be three, so it waits on its opening board until yours gets there.
 */
export function stepBoth(at: Pair, by: number, lengths: Pair, level: Pair = START): Pair {
  const wait: Pair = { mine: Math.max(0, level.engine - level.mine), engine: Math.max(0, level.mine - level.engine) };
  const clock = (k: keyof Pair) => (at[k] < 0 ? -1 : at[k] + wait[k]);
  const n = Math.max(clock('mine'), clock('engine')) + by;
  const place = (k: keyof Pair) => Math.max(-1, Math.min(n - wait[k], lengths[k] - 1));
  return { mine: place('mine'), engine: place('engine') };
}

/** Whether both lines have played out. */
export const bothDone = (at: Pair, lengths: Pair) => at.mine >= lengths.mine - 1 && at.engine >= lengths.engine - 1;

const sorted = (cards: string[]) => [...cards].sort().join('|');
const monKey = (m: Mon | null) => m && [m.name, m.damage, m.status ?? '', sorted(m.markers ?? []), sorted(m.energy), sorted(m.tools)].join('/');

/** Whether two hands can be the same cards: as many of each, with a card only one of them names hidden in the other. */
function sameHand(a: Side, b: Side): boolean {
  if (a.handKnown.length + a.handUnknown !== b.handKnown.length + b.handUnknown) return false;
  const left = [...b.handKnown];
  const extra = a.handKnown.filter(c => { const i = left.indexOf(c); if (i >= 0) left.splice(i, 1); return i < 0; });
  return extra.length <= b.handUnknown && left.length <= a.handUnknown;
}

/** Whether two boards look the same: the Pokémon in play (in any order on the Bench), Stadium, hands and piles. */
export function sameBoard(a: Snapshot, b: Snapshot): boolean {
  if (a === b) return true;
  return a.stadium?.name === b.stadium?.name && Object.keys(a.sides).every(name => {
    const x = a.sides[name], y = b.sides[name];
    return !!y && monKey(x.active) === monKey(y.active) && sorted(x.bench.map(m => monKey(m)!)) === sorted(y.bench.map(m => monKey(m)!))
      && x.deck === y.deck && x.prizesLeft === y.prizesLeft && sorted(x.discard) === sorted(y.discard) && sameHand(x, y);
  });
}

/**
 * What you had already played on the board an engine line starts from, which its steps don't list: a Water Energy attached
 * before your draw Supporter, for a line from just before it, or before the Trade of a line that opens "After your Trade".
 * `from`: where the line starts, when not at the start of the turn (Row.from).
 */
export function playedBefore(own: { text: string; idx: number }[], line: { from?: number; plan?: { text: string; from?: number }[] }): string[] {
  const at = line.plan?.[0]?.from ?? line.from ?? 0;
  return own.filter(s => s.idx < at).map(s => s.text);
}

/**
 * Where an engine line starts, in words: the start of the turn, or just before the draw it is judged from (your draw
 * Supporter, or an Ability such as Trade). `before`: what you had already played there (playedBefore).
 */
export function startText(events: LogEvent[], from: number | undefined, before: string[]): string {
  if (from === undefined || !before.length) return 'the start of the turn';
  const e = events[from];
  const name = e?.kind === 'playTrainer' ? e.card : e?.kind === 'ability' ? e.attack : undefined;
  return name ? `just before your ${name}` : 'partway through your turn';
}

/** A line's boards: the one before its first step, then the one after each. */
export interface Boards { start: Snapshot; steps: { board: Snapshot }[] }

/**
 * The first step where the two lines part: the one after the last board they share, walking both from the start. One
 * engine step can cover several of yours ("After your Lillie's Determination"), so yours moves on to where they meet.
 * A line with no steps left there stays on its last board. Lines that never part open at the start.
 */
export function splitAt(mine: Boards, engine: Boards): Pair {
  const board = (l: Boards, i: number) => (i < 0 ? l.start : l.steps[i].board);
  const meet = (from: number, b: Snapshot) => {
    for (let i = from; i < mine.steps.length; i++) if (sameBoard(board(mine, i), b)) return i;
    return null;
  };
  // An engine line can start partway through the turn, at your draw Supporter.
  let m = meet(-1, engine.start);
  if (m === null) return START;
  let e = -1;
  while (e + 1 < engine.steps.length) {
    const next = meet(m, board(engine, e + 1));
    if (next === null) break;
    m = next; e++;
  }
  if (m === mine.steps.length - 1 && e === engine.steps.length - 1) return START;
  return { mine: Math.min(m + 1, mine.steps.length - 1), engine: Math.min(e + 1, engine.steps.length - 1) };
}
