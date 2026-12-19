// Uncertain turns (TurnReview.uncertain): where the doubt changes nothing, and how the rest are rated.
//
// The log sometimes never says which of two unlike copies got an Energy, a hit or an Evolution, so the replay's board
// is one of several. For each such turn the review is run again on every other board the doubt allows. When every board
// gives the same rating and the same best line, the review is sure of its verdict (`sameEitherWay: 'review'`); when the
// training row is the same too (the win curve's board inputs and each line's terms), `'training'`. Either way the turn is
// trained on (engine 34), with the replay's own board as its row: on the dev games, adding the 'review' turns lowered
// the value model's held-out log loss a little in 45 of 50 runs (docs/fullbench-dataset.md). When the boards give
// different ratings, the turn is rated by the mean of their gaps (rateOverBoards, engine 35) and isn't trained on.
//
// The other boards, for each doubted Pokemon and the copies it was confused with (Snapshot.unsureTwins):
// - a twin still in play, of the same line (same name, or one has evolved since): the two swap damage, Energy and Tools;
// - a twin of another name (where Energy Switch took its Energy from): one Energy moves between them, either way;
// - a twin that has left play: this one takes the state the twin had when it left, plus what has happened to this one
//   since (the twin may have left with this one's cards, and this one kept the twin's).
// Each board is the turn's start changed that way, and every later snapshot of the turn keeps the same change.
//
// Boards that aren't other boards are dropped (engine 34): one that is the replay's own, or another one already listed,
// with like Benched copies trading cards and damage (boardKey; the Bench has no order), at the turn's start and at its
// end, and one that a damage breakdown of the turn rules out (fitsBreakdowns). A turn with none left is sure after all.
import type { LogEvent, ParsedLog } from './parser';
import { breakdownEnergy, type Mon, type Snapshot } from './game';
import type { Knowledge } from './knowledge';
import type { DeckEntry } from './prizes';
import { accuracyFor, labelFor, reviewGame, type Label, type TurnReview } from './policy';
import { winFeatures, WIN_KEYS } from './summary';
import { deepCopy } from './copy';

/** Most boards tried per turn; a turn whose doubt allows more stays uncertain. */
const MAX_WORLDS = 24;

export interface MonState { damage: number; energy: string[]; tools: string[] }
/** One other board: the start-of-turn state each changed Pokemon (by uid) has in it. */
export type World = Map<number, MonState>;

const stateOf = (m: Mon): MonState => ({ damage: m.damage, energy: [...m.energy], tools: [...m.tools] });
const allMons = (s: Snapshot): Mon[] => Object.values(s.sides).flatMap(sd => (sd.active ? [sd.active, ...sd.bench] : [...sd.bench]));
const sameLine = (a: { name: string; line: string[] }, b: { name: string; line: string[] }) =>
  a.name === b.name || a.line.includes(b.line[0]) || b.line.includes(a.line[0]);

/** a with the cards b has and c lacks added, and those c has and b lacks taken away (as multisets): a + (b - c). */
function shift(a: string[], b: string[], c: string[]): string[] {
  const out = [...a];
  const left = [...c];
  const added: string[] = [];
  for (const x of b) { const i = left.indexOf(x); if (i >= 0) left.splice(i, 1); else added.push(x); }
  for (const x of left) { const i = out.indexOf(x); if (i >= 0) out.splice(i, 1); }
  return [...out, ...added];
}
/** `to` with what changed from `was` to `now` applied. */
const shifted = (to: MonState, now: MonState, was: MonState): MonState => ({
  damage: Math.max(0, to.damage + now.damage - was.damage),
  energy: shift(to.energy, now.energy, was.energy),
  tools: shift(to.tools, now.tools, was.tools),
});

function orders<T>(a: T[]): T[][] {
  if (a.length <= 1) return [a];
  return a.flatMap((x, i) => orders([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p]));
}

/**
 * The other boards a turn's doubt allows (see the top of this file), given the snapshots and the indices of the turn's
 * start and end (the end defaults to the start); null when there are too many or the doubt can't be rebuilt.
 */
export function otherWorlds(snaps: Snapshot[], at: number, end = at): World[] | null {
  const start = snaps[at];
  const twins = start.unsureTwins ?? {};
  const inPlay = new Map(allMons(start).map(m => [m.uid, m]));
  const owner = new Map(Object.values(start.sides).flatMap(sd => (sd.active ? [sd.active, ...sd.bench] : sd.bench).map(m => [m.uid, sd.name] as [number, string])));
  const doubted = new Set(start.unsure ?? []);
  // The doubted Pokemon in play, grouped with every copy they were confused with.
  const seen = new Set<number>();
  const groups: number[][] = [];
  for (const k of Object.keys(twins)) {
    const u = Number(k);
    if (seen.has(u) || !inPlay.has(u) || !doubted.has(`${owner.get(u)}: ${inPlay.get(u)!.name}`)) continue;
    const g: number[] = [];
    const todo = [u];
    while (todo.length) {
      const x = todo.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      g.push(x);
      for (const y of twins[x] ?? []) if (!seen.has(y)) todo.push(y);
    }
    groups.push(g);
  }
  if (!groups.length) return null;
  const perGroup: World[][] = [];
  for (const g of groups) {
    const here = g.filter(u => inPlay.has(u)).map(u => inPlay.get(u)!);
    const gone = g.filter(u => !inPlay.has(u));
    const opts: World[] = [];
    // Copies of one line swap their states, in every order.
    const lines: Mon[][] = [];
    for (const m of here) { const l = lines.find(x => sameLine(x[0], m)); if (l) l.push(m); else lines.push([m]); }
    for (const l of lines) {
      if (l.length < 2) continue;
      if (l.length > 4) return null;
      for (const o of orders(l)) if (o.some((m, i) => m.uid !== l[i].uid)) opts.push(new Map(l.map((m, i) => [m.uid, stateOf(o[i])])));
    }
    // Copies of other names: one Energy moves from either to the other.
    for (const a of here) for (const b of here) {
      if (a.uid === b.uid || sameLine(a, b)) continue;
      for (const e of new Set(a.energy)) {
        const from = stateOf(a), to = stateOf(b);
        from.energy.splice(from.energy.indexOf(e), 1);
        to.energy.push(e);
        opts.push(new Map([[a.uid, from], [b.uid, to]]));
      }
    }
    // A twin that left play: the state it had when it left, plus what has happened to this one since.
    for (const u of gone) {
      let k = at - 1;
      while (k >= 0 && !allMons(snaps[k]).some(m => m.uid === u)) k--;
      if (k < 0) return null;
      const twin = allMons(snaps[k]).find(m => m.uid === u)!;
      for (const m of here) {
        if (!sameLine(twin, m)) continue;
        const then = allMons(snaps[k]).find(x => x.uid === m.uid);
        if (!then) continue;
        opts.push(new Map([[m.uid, shifted(stateOf(twin), stateOf(m), stateOf(then))]]));
      }
    }
    if (!opts.length) return null;
    perGroup.push(opts);
  }
  // Every mix of the groups' boards (each group may also keep the replay's own), less those that are the replay's board
  // or another one's with like copies in one spot traded (see boardKey).
  // The turn's later lines act on each copy by uid, so two trades alike at the start can part later (an attachment to
  // a traded copy): a board counts as the same only when the turn's end is the same board too. The snapshots between
  // don't count: the review rates the engine's lines from the start board and the user's line from the end board
  // (reviewGame: actualBoard is snaps[endEvent + 1]), so a trade that only changes which copy acted first rates the same.
  const turnKey = (w: World) => end > at ? `${boardKey(start, w)}|${boardKey(applyWorld(snaps, w, end, end, at)[end], new Map())}` : boardKey(start, w);
  const seenBoards = new Set([turnKey(new Map())]);
  const distinct = (ws: World[]) => ws.filter(w => { const key = turnKey(w); if (seenBoards.has(key)) return false; seenBoards.add(key); return true; });
  let worlds: World[] = [new Map()];
  for (const opts of perGroup) {
    worlds = [...worlds, ...distinct(worlds.flatMap(w => opts.map(o => new Map([...w, ...o]))))];
    if (worlds.length > MAX_WORLDS + 1) return null;
  }
  return worlds.filter(w => w.size);
}

/**
 * The board `world` makes of `start`, as the player sees it: each side's Active and its Benched Pokemon in any order,
 * each Pokemon by everything but its uid (any turn before this one counting as one). Two Benched copies alike in all but
 * their cards and damage that trade them give the same board, so the turn is the same turn on both (the bench has no order, and which card is which copy is only the
 * replay's bookkeeping).
 */
export function boardKey(start: Snapshot, world: World): string {
  const one = (m: Mon) => {
    const { uid: _uid, ...rest } = m;
    const st = world.get(m.uid) ?? stateOf(m);
    // When it came into play (or evolved) or last used an Ability matters only within this turn (evolving, once per
    // turn): any earlier turn is all one.
    return JSON.stringify({
      ...rest, damage: st.damage, energy: [...st.energy].sort(), tools: [...st.tools].sort(),
      enteredTurn: Math.max(m.enteredTurn, start.seq - 1), abilityUsed: (m.abilityUsed ?? -1) >= start.seq ? m.abilityUsed : undefined,
    });
  };
  return JSON.stringify(Object.keys(start.sides).sort().map(n => {
    const sd = start.sides[n];
    return [sd.active ? one(sd.active) : null, sd.bench.map(one).sort()];
  }));
}

/**
 * snaps with `world` (start-of-turn states as at snapshot `at`) applied to snapshots from..to: each changed Pokemon keeps
 * what happens to it after `at`, and before it the change stands as is.
 */
export function applyWorld(snaps: Snapshot[], world: World, from: number, to: number, at = from): Snapshot[] {
  const out = snaps.slice();
  const base = new Map(allMons(snaps[at]).map(m => [m.uid, stateOf(m)]));
  for (let i = from; i <= Math.min(to, out.length - 1); i++) {
    const s = deepCopy(out[i]);
    for (const m of allMons(s)) {
      const alt = world.get(m.uid), was = base.get(m.uid);
      if (alt && was) Object.assign(m, shifted(alt, stateOf(m), was));
    }
    out[i] = s;
  }
  return out;
}

/**
 * Does a board (snapshots changed by applyWorld) agree with the damage breakdowns of events from..to? A breakdown that
 * counts attached Energy (breakdownEnergy) names how many the attacker had, which the replay's own board was made to
 * give; another board that gives a different count isn't the one played.
 */
export function fitsBreakdowns(events: LogEvent[], snaps: Snapshot[], from: number, to: number): boolean {
  let top: LogEvent | undefined;
  for (let i = from; i <= to && i < events.length; i++) {
    const e = events[i];
    if (e.kind === 'info') {
      const bd = snaps[i] ? breakdownEnergy(e, top, snaps[i]) : undefined;
      if (bd && bd.want !== bd.counted) return false;
    } else if (!e.sub) top = e;
  }
  return true;
}

const round = (x: number) => Math.round(x * 1000) / 1000;
/** What a training row reads for a turn (src/solver/encode.ts): the board's win-curve inputs and each line's terms. */
function trainingRow(snaps: Snapshot[], r: TurnReview, user: string, opp: string, first?: string): string {
  const f = snaps[Math.min(r.startEvent, snaps.length - 1)];
  const w = f ? winFeatures(f, user, opp, user, first) : null;
  const lines = [{ terms: r.actualTerms, look: r.actualLook }, ...r.alternatives.map(a => ({ terms: a.terms, look: a.look }))];
  return JSON.stringify([WIN_KEYS.map(k => round(w?.[k] ?? 0)), lines.map(l => [
    Object.entries(l.terms ?? {}).sort().map(([k, v]) => [k, round(v as number)]),
    Object.entries(l.look ?? {}).sort().map(([k, v]) => [k, round(v as number)]),
  ])]);
}

/**
 * Marks each uncertain review whose verdict (and training row) is the same on every board the doubt allows. With
 * `reviewOthers` false, only the turns with no other board (no re-review needed, so the app can afford it) are marked.
 */
export function settleMootDoubts(reviews: TurnReview[], parsed: ParsedLog, snaps: Snapshot[], k: Knowledge, user: string, opp: string, deck: DeckEntry[], oppExported: boolean, first?: string, reviewOthers = true): void {
  for (const r of reviews) {
    if (!r.uncertain || r.label === 'Unrated' || r.boards) continue;
    const all = otherWorlds(snaps, r.startEvent + 1, Math.min(r.endEvent + 1, snaps.length - 1));
    if (!all) continue;
    // (Only when the replay's own board fits them: one still off after the replay's fix proves nothing about the others.)
    const fits = fitsBreakdowns(parsed.events, snaps, r.startEvent, r.endEvent);
    const worlds = fits ? all.filter(w => fitsBreakdowns(parsed.events, applyWorld(snaps, w, r.startEvent, r.endEvent + 1, r.startEvent + 1), r.startEvent, r.endEvent)) : all;
    // Every other board is the replay's own with like copies traded, or one the turn's own lines rule out: the board is
    // sure after all, as far as this turn goes.
    if (!worlds.length) { r.sameEitherWay = 'training'; continue; }
    if (!reviewOthers) continue;
    const plan = r.plan.map(p => p.text).join('|');
    const row = trainingRow(snaps, r, user, opp, first);
    let sameRow = true;
    let same = true;
    let unrated = false;
    // Each board's gap and label, the replay's own first.
    const gaps = [r.gap];
    const labels: Label[] = [r.label];
    for (const w of worlds) {
      // The training row reads the snapshot before the turn's first (r.startEvent), so the change starts there.
      const alt = applyWorld(snaps, w, r.startEvent, r.endEvent + 1, r.startEvent + 1);
      const rv = reviewGame(parsed, alt, k, user, opp, deck, oppExported, new Set([r.startEvent]), { noPromoteCheck: true })[0];
      // A board the review can't rate leaves nothing to average: the replay's verdict stands, and the note says so.
      if (!rv || rv.label === 'Unrated') { same = false; unrated = true; break; }
      gaps.push(rv.gap);
      labels.push(rv.label);
      if (rv.label !== r.label || rv.plan.map(p => p.text).join('|') !== plan) same = false;
      else if (same && sameRow && trainingRow(alt, rv, user, opp, first) !== row) sameRow = false;
    }
    if (same) r.sameEitherWay = sameRow ? 'training' : 'review';
    // (Not over a draw-check verdict: the other boards were reviewed without the check, so their gaps measure another
    // thing.)
    else if (unrated) r.boardUnrated = true;
    else if (!r.draw && labels.some(l => l !== r.label)) rateOverBoards(r, gaps, labels);
  }
}

/**
 * A turn whose boards give different ratings (engine 35): rated by the mean of the boards' gaps, each board counted
 * alike, as a poker review rates a decision by its average loss over the hands the opponent may hold. The label is the
 * mean gap's band (LABEL_GAPS), kept between the best and worst board's own labels, so a rule that moves a label off its
 * band on every board (a missed KO's floor, a turn the engine can't fully simulate) still holds. The plan stays the
 * replay's board's, and so is the reason, after a line saying the rating is the average; TurnReview.boards keeps each
 * board's label for the note.
 */
export function rateOverBoards(r: TurnReview, gaps: number[], labels: Label[]): void {
  const gap = Math.round(gaps.reduce((a, x) => a + x, 0) / gaps.length);
  const ranks = labels.map(l => RANK.indexOf(l));
  const lo = Math.min(...ranks), hi = Math.max(...ranks);
  r.boards = { labels, replayLabel: r.label, replayGap: r.gap };
  r.reason = `Rated over ${labels.length} possible boards (average gap ${gap}). On the most likely board (${r.label}, gap ${r.gap}): ${r.reason}`;
  r.gap = gap;
  r.label = RANK[Math.min(hi, Math.max(lo, RANK.indexOf(labelFor(gap))))];
  r.accuracy = accuracyFor(gap);
}
const RANK: Label[] = ['Best', 'Good', 'Inaccuracy', 'Mistake'];
