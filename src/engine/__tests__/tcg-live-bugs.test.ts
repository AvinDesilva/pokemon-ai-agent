import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { parseLog } from '../parser';
import { replay } from '../game';
import { analyze } from '../analyze';

// TCG Live kept Poisoning an N's Zoroark ex with Energy after Festival Grounds came into play, which the card says
// can't happen (a known TCG Live bug, Avin 2026-12-09). The board follows the log; the turns it touches are flagged.
const log = readFileSync(join(__dirname, '../../sim/__tests__/fixtures/rules-check/jm0YLQFDQL56Ri5l.txt'), 'utf8');

it('flags boards a TCG Live bug changed, from the bad Poison line while that Pokémon is in play', () => {
  const snaps = replay(parseLog(log));
  const flagged = snaps.filter(s => s.liveBug?.length);
  expect(flagged.length).toBeGreaterThan(0);
  expect(flagged[0].liveBug![0]).toMatch(/Opponent's N's Zoroark ex took Poison damage .* \(line 112\)/);
  // Poison before Festival Grounds (line 88) is fine.
  expect(snaps.some(s => s.liveBug?.some(n => n.includes('line 88')))).toBe(false);
  // Knocked Out at line 174: later boards are clean.
  expect(snaps[snaps.length - 1].liveBug).toBeUndefined();
});

it('marks the reviews of turns that start on such a board', () => {
  const a = analyze(log, '');
  if ('error' in a) throw new Error(a.error);
  const bugged = a.reviews.filter(r => r.liveBug);
  expect(bugged.length).toBeGreaterThan(0);
});
