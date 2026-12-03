import { it, expect } from 'vitest';
import { analyze, type Analysis } from '../analyze';
import { parseLog } from '../parser';
import { isFullbenchLog } from '../fullbenchReader';

// A fullbench.gg replay as scripts/fullbench-prep.ts converts it: players "Player" and "Opponent", no set ids, and the
// lines fullbench words its own way (docs/fullbench-dataset.md).
const fullbench = `Setup
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
Opponent drew 7 cards for the opening hand.
Player played Mew ex to the Active Spot.
Player played Dreepy to the Bench.
Opponent played Mew ex to the Active Spot.
Opponent played Munkidori to the Bench.

Opponent's Turn
Opponent drew a card.
Opponent attached Academy at Night to Academy at Night.
Opponent played Academy at Night to the Stadium spot.
Opponent played Academy at Night.
- Opponent put a card on top of their deck.
Opponent's Mew ex used Goliath's Punch on Player's Mew ex for 120 damage.
- Opponent's Mew ex took 30 damage.
- Player's Dreepy took 20 damage.
- Damage to Dreepy was prevented.
Opponent ended their turn.

Player's Turn
Player drew Kyurem.
Player played Academy at Night.
- Player put Kyurem on top of their deck.
Player chose Do the Wave
Player put a damage counter on Opponent's Munkidori.
Player didn't take an action in time.
`;

it('reads a converted fullbench replay with the fullbench reader, and every line of it', () => {
  expect(isFullbenchLog(fullbench)).toBe(true);
  const p = parseLog(fullbench);
  expect(p.reader).toBe('fullbench');
  expect(p.events.filter(e => e.kind === 'unknown').map(e => e.raw)).toEqual([]);
  expect(p.events.find(e => e.raw === "Player's Dreepy took 20 damage.")).toMatchObject({ kind: 'damageCounters', targetOwner: 'Player', target: 'Dreepy', count: 2 });
  expect(p.events.find(e => e.raw === 'Player put Kyurem on top of their deck.')).toMatchObject({ kind: 'shuffleN', count: 1, cards: ['Kyurem'], target: 'top' });
  expect(p.events.find(e => e.raw === 'Player chose Do the Wave')).toMatchObject({ kind: 'info' });
});

it('adds the extra damage to the board and takes the card put on top of the deck out of the hand', () => {
  const a = analyze(fullbench, '') as Analysis;
  if ('error' in a) throw new Error(a.error);
  const last = a.snaps[a.snaps.length - 1];
  expect(last.sides.Opponent.active?.damage).toBe(30);        // Goliath's Punch's damage to itself
  expect(last.sides.Player.active?.damage).toBe(120);         // the main hit, once
  expect(last.sides.Player.bench[0].damage).toBe(20);
  expect(last.sides.Opponent.bench[0].damage).toBe(10);       // one damage counter on Munkidori
  expect(last.sides.Player.handKnown).not.toContain('Kyurem');
  expect(last.stadium?.name).toBe('Academy at Night');
});

it('reads a TCG Live log with the TCG Live reader only', () => {
  const live = fullbench.replace('Player played Mew ex to the Active Spot.', 'Player played (sv3pt5_151) Mew ex to the Active Spot.');
  expect(isFullbenchLog(live)).toBe(false);
  const p = parseLog(live);
  expect(p.reader).toBe('tcgLive');
  // fullbench's own wording stays unread there...
  expect(p.events.filter(e => e.kind === 'unknown').map(e => e.raw)).toContain("Player's Dreepy took 20 damage.");
  // ...but a single damage counter is TCG Live wording too (Froslass's Freezing Shroud, Munkidori).
  expect(p.events.find(e => e.raw === "Player put a damage counter on Opponent's Munkidori.")).toMatchObject({ kind: 'damageCounters', count: 1, targetOwner: 'Opponent', target: 'Munkidori' });
});

// Replay rules the fullbench boards showed were missing (they apply to TCG Live logs too).
const board = `Setup
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
Opponent drew 7 cards for the opening hand.
Player played Dreepy to the Active Spot.
Player played Dunsparce to the Bench.
Player played Dreepy to the Bench.
Opponent played Dreepy to the Active Spot.
Opponent played Dreepy to the Bench.

Opponent's Turn
Opponent drew a card.
Opponent evolved Dreepy to Drakloak on the Bench.
Opponent evolved Dreepy to Drakloak in the Active Spot.

Player's Turn
Player drew a card.
Player evolved Dreepy to Drakloak on the Bench.
Player evolved Dunsparce to Dudunsparce on the Bench.
Player's Dudunsparce used Run Away Draw.
- Player drew 3 cards.
- Player shuffled 2 cards into their deck.
   • Dudunsparce, Dunsparce
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent evolved Drakloak to Dragapult ex in the Active Spot.
Opponent's Dragapult ex used Phantom Dive on Player's Dreepy for 200 damage.
- Opponent put 6 damage counters on Opponent's Drakloak.
`;

it("puts Phantom Dive's counters on the other player's Pokemon, and takes Dudunsparce off after Run Away Draw", () => {
  const a = analyze(board, '') as Analysis;
  if ('error' in a) throw new Error(a.error);
  const last = a.snaps[a.snaps.length - 1];
  // The line names the attacker's side, and both players have a Benched Drakloak, but Phantom Dive only hits the
  // opponent's Bench.
  expect(last.sides.Opponent.bench.find(m => m.name === 'Drakloak')?.damage).toBe(0);
  expect(last.sides.Player.bench.find(m => m.name === 'Drakloak')?.damage).toBe(60);
  // Run Away Draw's shuffle line lists Dudunsparce and the Dunsparce under it: it left the Bench.
  expect(last.sides.Player.bench.map(m => m.name)).toEqual(['Drakloak']);
});
