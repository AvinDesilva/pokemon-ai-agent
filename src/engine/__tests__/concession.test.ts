// A turn the opponent's concession cut short isn't reviewed (engine 30, cutShortByConcession). From Avin's TCG Live game
// (src/sample/realLogJudgeDraws.txt, 2026-12-12: the opponent conceded after PlayerMe's evolve, before any attack) and
// fullbench game 75IVzACpFM5DIfIy (the opponent conceded after Player's first attach). Both were Mistakes at engine 29.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { parseLog } from '../parser';
import { cutShortByConcession } from '../policy';
import { reviewOk } from './reviewed';

// Whole games: seconds each on a busy CI runner, over the 5 s default (2026-12-30).
vi.setConfig({ testTimeout: 30_000 });

const fixture = (id: string) => readFileSync(join(__dirname, 'fixtures', 'fullbench', `${id}.txt`), 'utf8');
const judgeLog = readFileSync(new URL('../../sample/realLogJudgeDraws.txt', import.meta.url), 'utf8');

/** The user's turns, as their turn headers in the log. */
const userTurns = (log: string, user: string) => parseLog(log).events.filter(e => e.kind === 'turn' && e.player === user).length;

describe('a turn cut short by the opponent conceding', () => {
  it('is not reviewed (TCG Live log)', () => {
    const a = reviewOk(judgeLog);
    expect(a.user).toBe('PlayerMe');
    expect(a.winner).toBe('PlayerMe');
    expect(userTurns(judgeLog, 'PlayerMe')).toBe(5);
    expect(a.reviews.map(r => r.turn)).toEqual([1, 2, 3, 4]);
  });

  it('is not reviewed (fullbench log)', () => {
    const log = fixture('75IVzACpFM5DIfIy');
    const a = reviewOk(log);
    expect(a.winner).toBe('Player');
    expect(userTurns(log, 'Player')).toBe(4);
    expect(a.reviews.map(r => r.turn)).toEqual([1, 2, 3]);
  });

  it('still reviews a turn that attacked before the concession', () => {
    // Player's Full Moon Rondo Knocked Out Mega Lucario ex, then the opponent conceded.
    const log = fixture('6D83q0cm3M4WMFX4');
    const a = reviewOk(log);
    const n = userTurns(log, 'Player');
    expect(a.reviews.at(-1)?.turn).toBe(n);
  });

  it("still reviews a turn the user conceded themselves", () => {
    // Player conceded on their own turn after a Poké Pad.
    const log = fixture('iY0oxq4ngCFLNwvo');
    const a = reviewOk(log);
    expect(a.winner).toBe('Opponent');
    expect(a.reviews.at(-1)?.turn).toBe(userTurns(log, 'Player'));
  });

  it('reads who conceded from the winner, on either side of the log', () => {
    // "Opponent conceded. PlayerMe wins.": PlayerMe's turn was cut short; reviewed as PlayerOpp, it's the user who conceded.
    const evs = parseLog(judgeLog).events;
    const last = evs.filter(e => e.kind === 'turn').at(-1)!;
    expect(last.player).toBe('PlayerMe');
    expect(cutShortByConcession(evs, last.idx, evs.length, 'PlayerMe', 'PlayerOpp')).toBe(true);
    expect(cutShortByConcession(evs, last.idx, evs.length, 'PlayerOpp', 'PlayerMe')).toBe(false);
  });

  it('leaves a game without a concession alone', () => {
    const evs = parseLog(fixture('75IVzACpFM5DIfIy')).events;
    const turns = evs.filter(e => e.kind === 'turn');
    expect(cutShortByConcession(evs, turns[0].idx, turns[1].idx, turns[0].player!, turns[1].player!)).toBe(false);
  });
});
