import { it, expect, vi } from 'vitest';
import { gameRows } from '../../../scripts/solver-dataset';
import type { GameRecord } from '../../library';
import { analyzeSaved } from '../health';
import { trainable } from '../policy';
import { realLog } from './reviewed';

// Reviews a real game (see summary.test.ts for the timeout).
vi.setConfig({ testTimeout: 30_000 });

const game: GameRecord = {
  id: 'g1', log: realLog(1), deck: '', swap: false, source: 'manual', addedAt: '2026-11-01T00:00:00Z', playedOn: '2026-11-01',
  user: '', opponent: '', userDeck: '', oppDeck: '', turns: 0,
};

it("numbers each dataset row with the user's own turn and gives the log line the turn ends on", () => {
  const { rows } = gameRows(game, { includeConceded: true });
  const a = analyzeSaved(game, { checkWorlds: true });
  if ('error' in a) throw new Error(a.error);
  const kept = a.reviews.filter(r => r.label !== 'Unrated' && !r.liveBug && trainable(r));
  expect(rows.length).toBeGreaterThan(1);
  expect(rows.map(r => r.row.turn)).toEqual(kept.map(r => r.turn));
  // Strictly rising, so a turn names one row and a game's clean turns are its first rows.
  for (let i = 1; i < rows.length; i++) {
    expect(rows[i].row.turn).toBeGreaterThan(rows[i - 1].row.turn);
    expect(rows[i].endLine).toBeGreaterThan(rows[i - 1].endLine);
  }
  // The end line is inside its own turn: after the turn's header, before the next one.
  const headers = a.parsed.events.filter(e => e.kind === 'turn');
  rows.forEach(({ endLine }, i) => {
    const h = headers.findIndex(e => e.idx === kept[i].startEvent || e.seq === kept[i].seq);
    expect(endLine).toBeGreaterThan(headers[h].line);
    if (headers[h + 1]) expect(endLine).toBeLessThan(headers[h + 1].line);
  });
});
