import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { renderToString } from 'react-dom/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { accountCode, filterQueue, labelTable, labelerName, statusCounts, type QueueGame, type QueueLabel } from '../../queue';
import { Decision, Queue } from '../../components/PoolQueue';
import { analyzePool } from '../../share';

const log = readFileSync(new URL('../../sample/realLog1.txt', import.meta.url), 'utf8');
const a = analyzePool(log);
if ('error' in a) throw new Error(a.error);
const game = (id: string, x: Partial<QueueGame> = {}): QueueGame => ({
  id, userId: '0a1b2c3d-0000-0000-0000-000000000000', status: 'held', reason: 'Waiting for your labels to finish calibration.',
  decidedBy: 'job', checkedVersion: 8, checkedAt: '2026-11-29T05:41:00Z', createdAt: '2026-11-29T01:00:00Z',
  deck: 'Mega Audino ex / Mega Absol ex', turns: 4, unrated: 0, ...x,
});
const label = (seq: number, x: Partial<QueueLabel> = {}): QueueLabel => ({
  seq, turn: a.reviews.find(r => r.seq === seq)?.turn ?? 9, kind: 'person', model: '', label: 'Good', confidence: 2, betterLine: null,
  at: '2026-11-29T01:00:00Z', ...x,
});

it('filters the queue by status, who decided and text, newest share first', () => {
  const games = [
    game('a'), game('b', { status: 'approved', reason: null, createdAt: '2026-11-29T03:00:00Z' }),
    game('c', { status: 'rejected', decidedBy: 'admin', reason: 'Spam', userId: 'ffffff00-0000-0000-0000-000000000000' }),
  ];
  expect(filterQueue(games, { status: 'all', by: 'all', text: '' }).map(g => g.id)).toEqual(['b', 'a', 'c']);
  expect(filterQueue(games, { status: 'held', by: 'all', text: '' }).map(g => g.id)).toEqual(['a']);
  expect(filterQueue(games, { status: 'all', by: 'admin', text: '' }).map(g => g.id)).toEqual(['c']);
  expect(filterQueue(games, { status: 'all', by: 'all', text: 'CALIBRATION' }).map(g => g.id)).toEqual(['a']);
  expect(filterQueue(games, { status: 'all', by: 'all', text: 'ffffff' }).map(g => g.id)).toEqual(['c']);
  expect(statusCounts(games)).toEqual({ pending: 0, held: 1, approved: 1, rejected: 1 });
  expect(accountCode('0a1b2c3d-0000-0000-0000-000000000000')).toBe('0A1B2C');
});

it('lays out every labeler\'s labels by turn, with the labels on missing turns apart', () => {
  const [s1, s2] = a.reviews.map(r => r.seq);
  const t = labelTable(a, [label(s1), label(s2, { kind: 'ai', model: 'gpt-5', label: 'Mistake' }), label(s1, { kind: 'ai', model: 'claude' }), label(9999),
    // An AI model named "player" stays apart from the player's own labels.
    label(s1, { kind: 'ai', model: 'player', label: 'Mistake' })]);
  expect(t.labelers).toEqual(['person', 'ai:claude', 'ai:gpt-5', 'ai:player']);
  expect(t.labelers.map(labelerName)).toEqual(['player', 'AI: claude', 'AI: gpt-5', 'AI: player']);
  expect(t.rows).toHaveLength(a.reviews.length);
  expect(t.rows[0].by.get('person')?.label).toBe('Good');
  expect(t.rows[1].by.get('ai:gpt-5')?.label).toBe('Mistake');
  expect(t.missing.map(l => l.seq)).toEqual([9999]);
});

it('renders the queue and a game\'s decision card', () => {
  const noop = async () => null;
  const list = renderToString(<Queue games={[game('a'), game('b', { status: 'approved', decidedBy: 'admin', reason: null })]} onReload={noop} />);
  expect(list).toContain('Shared games');
  expect(list).toContain('Waiting for your labels to finish calibration.');
  expect(list).toContain('decided by an admin');
  expect(list).toContain('href="/admin/pool/a"');
  expect(renderToString(<Queue games={[]} onReload={noop} />)).toContain('No one has shared a game yet.');

  const c = {} as SupabaseClient;
  const card = renderToString(<Decision c={c} g={game('a')} a={a} onChanged={noop}
    detail={{ log, deck: '', labels: [label(a.reviews[0].seq, { betterLine: 'Attack first' })] }} />);
  expect(card).toContain('The player sees:');
  expect(card).toContain('Approve');
  expect(card).toContain('Hand back to the check');
  expect(card).toContain('Attack first');
  // A game that doesn't read still gets the buttons, so it can be rejected.
  expect(renderToString(<Decision c={c} g={game('a', { status: 'pending' })} onChanged={noop} detail={{ log: 'x', deck: '', labels: [] }} />))
    .not.toContain('Hand back to the check');
});
