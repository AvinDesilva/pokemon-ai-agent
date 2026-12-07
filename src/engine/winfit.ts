// Phase B (docs/engine-evaluation-roadmap.md): fit the win estimate (summary.ts WIN_WEIGHTS) to saved games' results, as a
// proposal for review. Nothing here changes the engine or the chart.
//
// Each saved game with a result gives one point per board of its win curve (after setup and after every half-turn,
// before the game ended), all labelled with who won. The model is the one summary.ts uses:
//   P(user wins) = σ(Σ_k w_k · f_k)        f = winFeatures: intercept, Prize lead, Active ready, Energy lead,
//                                            next to act, went first, and the phase term (Prize lead / fewest Prizes left)
// Guards, as in tuning.ts:
// - Every game counts once: its points share a weight of 1, so a long game doesn't count more than a short one.
// - Prior: the weights are pulled toward today's (ridge), measured in games' worth of evidence per unit of log-odds at a
//   typical value of each feature, so a few games can only nudge them.
// - Held out by date: the last games played are kept out of the fit and used to compare it with today's weights (log
//   loss, Brier score, and a reliability table). A proposal is ready for review only when it beats today's there, and
//   also beats today's weights with only the intercept fitted: the intercept is the user's own win rate showing through
//   (it is read from the user's side), so a gain from it alone says nothing about how the board is weighed.
// - Endings: a concession or a timeout says little about the board, so those games are left out (concessions can be
//   included as an option) and counted.
// - Output only: adopting a proposal is a code change to WIN_WEIGHTS, made by a person.
import { analyzeSaved } from './health';
import { WIN_KEYS, WIN_WEIGHTS, winCurveFeatures, winLogit, type WinKey } from './summary';
import type { Analysis } from './analyze';
import type { GameRecord } from '../library';

export const WINFIT = {
  /** Pull toward today's weights, in games' worth of evidence. */
  prior: 10,
  /** A typical size of each feature: the prior weighs a change in a weight by how much it moves the log-odds at that size. */
  scale: { intercept: 1, prizeLead: 2, activeReady: 1, energyLead: 3, nextToAct: 1, wentFirst: 1, phase: 1 } satisfies Record<WinKey, number>,
  /** Share of games, the latest by date, held out of the fit to check it. */
  testShare: 0.25,
  /** Proposal gate: games with a result, held-out games, and the held-out log loss gain (nats per game) needed. */
  gate: { minGames: 60, minTest: 15, minGain: 0.01 },
  bins: 10, iterations: 30, maxGames: 2000,
};

/** How a game ended. A concession or a timeout isn't decided by the board. */
export type Ending = 'prizes' | 'board' | 'conceded' | 'timeout';
export const ENDING_LABEL: Record<Ending, string> = {
  prizes: 'took all their Prize cards', board: 'ended on the board another way (no Pokémon left, deck out)',
  conceded: 'conceded', timeout: 'ran out of time',
};

const escape = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * How the game ended, from the log's last lines. "You conceded. X wins." is a win line, so concessions are found by
 * wording, not by event kind. The timeout wording hasn't been seen in a log yet; any end line about time counts.
 * The players' names are taken out first, so a player called "Time Lord" doesn't make a Prize win a timeout.
 */
export function endingOf(a: Analysis): Ending {
  const evs = a.parsed.events;
  const names = [a.user, a.opponent].filter(Boolean).sort((x, y) => y.length - x.length).map(escape);
  const words = (raw: string) => (names.length ? raw.replace(new RegExp(names.join('|'), 'g'), ' ') : raw);
  if (evs.some(e => e.kind === 'concede' || /\bconceded\b/i.test(words(e.raw)))) return 'conceded';
  const end = evs.filter(e => e.kind === 'win').at(-1);
  if (end && /\b(time|timer|timed out)\b/i.test(words(end.raw))) return 'timeout';
  if (end && /took all of their Prize cards/i.test(end.raw)) return 'prizes';
  const last = a.snaps[a.snaps.length - 1];
  const w = a.winner ? last?.sides[a.winner] : undefined;
  return w && w.prizesLeft <= 0 ? 'prizes' : 'board';
}

export interface WinGame {
  id: string;
  /** YYYY-MM-DD the game was played (or saved), for the split by date. */
  date: string;
  /** Tie-break within a day. */
  addedAt: string;
  won: 0 | 1;
  ending: Ending;
  /** The win curve's features at each board before the game ended. */
  points: Record<WinKey, number>[];
}

export interface WinDataset { games: WinGame[]; excluded: Record<string, number>; endings: Record<Ending, number> }

const countUp = (o: Record<string, number>, k: string, n = 1) => { o[k] = (o[k] ?? 0) + n; };

/** Turns the library into games to fit. includeConceded keeps games that ended in a concession. */
export function buildWinDataset(games: GameRecord[], opts: { includeConceded?: boolean } = {}): WinDataset {
  const excluded: Record<string, number> = {};
  const endings: Record<Ending, number> = { prizes: 0, board: 0, conceded: 0, timeout: 0 };
  // Past the cap, the latest games are kept: they are the ones the fit is checked on.
  const played = (g: GameRecord) => g.playedOn ?? g.addedAt.slice(0, 10);
  const lib = games.length > WINFIT.maxGames
    ? [...games].sort((x, y) => played(y).localeCompare(played(x)) || y.addedAt.localeCompare(x.addedAt) || y.id.localeCompare(x.id)).slice(0, WINFIT.maxGames)
    : games;
  if (games.length > lib.length) countUp(excluded, `older games past the latest ${WINFIT.maxGames}`, games.length - lib.length);
  const out: WinGame[] = [];
  for (const g of lib) {
    const a = analyzeSaved(g);
    if ('error' in a) { countUp(excluded, "games the engine couldn't read"); continue; }
    const winner = a.winner ?? g.winner;
    if (!winner) { countUp(excluded, 'games with no result in the log'); continue; }
    const ending = endingOf(a);
    endings[ending]++;
    if (ending === 'timeout') { countUp(excluded, 'games that ended on time'); continue; }
    if (ending === 'conceded' && !opts.includeConceded) { countUp(excluded, 'games that ended in a concession'); continue; }
    const points = winCurveFeatures(a, { sureOnly: true }).map(p => p.f);
    if (!points.length) { countUp(excluded, 'games with no board to read'); continue; }
    out.push({ id: g.id, date: g.playedOn ?? g.addedAt.slice(0, 10), addedAt: g.addedAt, won: winner === a.user ? 1 : 0, ending, points });
  }
  return { games: out, excluded, endings };
}

/** Oldest first: by the date played, then the time saved, then id (so the split is the same every run). */
export const byDate = (x: WinGame, y: WinGame) => x.date.localeCompare(y.date) || x.addedAt.localeCompare(y.addedAt) || x.id.localeCompare(y.id);

/** The oldest games to fit and the latest to check, by date. */
export function splitByDate(games: WinGame[], testShare = WINFIT.testShare): { train: WinGame[]; test: WinGame[] } {
  const sorted = [...games].sort(byDate);
  const nTest = Math.min(sorted.length - 1, Math.ceil(testShare * sorted.length));
  if (nTest <= 0) return { train: sorted, test: [] };
  return { train: sorted.slice(0, sorted.length - nTest), test: sorted.slice(sorted.length - nTest) };
}

export type Weights = Record<WinKey, number>;
const sig = (x: number) => 1 / (1 + Math.exp(-x));
const clampP = (p: number) => Math.min(1 - 1e-9, Math.max(1e-9, p));

/** Solves A x = b (A symmetric positive definite, small) by Gaussian elimination with partial pivoting. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      if (f) for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-12));
}

/**
 * Fits the weights: Newton's method on the logistic likelihood (each game's points share a weight of 1) plus a ridge
 * prior toward `center` (today's weights). Only the `free` weights move; the rest stay at `center`. Deterministic.
 */
export function fitWin(games: WinGame[], center: Weights = WIN_WEIGHTS, prior = WINFIT.prior, iterations = WINFIT.iterations, free: readonly WinKey[] = WIN_KEYS): Weights {
  const K = WIN_KEYS.length;
  const fixed = WIN_KEYS.map(k => !free.includes(k));
  const c = WIN_KEYS.map(k => center[k]);
  const s2 = WIN_KEYS.map(k => WINFIT.scale[k] ** 2);
  const beta = [...c];
  for (let it = 0; it < iterations; it++) {
    const g = beta.map((b, k) => -prior * s2[k] * (b - c[k]));
    const H = WIN_KEYS.map((_, i) => WIN_KEYS.map((__, j) => (i === j ? prior * s2[i] : 0)));
    for (const gm of games) {
      const w = 1 / gm.points.length;
      for (const f of gm.points) {
        const x = WIN_KEYS.map(k => f[k]);
        const p = sig(x.reduce((a, v, k) => a + v * beta[k], 0));
        const r = w * (gm.won - p); const h = w * p * (1 - p);
        for (let i = 0; i < K; i++) {
          g[i] += r * x[i];
          if (x[i]) for (let j = 0; j < K; j++) H[i][j] += h * x[i] * x[j];
        }
      }
    }
    // A fixed weight gets no gradient and a unit row, so its step is 0.
    for (let i = 0; i < K; i++) if (fixed[i]) { g[i] = 0; for (let j = 0; j < K; j++) { H[i][j] = i === j ? 1 : 0; H[j][i] = i === j ? 1 : 0; } }
    const step = solve(H, g);
    let move = 0;
    for (let k = 0; k < K; k++) { beta[k] += step[k]; move = Math.max(move, Math.abs(step[k])); }
    if (move < 1e-7) break;
  }
  return Object.fromEntries(WIN_KEYS.map((k, i) => [k, beta[i]])) as Weights;
}

export interface WinScore {
  /** Games and points scored. */
  games: number; points: number;
  /** Mean log loss and Brier score per game (each game's points averaged first). Lower is better. */
  logLoss: number | null; brier: number | null;
}
export interface Bin { lo: number; hi: number; points: number; meanP: number | null; rate: number | null }

/** A predictor: the chance of a win at one board. */
type Predict = (f: Record<WinKey, number>) => number;
export const byWeights = (w: Weights): Predict => f => sig(winLogit(f, w));

export function scoreWin(games: WinGame[], pred: Predict): WinScore {
  let ll = 0; let br = 0; let pts = 0;
  for (const g of games) {
    let l = 0; let b = 0;
    for (const f of g.points) { const p = clampP(pred(f)); l -= g.won ? Math.log(p) : Math.log(1 - p); b += (p - g.won) ** 2; }
    ll += l / g.points.length; br += b / g.points.length; pts += g.points.length;
  }
  const n = games.length;
  return { games: n, points: pts, logLoss: n ? ll / n : null, brier: n ? br / n : null };
}

/** Reliability: points grouped by predicted chance (equal-width bins); each group's mean prediction and actual win rate, by game weight. */
export function reliability(games: WinGame[], pred: Predict, bins = WINFIT.bins): Bin[] {
  const acc = Array.from({ length: bins }, () => ({ n: 0, w: 0, p: 0, y: 0 }));
  for (const g of games) {
    const w = 1 / g.points.length;
    for (const f of g.points) {
      const p = pred(f);
      const b = acc[Math.min(bins - 1, Math.floor(p * bins))];
      b.n++; b.w += w; b.p += w * p; b.y += w * g.won;
    }
  }
  return acc.map((b, i) => ({ lo: i / bins, hi: (i + 1) / bins, points: b.n, meanP: b.w ? b.p / b.w : null, rate: b.w ? b.y / b.w : null }));
}

export interface WinProposal {
  schema: 'battle-review-wincurve'; version: 1; createdAt: string; engineVersion: number;
  dataset: {
    fingerprint: string; games: number; points: number; train: number; test: number;
    /** Dates the held-out games start and end on. */
    testFrom?: string; testTo?: string;
    includeConceded: boolean; excluded: Record<string, number>; endings: Record<Ending, number>;
    /** The user's win rate over all the games, and over the older games the fit sees (the flat guess predicts the latter). */
    winRate: number | null; trainWinRate: number | null;
  };
  weights: {
    current: Weights;
    /** Fitted on every game: the proposed WIN_WEIGHTS. */
    proposed: Weights;
    /** Fitted on the older games only: the fit the held-out check scores. */
    heldOutFit: Weights;
  };
  validation: {
    /**
     * On the held-out (latest) games: today's weights, the fit, a flat guess at the older games' win rate, and today's
     * weights with only the intercept fitted (the lean: the user's win rate showing through).
     */
    current: WinScore; fitted: WinScore; base: WinScore; leanOnly: WinScore;
    reliability: { current: Bin[]; fitted: Bin[] };
  };
  gate: { ready: boolean; reasons: string[] };
}

/** FNV-1a, for the dataset fingerprint. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}
const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
const roundW = (w: Weights) => Object.fromEntries(WIN_KEYS.map(k => [k, round(w[k], 3)])) as Weights;

/** The whole pipeline: fit on the older games, check on the latest, fit on all for the proposal, and gate it. */
export function proposeWin(ds: WinDataset, engineVersion: number, opts: { includeConceded?: boolean; now?: string } = {}): WinProposal {
  const { train, test } = splitByDate(ds.games);
  const heldOutFit = fitWin(train);
  const proposed = fitWin(ds.games);
  const trainRate = train.length ? train.reduce((a, g) => a + g.won, 0) / train.length : null;
  const current = scoreWin(test, byWeights(WIN_WEIGHTS));
  const fitted = scoreWin(test, byWeights(heldOutFit));
  const base = scoreWin(test, () => trainRate ?? 0.5);
  const leanOnly = scoreWin(test, byWeights(fitWin(train, WIN_WEIGHTS, WINFIT.prior, WINFIT.iterations, ['intercept'])));

  const g = WINFIT.gate; const reasons: string[] = [];
  if (ds.games.length < g.minGames) reasons.push(`${ds.games.length} games with a result count; needs ${g.minGames}.`);
  if (test.length < g.minTest) reasons.push(`${test.length} games are held out to check the fit; needs ${g.minTest}.`);
  if (current.logLoss === null || fitted.logLoss === null) reasons.push('The fit could not be checked on held-out games yet.');
  else if (current.logLoss - fitted.logLoss < g.minGain) {
    reasons.push(`On the latest games, the fit's log loss is ${fitted.logLoss.toFixed(3)} against today's ${current.logLoss.toFixed(3)}; it needs to be ${g.minGain} lower.`);
  } else if (leanOnly.logLoss !== null && leanOnly.logLoss - fitted.logLoss < g.minGain) {
    reasons.push(`Most of the gain is your win rate, not the board: fitting only the starting lean gives ${leanOnly.logLoss.toFixed(3)} against the fit's ${fitted.logLoss.toFixed(3)}; the board weights need to add ${g.minGain}.`);
  }

  const sorted = [...test].sort(byDate);
  const all = ds.games.length;
  return {
    schema: 'battle-review-wincurve', version: 1, createdAt: opts.now ?? new Date().toISOString(), engineVersion,
    dataset: {
      fingerprint: hash(ds.games.map(x => `${x.id}#${x.won}#${x.points.length}`).sort().join('|')).toString(36),
      games: all, points: ds.games.reduce((a, x) => a + x.points.length, 0), train: train.length, test: test.length,
      testFrom: sorted[0]?.date, testTo: sorted.at(-1)?.date,
      includeConceded: !!opts.includeConceded, excluded: ds.excluded, endings: ds.endings,
      winRate: all ? ds.games.reduce((a, x) => a + x.won, 0) / all : null, trainWinRate: trainRate,
    },
    weights: { current: { ...WIN_WEIGHTS }, proposed: roundW(proposed), heldOutFit: roundW(heldOutFit) },
    validation: {
      current, fitted, base, leanOnly,
      reliability: { current: reliability(test, byWeights(WIN_WEIGHTS)), fitted: reliability(test, byWeights(heldOutFit)) },
    },
    gate: { ready: !reasons.length, reasons },
  };
}
