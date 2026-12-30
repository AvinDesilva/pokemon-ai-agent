import { it, expect } from 'vitest';
import { analyze } from '../analyze';
import { allMons } from '../game';

// Two Mega Greninja ex of different printings (me4_100, me4_22). Every line says which printing it means, so which copy
// is which is not a guess (ENGINE_NEXT:copy-by-printing).
const start = `
Setup
PlayerMe chose tails for the opening coin flip.
PlayerOpp won the coin toss.
PlayerOpp decided to go first.
PlayerMe drew 7 cards for the opening hand.
PlayerOpp drew 7 cards for the opening hand.
PlayerMe played (me4_20) Froakie to the Active Spot.
PlayerMe played (me4_20) Froakie to the Bench.
PlayerOpp played (sv8_57) Pikachu ex to the Active Spot.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp ended their turn.

PlayerMe's Turn
PlayerMe drew (mee_3) Basic Water Energy.
PlayerMe ended their turn.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp ended their turn.

PlayerMe's Turn
PlayerMe drew (mee_3) Basic Water Energy.
PlayerMe evolved (me4_20) Froakie to (me4_22) Mega Greninja ex in the Active Spot.
PlayerMe evolved (me4_20) Froakie to (me4_100) Mega Greninja ex on the Bench.
`;
const me = (tail: string) => {
  const a = analyze(`${start}${tail}`, 'PlayerMe');
  if ('error' in a) throw new Error(a.error);
  const last = a.snaps[a.snaps.length - 1];
  return { side: last.sides.PlayerMe, unsure: a.snaps.flatMap(s => s.unsure ?? []) };
};

it('puts an Energy on the printing the line names', () => {
  const { side, unsure } = me('PlayerMe attached (mee_3) Basic Water Energy to (me4_100) Mega Greninja ex on the Bench.\n');
  expect(allMons(side).map(m => [m.print, m.energy.length])).toEqual([['me4_22', 0], ['me4_100', 1]]);
  expect(unsure).toEqual([]);
});

it('switches two printings of one name', () => {
  const { side, unsure } = me(`PlayerMe attached (mee_3) Basic Water Energy to (me4_100) Mega Greninja ex on the Bench.
PlayerMe played Surfing Beach.
- PlayerMe's (me4_100) Mega Greninja ex was switched with PlayerMe's (me4_22) Mega Greninja ex to become the Active Pokémon.
PlayerMe's (me4_100) Mega Greninja ex is now in the Active Spot.
`);
  expect([side.active?.print, side.active?.energy.length]).toEqual(['me4_100', 1]);
  expect(unsure).toEqual([]);
});

// The Knock Out takes the printing it names, not the Active copy of the same name, with or without its list of cards.
const knockedOut = `PlayerMe attached (mee_3) Basic Water Energy to (me4_100) Mega Greninja ex on the Bench.
PlayerMe's (me4_100) Mega Greninja ex was Knocked Out!
`;
it.each([
  ['with', `- 2 cards were discarded from PlayerMe's (me4_100) Mega Greninja ex.
   • (me4_20) Froakie, (mee_3) Basic Water Energy
`],
  ['without', ''],
])('knocks out the Benched printing the line names, %s its list', (_, list) => {
  const { side, unsure } = me(knockedOut + list);
  expect(allMons(side).map(m => [m.print, side.active === m])).toEqual([['me4_22', true]]);
  expect(unsure).toEqual([]);
});
