import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { toGameRow, fromGameRow, toLabelRow, fromLabelRow, changes, isEmpty, fitForAccount, createSaver, type Changes } from '../../sync';
import { hashLog, normalizeGame, importBundle, exportBundle, type GameRecord, type LabelRecord } from '../../library';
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

it('compares records field by field, whatever order their keys were built in', () => {
  const g = game(SAMPLE_LOG);
  const reordered = Object.fromEntries(Object.entries(g).reverse()) as unknown as GameRecord;
  expect(isEmpty(changes([g], [reordered], [], []))).toBe(true);
  // A game loaded from the database compares equal to the same game built in the browser.
  expect(isEmpty(changes([g], [fromGameRow(toGameRow(g, uid))], [], []))).toBe(true);
});

it('spells timestamps from the database the way the browser does, and import compares them as times', () => {
  const g = game(SAMPLE_LOG);
  const l = label(g, 2, { at: '2026-11-20T13:00:00.123Z' });
  const row = { ...toLabelRow(l, uid), at: '2026-11-20T13:00:00.123+00:00' };
  expect(fromLabelRow(row).at).toBe('2026-11-20T13:00:00.123Z');
  expect(fromGameRow({ ...toGameRow(g, uid), added_at: '2026-11-20T12:00:00+00:00' }).addedAt).toBe('2026-11-20T12:00:00.000Z');
  // The same label spelled the database's way isn't counted as newer on import.
  const r = importBundle([g], [l], exportBundle([g], [{ ...l, at: '2026-11-20T13:00:00.123+00:00' }]));
  if ('error' in r) throw new Error(r.error);
  expect(r.added.labels).toBe(0);
});

it('fills in what an old or imported record lacks, and leaves out what the database can\'t take', () => {
  const g = game(SAMPLE_LOG);
  const noName = { ...g, id: 'old', user: undefined as unknown as string, source: 'bot' as unknown as GameRecord['source'] };
  const noLog = { ...g, id: 'empty', log: '' };
  const fit = fitForAccount([g, noName, noLog], [
    label(g, 2), label(noName, 2),
    label(g, 4, { confidence: 9 as unknown as 1 }), // invalid
    label(noLog, 2), // its game was left out
  ]);
  expect(fit.games.map(x => x.id)).toEqual([g.id, 'old']);
  expect(fit.games[1]).toMatchObject({ user: '', source: 'manual' });
  expect(fit.labels.map(l => [l.gameId, l.seq])).toEqual([[g.id, 2], ['old', 2]]);
  expect(fit.dropped).toEqual({ games: 1, labels: 2 });
});

it('keeps a failed save to send again, and never lets one error stop later saves', async () => {
  const sent: Changes[] = [];
  const state = { unsaved: false, error: '' };
  let fail: 'no' | 'error' | 'throw' = 'no';
  const saver = createSaver(async (_uid, ch) => {
    if (fail === 'throw') throw new Error('network down');
    if (fail === 'error') return "Couldn't save games to your account: timeout";
    sent.push(ch);
    return null;
  }, { unsaved: v => { state.unsaved = v; }, error: m => { state.error = m; } });
  const a = game(SAMPLE_LOG);
  const b = game(SAMPLE_LOG + '\n', { id: 'b' });
  saver.loaded({ uid, games: [a], labels: [] });

  // A new game and its first label fail together...
  fail = 'error';
  await saver.set({ uid, games: [a, b], labels: [label(b, 2)] });
  expect(state.unsaved).toBe(true);
  expect(state.error).toMatch(/use Retry/);
  // ...and a later label still carries the game it needs, because the game never reached the database.
  fail = 'no';
  await saver.set({ uid, games: [a, b], labels: [label(b, 2), label(b, 4)] });
  expect(sent).toHaveLength(1);
  expect(sent[0].games.map(g => g.id)).toEqual(['b']);
  expect(sent[0].labels.map(l => l.seq)).toEqual([2, 4]);
  expect(state.unsaved).toBe(false);

  // A thrown error doesn't jam the queue: Retry sends it, and idle() still resolves.
  fail = 'throw';
  await saver.set({ uid, games: [a], labels: [] });
  expect(state.unsaved).toBe(true);
  fail = 'no';
  await saver.retry();
  await saver.idle();
  expect(sent[1].gameDeletes).toEqual(['b']);
  expect(saver.unsaved).toBe(false);

  // Signed out: nothing more is sent.
  saver.reset();
  await saver.set({ uid, games: [], labels: [] });
  expect(sent).toHaveLength(2);
});

it('loads every row in a fixed order, down to each row\'s key', async () => {
  const { loadAccount } = await import('../../cloud');
  const orders: Record<string, string[]> = {};
  const fake = {
    from: (table: string) => {
      orders[table] = [];
      const q = {
        select: () => q,
        order: (col: string) => { orders[table].push(col); return q; },
        range: async () => ({ data: [], error: null }),
      };
      return q;
    },
  };
  const r = await loadAccount(fake as unknown as Parameters<typeof loadAccount>[0]);
  expect(r).toEqual({ games: [], labels: [] });
  expect(orders.games).toEqual(['added_at', 'id']);
  expect(orders.labels).toEqual(['at', 'game_id', 'seq', 'labeler']);
});
