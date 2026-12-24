import { describe, expect, it } from 'vitest';
import { readTurnsFile, scoreReviewers, setNameFor } from '../admin';
import type { HandcheckAnswerRow, HandcheckTurnRow } from '../../cloud';

const file = (turns: unknown[], logs: Record<string, string> = { g1: 'Player drew a card.', g2: 'Opponent drew a card.' }) => JSON.stringify({ turns, logs });

describe('readTurnsFile', () => {
  it('reads the turns with their logs', () => {
    const r = readTurnsFile(file([{ n: 1, game: 'g1', seq: 4, kind: 'test', arch: 'Absol' }, { n: 2, game: 'g2', seq: 9, arch: 'Budew' }]));
    expect(r).toEqual({ set: '', rows: [
      { n: 1, game: 'g1', seq: 4, arch: 'Absol', log: 'Player drew a card.' },
      { n: 2, game: 'g2', seq: 9, arch: 'Budew', log: 'Opponent drew a card.' },
    ] });
  });
  it("makes the file's set name fit a link", () => {
    const named = (set: unknown) => readTurnsFile(JSON.stringify({ set, turns: [{ n: 1, game: 'g1', seq: 4 }], logs: { g1: 'x' } }));
    expect(named(' Mistakes, Dec 2026! ')).toMatchObject({ set: 'mistakes-dec-2026' });
    expect(named('x'.repeat(60))).toMatchObject({ set: 'x'.repeat(36) });
    expect(named(7)).toMatchObject({ set: '' });
  });
  it('says why a file is refused', () => {
    expect(readTurnsFile('not json')).toHaveProperty('error');
    expect(readTurnsFile(file([{ n: 1, game: 'g3', seq: 4 }]))).toEqual({ error: "Turn 1's game (g3) has no log in the file." });
    expect(readTurnsFile(file([{ n: 1, game: 'g1', seq: 4 }, { n: 1, game: 'g2', seq: 4 }]))).toEqual({ error: 'Two turns in the file have the same number.' });
    expect(readTurnsFile(file([{ n: 1, game: 'g1', seq: 4 }, { n: 2, game: 'g1', seq: 4 }]))).toEqual({ error: 'The file has the same turn twice.' });
  });
});

describe('setNameFor', () => {
  const row = (set_name: string, game: string): HandcheckTurnRow => ({ id: game, set_name, n: 1, game, seq: 1, arch: '', log: '', active: true });
  const f = (set: string, ...gs: string[]) => ({ set, rows: gs.map((game, i) => ({ n: i + 1, game, seq: 1, arch: '', log: '' })) });
  it("uses the file's name, or the day", () => {
    expect(setNameFor(f('mistakes', 'g1'), [], '2026-12-23')).toBe('mistakes');
    expect(setNameFor(f('', 'g1'), [], '2026-12-23')).toBe('turns-2026-12-23');
  });
  it('keeps a set that already holds these turns, whatever it is called', () => {
    expect(setNameFor(f('mistakes', 'g2', 'g1'), [row('old', 'g1'), row('old', 'g2')], '2026-12-23')).toBe('old');
  });
  it('never puts different turns in a set that exists', () => {
    expect(setNameFor(f('mistakes', 'g3'), [row('mistakes', 'g1'), row('mistakes-2', 'g2')], '2026-12-23')).toBe('mistakes-3');
  });
});

describe('scoreReviewers', () => {
  const turn = (id: string, active = true): HandcheckTurnRow => ({ id, set_name: 's', n: 1, game: 'g', seq: 1, arch: '', log: '', active });
  const ans = (user_id: string, turn_id: string, engine: string, agree: string | null): HandcheckAnswerRow =>
    ({ user_id, turn_id, blind: 'Good', agree, note: '', engine, engine_version: 36, ts: 1, updated_at: '' });
  it('counts rated turns, and agreement on the turns the engine called a Mistake', () => {
    const turns = [turn('t1'), turn('t2'), turn('t3'), turn('old', false)];
    const s = scoreReviewers(turns, [
      ans('a', 't1', 'Mistake', 'Agree'), ans('a', 't2', 'Mistake', 'Disagree'), ans('a', 't3', 'Best', 'Agree'), ans('a', 'old', 'Mistake', 'Agree'),
      ans('b', 't1', 'Mistake', null),
    ], [{ user_id: 'a', name: 'Ash', level: 'Casual' }]);
    expect(s).toEqual([
      { userId: 'a', name: 'Ash', level: 'Casual', rated: 3, mistakes: 2, agreed: 1 },
      { userId: 'b', name: '', level: '', rated: 1, mistakes: 0, agreed: 0 },
    ]);
  });
});
