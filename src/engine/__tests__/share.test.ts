import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze, type Analysis } from '../analyze';
import { hashLog, type LabelRecord } from '../../library';
import { POOL_LIMITS, POOL_ME, POOL_OPP, logKey, poolModel, prepareShare, shareKey } from '../../share';

// These tests review real games: up to ~9 s each on a fast machine and ~21 s on the Amplify
// build box (measured 2026-11-30), past Vitest's 5 s default. A test that needs longer still
// says so itself.
vi.setConfig({ testTimeout: 30_000 });

// A real game whose players are already PlayerMe / PlayerOpp, given real-looking names. Sharing it must give back the
// original text exactly: nothing but the two names changes.
const original = readFileSync(new URL('../../sample/realLog1.txt', import.meta.url), 'utf8');
const named = original.replace(/PlayerMe/g, 'Ash K').replace(/PlayerOpp/g, 'Mew');
const analysed = (log: string, swap = false) => {
  const a = analyze(log, '', swap);
  if ('error' in a) throw new Error(a.error);
  return a as Analysis;
};
const a = analysed(named);
const id = hashLog(named);
const label = (seq: number, labeler: string, extra: Partial<LabelRecord> = {}): LabelRecord => ({
  gameId: id, seq, turn: a.reviews.find(r => r.seq === seq)?.turn ?? 1, labeler, label: 'Good', confidence: 2,
  at: '2026-11-28T10:00:00.000Z', engine: { label: 'Best', gap: 0, version: 8 }, ...extra,
});

it('the game is the real one, with Ash K as the player', () => {
  expect(a.user).toBe('Ash K');
  expect(a.opponent).toBe('Mew');
  expect(a.reviews.length).toBeGreaterThan(2);
});

it('anonymises the log to PlayerMe / PlayerOpp, changing nothing else', () => {
  const s = prepareShare(a, { log: named, deck: '' }, [label(a.reviews[0].seq, 'me')], 'me', []);
  if ('error' in s) throw new Error(s.error);
  expect(s.log).toBe(original);
  expect(s.log).not.toMatch(/Ash K|\bMew\b(?! ex)/);
});

it('makes the player sharing the game PlayerMe, whichever side they were', () => {
  // Swapped: Mew is the player, so Mew becomes PlayerMe.
  const b = analysed(named, true);
  const s = prepareShare(b, { log: named, deck: '' }, [label(b.reviews[0].seq, 'me')], 'me', []);
  if ('error' in s) throw new Error(s.error);
  expect(s.log).toBe(original.replace(/PlayerMe/g, '@').replace(/PlayerOpp/g, POOL_ME).replace(/@/g, POOL_OPP));
});

it('shares the player\'s labels and the AI models they ticked, with names taken out of better lines', () => {
  const [r1, r2] = a.reviews;
  const labels = [
    label(r1.seq, 'me', { betterLine: 'Gust Mew\'s Pecharunt ex first' }),
    label(r2.seq, 'me', { label: 'Mistake', confidence: 3 }),
    label(r1.seq, 'ai:claude', { label: 'Best' }),
    label(r1.seq, 'ai:gpt 5', { label: 'Inaccuracy' }),
    label(r1.seq, 'someone else'),
    label(9999, 'me'),
  ];
  const s = prepareShare(a, { log: named, deck: '' }, labels, 'me', ['ai:claude']);
  if ('error' in s) throw new Error(s.error);
  expect(s.labels).toEqual([
    { seq: r1.seq, turn: r1.turn, kind: 'person', label: 'Good', confidence: 2, better_line: `Gust ${POOL_OPP}'s Pecharunt ex first`, at: '2026-11-28T10:00:00.000Z' },
    { seq: r2.seq, turn: r2.turn, kind: 'person', label: 'Mistake', confidence: 3, at: '2026-11-28T10:00:00.000Z' },
    { seq: r1.seq, turn: r1.turn, kind: 'ai', model: 'claude', label: 'Best', confidence: 2, at: '2026-11-28T10:00:00.000Z' },
  ]);
});

it('refuses what the database would refuse', () => {
  const r = a.reviews[0];
  expect(prepareShare(a, { log: named, deck: '' }, [], 'me', [])).toEqual({ error: expect.stringContaining('no labels') });
  expect(prepareShare(a, { log: named, deck: '' }, [label(r.seq, 'ai:claude')], 'ai:claude', [])).toEqual({ error: expect.stringContaining('AI model') });
  expect(prepareShare(a, { log: named, deck: '' }, [label(r.seq, 'ai:gpt+5'), label(r.seq, 'ai:gpt/5')], 'me', ['ai:gpt+5', 'ai:gpt/5']))
    .toEqual({ error: expect.stringContaining('would both be “gpt-5”') });
  // Enough AI models, each labeling every turn, to pass the 200-label cap.
  const many = Array.from({ length: Math.ceil((POOL_LIMITS.labels + 1) / a.reviews.length) }, (_, k) => `ai:m${k}`);
  const lots = many.flatMap(m => a.reviews.map(x => label(x.seq, m)));
  expect(lots.length).toBeGreaterThan(POOL_LIMITS.labels);
  expect(prepareShare(a, { log: named, deck: '' }, lots, 'me', many)).toEqual({ error: expect.stringContaining('at most 200') });
  // A long better line is cut to what the database takes.
  const s = prepareShare(a, { log: named, deck: '' }, [label(r.seq, 'me', { betterLine: 'é'.repeat(900) })], 'me', []);
  if ('error' in s) throw new Error(s.error);
  expect(s.labels[0].better_line).toHaveLength(POOL_LIMITS.betterLineChars);
});

it('refuses a log in which a third name acts', () => {
  const extra = named.replace(/\nMew drew a card\./, '\nGary drew a card.');
  expect(extra).not.toBe(named);
  const b = analysed(extra);
  expect(prepareShare(b, { log: extra, deck: '' }, [label(b.reviews[0].seq, 'me')], 'me', [])).toEqual({ error: expect.stringContaining('player names') });
});

it('names AI models the way the pool takes them', () => {
  expect(poolModel('ai:claude')).toBe('claude');
  expect(poolModel('ai:GPT 5')).toBe('gpt-5');
  expect(poolModel('claude-opus')).toBe('claude-opus');
  expect(poolModel('ai:-x')).toBe('x');
  expect(poolModel('ai:')).toBeNull();
  expect(poolModel(`ai:${'a'.repeat(60)}`)).toHaveLength(37);
});

it('works out the key exactly as the database does', async () => {
  // Computed by Postgres: the migration's pool_normal_log, names blanked, sha256.
  const log = '﻿  Turn # 1 - PlayerMe\'s Turn\r\nPlayerOpp drew a card.\rPlayerMe drew é.\n\t　';
  expect(await logKey(log)).toBe('01c5886cbff9da956f7b2650d2c7b20ada8bc6cd8c4cbef9ea08aedc413f0831');
  // A game has one key, whichever player the library takes to be the user.
  expect(await shareKey(a, named)).toBe(await shareKey(analysed(named, true), named));
  expect(await shareKey(a, named)).toBe(await logKey(original));
});
