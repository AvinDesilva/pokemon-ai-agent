import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { answersBy, labelMap, modelsUsed, newAnswers, offerRecheck, progress, readGold, type CalibrationAnswer, type GoldGame } from '../../calibration';
import { analyzePool } from '../../share';
import type { HumanLabel, LabelRecord } from '../../library';

// These tests review real games: up to ~9 s each on a fast machine and ~21 s on the Amplify
// build box (measured 2026-11-30), past Vitest's 5 s default. A test that needs longer still
// says so itself.
vi.setConfig({ testTimeout: 30_000 });

// A real game, already anonymised (PlayerMe / PlayerOpp): what a gold game's log looks like.
const log = readFileSync(new URL('../../sample/realLog1.txt', import.meta.url), 'utf8');
const game = (id: string, createdAt: string, l = log): GoldGame => ({ id, log: l, deck: '', active: true, createdAt });
const gold = readGold([game('b', '2026-11-29T02:00:00Z'), game('a', '2026-11-29T01:00:00Z'), game('bad', '2026-11-29T03:00:00Z', 'not a log')]);
const first = gold[0];
if (!('a' in first)) throw new Error('the gold game should read');
const a = first.a;
const answer = (seq: number, extra: Partial<CalibrationAnswer> = {}): CalibrationAnswer => ({
  goldGameId: 'a', seq, turn: a.reviews.find(r => r.seq === seq)?.turn ?? 1, kind: 'person', model: '', label: 'Good',
  confidence: 2, at: '2026-11-29T05:00:00.000Z', ...extra,
});

it('reads gold games oldest first, from PlayerMe\'s side', () => {
  expect(gold.map(g => g.game.id)).toEqual(['a', 'b', 'bad']);
  expect(a.user).toBe('PlayerMe');
  expect('error' in gold[2]).toBe(true);
  // Read either way round, the player is still PlayerMe.
  const swapped = log.replace(/PlayerMe/g, '@@').replace(/PlayerOpp/g, 'PlayerMe').replace(/@@/g, 'PlayerOpp');
  const b = analyzePool(swapped);
  expect('error' in b ? b.error : b.user).toBe('PlayerMe');
  expect(analyzePool(log.replace(/PlayerOpp/g, 'Mew'))).toEqual({ error: 'This log names players other than PlayerMe and PlayerOpp.' });
});

it('counts the turns answered, rated (not Unsure), and in all', () => {
  const [s1, s2] = a.reviews.map(r => r.seq);
  const p = progress(gold, [answer(s1), answer(s2, { label: 'Unsure' }), answer(9999)]);
  expect(p).toMatchObject({ done: 2, rated: 1, total: 2 * a.reviews.length });
  expect(p.byGame.get('a')).toBe(2);
  expect(p.byGame.get('b')).toBe(0);
});

it('keeps answers final: a turn answered already is left out, per labeler', () => {
  const r = a.reviews[0];
  const input = { label: 'Mistake' as const, confidence: 3 as const };
  const existing = [answer(r.seq)];
  expect(newAnswers('a', [{ review: r, input }], { kind: 'person' }, existing)).toEqual({ rows: [], kept: 1 });
  const ai = newAnswers('a', [{ review: r, input }, { review: r, input }], { kind: 'ai', model: 'ai:GPT 5' }, existing);
  if ('error' in ai) throw new Error(ai.error);
  // The model name is the pool's (ai:GPT 5 is gpt-5), and the same turn twice in one reply counts once.
  expect(ai.rows).toHaveLength(1);
  expect(ai.rows[0]).toMatchObject({ kind: 'ai', model: 'gpt-5', label: 'Mistake', seq: r.seq });
  expect(ai.kept).toBe(1);
  expect(newAnswers('a', [], { kind: 'ai', model: 'ai:!!!' }, [])).toHaveProperty('error');
});

it('lists the AI models used, and splits answers by labeler', () => {
  const ans = [answer(1, { kind: 'ai', model: 'm2', at: '2026-11-29T06:00:00Z' }), answer(1, { kind: 'ai', model: 'm1' }), answer(1)];
  expect(modelsUsed(ans)).toEqual(['m1', 'm2']);
  expect(answersBy(ans)).toHaveLength(1);
  expect(answersBy(ans, 'm2')).toHaveLength(1);
});

it('shows saved answers as labels on the game screen, with the engine\'s current verdict', () => {
  const r = a.reviews[0];
  const m = labelMap(a, 'a', [answer(r.seq), answer(r.seq, { goldGameId: 'b' }), answer(9999)], 'you');
  expect([...m.keys()]).toEqual([r.seq]);
  expect(m.get(r.seq)).toMatchObject({ labeler: 'you', label: 'Good', engine: { label: r.label } });
});

it('offers a gold game now and then, only to a trusted labeler with gold turns left', () => {
  const trusted = [{ model: '', tier: 'trusted' as const, updatedAt: '' }];
  expect(offerRecheck(trusted, 3, 0.05)).toBe(true);
  expect(offerRecheck(trusted, 3, 0.5)).toBe(false);
  expect(offerRecheck(trusted, 0, 0.05)).toBe(false);
  expect(offerRecheck([{ model: 'claude', tier: 'trusted', updatedAt: '' }], 3, 0.05)).toBe(false);
  expect(offerRecheck([{ model: '', tier: 'calibrating', updatedAt: '' }], 3, 0.05)).toBe(false);
});

it('names a gold game by a code from its id, the same whatever else is in the list', async () => {
  const { goldCode } = await import('../../calibration');
  expect(goldCode('3f2a9c1e-0000-4000-8000-000000000000')).toBe('3F2A9C');
});

it('turns the admin\'s AI labels into calibration answers, checking model names and the limit first', async () => {
  const { aiAnswersFrom } = await import('../../calibration');
  const [s1, s2] = a.reviews.map(r => r.seq);
  const lr = (labeler: string, seq: number, at: string, label: HumanLabel = 'Good'): LabelRecord => ({
    gameId: 'g', seq, turn: 1, labeler, label, confidence: 2, at, engine: { label: 'Best', gap: 0, version: 8 },
  });
  const labels = [lr('ai:claude', s1, '1'), lr('ai:claude', s1, '2', 'Mistake'), lr('ai:claude', s2, '1'), lr('ai:gpt-5', s1, '1'), lr('ai:claude', 9999, '1'), lr('me', s1, '1')];
  const seqs = new Set([s1, s2]);
  const ok = aiAnswersFrom(labels, 'g', seqs, ['ai:claude'], []);
  if ('error' in ok) throw new Error(ok.error);
  // The latest label per turn, turns the game has only, and the model name calibration files it under.
  expect(ok.rows.map(r => [r.seq, r.model, r.label, r.kind])).toEqual([[s1, 'claude', 'Mistake', 'ai'], [s2, 'claude', 'Good', 'ai']]);
  expect(aiAnswersFrom(labels, 'g', seqs, ['ai:claude', 'Claude'], [])).toMatchObject({ error: expect.stringContaining('would both be “claude”') });
  // Counting the models the account calibrated already.
  expect(aiAnswersFrom(labels, 'g', seqs, ['ai:claude', 'ai:gpt-5'], ['a', 'b'])).toMatchObject({ error: expect.stringContaining('yours has 2 already (a, b)') });
  expect('rows' in aiAnswersFrom(labels, 'g', seqs, ['ai:claude'], ['a', 'b', 'claude'])).toBe(true);
});

it('says where a gold game stands, and only says it counts when it does', async () => {
  const { goldState } = await import('../../calibration');
  expect(goldState({ turns: 10, labeled: 4, rated: 4, active: true })).toEqual({ done: false, text: '4 of 10 turns labeled. Next: label the other 6' });
  expect(goldState({ turns: 10, labeled: 10, rated: 9, active: true }).text).toBe('All 10 turns labeled: 9 count toward calibration');
  expect(goldState({ turns: 10, labeled: 10, rated: 0, active: true }).text).toMatch(/all Unsure, so none count/);
  expect(goldState({ turns: 10, labeled: 10, rated: 9, active: false }).text).toMatch(/Retired/);
  expect(goldState({ turns: 0, labeled: 0, rated: 0, active: true }).text).toMatch(/doesn't count/);
});
