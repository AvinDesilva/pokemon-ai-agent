import { it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze, type Analysis } from '../analyze';
import { parseLog } from '../parser';
import { exportForAi } from '../aiLabels';
import { hashLog } from '../../library';

// Reviews a real game (see ai-labels.test.ts for the timeout).
vi.setConfig({ testTimeout: 30_000 });

// realLog4: a TCG Live log as trainingcourt.app shows it (2026-11-30, names anonymised). It has trainingcourt's Prize
// count lines under each turn header, "Ethan's Ho-Oh ex" (a card name with its own "'s"), and Ruler's Roar's
// "shuffled their cards" lines.
const log = readFileSync(new URL('../../sample/realLog4.txt', import.meta.url), 'utf8');

it('reads every line, including the Prize count lines and "shuffled their cards"', () => {
  const p = parseLog(log);
  expect(p.players.sort()).toEqual(['PlayerMe', 'PlayerOpp']);
  expect(p.events.filter(e => e.kind === 'unknown').map(e => e.raw)).toEqual([]);
  const prize = p.events.find(e => e.raw === 'PlayerMe: 6 → 3 prizes');
  expect(prize).toMatchObject({ kind: 'info', player: 'PlayerMe', count: 3 });
});

it('keeps "Ethan\'s" as part of the card name when the line names no owner', () => {
  const p = parseLog(log);
  const attach = p.events.find(e => e.raw === "PlayerOpp attached Basic Fire Energy to Ethan's Ho-Oh ex on the Bench.");
  expect(attach).toMatchObject({ kind: 'attach', target: "Ethan's Ho-Oh ex" });
  expect(attach?.targetOwner).toBeUndefined();
  // A real owner is still read as one.
  const ko = p.events.find(e => e.kind === 'ko');
  expect(ko).toMatchObject({ owner: 'PlayerOpp', card: 'Mega Rayquaza ex' });
});

it("puts Golden Flame's Fire Energy on Ethan's Ho-Oh ex, and the AI export leaves no line out", () => {
  const a = analyze(log, '') as Analysis;
  if ('error' in a) throw new Error(a.error);
  const last = a.snaps[a.snaps.length - 1];
  const hooh = [last.sides.PlayerOpp.active, ...last.sides.PlayerOpp.bench].find(m => m?.name === "Ethan's Ho-Oh ex");
  expect(hooh?.energy).toEqual(['Basic Fire Energy']);
  expect(exportForAi(a, hashLog(log))).not.toContain('could not check');
});

it("finds the turn's draw past trainingcourt's Prize count lines", () => {
  // The same game without the Prize lines is a plain TCG Live log; the turns should start from the same board.
  const plain = log.split('\n').filter(l => !/ prizes?$/.test(l)).join('\n');
  const a = analyze(log, '') as Analysis;
  const b = analyze(plain, '') as Analysis;
  if ('error' in a || 'error' in b) throw new Error('analyze failed');
  const hands = (x: Analysis) => exportForAi(x, 'g').split('\n').filter(l => /hand at the start|Prizes left/.test(l));
  expect(hands(a)).toEqual(hands(b));
  expect(hands(a).some(l => /hand at the start: .*2x Pokégear 3\.0/.test(l))).toBe(true);
  expect(a.reviews.map(r => [r.label, r.engineScore, r.actualScore])).toEqual(b.reviews.map(r => [r.label, r.engineScore, r.actualScore]));
});
