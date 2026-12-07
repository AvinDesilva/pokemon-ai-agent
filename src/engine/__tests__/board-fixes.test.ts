// Board repairs (ENGINE_VERSION 9), from the AI reviews of two Mega Absol ex games. The log below is made up, but every
// line is in a format those games or realLog1-3 printed. It has the cases the reviews caught:
//  - Kaleidowaltz attaches to "Mega Absol ex on the Bench" with two benched copies; the cards discarded when one is
//    Knocked Out show which copy had them;
//  - a second Adrena-Brain the same turn, from the Munkidori an Energy from hand really went to;
//  - Risky Ruins naming the Stadium's owner as the owner of the Pokemon it damages;
//  - Special Red Card's "shuffled their hand" / "put N cards on the bottom of their deck";
//  - Great Haul Net shuffling cards in from the discard pile, not the hand.
import { it, expect } from 'vitest';
import { parseLog } from '../parser';
import { replay, type Mon, type Snapshot } from '../game';
import { analyze } from '../analyze';
import { exportForAi } from '../aiLabels';
import { withCardIds } from '../cards';

const LOG = `PlayerMe chose heads for the opening coin flip.
PlayerMe won the coin toss.
PlayerMe decided to go first.
PlayerMe drew 7 cards for the opening hand.
- 7 drawn cards.
   • Mega Audino ex, Mega Absol ex, Munkidori, Basic Darkness Energy, Basic Darkness Energy, Special Red Card, Boss's Orders
PlayerOpp drew 7 cards for the opening hand.
- 7 drawn cards.
PlayerMe played Mega Audino ex to the Active Spot.
PlayerMe played Mega Absol ex to the Bench.
PlayerMe played Munkidori to the Bench.
PlayerOpp played Mega Kangaskhan ex to the Active Spot.

PlayerMe's Turn
PlayerMe drew Mega Absol ex.
PlayerMe played Mega Absol ex to the Bench.
PlayerMe attached Basic Darkness Energy to Mega Audino ex in the Active Spot.
PlayerMe ended their turn.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp played Risky Ruins to the Stadium spot.
PlayerOpp ended their turn.

PlayerMe's Turn
PlayerMe drew Munkidori.
PlayerMe played Munkidori to the Bench.
Risky Ruins was activated.
PlayerMe put 2 damage counters on PlayerOpp's Munkidori.
PlayerMe's Mega Audino ex used Kaleidowaltz.
- PlayerMe flipped 3 coins, and 3 landed on heads.
- PlayerMe attached Basic Darkness Energy to Mega Absol ex on the Bench.
- PlayerMe attached Basic Darkness Energy to Mega Absol ex on the Bench.
- PlayerMe attached Basic Darkness Energy to Mega Absol ex on the Bench.
- PlayerMe attached Basic Darkness Energy to Munkidori on the Bench.
- PlayerMe attached Basic Darkness Energy to Mega Absol ex on the Bench.
- PlayerMe attached Basic Darkness Energy to Mega Absol ex on the Bench.
- PlayerMe shuffled their deck.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp played Great Haul Net.
- PlayerOpp shuffled 2 cards into their deck.
   • Basic Water Energy, Basic Water Energy
PlayerOpp's Mega Kangaskhan ex used Rapid-Fire Combo on PlayerMe's Mega Audino ex for 200 damage.

PlayerMe's Turn
PlayerMe drew Basic Darkness Energy.
PlayerMe retreated Mega Audino ex to the Bench.
PlayerMe's Mega Absol ex is now in the Active Spot.
PlayerMe's Munkidori used Adrena-Brain.
- PlayerMe moved 3 damage counters from PlayerMe's Mega Audino ex to PlayerMe's Mega Kangaskhan ex.
PlayerMe attached Basic Darkness Energy to Munkidori on the Bench.
PlayerMe's Munkidori used Adrena-Brain.
- PlayerMe moved 2 damage counters from PlayerMe's Munkidori to PlayerMe's Mega Kangaskhan ex.
PlayerMe's Mega Absol ex used Claw of Darkness on PlayerOpp's Mega Kangaskhan ex for 200 damage.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp's Mega Kangaskhan ex used Rapid-Fire Combo on PlayerMe's Mega Absol ex for 300 damage.
PlayerMe's Mega Absol ex was Knocked Out!
- 3 cards were discarded from PlayerMe's Mega Absol ex.
   • Basic Darkness Energy, Basic Darkness Energy, Basic Darkness Energy
PlayerOpp took 3 Prize cards.
A card was added to PlayerOpp's hand.
A card was added to PlayerOpp's hand.
A card was added to PlayerOpp's hand.
PlayerMe's Mega Absol ex is now in the Active Spot.

PlayerMe's Turn
PlayerMe drew Boss's Orders.
PlayerMe played Special Red Card.
- PlayerOpp shuffled their hand.
- PlayerOpp put 10 cards on the bottom of their deck.
- PlayerOpp drew 3 cards.
PlayerMe ended their turn.
`;

const p = parseLog(LOG);
const snaps = replay(p);
const ev = (re: RegExp, nth = 0) => p.events.filter(e => re.test(e.raw))[nth];
const after = (re: RegExp, nth = 0): Snapshot => snaps[ev(re, nth).idx + 1];
const all = (s: Snapshot, who: string) => [s.sides[who].active, ...s.sides[who].bench].filter((m): m is Mon => !!m);
const copies = (s: Snapshot, who: string, name: string) => all(s, who).filter(m => m.name === name);
const fixes = snaps.flatMap(s => s.fixes ?? []);

it('reads every line', () => {
  expect(p.events.filter(e => e.kind === 'unknown').map(e => e.raw)).toEqual([]);
});

it('splits Kaleidowaltz Energy between the two Mega Absol ex as the Knock Out later shows', () => {
  // Five Darkness went to "Mega Absol ex on the Bench"; the one Knocked Out had 3, so the other had 2 all along.
  const s = after(/shuffled their deck/, 0);
  expect(copies(s, 'PlayerMe', 'Mega Absol ex').map(m => m.energy.length).sort()).toEqual([2, 3]);
  const end = snaps[snaps.length - 1];
  expect(end.sides.PlayerMe.active).toMatchObject({ name: 'Mega Absol ex' });
  expect(end.sides.PlayerMe.active!.energy).toEqual(['Basic Darkness Energy', 'Basic Darkness Energy']);
  // Two by the Knock Out list; replaying each Bench pick on the other copy can move one more (the same split either way).
  expect(fixes.filter(f => f.kind === 'copy' && /Knocked Out show/.test(f.text)).length).toBeGreaterThanOrEqual(2);
});

it('gives the second Adrena-Brain of a turn to the Munkidori that has Darkness Energy and the Risky Ruins damage', () => {
  // Risky Ruins: the log says "PlayerOpp's Munkidori", but the Munkidori just benched is PlayerMe's.
  const rr = after(/put 2 damage counters/);
  expect(copies(rr, 'PlayerMe', 'Munkidori').map(m => m.damage)).toEqual([0, 20]);
  expect(fixes.some(f => f.kind === 'owner')).toBe(true);
  // The Darkness from hand went to "Munkidori on the Bench": the replay picks the older copy, but the second Adrena-Brain
  // (from the other copy, which needs Darkness on it) shows it went to the new one. Its 2 counters come off it.
  const s = after(/moved 2 damage counters/);
  const [old, fresh] = copies(s, 'PlayerMe', 'Munkidori').sort((a, b) => a.uid - b.uid);
  expect(old.energy).toEqual(['Basic Darkness Energy']);
  expect(fresh.energy).toEqual(['Basic Darkness Energy']);
  expect(fresh.damage).toBe(0);
  expect(s.sides.PlayerOpp.active).toMatchObject({ name: 'Mega Kangaskhan ex', damage: 50 });
});

it('counts the hand right through Special Red Card and Great Haul Net', () => {
  const ghn = after(/shuffled 2 cards into their deck/);
  const before = snaps[ev(/played Great Haul Net/).idx];
  const size = (s: Snapshot) => s.sides.PlayerOpp.handKnown.length + s.sides.PlayerOpp.handUnknown;
  expect(size(ghn)).toBe(size(before) - 1);
  const end = snaps[snaps.length - 1];
  expect(size(end)).toBe(3);
  expect(fixes.filter(f => f.kind === 'hand')).toEqual([]);
});

it('prints the repaired owners in the export for AI labeling', () => {
  const a = analyze(LOG, '');
  if ('error' in a) throw new Error(a.error);
  const text = exportForAi(a, 'test');
  expect(text).toContain("Me put 2 damage counters on Me's Munkidori.");
  expect(text).toContain("Me moved 3 damage counters from Me's Mega Audino ex to Opp's Mega Kangaskhan ex.");
});

it("remembers Chaos Crawler's protection, also when Mew ex uses it through Memory Helix", () => {
  // The 160 HP Mew ex (Memory Helix) is a 30th Celebration card: its log code isn't known, so it's found by card number.
  const log = `PlayerOpp decided to go first.
PlayerOpp drew 7 cards for the opening hand.
- 7 drawn cards.
PlayerMe drew 7 cards for the opening hand.
- 7 drawn cards.
PlayerOpp played (zz1_66) Mew ex to the Active Spot.
PlayerOpp played (me06_45) Giratina to the Bench.
PlayerMe played Mega Absol ex to the Active Spot.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp ended their turn.

PlayerMe's Turn
PlayerMe drew a card.
PlayerMe ended their turn.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp's (zz1_66) Mew ex used Chaos Crawler on PlayerMe's Mega Absol ex for 120 damage.

PlayerMe's Turn
PlayerMe drew a card.
PlayerMe ended their turn.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp ended their turn.
`;
  const q = parseLog(log);
  const ss = withCardIds(q.cardIds, () => replay(q));
  const at = (re: RegExp, nth = 0) => ss[q.events.filter(e => re.test(e.raw))[nth].idx + 1];
  const used = at(/used Chaos Crawler/);
  expect(used.sides.PlayerOpp.active?.shield).toEqual({ seq: used.seq, effects: false });
  // It holds on the user's next turn (seq + 1) and is gone once the opponent's following turn starts.
  expect(at(/PlayerMe's Turn/, 1).sides.PlayerOpp.active?.shield?.seq).toBe(used.seq);
  expect(at(/PlayerOpp's Turn/, 2).sides.PlayerOpp.active?.shield).toBeUndefined();
});

it("keeps Risky Ruins' fix to its own trigger line, bottom-of-deck lines to the hand, and copy swaps to a copy that just came up", () => {
  const log = `PlayerOpp decided to go first.
PlayerOpp drew 7 cards for the opening hand.
- 7 drawn cards.
PlayerMe drew 7 cards for the opening hand.
- 7 drawn cards.
   • Munkidori, Munkidori, Mega Absol ex, Mega Absol ex, Basic Darkness Energy, Basic Darkness Energy, Boss's Orders
PlayerOpp played Mega Kangaskhan ex to the Active Spot.
PlayerMe played Mega Absol ex to the Active Spot.
PlayerMe played Munkidori to the Bench.
PlayerMe played Mega Absol ex to the Bench.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp played Risky Ruins to the Stadium spot.
PlayerOpp ended their turn.

PlayerMe's Turn
PlayerMe drew a card.
PlayerMe attached Basic Darkness Energy to Mega Absol ex on the Bench.
PlayerMe played Munkidori to the Bench.
Risky Ruins was activated.
PlayerMe put 2 damage counters on PlayerOpp's Munkidori.
PlayerMe's Drakloak used Recon Directive.
- PlayerMe put a card on the bottom of their deck.
PlayerMe's Mega Absol ex used Terminal Period.
PlayerMe ended their turn.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp's Mega Kangaskhan ex used Rapid-Fire Combo on PlayerMe's Mega Absol ex for 20 damage.
- PlayerMe's Mega Absol ex is now Poisoned.
Pokémon Checkup
1 damage counter was placed on PlayerMe's Mega Absol ex for the Special Condition Poisoned.
`;
  const q = parseLog(log);
  const ss = replay(q);
  const at = (re: RegExp) => ss[q.events.filter(e => re.test(e.raw))[0].idx + 1];
  const hand = (s: Snapshot) => s.sides.PlayerMe.handKnown.length + s.sides.PlayerMe.handUnknown;
  // Drakloak's card goes from the top of the deck to the bottom: the hand doesn't change.
  expect(hand(at(/put a card on the bottom/))).toBe(hand(at(/used Recon Directive/)));
  // The Active Mega Absol ex didn't just come up, so attacking without Energy doesn't swap it for the Benched copy.
  const tp = at(/used Terminal Period/);
  expect(tp.sides.PlayerMe.active?.energy).toEqual([]);
  expect(tp.sides.PlayerMe.bench.find(m => m.name === 'Mega Absol ex')?.energy).toEqual(['Basic Darkness Energy']);
  // Poison at Checkup lands on the poisoned Active, not on a Pokemon benched under Risky Ruins.
  const end = ss[ss.length - 1];
  expect(end.sides.PlayerMe.active).toMatchObject({ name: 'Mega Absol ex', damage: 30 });
  expect(copies(end, 'PlayerMe', 'Munkidori').map(m => m.damage)).toEqual([0, 20]);
  expect(ss.flatMap(s => s.fixes ?? []).filter(f => f.kind !== 'owner')).toEqual([]);
});

it('puts Poison on the poisoned Munkidori, not on a Munkidori benched under Risky Ruins that turn', () => {
  const log = `PlayerOpp decided to go first.
PlayerOpp drew 7 cards for the opening hand.
- 7 drawn cards.
PlayerMe drew 7 cards for the opening hand.
- 7 drawn cards.
   • Munkidori, Munkidori, Basic Darkness Energy, Basic Darkness Energy, Boss's Orders, Mega Absol ex, Mega Absol ex
PlayerOpp played Mega Kangaskhan ex to the Active Spot.
PlayerMe played Munkidori to the Active Spot.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp played Risky Ruins to the Stadium spot.
PlayerOpp's Mega Kangaskhan ex used Rapid-Fire Combo on PlayerMe's Munkidori for 20 damage.
- PlayerMe's Munkidori is now Poisoned.
Pokémon Checkup
1 damage counter was placed on PlayerMe's Munkidori for the Special Condition Poisoned.

PlayerMe's Turn
PlayerMe drew a card.
PlayerMe played Munkidori to the Bench.
Risky Ruins was activated.
PlayerMe put 2 damage counters on PlayerOpp's Munkidori.
PlayerMe ended their turn.
Pokémon Checkup
1 damage counter was placed on PlayerMe's Munkidori for the Special Condition Poisoned.
`;
  const q = parseLog(log);
  const ss = replay(q);
  const end = ss[ss.length - 1];
  expect(end.sides.PlayerMe.active).toMatchObject({ name: 'Munkidori', damage: 40 });
  expect(end.sides.PlayerMe.bench[0]).toMatchObject({ name: 'Munkidori', damage: 20 });
});
