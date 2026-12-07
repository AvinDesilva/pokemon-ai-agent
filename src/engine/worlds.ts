// Uncertain turns (TurnReview.uncertain) where the doubt changes nothing.
//
// The log sometimes never says which of two unlike same-named copies got an Energy, a hit or an Evolution, so the
// replay's board is one of several. For each such turn the review is run again on every other board the doubt allows
// (the copies' damage, Energy and Tools swapped between them, from the start of the turn to its end). When every board
// gives the same rating and the same best line, the review is sure of its verdict (`sameEitherWay: 'review'`); when the
// training row is the same too (the win curve's board inputs and each line's terms), the turn is trained on after all
// (`'training'`). A copy whose twin has left play can't be swapped with it, so such a turn stays uncertain.
import type { ParsedLog } from './parser';
import type { Snapshot } from './game';
import type { Knowledge } from './knowledge';
import type { DeckEntry } from './prizes';
import { reviewGame, type TurnReview } from './policy';
import { winFeatures, WIN_KEYS } from './summary';

/** Most boards tried per turn (the copies' states in every order, across every doubted name). */
const MAX_WORLDS = 24;

function orders<T>(a: T[]): T[][] {
  if (a.length <= 1) return [a];
  return a.flatMap((x, i) => orders([...a.slice(0, i), ...a.slice(i + 1)]).map(p => [x, ...p]));
}

/**
 * The other boards a turn's doubt allows, as maps from each copy's uid to the uid whose state it takes; null when a
 * doubted copy's twin has left play (no board in play to swap with).
 */
export function otherWorlds(start: Snapshot, uncertain: string[]): Map<number, number>[] | null {
  const groups: number[][] = [];
  for (const label of uncertain) {
    const i = label.indexOf(': ');
    const sd = start.sides[label.slice(0, i)];
    const name = label.slice(i + 2);
    const copies = sd ? [sd.active, ...sd.bench].filter(m => m?.name === name).map(m => m!.uid) : [];
    if (copies.length < 2) return null;
    groups.push(copies);
  }
  let worlds: Map<number, number>[] = [new Map()];
  for (const g of groups) {
    worlds = worlds.flatMap(w => orders(g).map(o => new Map([...w, ...g.map((u, j) => [u, o[j]] as [number, number])])));
    if (worlds.length > MAX_WORLDS + 1) return null;
  }
  return worlds.filter(w => [...w].some(([u, v]) => u !== v));
}

/** snaps with each copy's damage, Energy and Tools swapped as `world` says, in snapshots from..to. */
export function swapped(snaps: Snapshot[], world: Map<number, number>, from: number, to: number): Snapshot[] {
  const out = snaps.slice();
  for (let i = from; i <= Math.min(to, out.length - 1); i++) {
    const s = structuredClone(out[i]);
    for (const sd of Object.values(s.sides)) {
      const mons = sd.active ? [sd.active, ...sd.bench] : [...sd.bench];
      const was = new Map(mons.map(m => [m.uid, { damage: m.damage, energy: [...m.energy], tools: [...m.tools] }]));
      for (const m of mons) {
        const src = world.get(m.uid);
        const st = src === undefined ? undefined : was.get(src);
        if (st) Object.assign(m, st);
      }
    }
    out[i] = s;
  }
  return out;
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

/** Marks each uncertain review whose verdict (and training row) is the same on every board the doubt allows. */
export function settleMootDoubts(reviews: TurnReview[], parsed: ParsedLog, snaps: Snapshot[], k: Knowledge, user: string, opp: string, deck: DeckEntry[], oppExported: boolean, first?: string): void {
  for (const r of reviews) {
    if (!r.uncertain || r.label === 'Unrated') continue;
    const worlds = otherWorlds(snaps[r.startEvent + 1], r.uncertain);
    if (!worlds?.length) continue;
    const plan = r.plan.map(p => p.text).join('|');
    const row = trainingRow(snaps, r, user, opp, first);
    let sameRow = true;
    let same = true;
    for (const w of worlds) {
      const alt = swapped(snaps, w, r.startEvent, r.endEvent + 1);
      const rv = reviewGame(parsed, alt, k, user, opp, deck, oppExported, new Set([r.startEvent]))[0];
      if (!rv || rv.label !== r.label || rv.plan.map(p => p.text).join('|') !== plan) { same = false; break; }
      if (sameRow && trainingRow(alt, rv, user, opp, first) !== row) sameRow = false;
    }
    if (same) r.sameEitherWay = sameRow ? 'training' : 'review';
  }
}
