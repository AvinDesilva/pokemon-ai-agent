// Phase 5: refine the engine's weights from labeled turns, as a proposal for review. Nothing here changes the engine.
//
// The engine scores a line as the sum of its terms (policy.ts Terms, in points under the hand-set W), and labels a turn
// by the gap between its best line and the played one (LABEL_GAPS). A labeled turn says how big that gap should have
// been. The fit gives each weight in W a multiplier m (1 = today's weight) and finds the multipliers and label
// thresholds that best explain the labels. Each line's score is split by the weight it comes from: the look-ahead
// terms are built from W.prizes and W.win (their reply's Prize cards and win chance, your follow-up's), so those parts
// go with Prizes and Winning (policy.ts LookParts). Then a multiplier is exactly a change to one W entry. (The
// look-ahead's own choices, such as which follow-up attack is best, are held as today's weights made them.)
// The model is ordinal logistic:
//   z = max(0, max over the engine's lines of m·terms − m·terms of the played line)   (z = the gap; m = 1 gives today's)
//   P(label is Best or better) = σ((θ_Best − z) / S), P(Good or better) = σ((θ_Good − z) / S), ...
// A labeler who named one of the candidate lines as better (an AI model's letter answers) adds a pairwise term:
//   P(that line beats the played one) = σ((m·terms_line − m·terms_played) / S).
// Added terms (policy.ts ADDED, from Phase B on) are fitted alongside, but additively: each has a weight a (points per
// unit of its raw value) that starts at today's (0 for a new term), is pulled back toward it by the same prior, keeps the
// sign the term declares, and stays within maxFactor of its declared unit. So the score above is m·terms + a·raw.
//
// Guarding the fit (labels can come from other players and from AI models, and a fit is only as good as its labels):
// - Trust root: the user's own labels (the reference labeler). Anyone else's labels count only once they have labeled
//   enough of the same turns as the reference and agree with them (weighted kappa); their weight is that agreement.
//   Labelers who don't qualify are quarantined and listed with the reason.
// - Caps: no other labeler outweighs half the reference's weight, and all others together never outweigh the
//   reference, so a crowd of accounts or a flood of labels can't out-vote the user.
// - Prior and bounds: multipliers are pulled toward 1 (today's weights) and kept within [1/4, 4] (so no term can flip
//   sign), and thresholds stay ordered, so a small or odd dataset can only nudge the weights.
// - Validation: the fit is judged on games it didn't see (by game folds, and leaving each deck out), on the reference
//   labeler's turns only, against today's engine. A proposal is marked ready for review only when it beats today's
//   weights there by a margin on enough turns and decks, and makes no deck clearly worse.
// - Output only: a proposal is a file. Adopting it is a code change to W / LABEL_GAPS, made by a person, which gets a
//   new ENGINE_VERSION at merge (docs/engine-versions.md); there is no way to load a proposal into the app, so a crafted proposal file has nowhere to go.
// - Bounded work: rows, games and iterations are capped, so a huge import can't hang the page.
import { analyzeSaved, deckReadiness, logHealth } from './health';
import { ADDED, LABEL_GAPS, labelFor, LOOK, W, type AddedTerm, type LookParts, type Raw, type TurnReview, type Terms } from './policy';
import { ORDINAL, ordinalAgreement, raterPairs } from './agreement';
import { planText } from './aiLabels';
import { afterVerdict, isAiLabeler, type GameRecord, type LabelRecord } from '../library';

/** The weights the fit can change: W's entries, one multiplier each. */
export const TERM_KEYS = ['prizes', 'win', 'exposure', 'readyNext', 'pressure', 'evolution', 'bench', 'energy'] as const satisfies readonly (keyof typeof W)[];
export type TermKey = (typeof TERM_KEYS)[number];

/** A term fitted additively (policy.ts ADDED): its key and definition. */
export type AddedSpec = AddedTerm & { key: string };
/** The terms the fit adds on by default: every entry of policy.ts ADDED. */
export const ADD_TERMS: AddedSpec[] = Object.entries(ADDED).map(([key, t]) => ({ key, ...t }));

export const TUNE = {
  /** Logistic scale, in points of score: how sharply a label's odds change around a threshold. */
  scale: 25,
  /** Pull toward today's weights, in rows' worth of evidence per term (on log m). */
  prior: 20,
  /** Each multiplier stays within [1/maxFactor, maxFactor]. */
  maxFactor: 4,
  /** Labels with confidence 1, 2, 3 count this much. */
  confidence: [0.5, 0.75, 1] as const,
  /** Another labeler needs this many turns in common with the reference... */
  minShared: 20,
  /** ...and at least this weighted kappa with them, to count. */
  minKappa: 0.4,
  /** One other labeler's weight is capped at this share of the reference's, and all others together at this. */
  otherCap: 0.5, othersCap: 1,
  /** Proposal gate: reference turns, decks with enough of them, held-out kappa gain, and the most any deck may drop. */
  gate: { minRefRows: 150, minDecks: 3, minDeckRows: 30, minGain: 0.05, maxDeckDrop: 0.1 },
  folds: 5, iterations: 250, maxRows: 3000, maxGames: 2000, maxLodoDecks: 6,
};

/** One labeled turn, ready to fit. */
export interface TuneRow {
  gameId: string; seq: number; turn: number; deck: string; labeler: string; reference: boolean;
  /** 0 Best .. 3 Mistake. */
  y: number;
  weight: number;
  /** The engine's label for the turn today. */
  engine: (typeof ORDINAL)[number];
  /** Each line's features: one per TERM_KEYS entry, then one per added term (features()). */
  played: number[];
  /** The engine's lines: its best, then its alternatives. */
  lines: number[][];
  /** Index into lines of the line the labeler named as better, if they named one of them. */
  prefer?: number;
}

export interface LabelerInfo {
  name: string; kind: 'reference' | 'person' | 'ai';
  rows: number; shared: number; kappa: number | null;
  /** Weight per row after the agreement gate and the caps (0 when quarantined). */
  weight: number; share: number;
  status: 'counted' | 'quarantined' | 'excluded';
  reason?: string;
}

export interface Dataset {
  rows: TuneRow[];
  labelers: LabelerInfo[];
  excluded: Record<string, number>;
  games: number;
}

/**
 * A line's score split by the W entry it comes from, in points (the parts sum to its score). Prizes and Winning take
 * their look-ahead parts: reply = -(W.prizes·replyPrizes + W.win·replyWin), followUp = LOOK.follow·(W.prizes·
 * followPrizes + W.win·followWin). Exposure is already all W.exposure.
 * Then one feature per added term: its raw value times its unit, so the fit's parameter for it is its weight in units
 * (a = unit · v). With today's weights the features still sum to the line's score.
 */
export function features(t: Terms, look: LookParts, raw: Raw = {}, added: AddedSpec[] = ADD_TERMS): number[] {
  return [
    ...TERM_KEYS.map(k => {
      if (k === 'prizes') return t.prizes - W.prizes * look.replyPrizes + LOOK.follow * W.prizes * look.followPrizes;
      if (k === 'win') return t.win - W.win * look.replyWin + LOOK.follow * W.win * look.followWin;
      return t[k] ?? 0;
    }),
    ...added.map(a => a.unit * (raw[a.key] ?? 0)),
  ];
}
/** The sum of a line's terms: its score. */
export const scoreOf = (t: Terms) => (Object.values(t) as number[]).reduce((a, x) => a + x, 0);
const dot = (m: number[], t: number[]) => m.reduce((a, x, i) => a + x * (t[i] ?? 0), 0);
const countUp = (o: Record<string, number>, k: string, n = 1) => { o[k] = (o[k] ?? 0) + n; };

/** FNV-1a of a string, for deterministic folds and the dataset fingerprint. */
function hash(s: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h;
}

/**
 * Turns the library into rows to fit, re-running today's engine on every game. reference is the user's own labeler
 * name; includeAi lets AI models' labels ("ai:…" names) count (they still have to pass the agreement gate).
 */
export function buildDataset(games: GameRecord[], labels: LabelRecord[], reference: string, includeAi = true): Dataset {
  const excluded: Record<string, number> = {};
  const lib = games.slice(0, TUNE.maxGames);
  if (games.length > lib.length) countUp(excluded, `games past the first ${TUNE.maxGames}`, games.length - lib.length);
  const analysed = new Map<string, { g: GameRecord; reviews: Map<number, TurnReview> }>();
  const health: { deck: string; health: ReturnType<typeof logHealth> }[] = [];
  for (const g of lib) {
    const a = analyzeSaved(g);
    if ('error' in a) { countUp(excluded, "games the engine couldn't read"); continue; }
    analysed.set(g.id, { g, reviews: new Map(a.reviews.map(r => [r.seq, r])) });
    health.push({ deck: g.userDeck || '–', health: logHealth(a) });
  }
  // Labels from decks the engine can't rate well yet would fit the engine's blind spots, not its weights.
  const trusted = new Set(deckReadiness(health).filter(d => d.trusted).map(d => d.deck));
  // A label given or changed after the engine's view was shown isn't blind: it would fit the engine to itself. It stays out of
  // the rows and of the agreement gate.
  const blind = labels.filter(l => !afterVerdict(l));
  countUp(excluded, "labels given or changed after seeing the engine's view", labels.length - blind.length);
  const inLib = blind.filter(l => analysed.has(l.gameId));
  countUp(excluded, 'labels for games not in the library', blind.length - inLib.length);

  // Who counts, and how much: the reference fully; others by their agreement with the reference on shared turns.
  const names = [...new Set(inLib.map(l => l.labeler))].sort();
  const info = new Map<string, LabelerInfo>();
  for (const name of names) {
    const kind = name === reference ? 'reference' : isAiLabeler(name) ? 'ai' : 'person';
    const rows = inLib.filter(l => l.labeler === name).length;
    const base = { name, kind, rows, shared: 0, kappa: null, weight: 0, share: 0 } as const;
    if (kind === 'reference') { info.set(name, { ...base, shared: rows, weight: 1, status: 'counted' }); continue; }
    if (kind === 'ai' && !includeAi) { info.set(name, { ...base, status: 'excluded', reason: "AI models' labels are left out (see the option above)." }); continue; }
    // Shared turns are the ones kappa is measured on: both gave a real label (Unsure on either side doesn't count),
    // so a labeler can't reach the minimum by answering Unsure.
    const { n: shared, kappa: k } = ordinalAgreement(raterPairs(inLib, reference, name));
    const i: LabelerInfo = { ...base, shared, kappa: k, status: 'quarantined' };
    if (shared < TUNE.minShared) i.reason = `Rated ${shared} of the same turns as ${reference} (Unsure doesn't count); needs ${TUNE.minShared} to be checked.`;
    else if (k === null || k < TUNE.minKappa) i.reason = `Agrees with ${reference} at kappa ${k === null ? '–' : k.toFixed(2)}; needs ${TUNE.minKappa}.`;
    else { i.status = 'counted'; i.weight = Math.min(1, k); }
    info.set(name, i);
  }

  const rows: TuneRow[] = [];
  for (const l of inLib) {
    const who = info.get(l.labeler)!;
    if (who.status !== 'counted') { countUp(excluded, who.status === 'excluded' ? "AI models' labels (left out)" : 'labels from quarantined labelers'); continue; }
    const { g, reviews } = analysed.get(l.gameId)!;
    const r = reviews.get(l.seq);
    if (!r) { countUp(excluded, 'labels for turns the engine no longer finds'); continue; }
    if (!trusted.has(g.userDeck || '–')) { countUp(excluded, "labels on decks the engine can't rate well yet"); continue; }
    if (l.label === 'Unsure') { countUp(excluded, 'Unsure labels'); continue; }
    // Imports are checked (library.ts), but a row with a bad confidence would make every weight NaN, so check again.
    if (![1, 2, 3].includes(l.confidence)) { countUp(excluded, 'labels with a confidence that isn\'t 1, 2 or 3'); continue; }
    if (r.label === 'Unrated') { countUp(excluded, 'turns the engine leaves Unrated'); continue; }
    // A label a rule set (a missed Knock Out's floor, the cap on turns it can't simulate) isn't the weights' doing.
    if (labelFor(Math.max(0, scoreOf(r.engineTerms) - scoreOf(r.actualTerms))) !== r.label) { countUp(excluded, 'turns a rule labeled, not the weights'); continue; }
    const lines = [features(r.engineTerms, r.engineLook, r.engineRaw), ...r.alternatives.map(x => features(x.terms, x.look, x.raw))];
    const alt = namedLine(l.betterLine, r.alternatives.map(planText));
    rows.push({
      gameId: g.id, seq: l.seq, turn: l.turn, deck: g.userDeck || '–', labeler: l.labeler, reference: who.kind === 'reference',
      y: ORDINAL.indexOf(l.label as (typeof ORDINAL)[number]), weight: TUNE.confidence[l.confidence - 1] * who.weight,
      engine: r.label as (typeof ORDINAL)[number], played: features(r.actualTerms, r.actualLook, r.actualRaw), lines, prefer: alt >= 0 ? alt + 1 : undefined,
    });
  }

  // Caps: one other labeler at most otherCap of the reference's total weight, all others at most othersCap of it.
  const total = (pred: (r: TuneRow) => boolean) => rows.filter(pred).reduce((a, r) => a + r.weight, 0);
  const ref = total(r => r.reference);
  for (const i of info.values()) {
    if (i.kind === 'reference' || i.status !== 'counted') continue;
    const mine = total(r => r.labeler === i.name);
    if (mine > TUNE.otherCap * ref) {
      const f = mine ? (TUNE.otherCap * ref) / mine : 0;
      for (const r of rows) if (r.labeler === i.name) r.weight *= f;
      i.weight *= f;
    }
  }
  const others = total(r => !r.reference);
  if (others > TUNE.othersCap * ref) {
    const f = others ? (TUNE.othersCap * ref) / others : 0;
    for (const r of rows) if (!r.reference) r.weight *= f;
    for (const i of info.values()) if (i.kind !== 'reference') i.weight *= f;
  }

  // Bounded work: past maxRows, the reference's rows first, then a fixed (hash-ordered) sample of the rest.
  let kept = rows;
  if (rows.length > TUNE.maxRows) {
    const refRows = rows.filter(r => r.reference);
    const rest = rows.filter(r => !r.reference).sort((a, b) => hash(`${a.gameId}#${a.seq}#${a.labeler}`) - hash(`${b.gameId}#${b.seq}#${b.labeler}`));
    kept = [...refRows, ...rest].slice(0, TUNE.maxRows);
    countUp(excluded, `rows past the first ${TUNE.maxRows}`, rows.length - kept.length);
  }
  const all = kept.reduce((a, r) => a + r.weight, 0) || 1;
  for (const i of info.values()) {
    i.rows = kept.filter(r => r.labeler === i.name).length || (i.status === 'counted' ? 0 : i.rows);
    i.share = kept.filter(r => r.labeler === i.name).reduce((a, r) => a + r.weight, 0) / all;
  }
  return { rows: kept, labelers: [...info.values()], excluded, games: analysed.size };
}

/**
 * Which alternative a stored better line names. An AI model's letter answers are saved as "B: <line>", with " (<note>)"
 * after it when the model gave one; lines can hold brackets of their own ("(no Retreat Cost)"), so the line is matched
 * whole, or followed by a note, and the longest match wins. -1 when it names none.
 */
export function namedLine(betterLine: string | undefined, lines: string[]): number {
  const rest = betterLine?.match(/^[A-Z]: ([\s\S]*)$/)?.[1];
  if (!rest) return -1;
  let best = -1;
  lines.forEach((t, i) => {
    if (t && (rest === t || rest.startsWith(`${t} (`)) && (best < 0 || t.length > lines[best].length)) best = i;
  });
  return best;
}

/**
 * Fitted parameters: a multiplier per term, the added terms' weights in units (a = unit · v; absent: today's), and the
 * three label thresholds (points of gap).
 */
export interface Params { m: number[]; v?: number[]; theta: [number, number, number] }
/** Today's added weights, in units. */
const vNow = (added: AddedSpec[]) => added.map(a => a.w / a.unit);
/** Today's parameters: every multiplier 1, the added terms at their weights, today's label gaps. */
export const currentParams = (added: AddedSpec[] = ADD_TERMS): Params =>
  ({ m: TERM_KEYS.map(() => 1), v: vNow(added), theta: [LABEL_GAPS.best, LABEL_GAPS.good, LABEL_GAPS.inaccuracy] });
export const CURRENT: Params = currentParams();
/** The range an added term's weight (in units) may take: its sign, at most maxFactor units. */
export function addedBounds(a: AddedSpec): [number, number] {
  const f = TUNE.maxFactor;
  return a.sign > 0 ? [0, f] : a.sign < 0 ? [-f, 0] : [-f, f];
}
/** All the score weights as one vector: the multipliers, then the added terms' weights in units. */
const weightsOf = (p: Params) => [...p.m, ...(p.v ?? vNow(ADD_TERMS))];

const sig = (x: number) => 1 / (1 + Math.exp(-x));

/** The gap under these weights (multipliers then added weights), and the line it comes from (-1: the played line is best). */
function gapOf(row: TuneRow, m: number[]): { z: number; best: number } {
  const a = dot(m, row.played);
  let best = -1; let top = a;
  row.lines.forEach((t, i) => { const v = dot(m, t); if (v > top) { top = v; best = i; } });
  return { z: top - a, best };
}

/** The label (0 Best .. 3 Mistake) a gap gets: the same rule as policy.ts labelFor, with these thresholds. */
export const labelAt = (z: number, theta: readonly number[]) => (z <= theta[0] ? 0 : z <= theta[1] ? 1 : z <= theta[2] ? 2 : 3);

/**
 * Fits multipliers, added weights and thresholds to the rows: deterministic gradient ascent (Adam) on the penalised
 * likelihood. `added` names the rows' added-term columns (after the TERM_KEYS ones).
 */
export function fit(rows: TuneRow[], iterations = TUNE.iterations, added: AddedSpec[] = ADD_TERMS): Params {
  const K = TERM_KEYS.length; const A = added.length; const S = TUNE.scale;
  const u = new Array(K).fill(0); // log multipliers
  const v0 = vNow(added); const v = [...v0]; // added weights, in units
  const box = added.map(addedBounds);
  const th = [...CURRENT.theta];
  const N = K + A; const P = N + 3;
  const mom = new Array(P).fill(0); const vel = new Array(P).fill(0);
  const lr = 0.03; const b1 = 0.9; const b2 = 0.999; const lim = Math.log(TUNE.maxFactor);
  const wsum = rows.reduce((a, r) => a + r.weight, 0) || 1;
  for (let it = 1; it <= iterations; it++) {
    const m = u.map(Math.exp);
    const wts = [...m, ...v];
    // d(score)/d(parameter) per unit of feature: m_k for a log multiplier, 1 for an added weight.
    const dw = [...m, ...v.map(() => 1)];
    const g = new Array(P).fill(0);
    for (const r of rows) {
      if (!r.weight) continue;
      const { z, best } = gapOf(r, wts);
      // Ordinal term.
      const F = (k: number) => (k < 0 ? 0 : k > 2 ? 1 : sig((th[k] - z) / S));
      const f = (k: number) => { const x = F(k); return k < 0 || k > 2 ? 0 : x * (1 - x); };
      const p = Math.max(1e-9, F(r.y) - F(r.y - 1));
      const dz = (-f(r.y) + f(r.y - 1)) / (S * p);
      if (r.y <= 2) g[N + r.y] += r.weight * f(r.y) / (S * p);
      if (r.y >= 1) g[N + r.y - 1] -= r.weight * f(r.y - 1) / (S * p);
      if (best >= 0 && z > 0) for (let k = 0; k < N; k++) g[k] += r.weight * dz * dw[k] * ((r.lines[best][k] ?? 0) - (r.played[k] ?? 0));
      // Pairwise term: the named line beats the played one.
      if (r.prefer !== undefined) {
        const t = r.lines[r.prefer];
        const d = dot(wts, t) - dot(wts, r.played);
        const s = (1 - sig(d / S)) / S;
        for (let k = 0; k < N; k++) g[k] += r.weight * s * dw[k] * ((t[k] ?? 0) - (r.played[k] ?? 0));
      }
    }
    // Scale the data term to a mean, then the prior toward today's weights (in rows' worth of evidence).
    for (let k = 0; k < P; k++) g[k] /= wsum;
    for (let k = 0; k < K; k++) g[k] -= (TUNE.prior / wsum) * u[k];
    for (let j = 0; j < A; j++) g[K + j] -= (TUNE.prior / wsum) * (v[j] - v0[j]);
    for (let k = 0; k < 3; k++) g[N + k] -= (TUNE.prior / wsum) * ((th[k] - CURRENT.theta[k]) / 50) / 50;
    // Adam step; thresholds move in points, so they get a larger step.
    for (let k = 0; k < P; k++) {
      mom[k] = b1 * mom[k] + (1 - b1) * g[k];
      vel[k] = b2 * vel[k] + (1 - b2) * g[k] * g[k];
      const step = (lr * (mom[k] / (1 - b1 ** it))) / (Math.sqrt(vel[k] / (1 - b2 ** it)) + 1e-8);
      if (k < K) u[k] = Math.max(-lim, Math.min(lim, u[k] + step));
      else if (k < N) { const [lo, hi] = box[k - K]; v[k - K] = Math.max(lo, Math.min(hi, v[k - K] + step)); }
      else th[k - N] += step * 10;
    }
    // Thresholds stay ordered and non-negative.
    th[0] = Math.max(0, th[0]); th[1] = Math.max(th[0] + 5, th[1]); th[2] = Math.max(th[1] + 5, th[2]);
  }
  return { m: u.map(Math.exp), v, theta: [th[0], th[1], th[2]] };
}

export const predict = (row: TuneRow, p: Params) => labelAt(gapOf(row, weightsOf(p)).z, p.theta);

export interface Score { n: number; exact: number | null; withinOne: number | null; kappa: number | null }
const score = (rows: TuneRow[], pred: (r: TuneRow) => number): Score =>
  ordinalAgreement(rows.map(r => ({ a: ORDINAL[r.y], b: ORDINAL[pred(r)] })));

export interface DeckCheck { deck: string; n: number; current: number | null; fitted: number | null }
export interface Proposal {
  schema: 'battle-review-tuning'; version: 1; createdAt: string; engineVersion: number; reference: string;
  dataset: { fingerprint: string; rows: number; referenceRows: number; games: number; decks: number; excluded: Record<string, number> };
  labelers: LabelerInfo[];
  fit: {
    multipliers: Record<TermKey, number>;
    /** Proposed W: today's W times the multipliers (the look-ahead's Prize and win parts follow W.prizes and W.win). */
    W: Record<keyof typeof W, number>;
    /** Proposed weights of the added terms (policy.ts ADDED), in points per unit of each term's raw value. */
    added: Record<string, number>;
    labelGaps: { best: number; good: number; inaccuracy: number };
  };
  validation: {
    /** Held out by game: today's engine and the fit, on the reference labeler's turns. */
    current: Score; fitted: Score;
    /** Each of the biggest decks left out of the fit in turn. */
    decks: DeckCheck[];
    /** Share of rows where today's weights reproduce today's engine label (should be 1). */
    reproduces: number;
  };
  gate: { ready: boolean; reasons: string[] };
  /** Turns whose label would change under the proposal (the user's own first). */
  changes: { gameId: string; seq: number; turn: number; labeler: string; label: string; from: string; to: string }[];
}

/** The whole pipeline: fit on every row, check it on held-out games and decks, and say whether it's ready for review. */
export function propose(ds: Dataset, reference: string, engineVersion: number, now = new Date().toISOString()): Proposal {
  const rows = ds.rows;
  const refRows = rows.filter(r => r.reference);
  const full = fit(rows);
  // Held out by game: each fold's games are fitted without, then predicted.
  const fold = (r: TuneRow) => hash(r.gameId) % TUNE.folds;
  const held = new Map<TuneRow, number>();
  for (let f = 0; f < TUNE.folds; f++) {
    const test = rows.filter(r => fold(r) === f);
    if (!test.length) continue;
    const p = fit(rows.filter(r => fold(r) !== f));
    for (const r of test) held.set(r, predict(r, p));
  }
  const current = score(refRows, r => predict(r, CURRENT));
  const fitted = score(refRows, r => held.get(r) ?? predict(r, full));
  // Leave each of the biggest decks out.
  const byDeck = new Map<string, TuneRow[]>();
  for (const r of refRows) byDeck.set(r.deck, [...(byDeck.get(r.deck) ?? []), r]);
  const big = [...byDeck].filter(([, rs]) => rs.length >= TUNE.gate.minDeckRows).sort((a, b) => b[1].length - a[1].length);
  const decks: DeckCheck[] = big.slice(0, TUNE.maxLodoDecks).map(([deck, rs]) => {
    const p = fit(rows.filter(r => r.deck !== deck));
    return { deck, n: rs.length, current: score(rs, r => predict(r, CURRENT)).kappa, fitted: score(rs, r => predict(r, p)).kappa };
  });
  const reproduces = rows.length ? rows.filter(r => ORDINAL[predict(r, CURRENT)] === r.engine).length / rows.length : 1;

  const g = TUNE.gate; const reasons: string[] = [];
  if (refRows.length < g.minRefRows) reasons.push(`${refRows.length} of your labeled turns count; needs ${g.minRefRows}.`);
  if (big.length < g.minDecks) reasons.push(`${big.length} of your decks have ${g.minDeckRows}+ labeled turns; needs ${g.minDecks}.`);
  const gain = fitted.kappa !== null && current.kappa !== null ? fitted.kappa - current.kappa : null;
  if (gain === null) reasons.push('Agreement on held-out games could not be measured yet.');
  else if (gain < g.minGain) reasons.push(`On games it didn't see, the fit agrees with you at kappa ${fitted.kappa!.toFixed(2)} against today's ${current.kappa!.toFixed(2)}; it needs to gain ${g.minGain}.`);
  for (const d of decks) {
    if (d.current !== null && d.fitted !== null && d.current - d.fitted > g.maxDeckDrop) reasons.push(`Left out of the fit, ${d.deck} does worse (kappa ${d.fitted.toFixed(2)} against ${d.current.toFixed(2)}).`);
  }
  if (reproduces < 0.99) reasons.push(`Today's weights reproduce today's labels on only ${Math.round(100 * reproduces)}% of turns, so the data doesn't match the engine.`);

  const mult = Object.fromEntries(TERM_KEYS.map((k, i) => [k, round(full.m[i], 3)])) as Record<TermKey, number>;
  const newW = Object.fromEntries(TERM_KEYS.map(k => [k, round(W[k] * mult[k], 1)])) as Record<keyof typeof W, number>;
  const newAdded = Object.fromEntries(ADD_TERMS.map((a, j) => [a.key, round(a.unit * (full.v?.[j] ?? 0), 1)]));
  const changes = rows.map(r => ({ r, to: predict(r, full) })).filter(x => ORDINAL[x.to] !== x.r.engine)
    .sort((a, b) => +b.r.reference - +a.r.reference)
    .filter((x, i, xs) => xs.findIndex(y => y.r.gameId === x.r.gameId && y.r.seq === x.r.seq) === i)
    .slice(0, 50)
    .map(({ r, to }) => ({ gameId: r.gameId, seq: r.seq, turn: r.turn, labeler: r.labeler, label: ORDINAL[r.y], from: r.engine, to: ORDINAL[to] }));

  return {
    schema: 'battle-review-tuning', version: 1, createdAt: now, engineVersion, reference,
    dataset: {
      fingerprint: hash(rows.map(r => `${r.gameId}#${r.seq}#${r.labeler}#${r.y}#${r.weight.toFixed(3)}`).sort().join('|')).toString(36),
      rows: rows.length, referenceRows: refRows.length, games: ds.games, decks: new Set(rows.map(r => r.deck)).size, excluded: ds.excluded,
    },
    labelers: ds.labelers,
    fit: {
      multipliers: mult, W: newW, added: newAdded,
      labelGaps: { best: round(full.theta[0], 1), good: round(full.theta[1], 1), inaccuracy: round(full.theta[2], 1) },
    },
    validation: { current, fitted, decks, reproduces },
    gate: { ready: !reasons.length, reasons },
    changes,
  };
}

const round = (x: number, d: number) => Math.round(x * 10 ** d) / 10 ** d;
