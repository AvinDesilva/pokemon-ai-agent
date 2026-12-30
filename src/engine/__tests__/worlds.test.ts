import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import type { Mon, Snapshot } from '../game';
import { analyze, orderCheckGame } from '../analyze';
import { trainable, uncertainNote, type TurnReview } from '../policy';
import { applyWorld, boardKey, fitsBreakdowns, otherWorlds, rateOverBoards } from '../worlds';

// Whole games: seconds each on a busy CI runner, over the 5 s default (2026-12-30).
vi.setConfig({ testTimeout: 30_000 });

const mon = (uid: number, name: string, energy: string[] = [], damage = 0, line = [name]): Mon => ({ uid, name, line, energy, tools: [], damage, enteredTurn: 1 });
const side = (name: string, active: Mon | null, bench: Mon[]) => ({
  name, active, bench, prizesLeft: 6, handKnown: [], handUnknown: 0, deck: 40, discard: [], seen: {}, prizeCardsSeen: [], supporterPlayed: false, energyAttached: false,
});
const snap = (active: Mon | null, bench: Mon[], unsure: string[] = [], twins: Record<number, number[]> = {}): Snapshot =>
  ({ eventIdx: 0, turn: 1, seq: 1, sides: { A: side('A', active, bench), B: side('B', null, []) }, unsure, unsureTwins: twins });

describe('worlds: boards an uncertain turn allows', () => {
  it('swaps same-named copies', () => {
    const s = snap(mon(2, 'Metang', ['Metal']), [mon(1, 'Pikachu'), mon(3, 'Metang')], ['A: Metang'], { 2: [3], 3: [2] });
    const w = otherWorlds([s], 0)!;
    expect(w).toHaveLength(1);
    const alt = applyWorld([s], w[0], 0, 0);
    expect([alt[0].sides.A.active!.energy, alt[0].sides.A.bench[1].energy]).toEqual([[], ['Metal']]);
    expect(s.sides.A.active!.energy).toEqual(['Metal']);
  });
  it('swaps a copy with its twin that has evolved since', () => {
    const s = snap(mon(1, 'Metagross', [], 0, ['Beldum', 'Metang', 'Metagross']), [mon(2, 'Metang', ['Metal'], 0, ['Beldum', 'Metang'])], ['A: Metang', 'A: Metagross'], { 1: [2], 2: [1] });
    const w = otherWorlds([s], 0)!;
    expect(w).toHaveLength(1);
    expect(w[0].get(1)?.energy).toEqual(['Metal']);
  });
  it('gives a copy the state its twin had when it left play, plus what happened to it since', () => {
    const before = snap(mon(1, 'Ogerpon', ['Grass', 'Grass']), [mon(2, 'Ogerpon', ['Grass'])]);
    const after = snap(null, [mon(2, 'Ogerpon', ['Grass', 'Grass'], 30)], ['A: Ogerpon'], { 2: [1] });
    const w = otherWorlds([before, after], 1)!;
    expect(w).toHaveLength(1);
    expect(w[0].get(2)).toEqual({ damage: 30, energy: ['Grass', 'Grass', 'Grass'], tools: [] });
  });
  it('moves one Energy between differently named Pokemon', () => {
    const s = snap(mon(1, 'Pikachu', ['Lightning']), [mon(2, 'Raichu', [])], ['A: Pikachu'], { 1: [2], 2: [1] });
    const w = otherWorlds([s], 0)!;
    expect(w).toHaveLength(1);
    expect(w[0].get(1)?.energy).toEqual([]);
    expect(w[0].get(2)?.energy).toEqual(['Lightning']);
  });
});

describe('worlds: boards that are the same board', () => {
  it('drops a trade between two Benched copies alike but for their cards: the bench has no order', () => {
    const s = snap(mon(1, 'Pikachu'), [mon(2, 'Ogerpon', ['Grass']), mon(3, 'Ogerpon'), mon(4, 'Ogerpon')], ['A: Ogerpon'], { 2: [3, 4], 3: [2, 4], 4: [2, 3] });
    expect(otherWorlds([s], 0)).toEqual([]);
  });
  it('keeps a trade between the Active copy and a Benched one, once per distinct board', () => {
    const s = snap(mon(1, 'Ogerpon', ['Grass', 'Grass']), [mon(2, 'Ogerpon', ['Grass']), mon(3, 'Ogerpon', ['Grass']), mon(4, 'Ogerpon')], ['A: Ogerpon'],
      { 1: [2, 3, 4], 2: [1, 3, 4], 3: [1, 2, 4], 4: [1, 2, 3] });
    // The Active holds 1 or 0 instead of 2: two other boards, not the 23 orders of four copies.
    const w = otherWorlds([s], 0)!;
    expect(w.map(x => applyWorld([s], x, 0, 0)[0].sides.A.active!.energy.length).sort()).toEqual([0, 1]);
  });
  it('tells copies apart by what still matters this turn, not by when they came into play', () => {
    const a = { ...mon(2, 'Ogerpon', ['Grass']), enteredTurn: 0, abilityUsed: 0 };
    const b = { ...mon(3, 'Ogerpon'), enteredTurn: 0 };
    const s = { ...snap(mon(1, 'Pikachu'), [a, b], ['A: Ogerpon'], { 2: [3], 3: [2] }), seq: 3 };
    expect(boardKey(s, new Map([[2, { damage: 0, energy: [], tools: [] }], [3, { damage: 0, energy: ['Grass'], tools: [] }]]))).toBe(boardKey(s, new Map()));
    // A copy that came into play this turn can't evolve or retreat-swap like one that was there: a different board.
    const c = { ...mon(3, 'Ogerpon'), enteredTurn: 3 };
    const t = { ...snap(mon(1, 'Pikachu'), [a, c], ['A: Ogerpon'], { 2: [3], 3: [2] }), seq: 3 };
    expect(otherWorlds([t], 0)).toHaveLength(1);
  });
});

// realLogOgerpon (2026-12-17, Avin's TCG Live game, names anonymised): two turns whose board is uncertain because the log
// never says which Benched Teal Mask Ogerpon ex holds which Energy.
describe('worlds: the Ogerpon game', () => {
  const a = analyze(readFileSync(new URL('../../sample/realLogOgerpon.txt', import.meta.url), 'utf8'), '', false, { checkWorlds: true });
  if ('error' in a) throw new Error(a.error);
  it('trains on turn 3: the only doubt is which of three like Benched copies holds the 1 Energy', () => {
    const r = a.reviews.find(x => x.turn === 3)!;
    expect(r.uncertain).toEqual(['PlayerMe: Teal Mask Ogerpon ex']);
    expect(r.sameEitherWay).toBe('training');
  });
  it("trains on turn 5: Myriad Leaf Shower's breakdown (11 attached Energy) rules out every board with less on the Active at its start", () => {
    const r = a.reviews.find(x => x.turn === 5)!;
    const start = a.snaps[r.startEvent + 1];
    const others = otherWorlds(a.snaps, r.startEvent + 1)!;
    expect(others.length).toBeGreaterThan(0);
    expect(others.some(w => fitsBreakdowns(a.parsed.events, applyWorld(a.snaps, w, r.startEvent, r.endEvent + 1, r.startEvent + 1), r.startEvent, r.endEvent))).toBe(false);
    expect(start.sides.PlayerMe.active?.energy).toHaveLength(3);
    // One more board fits, where the copies came to differ during the turn. It gives the same rating and best line, so the
    // turn is trained on, though a line that starts after a draw can score a little differently on it.
    expect(r.sameEitherWay).toBe('review');
    expect(trainable(r)).toBe(true);
  });
});

// The app's first pass leaves the re-reviews out for time; the background job (orderCheckGame) runs them.
it('the background job carries the worlds verdict the first pass leaves out', () => {
  const log = readFileSync(new URL('../../sample/realLogParalysis.txt', import.meta.url), 'utf8');
  const a = analyze(log, '');
  if ('error' in a) throw new Error(a.error);
  const r = a.reviews.find(x => x.seq === 11)!;
  expect(r.uncertain?.length).toBeGreaterThan(0);
  expect(r.sameEitherWay).toBeUndefined();
  const bg = orderCheckGame(log, '', false, {});
  expect(bg.find(x => x.seq === 11)?.sameEitherWay).toBe('training');
});

it('the background job rates a turn whose boards disagree by the mean over them', () => {
  const log = readFileSync(new URL('../../sample/realLog3.txt', import.meta.url), 'utf8');
  const a = analyze(log, '');
  if ('error' in a) throw new Error(a.error);
  const bg = orderCheckGame(log, '', false, {});
  // Seq 19: the replay's board rates Good (gap 60), but of its six possible boards two rate Mistake. The first pass shows
  // the replay's board; the background job replaces it with the mean over all six (engine 35).
  const r7 = a.reviews.find(x => x.seq === 19)!;
  expect([r7.label, r7.gap, r7.boards]).toEqual(['Good', 60, undefined]);
  const b7 = bg.find(x => x.seq === 19)!;
  expect(b7.boards?.labels).toHaveLength(6);
  expect(b7.boards?.labels.filter(l => l === 'Mistake')).toHaveLength(2);
  expect(b7.boards?.replayLabel).toBe('Good');
  expect(b7.gap).toBeGreaterThan(150);
  expect(b7.label).toBe('Mistake');
  expect(b7.accuracy).toBeLessThan(r7.accuracy!);
  expect(b7.sameEitherWay).toBeUndefined();
  const shown = { ...r7, ...b7 };
  expect(trainable(shown)).toBe(false);
  expect(b7.reason).toMatch(/^Rated over 6 possible boards \(average gap \d+\)\. On the most likely board \(Good, gap 60\): /);
  expect(uncertainNote(shown)).toMatch(/Rated on 6 possible boards \(Good on 4, Mistake on 2\).*average gap.*\(Good there\).*isn't used for training/);
}, 120_000);

describe('rateOverBoards: a turn whose boards disagree (engine 35)', () => {
  const review = (label: TurnReview['label'], gap: number) => ({ label, gap, accuracy: 0, reason: 'Why.' }) as TurnReview;
  it('rates by the mean gap, each board alike', () => {
    const r = review('Good', 60);
    rateOverBoards(r, [60, 60, 480], ['Good', 'Good', 'Mistake']);
    expect([r.label, r.gap, r.accuracy]).toEqual(['Mistake', 200, 45]);
    expect(r.boards).toEqual({ labels: ['Good', 'Good', 'Mistake'], replayLabel: 'Good', replayGap: 60 });
  });
  it("keeps the label between the boards' own labels (a missed KO's floor on every board)", () => {
    const r = review('Inaccuracy', 10);
    rateOverBoards(r, [10, 20], ['Inaccuracy', 'Mistake']);
    expect([r.label, r.gap]).toEqual(['Inaccuracy', 15]);
  });
});

it('says when another board could not be rated', () => {
  expect(uncertainNote({ uncertain: ['A: Ogerpon'], boardUnrated: true })).toMatch(/Another possible board couldn't be rated, so the rating is for the most likely board/);
});

it('after a draw-check verdict, the uncertain note claims the rating only for the most likely board', () => {
  const draw = {} as NonNullable<TurnReview['draw']>;
  expect(uncertainNote({ uncertain: ['A: Ogerpon'], sameEitherWay: 'training', draw })).not.toMatch(/same either way/);
  expect(uncertainNote({ uncertain: ['A: Ogerpon'], sameEitherWay: 'training', draw })).toMatch(/most likely board; the other boards weren't checked with it\. The first-pass rating was the same on every board, so this turn is used for training/);
  expect(uncertainNote({ uncertain: ['A: Ogerpon'], draw })).toMatch(/isn't used for training/);
});

it('keeps a trade between Benched copies that the turn then acts on differently', () => {
  // Bench 1, 1, 0 under an Active with 2. Trading the Active's 2 with either 1 gives the same start, but the turn
  // attaches to copy 2: the bench ends 3, 1, 0 one way and 2, 2, 0 the other.
  const start = snap(mon(1, 'Ogerpon', ['G', 'G']), [mon(2, 'Ogerpon', ['G']), mon(3, 'Ogerpon', ['G']), mon(4, 'Ogerpon')], ['A: Ogerpon'],
    { 1: [2, 3, 4], 2: [1, 3, 4], 3: [1, 2, 4], 4: [1, 2, 3] });
  const end = snap(mon(1, 'Ogerpon', ['G', 'G']), [mon(2, 'Ogerpon', ['G', 'G']), mon(3, 'Ogerpon', ['G']), mon(4, 'Ogerpon')], ['A: Ogerpon'], start.unsureTwins);
  const ends = (ws: ReturnType<typeof otherWorlds>) => new Set(ws!.map(w => boardKey(applyWorld([start, end], w, 1, 1, 0)[1], new Map())));
  expect(otherWorlds([start], 0)).toHaveLength(2); // start only: Active 1 or 0
  expect(otherWorlds([start, end], 0, 1)!.length).toBeGreaterThan(2);
  expect(ends(otherWorlds([start, end], 0, 1)).size).toBe(otherWorlds([start, end], 0, 1)!.length);
});

it("trains on an uncertain turn whose boards all give the same rating and best line, even with a different row", () => {
  expect(trainable({})).toBe(true);
  expect(trainable({ uncertain: ['A: Ogerpon'] })).toBe(false);
  expect(trainable({ uncertain: ['A: Ogerpon'], sameEitherWay: 'review' })).toBe(true);
  expect(trainable({ uncertain: ['A: Ogerpon'], sameEitherWay: 'training' })).toBe(true);
  expect(trainable({ liveBug: ['x'] })).toBe(false);
  expect(uncertainNote({ uncertain: ['A: Ogerpon'], sameEitherWay: 'review' })).toMatch(/used for training/);
  expect(uncertainNote({ uncertain: ['A: Ogerpon'], sameEitherWay: 'review' })).not.toMatch(/isn't used/);
});
