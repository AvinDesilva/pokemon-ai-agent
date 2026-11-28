import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { toGameRow, fromGameRow, toLabelRow, fromLabelRow, changes, isEmpty } from '../../sync';
import { hashLog, normalizeGame, type GameRecord, type LabelRecord } from '../../library';
import { SAMPLE_LOG } from '../../sample/sampleLog';

const uid = '00000000-0000-0000-0000-000000000001';
const game = (log: string, extra: Partial<GameRecord> = {}): GameRecord => normalizeGame({
  id: hashLog(log), log, deck: '', swap: false, source: 'manual', addedAt: '2026-11-20T12:00:00.000Z',
  user: 'AshK', opponent: 'RivalM', userDeck: 'Gardevoir ex', oppDeck: 'Charizard ex', winner: 'RivalM', turns: 4, ...extra,
});
const label = (g: GameRecord, seq: number, extra: Partial<LabelRecord> = {}): LabelRecord => ({
  gameId: g.id, seq, turn: seq, labeler: 'me', label: 'Good', confidence: 2, at: '2026-11-20T13:00:00.000Z',
  engine: { label: 'Best', gap: 0, version: 6 }, ...extra,
});

it('maps games and labels to rows and back without losing anything', () => {
  const g = game(SAMPLE_LOG, { playedOn: '2026-11-19', wentFirst: false });
  const row = toGameRow(g, uid);
  expect(row).toMatchObject({ user_id: uid, id: g.id, player: 'AshK', opponent: 'RivalM', played_on: '2026-11-19', went_first: false, winner: 'RivalM' });
  expect(fromGameRow(row)).toEqual(g);
  for (const l of [label(g, 2), label(g, 4, { betterLine: "Boss's Orders the Pidgey", label: 'Mistake', confidence: 3 })]) {
    expect(fromLabelRow(toLabelRow(l, uid))).toEqual(l);
  }
  // A game with no winner, date or first player keeps those absent (stored as nulls).
  const real = readFileSync(new URL('../../sample/realLog1.txt', import.meta.url), 'utf8');
  const bare = { ...game(real), winner: undefined };
  delete bare.winner;
  const r2 = toGameRow(bare, uid);
  expect(r2.winner).toBeNull();
  expect(fromGameRow(r2)).toEqual(bare);
  // A record imported without a save time gets one.
  expect(Date.parse(toGameRow({ ...g, addedAt: '' }, uid).added_at)).not.toBeNaN();
});

it('sends only what changed, and leaves a removed game\'s labels to the database', () => {
  const a = game(SAMPLE_LOG);
  const b = game(SAMPLE_LOG + '\n', { id: 'other' });
  const la = label(a, 2); const lb = label(b, 2);
  expect(isEmpty(changes([a, b], [a, b], [la, lb], [la, lb]))).toBe(true);

  const edited = { ...a, playedOn: '2026-11-01' };
  const relabeled = { ...la, label: 'Mistake' as const };
  const c = changes([a, b], [edited, b], [la, lb], [relabeled, lb, label(b, 4)]);
  expect(c.games.map(g => g.id)).toEqual([a.id]);
  expect(c.labels.map(l => [l.gameId, l.seq, l.label])).toEqual([[a.id, 2, 'Mistake'], ['other', 4, 'Good']]);
  expect(c.gameDeletes).toEqual([]);

  const removed = changes([a, b], [a], [la, lb], [la]);
  expect(removed.gameDeletes).toEqual(['other']);
  expect(removed.labelDeletes).toEqual([]); // removed with its game
  // A label removed on its own is sent as a deletion.
  expect(changes([a], [a], [la], []).labelDeletes).toEqual([la]);
});
