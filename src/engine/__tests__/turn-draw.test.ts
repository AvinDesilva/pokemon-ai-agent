// The turn's draw: the first top-level line after a turn header, and only if it is the turn player's draw.
import { it, expect } from 'vitest';
import { turnDraw, type LogEvent } from '../parser';

const ev = (kind: LogEvent['kind'], extra: Partial<LogEvent> = {}): LogEvent =>
  ({ idx: 0, line: 0, raw: '', sub: false, kind, turn: 1, seq: 1, ...extra });
const at = (...evs: LogEvent[]) => evs.map((e, i) => ({ ...e, idx: i }));

it('finds the draw right after the turn header, past top-level info lines', () => {
  const evs = at(ev('turn', { player: 'A' }), ev('info'), ev('draw', { player: 'A', card: 'Ralts' }));
  expect(turnDraw(evs, 0, 'A')?.card).toBe('Ralts');
  expect(turnDraw(at(ev('turn', { player: 'A' }), ev('drawHidden', { player: 'A' })), 0, 'A')?.kind).toBe('drawHidden');
});

it('takes no sub-line, no other player\'s draw and nothing after another action as the turn\'s draw', () => {
  expect(turnDraw(at(ev('turn', { player: 'A' }), ev('draw', { player: 'A', sub: true })), 0, 'A')).toBeUndefined();
  expect(turnDraw(at(ev('turn', { player: 'A' }), ev('draw', { player: 'B' })), 0, 'A')).toBeUndefined();
  expect(turnDraw(at(ev('turn', { player: 'A' }), ev('playTrainer', { player: 'A' }), ev('draw', { player: 'A' })), 0, 'A')).toBeUndefined();
});
