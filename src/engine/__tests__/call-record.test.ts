import { it, expect } from 'vitest';
import { callRecord, callXp, expLevel, gameCallXp, instinctGrade, instinctScore, levelXp, trainerClass, TRAINER_CLASSES } from '../agreement';
import type { LabelRecord, HumanLabel } from '../../library';
import type { Label } from '../policy';

const rec = (i: number, label: HumanLabel, engine: Label): LabelRecord => ({
  gameId: 'g', seq: i, turn: i, labeler: 'me', label, confidence: 2, at: `2026-12-${String(10 + i).padStart(2, '0')}T12:00:00Z`,
  engine: { label: engine, gap: 0, version: 34 },
});

it('keeps a labeler\'s track record against the engine, with runs of agreement', () => {
  const ls = [
    rec(1, 'Best', 'Best'), rec(2, 'Good', 'Good'), rec(3, 'Mistake', 'Good'),
    rec(4, 'Good', 'Good'), rec(5, 'Unsure', 'Best'), rec(6, 'Best', 'Unrated'), rec(7, 'Inaccuracy', 'Inaccuracy'),
  ];
  // Shuffled: calls are taken in the order they were made.
  const r = callRecord([...ls].reverse());
  expect(r.calls).toBe(5);
  expect(r.agreed).toBe(4);
  expect(r.close).toBe(4);
  // Unsure and unrated turns aren't calls, so they don't break the run that ends with the latest call.
  expect(r.streak).toBe(2);
  expect(r.best).toBe(2);
  expect(r.lastAt).toBe(ls[6].at);
  expect(callRecord(ls, 2).recent).toEqual({ calls: 2, agreed: 2 });
  expect(callRecord([]).streak).toBe(0);
});

it('follows the track record over time: a point per run of ten calls, and how it moved since ten calls ago', () => {
  // Twenty calls: the first ten miss every other time, the last ten all match.
  const ls = Array.from({ length: 20 }, (_, i) => rec(i, i < 10 && i % 2 ? 'Mistake' : 'Best', 'Best'))
    .map((l, i) => ({ ...l, at: new Date(Date.UTC(2026, 11, 1, i)).toISOString() }));
  const r = callRecord(ls);
  expect(r.rolling).toHaveLength(11);
  expect(r.rolling[0]).toBe(0.5);
  expect(r.rolling.at(-1)).toBe(1);
  expect(r.trend).toBeCloseTo(0.5);
  // Too few calls for a trend: none yet.
  expect(callRecord(ls.slice(0, 15)).trend).toBeNull();
  expect(callRecord(ls.slice(0, 9)).rolling).toEqual([]);
});

it('turns calls into experience and levels, like a Pokémon after a battle', () => {
  // A call earns the points it beats the earlier calls' average by (a match 100, one off 50, further 0; 50 before any).
  const r = callRecord([rec(1, 'Best', 'Best'), rec(2, 'Good', 'Best'), rec(3, 'Mistake', 'Best'), rec(4, 'Unsure', 'Best'), rec(5, 'Best', 'Best')]);
  // 100 over 50, then 50 and 0 under the average (nothing earned, nothing lost), Unsure isn't a call, then 100 over 50.
  expect(r.xp).toBe(100);
  expect(r.gain).toBe(50);
  expect(callRecord([rec(1, 'Good', 'Best')]).xp).toBe(0);
  expect([callXp(0, 80), callXp(1, 40), callXp(2, 0)]).toEqual([20, 10, 0]);
  expect([1, 2, 3, 4, 5].map(levelXp)).toEqual([0, 50, 150, 300, 500]);
  expect(expLevel(0)).toEqual({ level: 1, into: 0, span: 50 });
  expect(expLevel(50)).toEqual({ level: 2, into: 0, span: 100 });
  expect(expLevel(220)).toEqual({ level: 3, into: 70, span: 150 });
});

it('keeps the call first made when a label is changed after the engine\'s view: no new credit, none lost', () => {
  const first = rec(1, 'Mistake', 'Good');
  // Changed to Good after Rotom said Good: still the call that missed.
  const changed = { ...first, label: 'Good' as const, engine: { ...first.engine, call: 'Mistake' as const } };
  const r = callRecord([changed, rec(2, 'Best', 'Best')]);
  expect(r.calls).toBe(2);
  expect(r.agreed).toBe(1);
  expect(r.xp).toBe(callXp(2) + callXp(0, 0));
  // Without the kept call, the change would score as a match.
  expect(callRecord([{ ...changed, engine: first.engine }]).agreed).toBe(1);
  expect(callRecord([changed]).agreed).toBe(0);
});

it('leaves a turn first rated after the engine\'s view out of the calls, whatever it says', () => {
  const late = { ...rec(2, 'Best', 'Best'), engine: { ...rec(2, 'Best', 'Best').engine, shown: true as const } };
  const r = callRecord([rec(1, 'Best', 'Best'), late]);
  expect(r).toEqual(callRecord([rec(1, 'Best', 'Best')]));
});

it('scores Instinct from calls: the average of exact and within-one matches, once there are ten', () => {
  const ls = Array.from({ length: 10 }, (_, i) => rec(i, i < 5 ? 'Best' : i < 8 ? 'Good' : 'Mistake', 'Best'));
  // 5 exact, 3 one step off, 2 further: (5 + 8) / 20.
  expect(instinctScore(callRecord(ls))).toBe(65);
  expect(instinctScore(callRecord(ls.slice(0, 9)))).toBeNull();
  expect([95, 85, 75, 65, 40, null].map(instinctGrade)).toEqual(['S', 'A', 'B', 'C', 'D', '–']);
});

it('gives each level a trainer class, from Youngster up', () => {
  expect([1, 3, 4, 6, 7, 30, 31, 44, 45, 120].map(trainerClass)).toEqual(['Youngster', 'Youngster', 'Bug Catcher', 'Bug Catcher', 'Camper', 'Expert', 'Veteran', 'Sage', 'Master Class', 'Master Class']);
  // Starts at level 1, climbs, and never names a place or the games (Bulbapedia's list has such classes; these are left out).
  expect(TRAINER_CLASSES[0][0]).toBe(1);
  expect(TRAINER_CLASSES.every(([from], i) => i === 0 || from > TRAINER_CLASSES[i - 1][0])).toBe(true);
  expect(TRAINER_CLASSES.map(c => c[1]).join(' ')).not.toMatch(/Pok[eé]|Gym|Kanto|Johto|Hoenn|Sinnoh|Unova|Kalos|Alola|Galar|Paldea|Team|Rocket|Lumiose/);
});

it('splits the experience by game, each call judged against all the calls before it', () => {
  const inGame = (gameId: string, l: LabelRecord) => ({ ...l, gameId });
  const ls = [
    inGame('a', rec(1, 'Best', 'Best')), inGame('a', rec(2, 'Mistake', 'Best')),
    // The average is 50 here, from game a's calls, so this match earns 50.
    inGame('b', rec(3, 'Good', 'Good')), inGame('b', rec(4, 'Unsure', 'Best')),
  ];
  expect(gameCallXp(ls, 'a')).toBe(50);
  expect(gameCallXp(ls, 'b')).toBe(50);
  expect(gameCallXp(ls, 'a') + gameCallXp(ls, 'b')).toBe(callRecord(ls).xp);
  expect(gameCallXp(ls, 'c')).toBe(0);
});
