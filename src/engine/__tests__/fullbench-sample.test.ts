// A small fixed sample of fullbench.gg games (docs/fullbench-dataset.md), converted to TCG Live style logs by
// scripts/fullbench-prep.ts. The full dataset stays out of the repo; scripts/fullbench-eval.ts checks all of it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { analyze } from '../analyze';
import { endingOf } from '../winfit';

// Whole games: seconds each on a busy CI runner, over the 5 s default (2026-12-30).
vi.setConfig({ testTimeout: 30_000 });

const dir = join(__dirname, 'fixtures', 'fullbench');
const games = JSON.parse(readFileSync(join(dir, 'games.json'), 'utf8')) as
  { id: string; playerDeck: string; winner: 'player' | 'opponent'; ending: string; firstPlayer: 'player' | 'opponent' }[];
const name = (w: 'player' | 'opponent') => (w === 'player' ? 'Player' : 'Opponent');

describe('fullbench sample', () => {
  it.each(games.map(g => [`${g.playerDeck} (${g.id})`, g] as const))('reads %s', (_, g) => {
    const a = analyze(readFileSync(join(dir, `${g.id}.txt`), 'utf8'), '');
    if ('error' in a) throw new Error(a.error);
    expect(a.user).toBe('Player');
    expect(a.winner).toBe(name(g.winner));
    expect(a.firstPlayer).toBe(name(g.firstPlayer));
    if (g.ending === 'conceded' || g.ending === 'prizes') expect(endingOf(a)).toBe(g.ending);
    expect(a.reviews.length).toBeGreaterThan(0);
  });
});
