import { expect, it } from 'vitest';
import { parseLog } from '../parser';
import { replay } from '../game';

// Phantom Dive puts its 6 counters on the opponent's Benched Pokémon. With a same-named copy Active, the reader put them
// on the Active one (the simulator rules check caught it, engine 23).
const log = `Setup
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
Opponent drew 7 cards for the opening hand.
Player played Dragapult ex to the Active Spot.
Player played Dragapult ex to the Bench.
Opponent played Dragapult ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent's Dragapult ex used Phantom Dive on Player's Dragapult ex for 200 damage.
- Opponent put 6 damage counters on Player's Dragapult ex.
Opponent ended their turn.
`;

it("puts Phantom Dive's counters on the Benched copy, not the Active one", () => {
  const snaps = replay(parseLog(log));
  const me = snaps[snaps.length - 1].sides.Player;
  expect(me.active?.damage).toBe(200);
  expect(me.bench.map(m => m.damage)).toEqual([60]);
});
