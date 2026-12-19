import { it, expect } from 'vitest';
import { buildProfile, gameFacts, gradeFor, loadSkillExp, playerExp, saveSkillExp, SKILL_EXP, loadRank, resultOf, saveRank, RANK_KEY, type GameFacts } from '../../profile';
import type { GameRecord, Store } from '../../library';
import { callRecord } from '../agreement';
import { realLog, reviewOk } from './reviewed';

let n = 0;
const game = (extra: Partial<GameRecord> = {}): GameRecord => {
  n++;
  return {
    id: `g${n}`, log: '', deck: '', swap: false, source: 'manual', addedAt: `2026-12-01T00:00:${String(n).padStart(2, '0')}Z`,
    user: 'Me', opponent: 'Opp', userDeck: 'Deck A', oppDeck: 'Deck X', turns: 5, playedOn: '2026-12-01', ...extra,
  };
};
const win = (extra: Partial<GameRecord> = {}) => game({ winner: 'Me', ...extra });
const loss = (extra: Partial<GameRecord> = {}) => game({ winner: 'Opp', ...extra });
const facts = (accuracy: number, extra: Partial<GameFacts> = {}): GameFacts => ({
  accuracy, labels: { Best: 3, Good: 1, Inaccuracy: 1, Mistake: 0, Unrated: 0 },
  axes: { prizes: { sum: 450, n: 5 }, pressure: { sum: 400, n: 5 }, setup: { sum: 500, n: 5 }, defence: { sum: 350, n: 5 } },
  taken: 4, given: 3, worstDeficit: 0, ...extra,
});

it('counts the record, going first and second, decks and matchups from the saved games alone', () => {
  const gs = [
    win({ wentFirst: true }), win({ wentFirst: true, oppDeck: 'Deck Y' }), loss({ wentFirst: false }),
    loss({ wentFirst: false, userDeck: 'Deck B' }), game({ wentFirst: true }), // unfinished
  ];
  const p = buildProfile(gs, new Map());
  expect(p.record).toEqual({ wins: 2, losses: 2, games: 5, rate: 0.5 });
  expect(p.first).toMatchObject({ wins: 2, losses: 0, rate: 1 });
  expect(p.second).toMatchObject({ wins: 0, losses: 2, rate: 0 });
  expect(p.decks.map(d => [d.deck, d.games])).toEqual([['Deck A', 4], ['Deck B', 1]]);
  expect(p.matchups[0]).toMatchObject({ deck: 'Deck X', wins: 1, losses: 2 });
  expect(p.name).toBe('Me');
  // Nothing reviewed yet: the review numbers wait.
  expect(p.accuracy).toBeNull();
  expect(p.prizes).toBeNull();
  expect(p.axes.every(a => a.score === null)).toBe(true);
});

it('keeps to the newest games of the range, by date played', () => {
  const old = Array.from({ length: 5 }, () => loss({ playedOn: '2026-11-01' }));
  const recent = Array.from({ length: 3 }, () => win({ playedOn: '2026-12-05' }));
  const p = buildProfile([...old, ...recent], new Map(), 4);
  expect(p.games).toBe(4);
  expect(p.record).toMatchObject({ wins: 3, losses: 1 });
  // The results chart runs oldest to newest.
  expect(p.points.map(x => x.result)).toEqual(['loss', 'win', 'win', 'win']);
  expect(p.tags.map(t => t.text)).toContain('Hot streak · 3W');
});

it('weights accuracy by rated turns and averages the axes over turns', () => {
  const a = win(); const b = loss();
  const f = new Map<string, GameFacts | null>([
    [a.id, facts(90)],
    [b.id, facts(60, { labels: { Best: 1, Good: 0, Inaccuracy: 0, Mistake: 1, Unrated: 4 }, axes: { prizes: { sum: 100, n: 2 }, pressure: { sum: 0, n: 0 }, setup: { sum: 0, n: 0 }, defence: { sum: 0, n: 0 } } })],
  ]);
  const p = buildProfile([a, b], f);
  // 5 rated turns at 90 and 2 at 60.
  expect(p.accuracy).toBe(Math.round((5 * 90 + 2 * 60) / 7));
  expect(p.labels).toEqual({ Best: 4, Good: 1, Inaccuracy: 1, Mistake: 1 });
  expect(p.axes.find(x => x.key === 'prizes')!.score).toBe(Math.round(550 / 7));
  expect(p.axes.find(x => x.key === 'pressure')!.score).toBe(80);
  // Consistency needs three reviewed games.
  expect(p.axes.find(x => x.key === 'consistency')!.score).toBeNull();
  expect(p.prizes).toEqual({ taken: 4, given: 3 });
});

it('scores consistency from the spread of game accuracy', () => {
  const gs = [win(), win(), win()];
  const same = buildProfile(gs, new Map(gs.map(g => [g.id, facts(70)])));
  expect(same.axes.find(x => x.key === 'consistency')!.score).toBe(100);
  const spread = buildProfile(gs, new Map(gs.map((g, i) => [g.id, facts([50, 70, 90][i])])));
  // Standard deviation 16.3: 100 - 2 x 16.3.
  expect(spread.axes.find(x => x.key === 'consistency')!.score).toBe(67);
});

it('tags a main deck, a side the player wins more on, comebacks and clean games', () => {
  const gs = [
    ...Array.from({ length: 4 }, () => win({ wentFirst: true })),
    ...Array.from({ length: 4 }, () => loss({ wentFirst: false, userDeck: 'Deck B' })),
  ];
  const f = new Map(gs.map(g => [g.id, facts(80, { worstDeficit: g.winner === 'Me' ? 2 : 0 })]));
  const p = buildProfile(gs, f);
  const texts = p.tags.map(t => t.text);
  expect(texts).toContain('Deck A main');
  expect(texts).toContain('Likes going first');
  expect(texts).toContain('Comeback kid · 4');
  expect(texts).toContain('Clean games');
  expect(texts.some(t => t.startsWith('Cold streak'))).toBe(true); // the newest four are the losses
});

it('reads a real game review into facts', () => {
  const a = reviewOk(realLog(2));
  const f = gameFacts(a);
  const rated = a.reviews.filter(r => r.accuracy !== null).length;
  expect(f.accuracy).toBe(a.accuracy);
  expect(Object.values(f.labels).reduce((s, x) => s + x, 0)).toBe(a.reviews.length);
  for (const ax of Object.values(f.axes)) {
    expect(ax.n).toBe(rated);
    expect(ax.sum).toBeLessThanOrEqual(100 * rated);
  }
  expect(f.taken).toBeGreaterThanOrEqual(0);
  expect(f.taken).toBeLessThanOrEqual(6);
});

it("names the player from the games' user, skipping games saved without one, and counts failed reviews in the range", () => {
  const gs = [win({ user: '' }), win({ user: 'Ash' }), loss({ user: 'Ash' }), loss({ user: 'Misty' }), win({ playedOn: '2026-10-01', user: 'Gary' })];
  const f = new Map<string, GameFacts | null>([[gs[3].id, null], [gs[4].id, null]]);
  const p = buildProfile(gs, f, 4);
  expect(p.name).toBe('Ash');
  // The failed review outside the range (the oldest game) doesn't count; the one inside does.
  expect(p.failed).toBe(1);
  expect(buildProfile([win({ user: '' })], new Map()).name).toBe('');
});

it('measures the worst Prize deficit at half-turn starts only', () => {
  const a = reviewOk(realLog(2)); // the fast sample log: a review of 3 takes seconds, and the test's time limit is 5
  const left = (p: string, i: number) => a.snaps[i].sides[p]?.prizesLeft ?? 6;
  let want = 0;
  a.snaps.forEach((s, i) => { if (i === 0 || s.seq !== a.snaps[i - 1].seq) want = Math.max(want, left(a.user, i) - left(a.opponent, i)); });
  expect(gameFacts(a).worstDeficit).toBe(want);
  const anywhere = Math.max(0, ...a.snaps.map((_, i) => left(a.user, i) - left(a.opponent, i)));
  expect(gameFacts(a).worstDeficit).toBeLessThanOrEqual(anywhere);
});

it("tells a game's result from the opponent's name when the player's is missing", () => {
  expect(resultOf({ winner: 'Me', user: 'Me', opponent: 'Opp' })).toBe('win');
  expect(resultOf({ winner: 'Opp', user: 'Me', opponent: 'Opp' })).toBe('loss');
  expect(resultOf({ winner: 'Ash', user: '', opponent: 'Opp' })).toBe('win');
  expect(resultOf({ winner: 'Opp', user: '', opponent: 'Opp' })).toBe('loss');
  expect(resultOf({ winner: 'Ash', user: '', opponent: '' })).toBe('unfinished');
  expect(resultOf({ user: 'Me', opponent: 'Opp' })).toBe('unfinished');
});

it('grades axis scores, and keeps only a known rank', () => {
  expect([96, 90, 81, 72, 50, null].map(gradeFor)).toEqual(['S', 'A', 'B', 'C', 'D', '–']);
  const data: Record<string, string> = {};
  const s: Store = { getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
  saveRank(s, 'Ultra Ball');
  expect(loadRank(s)).toBe('Ultra Ball');
  data[RANK_KEY] = 'Grandmaster';
  expect(loadRank(s)).toBe('');
});

it('adds Instinct to the skill chart once the player has made enough calls', () => {
  const lab = (i: number, label: 'Best' | 'Mistake') => ({
    gameId: 'g', seq: i, turn: i, labeler: 'me', label, confidence: 2 as const, at: new Date(Date.UTC(2026, 11, 1, i)).toISOString(),
    engine: { label: 'Best' as const, gap: 0, version: 34 },
  });
  const few = callRecord(Array.from({ length: 9 }, (_, i) => lab(i, 'Best')));
  const enough = callRecord(Array.from({ length: 10 }, (_, i) => lab(i, i < 8 ? 'Best' : 'Mistake')));
  const gs = [win()];
  expect(buildProfile(gs, new Map()).axes.map(a => a.key)).not.toContain('instinct');
  expect(buildProfile(gs, new Map(), 0, [], few).axes.map(a => a.key)).not.toContain('instinct');
  const inst = buildProfile(gs, new Map(), 0, [], enough).axes.find(a => a.key === 'instinct')!;
  // 8 of 10 exact and within one: (8 + 8) / 20.
  expect(inst).toMatchObject({ title: 'Instinct', score: 80, grade: 'A' });
});

it('earns EXP for getting better on the skill chart, most of all from Instinct, and never takes it away', () => {
  const gs = [
    game({ playedOn: '2026-12-04' }), game({ playedOn: '2026-12-02' }), game({ playedOn: '2026-12-01' }), game({ playedOn: '2026-12-03' }),
    game({ playedOn: '2026-12-05' }), // not reviewed yet: earns nothing
  ];
  const [g4, g2, g1, g3] = gs;
  const fs = new Map<string, GameFacts | null>([
    // Axis averages 90 Prize trading, 80 Pressure, 100 Setup, 70 Defence.
    [g1.id, facts(70)],
    // +5 Prize trading and +10 Defence over the first game; Pressure fell, which costs nothing.
    [g2.id, facts(90, { axes: { prizes: { sum: 475, n: 5 }, pressure: { sum: 350, n: 5 }, setup: { sum: 500, n: 5 }, defence: { sum: 400, n: 5 } } })],
    // Pressure 80 over its average of 75: +5. Consistency starts at the third game (84).
    [g3.id, facts(80)],
    // Pressure 80 over 76.7: +3.3. Consistency rises to 86: +2.
    [g4.id, facts(80)],
  ]);
  const e = playerExp(gs, fs);
  expect(e.axes).toEqual({
    prizes: 5 * SKILL_EXP, pressure: Math.round((5 + 10 / 3) * SKILL_EXP), setup: 0, defence: 10 * SKILL_EXP, consistency: 2 * SKILL_EXP, instinct: 0,
  });
  expect(e.total).toBe(10 + 17 + 20 + 4);
  // Instinct's share is its calls' EXP (agreement.ts callXp), which in a game of rated turns outweighs the rest.
  const lab = (i: number) => ({
    gameId: 'g', seq: i, turn: i, labeler: 'me', label: (i % 2 ? 'Best' : 'Good') as 'Best' | 'Good', confidence: 2 as const,
    at: new Date(Date.UTC(2026, 11, 1, i)).toISOString(), engine: { label: 'Best' as const, gap: 0, version: 34 },
  });
  const calls = callRecord(Array.from({ length: 8 }, (_, i) => lab(i)));
  const withCalls = playerExp(gs, fs, calls);
  expect(withCalls.axes.instinct).toBe(calls.xp);
  expect(calls.xp).toBeGreaterThan(e.total);
  expect(withCalls.total).toBe(e.total + calls.xp);
});

it('keeps the most game EXP the device has seen, so the level never falls', () => {
  const data: Record<string, string> = {};
  const s: Store = { getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
  expect(loadSkillExp(s)).toBe(0);
  saveSkillExp(s, 120);
  saveSkillExp(s, 80); // a re-review or a deleted game gives less: the kept amount stays
  expect(loadSkillExp(s)).toBe(120);
  saveSkillExp(s, 150.7);
  expect(loadSkillExp(s)).toBe(150);
  data['tcgr.skillExp'] = 'lots';
  expect(loadSkillExp(s)).toBe(0);
  // With no reviews read yet, the games' share is the kept amount, shown as earlier games.
  const e = playerExp([win()], new Map(), undefined, 120);
  expect(e).toMatchObject({ total: 120, earlier: 120 });
  expect(playerExp([win()], new Map(), undefined, 0).earlier).toBe(0);
});
