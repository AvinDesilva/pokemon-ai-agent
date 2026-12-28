// The gate: whether the simulator's bots play like real players (`P2-Q5`, as Avin changed it on 2026-12-24;
// docs/simulator.md, "The gate"). It compares the bots with Regionals matches (REGIONAL_RECORDS, compare.ts) and with how soon
// real decks get going (REAL_PACE, pace.ts), and it takes the noise of both sides off each gap, so a gap is only chased, or
// a change only blamed, when luck can't explain it. scripts/planner-calibrate.ts plays the games and prints this.
import { gameRate, onlineRate, regionalDeck, regionalTarget } from './compare';
import { PACE_GAP, PACE_MARKS, REAL_PACE, addPace, noPace, type PaceCount, type PaceMark } from './pace';

/** Games a matchup the gate needs. At 100, the bots' own luck is the larger part of the noise. */
export const GATE_GAMES = 400;
/** How far a deck may be from its Regionals rate over all its opponents. */
export const DECK_GAP = 0.1;
/** How far a matchup may still be off once noise is taken off, and the smallest gap worth fixing. */
export const PAIR_GAP = 0.05;
/**
 * With fewer Regionals matches than this, a matchup's gap counts only if online tournaments agree (Avin, 2026-12-27): the bots are
 * 5 points or more off there too, on the same side.
 */
export const THIN_MATCHES = 100;
/** Of the gaps called real, the share expected to be luck (Benjamini-Hochberg). */
const FALSE_SHARE = 0.1;
const Z95 = 1.96;
/** One-sided 5% shared over 21 matchups: how many standard errors a matchup must worsen by to count as worse. */
const Z_WORSE = 2.8;

export type Rates = Record<string, Record<string, number>>;
/** A calibration run: the bots' win rates, games a matchup, and pace by deck. */
export interface Run {
  games: number; vs: Rates; pace?: Record<string, PaceCount>;
  /** Which bot plays which decks (`botsOf`). */
  bots?: string;
}
/** A stronger bot and the decks it plays, as `Run.bots` names them; the heuristic bot plays the rest. */
export const botsOf = (bot: string, decks: Iterable<string>) => { const d = [...decks].sort(); return d.length ? `${bot} for ${d.join(', ')}` : 'heuristic for every deck'; };
/** The bots the gate judges: the heuristic bot, for every deck (Avin, 2026-12-25). Runs with stronger bots get no verdict. */
export const GATE_BOTS = botsOf('heuristic', []);

/** Runs of the same bots on different seeds, as one run (each weighs by its games). */
export function joinRuns(runs: Run[]): Run {
  const games = runs.reduce((n, r) => n + r.games, 0), vs: Rates = {}, pace: Record<string, PaceCount> = {};
  const pairsOf = (r: Run) => Object.entries(r.vs).flatMap(([a, o]) => Object.keys(o).map(b => `${a}|${b}`)).sort().join();
  if (runs.some(r => pairsOf(r) !== pairsOf(runs[0]))) throw new Error('The runs played different matchups');
  for (const r of runs) {
    for (const [a, o] of Object.entries(r.vs)) for (const [b, x] of Object.entries(o)) (vs[a] ??= {})[b] = (vs[a][b] ?? 0) + x * r.games / games;
    for (const [d, c] of Object.entries(r.pace ?? {})) addPace(pace[d] ??= noPace(), c);
  }
  if (runs.some(r => r.bots !== runs[0].bots)) throw new Error('The runs were played by different bots');
  return { games, vs, bots: runs[0].bots, ...(runs.every(r => r.pace) ? { pace } : {}) };
}

export interface PairGap {
  a: string; b: string;
  /** `a`'s win rate against `b`: the bots', and real players' in one game at the Regionals. */
  bots: number; real: number; matches: number;
  /** Bots less real. */
  gap: number;
  /** The 95% margin of the gap, from the luck in both sides. */
  noise: number;
  /** What is left of the gap's size once the noise is taken off (0 when noise can explain it all). */
  left: number;
  /** The gap clears the noise test: its own margin, and Benjamini-Hochberg over all matchups at once. */
  clears: boolean;
  /** `a`'s win rate against `b` in online tournaments, and the games behind it. */
  online: { rate: number; games: number } | null;
  /** The gap may count: Regionals has enough matches, or online tournaments agree with it (`THIN_MATCHES`). */
  agreed: boolean;
  /** Worth fixing: it clears the noise test, is 5 points or more, and is agreed. */
  fix: boolean;
}

const variance = (rate: number, n: number) => { const p = (rate * n + 1) / (n + 2); return p * (1 - p) / n; };
/** The standard error of a single-game rate read from best-of-three matches. */
function realSe(a: string, b: string): number {
  const t = regionalTarget(a, b)!, p = t.rate, m = p * p * (3 - 2 * p);
  // Through the slope of gameRate; a rate near 0 or 1 is held off the ends, where the slope blows up.
  const lo = Math.max(0, m - 0.01), hi = Math.min(1, m + 0.01);
  return Math.sqrt(variance(m, t.games)) * (gameRate(hi) - gameRate(lo)) / (hi - lo);
}
/** The two-sided chance of a gap `z` standard errors wide or wider, from luck alone (Abramowitz and Stegun 7.1.26). */
export function luck(z: number): number {
  const x = Math.abs(z) / Math.SQRT2, t = 1 / (1 + 0.3275911 * x);
  return t * (0.254829592 + t * (-0.284496736 + t * (1.421413741 + t * (-1.453152027 + t * 1.061405429)))) * Math.exp(-x * x);
}
/** Which of these chances pass Benjamini-Hochberg: about `share` of those passed are expected to be luck. */
export function discoveries(ps: number[], share = FALSE_SHARE): boolean[] {
  const sorted = [...ps].sort((x, y) => x - y);
  let cut = -1;
  sorted.forEach((p, i) => { if (p <= share * (i + 1) / ps.length) cut = p; });
  return ps.map(p => p <= cut);
}

/** Every matchup's gap from Regionals, the most left after noise first. */
export function pairGaps(run: Run, names: string[]): PairGap[] {
  const out: PairGap[] = [], ps: number[] = [];
  names.forEach((a, i) => names.slice(i + 1).forEach(b => {
    const bots = run.vs[a]?.[b], t = regionalTarget(a, b);
    if (bots === undefined || !t) return;
    const se = Math.sqrt(variance(bots, run.games) + realSe(a, b) ** 2), gap = bots - t.rate;
    ps.push(luck(gap / se));
    const online = onlineRate(a, b), off = online ? bots - online.rate : 0;
    const agreed = t.games >= THIN_MATCHES || (Math.abs(off) >= PAIR_GAP && off > 0 === gap > 0);
    out.push({ a, b, bots, real: t.rate, matches: t.games, gap, noise: Z95 * se, left: Math.max(0, Math.abs(gap) - Z95 * se), online, agreed, clears: false, fix: false });
  }));
  discoveries(ps).forEach((ok, i) => { const g = out[i]; g.clears = ok && g.left > 0; g.fix = g.clears && g.agreed && Math.abs(g.gap) >= PAIR_GAP; });
  return out.sort((x, y) => y.left - x.left || Math.abs(y.gap) - Math.abs(x.gap));
}
/** The decks by how much gap is left over the matchups worth fixing, most first: the first is the one to fix next. */
export function fixOrder(gaps: PairGap[]): { deck: string; left: number; pairs: number }[] {
  const by = new Map<string, { deck: string; left: number; pairs: number }>();
  for (const g of gaps) if (g.fix) for (const deck of [g.a, g.b]) {
    const d = by.get(deck) ?? { deck, left: 0, pairs: 0 };
    d.left += g.left; d.pairs++;
    by.set(deck, d);
  }
  return [...by.values()].sort((x, y) => y.left - x.left);
}

export interface DeckGap { deck: string; bots: number; real: number; matches: number; ok: boolean }
export function deckGaps(run: Run, names: string[]): DeckGap[] {
  return names.flatMap(deck => {
    const x = regionalDeck(deck, names, run.vs);
    return x ? [{ deck, bots: x.bots, real: x.target.rate, matches: x.target.games, ok: Math.abs(x.bots - x.target.rate) <= DECK_GAP }] : [];
  });
}
export interface PaceGap { deck: string; mark: PaceMark; bots: number; real: number; sides: number; ok: boolean }
export function paceGaps(run: Run, names: string[]): PaceGap[] {
  return names.flatMap(deck => {
    const b = run.pace?.[deck], r = REAL_PACE[deck];
    if (!b?.sides || !r) return [];
    return PACE_MARKS.map(mark => {
      const bots = b[mark] / b.sides, real = r[mark] / r.sides;
      return { deck, mark, bots, real, sides: r.sides, ok: Math.abs(bots - real) <= PACE_GAP };
    });
  });
}

export interface Verdict {
  /** Null when the run can't decide: too few games, matchups missing, or no pace. */
  pass: boolean | null;
  why: string[];
}
/** A matchup that fails the gate. */
const misses = (g: PairGap) => g.left > PAIR_GAP && g.agreed;
/** The gate itself. `names`: every deck it covers. */
export function gate(run: Run, names: string[]): Verdict {
  const gaps = pairGaps(run, names), short: string[] = [];
  if (run.bots !== GATE_BOTS) short.push(`played by ${run.bots ?? 'unnamed bots'} (the gate judges ${GATE_BOTS})`);
  if (run.games < GATE_GAMES) short.push(`${run.games} games a matchup (the gate needs ${GATE_GAMES})`);
  if (gaps.length < names.length * (names.length - 1) / 2) short.push('some matchups were not played');
  if (paceGaps(run, names).length < names.length * PACE_MARKS.length) short.push('pace was not measured for every deck');
  if (short.length) return { pass: null, why: short };
  const why = [
    ...deckGaps(run, names).filter(d => !d.ok).map(d => `${d.deck} wins ${pts(d.bots - d.real)} Regionals overall`),
    ...gaps.filter(misses).map(g => `${g.a} v ${g.b} is still ${(100 * g.left).toFixed(0)} points off after noise`),
    ...paceGaps(run, names).filter(p => !p.ok).map(p => `${p.deck}'s pace (${MARK[p.mark]}) is ${pts(p.bots - p.real)} real players`),
  ];
  return { pass: why.length === 0, why };
}

export interface Change {
  /** Mean size of the matchups' gaps, before and after. */
  before: number; after: number;
  /** Decks and matchups further from Regionals than before, and pace further from real players', by more than noise can explain. */
  worse: string[];
  ok: boolean;
}
/** Whether a change to the bots may go ahead: the total gap shrinks and no deck, matchup or pace mark gets worse by more than noise explains. */
export function compareRuns(before: Run, after: Run, names: string[]): Change {
  const was = new Map(pairGaps(before, names).map(g => [`${g.a}|${g.b}`, g])), now = pairGaps(after, names);
  if (now.length !== was.size || now.some(g => !was.has(`${g.a}|${g.b}`))) throw new Error('The two runs played different matchups');
  const se2 = (rate: number, n: number) => variance(rate, n);
  const worse: string[] = [];
  let b = 0, a = 0;
  for (const g of now) {
    const w = was.get(`${g.a}|${g.b}`)!, grew = Math.abs(g.gap) - Math.abs(w.gap);
    b += Math.abs(w.gap); a += Math.abs(g.gap);
    if (grew > Z_WORSE * Math.sqrt(se2(w.bots, before.games) + se2(g.bots, after.games))) worse.push(`${g.a} v ${g.b}: gap ${(100 * Math.abs(w.gap)).toFixed(0)} to ${(100 * Math.abs(g.gap)).toFixed(0)} points`);
  }
  // A deck's rate weighs its matchups by Regionals matches, so its noise does too. Only the bots' luck differs between runs.
  const deckSe2 = (deck: string, run: Run) => {
    const ms = names.flatMap(o => { const t = o === deck ? null : regionalTarget(deck, o); return t && run.vs[deck]?.[o] !== undefined ? [{ n: t.games, v: se2(run.vs[deck][o], run.games) }] : []; });
    const n = ms.reduce((s, m) => s + m.n, 0);
    return ms.reduce((s, m) => s + (m.n / n) ** 2 * m.v, 0);
  };
  const old = new Map(deckGaps(before, names).map(d => [d.deck, d]));
  for (const d of deckGaps(after, names)) {
    const w = old.get(d.deck)!, x = Math.abs(w.bots - w.real), y = Math.abs(d.bots - d.real);
    if (y - x > Z_WORSE * Math.sqrt(deckSe2(d.deck, before) + deckSe2(d.deck, after))) worse.push(`${d.deck} overall: gap ${(100 * x).toFixed(0)} to ${(100 * y).toFixed(0)} points`);
  }
  const paceOld = new Map(paceGaps(before, names).map(p => [`${p.deck}|${p.mark}`, p])), paceNow = paceGaps(after, names);
  if (paceNow.length !== paceOld.size) throw new Error('Only one of the two runs measured pace');
  for (const p of paceNow) {
    const w = paceOld.get(`${p.deck}|${p.mark}`)!, x = Math.abs(w.bots - w.real), y = Math.abs(p.bots - p.real);
    if (y - x > Z_WORSE * Math.sqrt(variance(w.bots, before.pace![p.deck].sides) + variance(p.bots, after.pace![p.deck].sides))) worse.push(`${p.deck}'s pace (${MARK[p.mark]}): gap ${(100 * x).toFixed(0)} to ${(100 * y).toFixed(0)} points`);
  }
  const k = Math.max(1, now.length);
  return { before: b / k, after: a / k, worse, ok: a < b && worse.length === 0 };
}

const pts = (x: number) => `${Math.abs(100 * x).toFixed(0)} points ${x > 0 ? 'above' : 'below'}`;
export const MARK: Record<PaceMark, string> = { ready: 'attacker ready', attacked: 'first attack', ko: 'first Knock Out' };
const pct = (x: number) => `${Math.round(100 * x)}%`;

/** The gate's report, as Markdown lines. `tag` marks the decks a stronger bot plays. */
export function gateReport(run: Run, names: string[], tag: (deck: string) => string = d => d, before?: Run): string[] {
  const gaps = pairGaps(run, names), decks = deckGaps(run, names), pace = paceGaps(run, names), v = gate(run, names), order = fixOrder(gaps);
  const out = [
    v.pass === null ? `No gate verdict: ${v.why.join('; ')}.` : v.pass ? 'Gate passes.' : `Gate fails: ${v.why.length} reasons.`,
    ...(v.pass === false ? ['', ...v.why.map(w => `- ${w}`)] : []),
    '', 'Matchups against Regionals (best-of-three rates turned into single-game ones), the most gap left after noise first.',
    `Under ${THIN_MATCHES} matches, a gap counts only if online tournaments (best of one) show it too:`, '',
    '| Matchup (first deck wins) | Bots | Regionals | Matches | Gap | Noise | Left | Online | Real gap |', '|---|---|---|---|---|---|---|---|---|',
    ...gaps.map(g => `| ${tag(g.a)} v ${tag(g.b)} | ${pct(g.bots)} | ${pct(g.real)} | ${g.matches} | ${(100 * g.gap).toFixed(0)} | ±${(100 * g.noise).toFixed(0)} | ${(100 * g.left).toFixed(0)}${misses(g) ? ' miss' : ''} | ${g.online ? `${pct(g.online.rate)} (${g.online.games})` : ''} | ${g.clears && !g.agreed ? 'not online' : g.fix ? 'fix' : g.clears ? 'yes, small' : 'could be luck'} |`),
    '', order.length ? `Fix next: ${order[0].deck}. Gap left by deck, in points: ${order.map(d => `${d.deck} ${(100 * d.left).toFixed(0)} (${d.pairs} matchups)`).join(', ')}.` : 'No gap is worth fixing: none is 5 points or more and clears the noise test.',
    '', '| Deck | Bots | Regionals | Matches | Check |', '|---|---|---|---|---|',
    ...decks.map(d => `| ${tag(d.deck)} | ${pct(d.bots)} | ${pct(d.real)} | ${d.matches} | ${d.ok ? 'ok' : 'miss'} |`),
  ];
  if (pace.length) {
    out.push('', "Pace: sides that got there by the end of their own third turn, bots / real players (train games). Real shares carry a margin of ±5 to ±10 points.", '', `| Deck | ${PACE_MARKS.map(m => MARK[m]).join(' | ')} | Real sides |`, '|---|---|---|---|---|');
    for (const d of names) {
      const xs = pace.filter(p => p.deck === d);
      if (xs.length) out.push(`| ${tag(d)} | ${xs.map(p => `${pct(p.bots)} / ${pct(p.real)}${p.ok ? '' : ' miss'}`).join(' | ')} | ${xs[0].sides} |`);
    }
  }
  if (before) {
    const c = compareRuns(before, run, names);
    out.push('', `Against the earlier run: the mean gap went from ${(100 * c.before).toFixed(1)} to ${(100 * c.after).toFixed(1)} points. ${c.worse.length ? `Worse by more than noise: ${c.worse.join('; ')}.` : 'Nothing got worse by more than noise can explain.'} ${c.ok ? 'The change may go ahead.' : "The change doesn't go ahead without Avin."}`);
  }
  return out;
}
