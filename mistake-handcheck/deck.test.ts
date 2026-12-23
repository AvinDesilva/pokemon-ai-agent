import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tryAnalyze, type Analysis } from '../src/engine/analyze';
import { placeCards } from './deck';

const dir = join(__dirname, '../src/engine/__tests__/fixtures/fullbench');
const file = readdirSync(dir).find(f => f.endsWith('.txt'))!;
const a = tryAnalyze(readFileSync(join(dir, file), 'utf8'), '', false) as Analysis;

describe('placeCards', () => {
  it("lists the player's cards seen over the whole game, and never more of a card in one place than the list has", () => {
    expect('error' in a).toBe(false);
    const last = a.snaps[a.snaps.length - 1];
    for (const snap of [a.snaps[Math.floor(a.snaps.length / 2)], last]) {
      const { rows, known } = placeCards(a, snap.sides[a.user], snap.stadium);
      expect(known).toBe(Object.values(last.sides[a.user].seen).reduce((s, n) => s + n, 0));
      expect(known).toBeLessThanOrEqual(60);
      for (const r of rows) expect(r.rest).toBe(Math.max(0, r.list - r.hand - r.play - r.discard));
    }
  });

  it("counts a card in the discard pile where the board has it", () => {
    const snap = a.snaps[a.snaps.length - 1];
    const side = snap.sides[a.user];
    const card = side.discard.find(c => c !== '(card)');
    if (!card) return;
    const row = placeCards(a, side, snap.stadium).rows.find(r => r.name === card)!;
    expect(row.discard).toBe(side.discard.filter(c => c === card).length);
  });
});
