import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze } from '../analyze';
import { WIN_KEYS, WIN_WEIGHTS, winCurve, winCurveFeatures, winLogit, type WinKey } from '../summary';
import {
  buildWinDataset, byWeights, endingOf, fitWin, proposeWin, reliability, scoreWin, splitByDate, WINFIT, type WinDataset, type WinGame,
} from '../winfit';
import { hashLog, normalizeGame, type GameRecord } from '../../library';

// These tests review real games: up to ~9 s each on a fast machine and ~21 s on the Amplify
// build box (measured 2026-11-30), past Vitest's 5 s default. A test that needs longer still
// says so itself.
vi.setConfig({ testTimeout: 30_000 });

const real = (n: number) => readFileSync(new URL(`../../sample/realLog${n}.txt`, import.meta.url), 'utf8');
const ok = <T,>(a: T | { error: string }) => { if (a && typeof a === 'object' && 'error' in a) throw new Error(a.error); return a as T; };

function rand(seed: number) {
  let h = seed >>> 0;
  return () => { h = (Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; return h / 4294967296; };
}

/** Synthetic games: random boards, each game won with the chance the weights `truth` give its first board. */
function games(n: number, truth: Record<WinKey, number>, seed: number, pointsPerGame = 1): WinGame[] {
  const r = rand(seed);
  return Array.from({ length: n }, (_, i) => {
    const prizeLead = Math.round(6 * r() - 3);
    const left = 1 + Math.floor(6 * r());
    const point = {
      intercept: 1, prizeLead, activeReady: Math.round(2 * r() - 1), energyLead: Math.round(8 * r() - 4),
      nextToAct: r() < 0.5 ? 1 : -1, wentFirst: r() < 0.5 ? 1 : -1, phase: prizeLead / left,
    };
    const won = r() < 1 / (1 + Math.exp(-winLogit(point, truth))) ? 1 : 0;
    const day = String(1 + Math.floor(i / 20)).padStart(2, '0');
    return { id: `g${i}`, date: `2026-10-${day}`, addedAt: `2026-10-${day}T00:00:${String(i % 60).padStart(2, '0')}Z`, won, ending: 'prizes', points: Array(pointsPerGame).fill(point) };
  });
}
const ds = (g: WinGame[]): WinDataset => ({ games: g, excluded: {}, endings: { prizes: g.length, board: 0, conceded: 0, timeout: 0 } });

it('adds the new win-curve weights at 0, so the chart is unchanged until a fit is adopted', () => {
  expect(WIN_WEIGHTS.intercept).toBe(0);
  expect(WIN_WEIGHTS.wentFirst).toBe(0);
  expect(WIN_WEIGHTS.phase).toBe(0);
  // The features the fit reads are the boards the chart plots, before the game ended.
  const a = ok(analyze(real(1), ''));
  const curve = winCurve(a); const feats = winCurveFeatures(a);
  for (const { seq, f } of feats) {
    const pt = curve.find(p => p.seq === seq)!;
    expect(1 / (1 + Math.exp(-winLogit(f)))).toBeCloseTo(pt.p, 9);
    expect(f.wentFirst).toBe(a.firstPlayer === a.user ? 1 : -1);
  }
  expect(feats.length).toBe(curve.length - 1); // the final board (the result) isn't a point to fit
});

it('tells how a game ended', () => {
  expect(endingOf(ok(analyze(real(1), '')))).toBe('prizes');
  expect(endingOf(ok(analyze(real(2), '')))).toBe('conceded'); // "You conceded. PlayerOpp wins." is a win line
  const timedOut = real(1).replace('Opponent took all of their Prize cards. PlayerOpp wins.', "Your time ran out. PlayerOpp wins.");
  expect(endingOf(ok(analyze(timedOut, '')))).toBe('timeout');
});

it('leaves out concessions (unless asked), timeouts and games without a result', () => {
  const rec = (log: string, addedAt: string): GameRecord => {
    const a = ok(analyze(log, ''));
    return normalizeGame({ id: hashLog(log), log, deck: '', swap: false, source: 'manual', addedAt, user: a.user, opponent: a.opponent, userDeck: a.userDeck, oppDeck: a.oppDeck, turns: a.reviews.length });
  };
  const lines = real(3).split('\n');
  const unfinished = lines.slice(0, Math.floor(lines.length / 2)).join('\n'); // stops mid-game: no result
  const lib = [rec(real(1), '2026-11-01T00:00:00Z'), rec(real(2), '2026-11-02T00:00:00Z'), rec(real(3), '2026-11-03T00:00:00Z'), rec(unfinished, '2026-11-04T00:00:00Z')];
  const d = buildWinDataset(lib);
  expect(d.games.map(g => g.id)).toEqual([lib[0].id, lib[2].id]);
  expect(d.excluded['games that ended in a concession']).toBe(1);
  expect(d.excluded['games with no result in the log']).toBe(1);
  expect(d.endings.conceded).toBe(1);
  expect(buildWinDataset(lib, { includeConceded: true }).games).toHaveLength(3);
  for (const g of d.games) {
    expect(g.won).toBe(0); // the user lost both
    expect(g.points.length).toBeGreaterThan(2);
  }
}, 60_000); // reviews four real games: ~9 s on a fast machine, ~21 s on the Amplify build box

it('holds out the latest games by date', () => {
  const g = games(40, WIN_WEIGHTS, 1);
  const { train, test } = splitByDate([...g].reverse());
  expect(test).toHaveLength(10);
  expect(Math.min(...test.map(x => +x.id.slice(1)))).toBeGreaterThan(Math.max(...train.map(x => +x.id.slice(1))));
});

it('stays at today\'s weights with no games, and counts each game once however long it is', () => {
  const w = fitWin([]);
  for (const k of WIN_KEYS) expect(w[k]).toBeCloseTo(WIN_WEIGHTS[k], 9);
  const short = games(1, WIN_WEIGHTS, 2, 1); const long = games(1, WIN_WEIGHTS, 2, 30);
  expect(scoreWin(long, byWeights(WIN_WEIGHTS)).logLoss).toBeCloseTo(scoreWin(short, byWeights(WIN_WEIGHTS)).logLoss!, 9);
  const bins = reliability(long, byWeights(WIN_WEIGHTS));
  expect(bins.reduce((a, b) => a + b.points, 0)).toBe(30);
});

it('beats today\'s curve on held-out games when the results follow other weights (Phase B done-when)', () => {
  const truth = { ...WIN_WEIGHTS, intercept: -0.3, prizeLead: 0.3, wentFirst: -0.4, phase: 0.6, energyLead: 0.15 };
  const p = proposeWin(ds(games(800, truth, 3)), 12, { now: 't' });
  expect(p.validation.fitted.logLoss!).toBeLessThan(p.validation.current.logLoss! - WINFIT.gate.minGain);
  expect(p.gate.ready).toBe(true);
  expect(p.weights.proposed.wentFirst).toBeLessThan(-0.15);
  expect(p.weights.proposed.phase).toBeGreaterThan(0.2);
  expect(p.dataset.test).toBe(200);
  // Its reliability on held-out games is closer to the diagonal than today's.
  const off = (bins: typeof p.validation.reliability.current) =>
    bins.reduce((a, b) => a + (b.meanP === null ? 0 : b.points * Math.abs(b.meanP - b.rate!)), 0) / bins.reduce((a, b) => a + b.points, 0);
  expect(off(p.validation.reliability.fitted)).toBeLessThan(off(p.validation.reliability.current));
});

it('is not ready on a small library, or when today\'s weights already fit', () => {
  const small = proposeWin(ds(games(30, WIN_WEIGHTS, 4)), 12, { now: 't' });
  expect(small.gate.ready).toBe(false);
  expect(small.gate.reasons.some(r => r.includes('needs 60'))).toBe(true);
  const same = proposeWin(ds(games(400, WIN_WEIGHTS, 5)), 12, { now: 't' });
  expect(same.gate.ready).toBe(false);
  // Same games, same proposal.
  expect(proposeWin(ds(games(30, WIN_WEIGHTS, 4)), 12, { now: 't' })).toEqual(small);
});

// Review fixes.
it('reads the ending without the players\' names (a player called "Time Lord" still wins on Prize cards)', () => {
  const renamed = real(1).replaceAll('PlayerOpp', 'Time Lord');
  const a = ok(analyze(renamed, ''));
  expect([a.user, a.opponent]).toContain('Time Lord');
  expect(endingOf(a)).toBe('prizes');
});

it('keeps the latest games when the library is over the cap', () => {
  const saved = WINFIT.maxGames;
  try {
    WINFIT.maxGames = 1;
    const log = real(1);
    const a = ok(analyze(log, ''));
    const rec = (id: string, addedAt: string): GameRecord => normalizeGame({ id, log, deck: '', swap: false, source: 'manual', addedAt, playedOn: addedAt.slice(0, 10), user: a.user, opponent: a.opponent, userDeck: a.userDeck, oppDeck: a.oppDeck, turns: a.reviews.length });
    const d = buildWinDataset([rec('old', '2026-01-01T00:00:00Z'), rec('new', '2026-11-01T00:00:00Z')]);
    expect(d.games.map(g => g.id)).toEqual(['new']);
    expect(d.excluded['older games past the latest 1']).toBe(1);
  } finally { WINFIT.maxGames = saved; }
});

it('is not ready when the gain is only the user\'s win rate (the intercept)', () => {
  const p = proposeWin(ds(games(800, { ...WIN_WEIGHTS, intercept: 0.8 }, 6)), 12, { now: 't' });
  expect(p.validation.fitted.logLoss!).toBeLessThan(p.validation.current.logLoss! - WINFIT.gate.minGain); // beats today...
  expect(p.gate.ready).toBe(false); // ...but only through the lean
  expect(p.gate.reasons.some(r => r.includes('win rate, not the board'))).toBe(true);
  // Fitting only the intercept leaves the other weights at today's.
  const lean = fitWin(games(200, WIN_WEIGHTS, 7), WIN_WEIGHTS, WINFIT.prior, WINFIT.iterations, ['intercept']);
  for (const k of WIN_KEYS) if (k !== 'intercept') expect(lean[k]).toBe(WIN_WEIGHTS[k]);
});

it('labels the flat guess with the older games\' win rate it predicts', () => {
  const g = games(100, WIN_WEIGHTS, 8);
  const p = proposeWin(ds(g), 12, { now: 't' });
  const { train } = splitByDate(g);
  expect(p.dataset.trainWinRate).toBeCloseTo(train.reduce((a, x) => a + x.won, 0) / train.length, 9);
});
