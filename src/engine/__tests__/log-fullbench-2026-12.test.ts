import { it, expect } from 'vitest';
import { analyze } from '../analyze';
import { parseLog } from '../parser';

// Lines the 2026-12-19 fullbench crawl brought that the reader didn't know (docs/fullbench-dataset.md), as
// scripts/fullbench-prep.ts converts them. Shapes copied from the crawl.
const log = `Setup
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
- 7 cards were drawn.
Opponent drew 7 cards for the opening hand.
- 7 cards were drawn.
Player played Mega Kangaskhan ex to the Active Spot.
Player played Munkidori to the Bench.
Opponent played Dreepy to the Active Spot.
Opponent played Poltchageist to the Bench.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew Transformation Tome.
Player attached Basic Darkness Energy to Mega Kangaskhan ex in the Active Spot.
Player played Ultra Ball.
- Player discarded 2 cards.
   • N's Zorua, Basic Grass Energy
- Player drew Night Stretcher.
- Player shuffled their deck.
Player played Night Stretcher.
- Player moved Basic Grass Energy to their hand.
Player played Transformation Tome.
- Player moved Player's N's Zorua to the Active Spot.
- Player moved Player's Mega Kangaskhan ex to the discard pile.
Player's Munkidori used Adrena-Brain.
- Player's Munkidori was healed for 20 damage.
- Effects of Adrena-Brain did not affect Poltchageist.
Player revealed 2 cards.
   • Doublade, Aegislash
Player used Academy at Night.
Player's Teal Mask Ogerpon ex's Tera effect was used.
Opponent shuffled their Prize cards.
Telepathic Psychic Energy's effect was triggered.
Ignition Energy's effect was activated.
Player can no longer use VSTAR Powers.
Mega Venusaur ex was not healed.
Wailord ex cannot be affected by Special Conditions.
Player's N's Zorua has recovered from all Special Conditions.
Opponent placed 3 damage counters on Opponent's Dreepy.
Player ended their turn.
`;

it('reads every line the 2026-12-19 crawl left unread', () => {
  const p = parseLog(log);
  expect(p.reader).toBe('fullbench');
  expect(p.events.filter(e => e.kind === 'unknown').map(e => e.raw)).toEqual([]);
  expect(p.events.find(e => e.raw === 'Player moved Basic Grass Energy to their hand.')).toMatchObject({ kind: 'moveTo', owner: 'Player', card: 'Basic Grass Energy', target: 'their hand' });
  expect(p.events.find(e => e.raw === "Player's Munkidori was healed for 20 damage.")).toMatchObject({ kind: 'heal', owner: 'Player', card: 'Munkidori', damage: 20 });
  expect(p.events.find(e => e.raw.startsWith('Opponent placed'))).toMatchObject({ kind: 'damageCounters', count: 3, targetOwner: 'Opponent', target: 'Dreepy' });
  expect(p.events.find(e => e.raw === 'Telepathic Psychic Energy\'s effect was triggered.')).toMatchObject({ kind: 'activated', card: 'Telepathic Psychic Energy' });
  expect(p.events.find(e => e.raw === "Ignition Energy's effect was activated.")).toMatchObject({ kind: 'activated', card: 'Ignition Energy' });
  // A Stadium used is no card played from the hand.
  expect(p.events.find(e => e.raw === 'Player used Academy at Night.')).toMatchObject({ kind: 'info' });
});

it('puts the Pokémon Transformation Tome takes from the discard pile in the other one\'s place, with its cards', () => {
  const a = analyze(log, '');
  if ('error' in a) throw new Error(a.error);
  const me = a.snaps[a.snaps.length - 1].sides.Player;
  expect(me.active?.name).toBe("N's Zorua");
  expect(me.active?.line).toEqual(["N's Zorua"]);
  expect(me.active?.energy).toEqual(['Basic Darkness Energy']);   // the attached Energy stays
  expect(me.discard).toContain('Mega Kangaskhan ex');
  expect(me.discard).not.toContain("N's Zorua");
  expect(me.discard).not.toContain('Basic Grass Energy');          // back in the hand by Night Stretcher
  expect(me.handKnown).toContain('Basic Grass Energy');
  // Both Transformation Tome cards go to the discard pile.
  expect(me.discard.filter(c => c === 'Transformation Tome')).toHaveLength(2);
  expect(a.snaps[a.snaps.length - 1].sides.Opponent.active?.damage).toBe(30);
});

it('starts the board over with 1 Prize card each at Sudden Death', () => {
  const sudden = `${log}
Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Entering Sudden Death.

Setup
Player drew 7 cards for the opening hand.
Opponent drew 7 cards for the opening hand.
Player played Munkidori to the Active Spot.
Opponent played Dreepy to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.
`;
  const p = parseLog(sudden);
  expect(p.events.filter(e => e.kind === 'unknown').map(e => e.raw)).toEqual([]);
  const a = analyze(sudden, '');
  if ('error' in a) throw new Error(a.error);
  const last = a.snaps[a.snaps.length - 1].sides;
  expect(last.Player.active?.name).toBe('Munkidori');
  expect(last.Player.bench).toEqual([]);
  expect(last.Player.discard).toEqual([]);
  expect(last.Player.prizesLeft).toBe(1);
  expect(last.Opponent.prizesLeft).toBe(1);
  expect(last.Opponent.deck).toBe(60 - 1 - 7 - 1);   // 1 Prize card, the opening hand, the turn's draw
});
