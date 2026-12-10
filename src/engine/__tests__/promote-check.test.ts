// The promote check: after the user's Active is Knocked Out on the opponent's turn, would another Benched Pokemon have
// given their next turn a better line? From a friend's report (2026-12-10): they promoted Team Rocket's Porygon instead of
// Team Rocket's Murkrow on the last turn, and the review said nothing.
import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze } from '../analyze';

const log = readFileSync(new URL('./fixtures/promote-murkrow.txt', import.meta.url), 'utf8');
const review = (text: string) => {
  const a = analyze(text, '');
  if ('error' in a) throw new Error(a.error);
  return a.reviews;
};

it('flags promoting Porygon when Murkrow could have Knocked Out their Active', () => {
  const t3 = review(log).find(r => r.turn === 3)!;
  expect(t3.promote).toMatchObject({ chosen: "Team Rocket's Porygon", better: "Team Rocket's Murkrow", label: 'Mistake' });
  expect(t3.promote!.plan.map(p => p.text).join(' > ')).toMatch(/Team Rocket's Murkrow uses Torment for 30 on Pidgey, Knocking it Out/);
  expect(t3.notes[0]).toMatch(/^Promote: Team Rocket's Murkrow instead of Team Rocket's Porygon .*Judged without this turn's draw\.$/);
  // Turns with no Knock Out before them get no check.
  expect(review(log).filter(r => r.promote).map(r => r.turn)).toEqual([3]);
});

it('says nothing when the user promoted the better Pokemon', () => {
  const good = log
    .replace("PlayerMe's (sv10_153) Team Rocket's Porygon is now in the Active Spot.", "PlayerMe's (sv10_127) Team Rocket's Murkrow is now in the Active Spot.")
    .replace("PlayerMe attached (sve_7) Basic Darkness Energy to (sv10_153) Team Rocket's Porygon in the Active Spot.", "PlayerMe attached (sve_7) Basic Darkness Energy to (sv10_127) Team Rocket's Murkrow in the Active Spot.");
  const t3 = review(good).find(r => r.turn === 3)!;
  expect(t3.promote).toBeUndefined();
  expect(t3.notes.some(n => /^Promote:/.test(n))).toBe(false);
});

it("doesn't let the other choice use the turn's draw", () => {
  // The only Darkness Energy left in hand is this turn's draw: without it, Murkrow can't pay for Torment either.
  const drawn = log
    .replace(/\(sve_7\) Basic Darkness Energy, \(sve_7\) Basic Darkness Energy, /, '(sve_7) Basic Darkness Energy, (sv3_162) Pidgey, ')
    .replace(/PlayerMe drew \(sv3_162\) Pidgey\.\nPlayerMe attached \(sve_7\) Basic Darkness Energy to \(sv10_153\)/, 'PlayerMe drew (sve_7) Basic Darkness Energy.\nPlayerMe attached (sve_7) Basic Darkness Energy to (sv10_153)');
  expect(drawn).not.toBe(log);
  const t3 = review(drawn).find(r => r.turn === 3)!;
  expect(t3.promote).toBeUndefined();
});
