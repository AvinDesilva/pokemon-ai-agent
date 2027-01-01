// The board a turn's engine lines are played from (parser.ts turnStartSnap).
import { describe, expect, it, vi } from 'vitest';
import { turnDraw, turnStartSnap } from '../parser';
import { reviewOk, realLog } from './reviewed';

// Whole games: seconds each on a busy CI runner, over the 5 s default (2026-12-30).
vi.setConfig({ testTimeout: 30_000 });

describe('the board a turn starts on', () => {
  // realLog2 draws right after the turn header; realLog4 puts the Prize counts between them.
  it.each([2, 4] as const)('holds the card the turn drew (realLog%i)', n => {
    const a = reviewOk(realLog(n));
    expect(a.reviews.length).toBeGreaterThan(0);
    for (const r of a.reviews) {
      const draw = turnDraw(a.parsed.events, r.startEvent, a.user)!;
      const at = turnStartSnap(a.parsed.events, r.startEvent, a.user);
      expect(at).toBe(draw.idx + 1);
      expect(a.snaps[at].sides[a.user].handKnown).toContain(draw.card);
    }
  });
});
