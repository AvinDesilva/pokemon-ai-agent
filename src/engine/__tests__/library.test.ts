import { it, expect } from 'vitest';
import { SAMPLE_LOG } from '../../sample/sampleLog';
import {
  hashLog, archetypeKey, normalizeGame, setPlayedOn, localDate, chooseDate, upsertGame, upsertLabel, removeGame, exportBundle, importBundle, saveAll, loadGames, loadLabels,
  type GameRecord, type LabelRecord, type Store,
} from '../../library';

const memStore = (): Store & { data: Record<string, string> } => {
  const data: Record<string, string> = {};
  return { data, getItem: k => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
};
const game = (log: string, extra: Partial<GameRecord> = {}): GameRecord => ({
  id: hashLog(log), log, deck: '', swap: false, source: 'manual', addedAt: '2026-11-27T00:00:00Z',
  user: 'Me', opponent: 'Opp', userDeck: 'A / B', oppDeck: 'C', turns: 5, playedOn: '2026-11-27', ...extra,
});
const label = (gameId: string, seq: number, at: string, extra: Partial<LabelRecord> = {}): LabelRecord => ({
  gameId, seq, turn: seq, labeler: 'me', label: 'Good', confidence: 2, at, engine: { label: 'Best', gap: 0, version: 2 }, ...extra,
});

it('hashes logs stably, ignoring line endings and outer whitespace', () => {
  expect(hashLog('a\r\nb\n')).toBe(hashLog('a\nb'));
  expect(hashLog('a\nb')).not.toBe(hashLog('a\nc'));
  expect(hashLog('x')).toMatch(/^[0-9a-f]{8}$/);
});

it('treats archetype names in any order as the same deck', () => {
  expect(archetypeKey('Pidgeot ex / Charizard ex')).toBe(archetypeKey('Charizard ex / Pidgeot ex'));
});

it('upserts games and labels, and removing a game removes its labels', () => {
  const g = game('log one');
  let games = upsertGame([], g);
  games = upsertGame(games, { ...g, addedAt: '2030-01-01T00:00:00Z', source: 'agent-live' });
  expect(games).toHaveLength(1);
  expect(games[0].addedAt).toBe(g.addedAt);
  expect(games[0].source).toBe('agent-live');
  let labels = upsertLabel([], label(g.id, 2, '2026-11-27T01:00:00Z'));
  labels = upsertLabel(labels, label(g.id, 2, '2026-11-27T02:00:00Z', { label: 'Mistake' }));
  labels = upsertLabel(labels, label(g.id, 4, '2026-11-27T02:00:00Z'));
  expect(labels).toHaveLength(2);
  expect(labels.find(l => l.seq === 2)!.label).toBe('Mistake');
  expect(removeGame(games, labels, g.id)).toEqual({ games: [], labels: [] });
});

it('round-trips through export and import, with the newer label edit winning', () => {
  const g1 = game('log one'); const g2 = game('log two');
  const mine = [label(g1.id, 2, '2026-11-27T05:00:00Z', { label: 'Best' })];
  const theirs = [label(g1.id, 2, '2026-11-27T01:00:00Z', { label: 'Mistake' }), label(g2.id, 2, '2026-11-27T01:00:00Z')];
  const bundle = JSON.parse(JSON.stringify(exportBundle([g1, g2], theirs, 'now')));
  const r = importBundle([g1], mine, bundle);
  if ('error' in r) throw new Error(r.error);
  expect(r.games.map(g => g.id).sort()).toEqual([g1.id, g2.id].sort());
  expect(r.added).toEqual({ games: 1, labels: 1 });
  expect(r.labels.find(l => l.gameId === g1.id)!.label).toBe('Best');
  expect(importBundle([], [], { schema: 2 })).toHaveProperty('error');

  const store = memStore();
  expect(saveAll(store, r.games, r.labels)).toBeNull();
  expect(loadGames(store)).toEqual(r.games);
  expect(loadLabels(store)).toEqual(r.labels);
  store.data['tcgr.games'] = 'not json';
  expect(loadGames(store)).toEqual([]);
});

it('fills in who went first and the date played for games saved before those fields existed', () => {
  const old = game(SAMPLE_LOG, { user: 'AshK', opponent: 'RivalM', playedOn: undefined, addedAt: new Date(2026, 10, 20, 23, 30).toISOString() });
  const g = normalizeGame(old);
  expect(g.wentFirst).toBe(false); // RivalM took the first turn
  expect(g.playedOn).toBe('2026-11-20'); // local date of when it was saved
  expect(normalizeGame(g)).toBe(g); // already complete: unchanged
  expect(normalizeGame({ ...old, user: 'RivalM' }).wentFirst).toBe(true);
  // A date the user set is kept.
  expect(normalizeGame({ ...old, playedOn: '2026-11-01' }).playedOn).toBe('2026-11-01');

  const store = memStore();
  store.data['tcgr.games'] = JSON.stringify([old]);
  expect(loadGames(store)[0]).toMatchObject({ wentFirst: false, playedOn: '2026-11-20' });
});

it('sets the date played, refusing anything that is not a date, and keeps it when the game is re-saved', () => {
  const g = game('log one', { playedOn: '2026-11-02' });
  expect(setPlayedOn([g], g.id, '2026-11-05')[0].playedOn).toBe('2026-11-05');
  expect(setPlayedOn([g], g.id, '')[0].playedOn).toBe('2026-11-02');
  expect(upsertGame([g], { ...g, playedOn: undefined })[0].playedOn).toBe('2026-11-02');
  expect(upsertGame([g], { ...g, playedOn: '2026-11-09' })[0].playedOn).toBe('2026-11-09');
  expect(localDate(new Date(2026, 0, 3))).toBe('2026-01-03');
});

it('saves with the picked date, else the stored one, else today; a cleared field is no date', () => {
  expect(chooseDate('2026-11-10', '2026-11-02', '2026-11-27')).toBe('2026-11-10');
  // Re-saving without touching the date keeps the stored one.
  expect(chooseDate(undefined, '2026-11-02', '2026-11-27')).toBe('2026-11-02');
  expect(chooseDate('', '2026-11-02', '2026-11-27')).toBe('2026-11-02');
  expect(chooseDate('', undefined, '2026-11-27')).toBe('2026-11-27');
});

it('keeps only well-formed dates and times from imported records', () => {
  const bad = game(SAMPLE_LOG, { user: 'AshK', playedOn: 20261120 as unknown as string, addedAt: undefined as unknown as string });
  const g = normalizeGame(bad);
  expect(g.playedOn).toBeUndefined();
  expect(g.addedAt).toBe('');
  expect(g.wentFirst).toBe(false);
  // A record with no deck or swap gets the defaults the review needs.
  const bare = normalizeGame({ id: 'x', log: SAMPLE_LOG, user: 'AshK' } as unknown as GameRecord);
  expect(bare).toMatchObject({ deck: '', swap: false });
});

it('guards imports: games are filed under their log\'s hash, sizes are capped, and another player\'s labels never join yours', async () => {
  const { newLabelsUnder, IMPORT_LIMITS } = await import('../../library');
  const g1 = game(SAMPLE_LOG);
  // An older record whose id isn't its log's hash: it's filed under the hash, and its label moves with it.
  const odd = { ...game(SAMPLE_LOG + '\nX'), id: 'old-id' };
  const huge = game('x'.repeat(IMPORT_LIMITS.logChars + 1));
  const theirs = [
    label(g1.id, 2, '2026-11-28T00:00:00Z', { betterLine: 'y'.repeat(900) }),
    label(g1.id, 3, '2026-11-28T00:00:00Z', { labeler: 'z'.repeat(41) }),
    label('old-id', 4, '2026-11-28T00:00:00Z'),
    label('nowhere', 5, '2026-11-28T00:00:00Z'),
    { ...label(g1.id, 6, '2026-11-28T00:00:00Z'), confidence: 0 as unknown as 1 },
  ];
  const file = exportBundle([g1, odd, huge], theirs, 't');
  const mine = [label(g1.id, 1, '2026-11-27T00:00:00Z')];
  // New labels under "me" that importing would add: seq 2 and seq 4 (seq 5 has no game, seq 6 a bad confidence).
  expect(newLabelsUnder([g1], mine, file, 'me')).toBe(2);
  const r = importBundle([g1], mine, file, { mine: 'me', theirs: true });
  if ('error' in r) throw new Error(r.error);
  // Skipped: the huge game, the too-long labeler name, the bad confidence, the label with no game.
  expect(r.skipped).toBe(4);
  expect(r.games.map(x => x.id)).toEqual([g1.id, hashLog(SAMPLE_LOG + '\nX')]);
  expect(r.renamedTo).toMatch(/^me \(file [0-9a-f]{8}\)$/);
  const added = r.labels.find(l => l.seq === 2)!;
  expect(added.labeler).toBe(r.renamedTo);
  expect(added.betterLine).toHaveLength(IMPORT_LIMITS.betterLineChars);
  expect(r.labels.find(l => l.seq === 4)!.gameId).toBe(hashLog(SAMPLE_LOG + '\nX'));
  expect(r.labels.filter(l => l.labeler === 'me').map(l => l.seq)).toEqual([1]);
  // A backup of your own labels keeps your name.
  const backup = importBundle([g1], mine, file, { mine: 'me', theirs: false });
  if ('error' in backup) throw new Error(backup.error);
  expect(backup.labels.filter(l => l.labeler === 'me').map(l => l.seq).sort()).toEqual([1, 2, 4]);
  // A 40-character name: the rename keeps its whole file code and never equals the name.
  const long = 'n'.repeat(IMPORT_LIMITS.labelerChars);
  const named = importBundle([g1], [], exportBundle([g1], [label(g1.id, 2, 't', { labeler: long, at: '2026-11-28T00:00:00Z' })], 't'), { mine: long, theirs: true });
  if ('error' in named) throw new Error(named.error);
  expect(named.renamedTo).not.toBe(long);
  expect(named.renamedTo!.length).toBeLessThanOrEqual(IMPORT_LIMITS.labelerChars);
  expect(named.renamedTo).toMatch(/\(file [0-9a-f]{8}\)$/);
  // An older copy of a label you have isn't counted (importing wouldn't take it), even spelled as another time zone.
  const newerMine = [label(g1.id, 2, '2026-11-29T00:00:00Z')];
  expect(newLabelsUnder([g1], newerMine, exportBundle([g1], [label(g1.id, 2, '2026-11-28T00:00:00Z')], 't'), 'me')).toBe(0);
  expect(newLabelsUnder([g1], newerMine, exportBundle([g1], [label(g1.id, 2, '2026-11-29T00:00:00+00:00')], 't'), 'me')).toBe(0);
});

it('names AI labelers "ai:<model>" for any model, and still knows the older "claude" names', async () => {
  const { aiLabeler, isAiLabeler } = await import('../../library');
  expect(aiLabeler(' GPT 5 ')).toBe('ai:gpt-5');
  expect(aiLabeler('Gemini')).toBe('ai:gemini');
  for (const n of ['ai:gpt-5', 'AI:llama', 'claude', 'claude-opus']) expect(isAiLabeler(n)).toBe(true);
  for (const n of ['me', 'Avin', 'maize', 'gptfan']) expect(isAiLabeler(n)).toBe(false);
});
