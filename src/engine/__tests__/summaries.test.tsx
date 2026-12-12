import { it, expect } from 'vitest';
import { renderToString } from 'react-dom/server';
import { tryAnalyze } from '../analyze';
import { logHealth } from '../health';
import { ENGINE_VERSION } from '../policy';
import { gameFacts } from '../../profile';
import { hashLog, normalizeGame, type GameRecord } from '../../library';
import { fits, loadSummaries, newestFirst, recordKey, saveSummaries, summarise, toReview, type GameSummary } from '../../summaries';
import { Profile } from '../../components/Profile';
import { SAMPLE_LOG } from '../../sample/sampleLog';

const game = (extra: Partial<GameRecord> = {}): GameRecord => normalizeGame({
  id: hashLog(SAMPLE_LOG), log: SAMPLE_LOG, deck: '', swap: false, source: 'manual', addedAt: '2026-11-20T12:00:00Z',
  user: 'AshK', opponent: 'RivalM', userDeck: 'Gardevoir ex', oppDeck: 'Charizard ex', winner: 'RivalM', turns: 4, ...extra,
});

it("summarises a game as the page's own review would read it", async () => {
  const g = game();
  const s = await summarise(g);
  const a = tryAnalyze(g.log, g.deck, g.swap);
  if ('error' in a) throw new Error(a.error);
  expect(s.engine).toBe(ENGINE_VERSION);
  expect(s.record).toBe(recordKey(g));
  expect(s.facts).toEqual(gameFacts(a));
  expect(s.health).toEqual(logHealth(a));
  // The summary is what gets kept per game, so it must survive a structured clone (IndexedDB, postMessage) unchanged.
  expect(structuredClone(s)).toEqual(s);
  expect(JSON.stringify(s).length).toBeLessThan(4000);
});

it('summarises a game the engine fails on as failed, not as a crash', async () => {
  const s = await summarise({ id: 'x', log: 'not a battle log', deck: '', swap: false });
  expect(s).toMatchObject({ health: null, facts: null, poolKey: null, engine: ENGINE_VERSION });
});

it('reviews again only games without a summary for this engine and record, newest first', () => {
  const old = game({ id: 'old', playedOn: '2026-11-01' });
  const mid = game({ id: 'mid', playedOn: '2026-11-10' });
  const swapped = game({ id: 'swapped', playedOn: '2026-11-20', swap: true });
  const fresh = game({ id: 'fresh', playedOn: '2026-11-30' });
  const done = game({ id: 'done', playedOn: '2026-12-01' });
  const sum = (g: GameRecord, engine = ENGINE_VERSION): GameSummary => ({ engine, record: recordKey(g), health: null, facts: null, poolKey: null });
  const have = new Map<string, GameSummary>([
    ['done', sum(done)],
    ['mid', sum(mid, ENGINE_VERSION - 1)], // an older engine: shows meanwhile, but runs again
    ['swapped', sum({ ...swapped, swap: false })], // worked out before Swap was pressed
  ]);
  expect(toReview([old, mid, swapped, fresh, done], have).map(g => g.id)).toEqual(['fresh', 'swapped', 'mid', 'old']);
  expect(fits(have.get('mid'), mid)).toBe(true);
  expect(fits(have.get('swapped'), swapped)).toBe(false);
  expect([old, done, mid].sort(newestFirst).map(g => g.id)).toEqual(['done', 'mid', 'old']);
});

it('keeps nothing, and fails nothing, where IndexedDB is missing', async () => {
  await saveSummaries([['a', { engine: 1, record: 'r', health: null, facts: null, poolKey: null }]]);
  expect((await loadSummaries(['a'])).size).toBe(0);
});

it("says when the profile shows an older engine's numbers while it re-reviews", () => {
  const g = game();
  const html = renderToString(<Profile games={[g]} facts={new Map()} updating={3} onOpen={() => {}} />).replace(/<!-- -->/g, '');
  expect(html).toContain('re-reviewing 3 games');
  expect(renderToString(<Profile games={[g]} facts={new Map()} onOpen={() => {}} />)).not.toContain('re-reviewing');
});
