import { it, expect, afterEach, vi } from 'vitest';
import { realLog, review } from './reviewed';
import { buildDataset, CURRENT, features, fit, labelAt, namedLine, predict, propose, scoreOf, TERM_KEYS, TUNE, type Dataset, type TuneRow } from '../tuning';
import { W } from '../policy';
import { ORDINAL } from '../agreement';
import { hashLog, normalizeGame, type GameRecord, type HumanLabel, type LabelRecord } from '../../library';

// These tests review real games: up to ~9 s each on a fast machine and ~21 s on the Amplify
// build box (measured 2026-11-30), past Vitest's 5 s default. A test that needs longer still
// says so itself.
vi.setConfig({ testTimeout: 30_000 });

const K = TERM_KEYS.length;
const BENCH = TERM_KEYS.indexOf('bench');
const saved = { ...TUNE };
afterEach(() => { Object.assign(TUNE, saved); });

/** Deterministic pseudo-random numbers for synthetic turns. */
function rand(seed: number) {
  let h = seed >>> 0;
  return () => { h = (Math.imul(h ^ (h >>> 15), 0x2c1b3c6d) + 0x6d2b79f5) >>> 0; return h / 4294967296; };
}

/** A synthetic turn: random terms for the played line and two engine lines, labeled by the weights m. */
function synth(n: number, m: number[], seed: number, extra: Partial<TuneRow> = {}): TuneRow[] {
  const r = rand(seed);
  const terms = () => TERM_KEYS.map((_, k) => (k === BENCH ? 60 * r() : 40 * r()));
  return Array.from({ length: n }, (_, i) => {
    const played = terms(); const lines = [terms(), terms()];
    const row: TuneRow = { gameId: `g${i % 40}`, seq: i, turn: i, deck: `d${i % 3}`, labeler: 'me', reference: true, y: 0, weight: 1, engine: 'Best', played, lines, ...extra };
    row.engine = ORDINAL[predict(row, CURRENT)];
    row.y = predict(row, { m, theta: CURRENT.theta });
    return row;
  });
}

it('recovers a weight the labels were drawn with, and leaves the rest near today\'s', () => {
  const m = TERM_KEYS.map((_, k) => (k === BENCH ? 3 : 1));
  const p = fit(synth(600, m, 7));
  expect(p.m[BENCH]).toBeGreaterThan(2);
  for (let k = 0; k < K; k++) {
    if (k === BENCH) continue;
    expect(p.m[k]).toBeGreaterThan(0.6);
    expect(p.m[k]).toBeLessThan(1.6);
  }
});

it('keeps every multiplier within bounds and the thresholds ordered, whatever the labels say', () => {
  // Labels that contradict any weighting: every turn the engine calls Best is a Mistake and the reverse.
  const rows = synth(300, CURRENT.m, 3).map(r => ({ ...r, y: 3 - predict(r, CURRENT) }));
  const p = fit(rows);
  for (const x of p.m) { expect(x).toBeGreaterThanOrEqual(1 / TUNE.maxFactor - 1e-9); expect(x).toBeLessThanOrEqual(TUNE.maxFactor + 1e-9); }
  expect(p.theta[0]).toBeGreaterThanOrEqual(0);
  expect(p.theta[1]).toBeGreaterThan(p.theta[0]);
  expect(p.theta[2]).toBeGreaterThan(p.theta[1]);
  expect(labelAt(0, p.theta)).toBe(0);
});

it('marks a fit ready only when it beats today\'s weights on your unseen games', () => {
  const ds = (rows: TuneRow[]): Dataset => ({ rows, labelers: [], excluded: {}, games: 40 });
  // Your labels follow a heavier Bench weight: the fit finds it and beats today's weights on held-out games.
  const good = propose(ds(synth(450, TERM_KEYS.map((_, k) => (k === BENCH ? 3 : 1)), 11)), 'me', 8, 't');
  expect(good.validation.fitted.kappa! - good.validation.current.kappa!).toBeGreaterThan(TUNE.gate.minGain);
  expect(good.gate).toEqual({ ready: true, reasons: [] });
  expect(good.fit.W.bench).toBeGreaterThan(30);
  // Your labels agree with today's engine; another labeler (as heavy as the caps allow) pushes the Bench weight up.
  // The fit drifts, but it can't beat today's weights on your turns, so it isn't ready.
  const mine = synth(450, CURRENT.m, 12);
  const attack = synth(450, TERM_KEYS.map((_, k) => (k === BENCH ? 4 : 1)), 13, { labeler: 'mallory', reference: false });
  const poisoned = propose(ds([...mine, ...attack]), 'me', 8, 't');
  expect(poisoned.gate.ready).toBe(false);
  expect(poisoned.gate.reasons.join(' ')).toMatch(/needs to gain/);
  // Too little data: not ready, and it says why.
  const small = propose(ds(synth(40, CURRENT.m, 5)), 'me', 8, 't');
  expect(small.gate.ready).toBe(false);
  expect(small.gate.reasons[0]).toMatch(/needs 150/);
  expect(propose(ds(synth(40, CURRENT.m, 5)), 'me', 8, 't').dataset.fingerprint).toBe(small.dataset.fingerprint);
});

// Real games for the dataset builder: today's engine on the three anonymised real logs.
const games: GameRecord[] = ([1, 2, 3] as const).map(n => {
  const log = realLog(n);
  const a = review(log);
  if ('error' in a) throw new Error(a.error);
  return normalizeGame({ id: hashLog(log), log, deck: '', swap: false, source: 'manual', addedAt: '2026-11-28T00:00:00Z', user: a.user, opponent: a.opponent, userDeck: a.userDeck, oppDeck: a.oppDeck, turns: a.reviews.length });
});
const turns = games.flatMap(g => {
  const a = review(g.log);
  return 'error' in a ? [] : a.reviews.map(r => ({ g, r }));
});
const labelAll = (labeler: string, pick: (engine: string, i: number) => HumanLabel): LabelRecord[] =>
  turns.map(({ g, r }, i) => ({ gameId: g.id, seq: r.seq, turn: r.turn, labeler, label: pick(r.label, i), confidence: 3, at: '2026-11-28T00:00:00Z', engine: { label: r.label, gap: r.gap, version: 8 } }));
const asEngine = (e: string): HumanLabel => (e === 'Unrated' ? 'Unsure' : (e as HumanLabel));
const flip = (e: string): HumanLabel => ({ Best: 'Mistake', Good: 'Inaccuracy', Inaccuracy: 'Good', Mistake: 'Best' } as Record<string, HumanLabel>)[e] ?? 'Unsure';

it('builds rows that reproduce today\'s engine exactly, leaving out what the weights don\'t decide', () => {
  // Every 7th turn labelled Unsure (the sample games may have no Unrated turns left to map to it).
  const ds = buildDataset(games, labelAll('me', (e, i) => (i % 7 === 0 ? 'Unsure' : asEngine(e))), 'me');
  expect(ds.rows.length).toBeGreaterThan(10);
  for (const r of ds.rows) expect(ORDINAL[predict(r, CURRENT)]).toBe(r.engine);
  expect(ds.excluded['Unsure labels']).toBeGreaterThan(0);
  expect(ds.labelers).toEqual([expect.objectContaining({ name: 'me', kind: 'reference', status: 'counted' })]);
});

it('counts other labelers only once they agree with you, and never lets them outweigh you', () => {
  TUNE.minShared = 8;
  const honest = labelAll('friend', asEngine);
  const troll = labelAll('troll', flip);
  const sybils = Array.from({ length: 10 }, (_, i) => labelAll(`sock${i}`, asEngine)).flat();
  const ai = labelAll('ai:gpt', asEngine);
  const legacy = labelAll('claude', asEngine);
  const few = labelAll('newbie', asEngine).slice(0, 3);
  const ds = buildDataset(games, [...labelAll('me', asEngine), ...honest, ...troll, ...sybils, ...ai, ...legacy, ...few], 'me');
  const by = new Map(ds.labelers.map(l => [l.name, l]));
  expect(by.get('friend')).toMatchObject({ status: 'counted', kind: 'person' });
  expect(by.get('troll')).toMatchObject({ status: 'quarantined' });
  expect(by.get('troll')!.reason).toMatch(/kappa/);
  expect(by.get('newbie')!.reason).toMatch(/needs 8/);
  expect(by.get('ai:gpt')).toMatchObject({ status: 'counted', kind: 'ai' });
  // Labels saved before "ai:" names, under "claude", are an AI model's too.
  expect(by.get('claude')).toMatchObject({ kind: 'ai' });
  // Ten agreeing accounts and two agreeing models together still weigh no more than you.
  const w = (pred: (r: TuneRow) => boolean) => ds.rows.filter(pred).reduce((a, r) => a + r.weight, 0);
  const mine = w(r => r.reference);
  expect(w(r => !r.reference)).toBeLessThanOrEqual(mine * TUNE.othersCap + 1e-9);
  expect(w(r => r.labeler === 'friend')).toBeLessThanOrEqual(mine * TUNE.otherCap + 1e-9);
  expect(ds.rows.some(r => r.labeler === 'troll')).toBe(false);
  // AI models' labels can be left out altogether.
  const without = buildDataset(games, [...labelAll('me', asEngine), ...ai, ...legacy], 'me', false);
  expect(without.labelers.filter(l => l.kind === 'ai').map(l => l.status)).toEqual(['excluded', 'excluded']);
  expect(without.rows.every(r => r.labeler === 'me')).toBe(true);
});

it('splits every line\'s score exactly over W\'s weights, look-ahead included', () => {
  expect([...TERM_KEYS].sort()).toEqual(Object.keys(W).sort());
  for (const { r } of turns) {
    const lines = [[r.actualTerms, r.actualLook], [r.engineTerms, r.engineLook], ...r.alternatives.map(x => [x.terms, x.look] as const)] as const;
    for (const [t, look] of lines) expect(features(t, look).reduce((a, x) => a + x, 0)).toBeCloseTo(scoreOf(t), 6);
  }
  // Somewhere in these games the look-ahead counts, so Prizes and Winning carry more than this turn's part.
  expect(turns.some(({ r }) => r.actualLook.replyPrizes > 0 || r.actualLook.followPrizes > 0)).toBe(true);
});

it('doesn\'t count turns marked Unsure toward the shared-turn minimum', () => {
  TUNE.minShared = 8;
  // A labeler who matches you on two turns and says Unsure on the rest has two comparable turns, not all of them.
  const padded = labelAll('padder', (e, i) => (i < 2 ? asEngine(e) : 'Unsure'));
  const ds = buildDataset(games, [...labelAll('me', asEngine), ...padded], 'me');
  const p = ds.labelers.find(l => l.name === 'padder')!;
  expect(p).toMatchObject({ status: 'quarantined', shared: 2 });
  expect(p.reason).toMatch(/Unsure doesn't count/);
});

it('leaves out labels changed after seeing the engine\'s view, from the rows and the agreement gate', () => {
  TUNE.minShared = 8;
  // Another labeler who flipped every call, then changed each label to the engine's once it was shown.
  const late = labelAll('late', asEngine).map(l => ({ ...l, engine: { ...l.engine, call: flip(l.engine.label) } }));
  const mine = labelAll('me', asEngine);
  // One of the user's own, changed after the reveal; an edit that kept the label stays.
  mine[0] = { ...mine[0], engine: { ...mine[0].engine, call: flip(mine[0].engine.label) } };
  mine[1] = { ...mine[1], engine: { ...mine[1].engine, call: mine[1].label } };
  // And one first rated after the reveal.
  mine[2] = { ...mine[2], engine: { ...mine[2].engine, shown: true } };
  const ds = buildDataset(games, [...mine, ...late], 'me');
  const changed = late.filter(l => l.label !== l.engine.call).length + 2;
  expect(ds.excluded["labels given or changed after seeing the engine's view"]).toBe(changed);
  expect(ds.rows.some(r => r.labeler === 'late')).toBe(false);
  for (const x of [mine[0], mine[2]]) expect(ds.rows.some(r => r.seq === x.seq && r.gameId === x.gameId && r.labeler === 'me')).toBe(false);
  expect(ds.labelers.find(l => l.name === 'late')).toBeUndefined();
});

it('leaves out a label with a bad confidence instead of breaking the fit', () => {
  const bad = labelAll('me', asEngine).map((l, i) => (i === 0 ? { ...l, confidence: 0 as unknown as 1 } : l));
  const ds = buildDataset(games, bad, 'me');
  expect(ds.excluded["labels with a confidence that isn't 1, 2 or 3"]).toBe(1);
  expect(ds.rows.every(r => Number.isFinite(r.weight))).toBe(true);
  const p = propose(ds, 'me', 8, 't');
  for (const v of Object.values(p.fit.W)) expect(Number.isFinite(v)).toBe(true);
});

it('matches a stored letter answer to its line, brackets in the line and a note after it', () => {
  const lines = ['Retreat Yveltal for Mega Absol ex (no Retreat Cost)', 'Retreat Yveltal for Mega Absol ex (no Retreat Cost); Attach Basic Darkness Energy to Mega Absol ex', 'Pass'];
  expect(namedLine('A: Retreat Yveltal for Mega Absol ex (no Retreat Cost) (keeps Latias safe)', lines)).toBe(0);
  expect(namedLine('B: Retreat Yveltal for Mega Absol ex (no Retreat Cost); Attach Basic Darkness Energy to Mega Absol ex', lines)).toBe(1);
  expect(namedLine('C: Pass', lines)).toBe(2);
  expect(namedLine('my own line', lines)).toBe(-1);
  expect(namedLine('candidate B of an earlier copy', lines)).toBe(-1);
  expect(namedLine(undefined, lines)).toBe(-1);
});

// Phase B: terms added on at weight 0 (policy.ts ADDED) can be fitted, keep their sign, and stay at 0 with no signal.
const NEW = { key: 'newTerm', label: 'A new term', w: 0, unit: 50, sign: 1 as const };
/** synth() with one more column per line: an added term's raw value (in units), with true weight vTrue (in units). */
function synthAdded(n: number, vTrue: number, seed: number): TuneRow[] {
  const r = rand(seed);
  const terms = () => [...TERM_KEYS.map((_, k) => (k === BENCH ? 60 * r() : 40 * r())), NEW.unit * 2 * r()];
  return Array.from({ length: n }, (_, i) => {
    const played = terms(); const lines = [terms(), terms()];
    const row: TuneRow = { gameId: `g${i % 40}`, seq: i, turn: i, deck: `d${i % 3}`, labeler: 'me', reference: true, y: 0, weight: 1, engine: 'Best', played, lines };
    row.engine = ORDINAL[predict(row, { ...CURRENT, v: [0] })];
    row.y = predict(row, { m: CURRENT.m, v: [vTrue], theta: CURRENT.theta });
    return row;
  });
}

it('fits a term that starts at weight 0 (Phase B)', () => {
  const rows = synthAdded(600, 2, 21);
  const p = fit(rows, TUNE.iterations, [NEW]);
  expect(p.v![0]).toBeGreaterThan(1);
  const right = (q: typeof p) => rows.filter(r => predict(r, q) === r.y).length;
  expect(right(p)).toBeGreaterThan(right({ ...CURRENT, v: [0] }));
});

it('keeps an added term at 0 when its sign is wrong or the labels say nothing about it', () => {
  // The truth says the term hurts, but it is declared to help: the fit can't push it below 0.
  const wrongSign = fit(synthAdded(400, -2, 22), TUNE.iterations, [NEW]);
  expect(wrongSign.v![0]).toBe(0);
  // No signal: the prior holds it near 0.
  const none = fit(synthAdded(400, 0, 23), TUNE.iterations, [{ ...NEW, sign: 0 }]);
  expect(Math.abs(none.v![0])).toBeLessThan(0.3);
});

it('puts an added term\'s raw value after the W features, in units', () => {
  const t = { prizes: 0, win: 0, reply: 0, followUp: 0, exposure: 0, readyNext: 0, pressure: 0, evolution: 0, bench: 0, energy: 0, added: 0 };
  const look = { replyPrizes: 0, replyWin: 0, followPrizes: 0, followWin: 0 };
  const f = features(t, look, { newTerm: 3 }, [NEW]);
  expect(f).toHaveLength(K + 1);
  expect(f[K]).toBe(150);
  // Reviews carry the raw values (none are registered yet, so they're empty).
  expect(turns.every(({ r }) => typeof r.engineRaw === 'object' && typeof r.actualRaw === 'object' && r.alternatives.every(x => typeof x.raw === 'object'))).toBe(true);
});
