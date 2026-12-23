import { describe, expect, it } from 'vitest';
import { readTurnsFile, scoreReviewers } from '../admin';
import type { HandcheckAnswerRow, HandcheckTurnRow } from '../../cloud';

const file = (turns: unknown[], logs: Record<string, string> = { g1: 'Player drew a card.', g2: 'Opponent drew a card.' }) => JSON.stringify({ turns, logs });

describe('readTurnsFile', () => {
  it('reads the turns with their logs', () => {
    const r = readTurnsFile(file([{ n: 1, game: 'g1', seq: 4, kind: 'test', arch: 'Absol' }, { n: 2, game: 'g2', seq: 9, arch: 'Budew' }]), 'mistake-2026-12');
    expect(r).toEqual({ rows: [
      { set_name: 'mistake-2026-12', n: 1, game: 'g1', seq: 4, arch: 'Absol', log: 'Player drew a card.' },
      { set_name: 'mistake-2026-12', n: 2, game: 'g2', seq: 9, arch: 'Budew', log: 'Opponent drew a card.' },
    ] });
  });
  it('says why a file or set name is refused', () => {
    expect(readTurnsFile('not json', 'a')).toHaveProperty('error');
    expect(readTurnsFile(file([{ n: 1, game: 'g1', seq: 4 }]), 'Bad Name')).toHaveProperty('error');
    expect(readTurnsFile(file([{ n: 1, game: 'g3', seq: 4 }]), 'a')).toEqual({ error: "Turn 1's game (g3) has no log in the file." });
    expect(readTurnsFile(file([{ n: 1, game: 'g1', seq: 4 }, { n: 1, game: 'g2', seq: 4 }]), 'a')).toEqual({ error: 'Two turns in the file have the same number.' });
    expect(readTurnsFile(file([{ n: 1, game: 'g1', seq: 4 }, { n: 2, game: 'g1', seq: 4 }]), 'a')).toEqual({ error: 'The file has the same turn twice.' });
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
