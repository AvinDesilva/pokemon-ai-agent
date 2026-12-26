import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { analyze, type Analysis } from '../analyze';
import { fitsBreakdowns } from '../worlds';

// Board rules the fullbench board check (scripts/fullbench-board.ts) showed were missing. They apply to TCG Live logs
// too; the logs here are in the converted fullbench form (players "Player" and "Opponent").
const head = `Setup
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
Opponent drew 7 cards for the opening hand.
`;
const run = (body: string) => {
  const a = analyze(head + body, '');
  if ('error' in a) throw new Error(a.error);
  return a;
};
const last = (a: Analysis) => a.snaps[a.snaps.length - 1];
const energyOf = (a: Analysis, who: string) => {
  const sd = last(a).sides[who];
  return [sd.active, ...sd.bench].filter(Boolean).map(m => `${m!.name}:${m!.energy.length}`);
};

it("discards from the hand or the deck when the card text says so, not from the Pokémon", () => {
  const a = run(`Player played Froakie to the Active Spot.
Opponent played Golett to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player evolved Froakie to Mega Greninja ex in the Active Spot.
Player attached Basic Water Energy to Mega Greninja ex in the Active Spot.
Player's Mega Greninja ex used Mortal Shuriken.
- Player discarded Basic Water Energy.
- Player put 6 damage counters on Opponent's Golett.
`);
  expect(energyOf(a, 'Player')).toEqual(['Mega Greninja ex:1']);
});

it("takes Energy back to the hand off the Pokémon (Ninja Spinner, Wally's Compassion) and shuffles attached Energy away", () => {
  const a = run(`Player played Mega Greninja ex to the Active Spot.
Opponent played Wellspring Mask Ogerpon ex to the Active Spot.
Opponent played Mega Zygarde ex to the Bench.

Opponent's Turn
Opponent drew a card.
Opponent attached Basic Water Energy to Wellspring Mask Ogerpon ex in the Active Spot.
Opponent attached Basic Metal Energy to Wellspring Mask Ogerpon ex in the Active Spot.
Opponent attached Basic Grass Energy to Wellspring Mask Ogerpon ex in the Active Spot.
Opponent attached Basic Fighting Energy to Mega Zygarde ex on the Bench.
Opponent attached Rocky Fighting Energy to Mega Zygarde ex on the Bench.
Opponent played Wally's Compassion.
- Opponent's Mega Zygarde ex healed 0 damage.
- Opponent moved Opponent's 2 cards to their hand.
   • Basic Fighting Energy, Rocky Fighting Energy
Opponent's Wellspring Mask Ogerpon ex used Torrential Pump on Player's Mega Greninja ex for 100 damage.
- Opponent shuffled 3 cards into their deck.
   • Basic Grass Energy, Basic Water Energy, Basic Metal Energy
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Basic Water Energy to Mega Greninja ex in the Active Spot.
Player attached Basic Water Energy to Mega Greninja ex in the Active Spot.
Player's Mega Greninja ex used Ninja Spinner on Opponent's Wellspring Mask Ogerpon ex for 200 damage.
- Player moved Player's Basic Water Energy to their hand.
`);
  expect(energyOf(a, 'Player')).toEqual(['Mega Greninja ex:1']);
  expect(energyOf(a, 'Opponent')).toEqual(['Wellspring Mask Ogerpon ex:0', 'Mega Zygarde ex:0']);
  expect(last(a).sides.Player.handKnown).toContain('Basic Water Energy');
});

it('takes a retreat cost off the copy that held it, and reads a Knock Out list for which copy it was', () => {
  const a = run(`Player played Metang to the Active Spot.
Player played Metang to the Bench.
Opponent played Munkidori to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Basic Metal Energy to Metang in the Active Spot.
Player retreated Metang to the Bench.
- Basic Metal Energy was discarded from Player's Metang.
- Player's Metang is now in the Active Spot.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent attached Air Balloon to Munkidori in the Active Spot.
Opponent ended their turn.
`);
  expect(energyOf(a, 'Player')).toEqual(['Metang:0', 'Metang:0']);
  expect(last(a).sides.Player.discard).toContain('Basic Metal Energy');
});

it("keeps the surviving copy's cards when the Knock Out list names the cards that went", () => {
  const a = run(`Player played Kakuna to the Active Spot.
Player played Kakuna to the Bench.
Opponent played Blaziken ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player evolved Kakuna to Beedrill ex in the Active Spot.
Player attached Basic Grass Energy to Beedrill ex in the Active Spot.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player evolved Kakuna to Beedrill ex on the Bench.
Player attached Basic Grass Energy to Beedrill ex on the Bench.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent's Blaziken ex used Smolder-sault on Player's Beedrill ex for 400 damage.
Player's Beedrill ex was Knocked Out!
- 2 cards were discarded from Player's Beedrill ex.
   • Basic Grass Energy, Kakuna
Player's Beedrill ex is now in the Active Spot.
`);
  expect(energyOf(a, 'Player')).toEqual(['Beedrill ex:1']);
});

it('marks the board uncertain while an Energy could be on either of two Benched copies, until a line settles it', () => {
  const log = `Player played Munkidori to the Active Spot.
Player played Teal Mask Ogerpon ex to the Bench.
Player played Teal Mask Ogerpon ex to the Bench.
Opponent played Blaziken ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Basic Grass Energy to Teal Mask Ogerpon ex on the Bench.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Basic Grass Energy to Teal Mask Ogerpon ex on the Bench.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
`;
  // The first Energy could go to either copy, but they were alike, so the board is the same either way. The second could
  // make 2 + 0 or 1 + 1: uncertain from there on.
  const a = run(log);
  const attaches = a.parsed.events.filter(e => e.kind === 'attach').map(e => e.idx);
  expect(a.snaps.find(s => s.eventIdx === attaches[0])?.unsure).toBeUndefined();
  expect(a.snaps.find(s => s.eventIdx === attaches[1])?.unsure).toEqual(['Player: Teal Mask Ogerpon ex']);
  expect(a.reviews.map(r => !!r.uncertain)).toEqual([false, false, true]);
  // A Knock Out list then shows which copy had what: the earlier boards are sure after all.
  const b = run(log + `Player retreated Munkidori to the Bench.
- Player's Teal Mask Ogerpon ex is now in the Active Spot.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent's Blaziken ex used Smolder-sault on Player's Teal Mask Ogerpon ex for 400 damage.
Player's Teal Mask Ogerpon ex was Knocked Out!
- 2 cards were discarded from Player's Teal Mask Ogerpon ex.
   • Basic Grass Energy, Basic Grass Energy
`);
  expect(b.snaps.some(s => s.unsure)).toBe(false);
  expect(b.reviews.some(r => r.uncertain)).toBe(false);
});

it('settles a Bench pick when only one copy could have paid a later retreat cost, and keeps the doubt through an Evolution', () => {
  const base = `Player played Munkidori to the Active Spot.
Player played Drakloak to the Bench.
Player played Drakloak to the Bench.
Opponent played Blaziken ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Basic Fire Energy to Drakloak on the Bench.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Basic Psychic Energy to Drakloak on the Bench.
`;
  // Fire + Psychic on one Drakloak, or one each: the log hasn't said.
  const open = run(base + `Player evolved Drakloak to Dragapult ex on the Bench.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
`);
  expect(last(open).unsure).toBeDefined();
  // Then a Drakloak moves up and pays a retreat cost of both: only the world with both on one copy explains it.
  const shut = run(base + `Player retreated Munkidori to the Bench.
- Player's Drakloak is now in the Active Spot.
Player retreated Drakloak to the Bench.
- 2 cards were discarded from Player's Drakloak.
   • Basic Fire Energy, Basic Psychic Energy
- Player's Munkidori is now in the Active Spot.
Player ended their turn.
`);
  const at = shut.parsed.events.filter(e => e.kind === 'attach')[1].idx;
  expect(shut.snaps.find(s => s.eventIdx === at)?.unsure).toBeUndefined();
});

it('puts the Energy from an Ability that attaches "to this Pokémon" on the copy that used it (Teal Dance)', () => {
  const a = run(`Player played Munkidori to the Active Spot.
Player played Teal Mask Ogerpon ex to the Bench.
Opponent played Blaziken ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player's Teal Mask Ogerpon ex used Teal Dance.
- Player attached Basic Grass Energy to Teal Mask Ogerpon ex on the Bench.
- Player drew a card.
Player played Teal Mask Ogerpon ex to the Bench.
Player's Teal Mask Ogerpon ex used Teal Dance.
- Player attached Basic Grass Energy to Teal Mask Ogerpon ex on the Bench.
- Player drew a card.
`);
  expect(energyOf(a, 'Player')).toEqual(['Munkidori:0', 'Teal Mask Ogerpon ex:1', 'Teal Mask Ogerpon ex:1']);
  expect(last(a).unsure).toBeUndefined();
});

it('evolves only a copy that was in play before the turn', () => {
  const a = run(`Player played Munkidori to the Active Spot.
Player played Abra to the Bench.
Opponent played Blaziken ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Telepathic Psychic Energy to Abra on the Bench.
Player played Abra to the Bench.
Player evolved Abra to Kadabra on the Bench.
`);
  // The Abra just played can't evolve: the one with the Energy did, and there was no choice to doubt.
  expect(energyOf(a, 'Player')).toEqual(['Munkidori:0', 'Kadabra:1', 'Abra:0']);
  expect(last(a).unsure).toBeUndefined();
});

it("reads Crashing Headbutt's discard from the opponent's deck, Scoop Up Cyclone and a retreat cost the discard pile already ends with", () => {
  const a = run(`Player played Hydreigon ex to the Active Spot.
Player played Solrock to the Bench.
Opponent played Lillie's Clefairy ex to the Active Spot.
Opponent played Genesect ex to the Bench.

Opponent's Turn
Opponent drew a card.
Opponent attached Basic Psychic Energy to Lillie's Clefairy ex in the Active Spot.
Opponent discarded Basic Metal Energy, Basic Metal Energy.
Opponent attached Basic Metal Energy to Genesect ex on the Bench.
Opponent attached Basic Metal Energy to Genesect ex on the Bench.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Basic Fighting Energy to Solrock on the Bench.
Player's Hydreigon ex used Crashing Headbutt on Opponent's Lillie's Clefairy ex for 200 damage.
- Opponent discarded 3 cards.
   • Latias ex, Zeraora, Basic Psychic Energy
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent retreated Lillie's Clefairy ex to the Bench.
- Opponent's Genesect ex is now in the Active Spot.
Opponent retreated Genesect ex to the Bench.
- 2 cards were discarded from Opponent's Genesect ex.
   • Basic Metal Energy, Basic Metal Energy
- Opponent's Lillie's Clefairy ex is now in the Active Spot.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player played Scoop Up Cyclone.
- Player moved Player's 2 cards to their hand.
   • Solrock, Basic Fighting Energy
`);
  expect(energyOf(a, 'Opponent')).toEqual(["Lillie's Clefairy ex:1", 'Genesect ex:0']);
  expect(energyOf(a, 'Player')).toEqual(['Hydreigon ex:0']);
});

it("gives Ruler's Roar's Energy to the copy just played", () => {
  const a = run(`Player played Toxel to the Active Spot.
Player played Mega Rayquaza ex to the Bench.
Player played Mega Sharpedo ex to the Bench.
Player played Mega Sharpedo ex to the Bench.
Opponent played Blaziken ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Basic Lightning Energy to Mega Rayquaza ex on the Bench.
Player played Mega Rayquaza ex to the Bench.
Player's Mega Rayquaza ex used Ruler's Roar.
- Player attached Basic Fire Energy to Mega Rayquaza ex on the Bench.
`);
  expect(energyOf(a, 'Player').filter(x => x.startsWith('Mega Rayquaza'))).toEqual(['Mega Rayquaza ex:1', 'Mega Rayquaza ex:1']);
});

it("puts Teal Dance's Energy on a copy in the spot the line names", () => {
  const a = run(`Player played Teal Mask Ogerpon ex to the Active Spot.
Player played Teal Mask Ogerpon ex to the Bench.
Opponent played Blaziken ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player's Teal Mask Ogerpon ex used Teal Dance.
- Player attached Basic Grass Energy to Teal Mask Ogerpon ex on the Bench.
- Player drew a card.
`);
  expect(energyOf(a, 'Player')).toEqual(['Teal Mask Ogerpon ex:0', 'Teal Mask Ogerpon ex:1']);
  expect(last(a).unsure).toBeUndefined();
});

it('pays a retreat cost from the copy that retreated', () => {
  const a = run(`Player played Teal Mask Ogerpon ex to the Active Spot.
Player played Teal Mask Ogerpon ex to the Bench.
Player played Munkidori to the Bench.
Opponent played Blaziken ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player's Teal Mask Ogerpon ex used Teal Dance.
- Player attached Basic Grass Energy to Teal Mask Ogerpon ex on the Bench.
- Player drew a card.
Player's Teal Mask Ogerpon ex used Teal Dance.
- Player attached Basic Grass Energy to Teal Mask Ogerpon ex in the Active Spot.
- Player drew a card.
Player attached Basic Grass Energy to Teal Mask Ogerpon ex in the Active Spot.
Player retreated Teal Mask Ogerpon ex to the Bench.
- Basic Grass Energy was discarded from Player's Teal Mask Ogerpon ex.
Player's Munkidori is now in the Active Spot.
`);
  // Each copy keeps one: the cost came off the copy that had two, not the one already on the Bench.
  expect(energyOf(a, 'Player')).toEqual(['Munkidori:0', 'Teal Mask Ogerpon ex:1', 'Teal Mask Ogerpon ex:1']);
});

it('scoops up the copy whose cards match the list, and the Active only when another moves up next', () => {
  const body = (up: string) => `Player played Teal Mask Ogerpon ex to the Active Spot.
Player played Teal Mask Ogerpon ex to the Bench.
Player played Munkidori to the Bench.
Opponent played Blaziken ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player's Teal Mask Ogerpon ex used Teal Dance.
- Player attached Basic Grass Energy to Teal Mask Ogerpon ex on the Bench.
- Player drew a card.
Player's Teal Mask Ogerpon ex used Teal Dance.
- Player attached Basic Grass Energy to Teal Mask Ogerpon ex in the Active Spot.
- Player drew a card.
Player played Scoop Up Cyclone.
- Player moved Player's 2 cards to their hand.
   • Teal Mask Ogerpon ex, Basic Grass Energy
${up}`;
  expect(energyOf(run(body('')), 'Player')).toEqual(['Teal Mask Ogerpon ex:1', 'Munkidori:0']);
  expect(energyOf(run(body("Player's Munkidori is now in the Active Spot.\n")), 'Player')).toEqual(['Munkidori:0', 'Teal Mask Ogerpon ex:1']);
});

// realLogOgerpon (2026-12-17, Avin's TCG Live game, names anonymised): up to five Teal Mask Ogerpon ex in play, Teal
// Dance on several copies a turn, Solar Transfer moving Energy off unnamed copies, and Scoop Up Cyclone. Only the damage
// breakdowns of Myriad Leaf Shower ("3 attached Energy", then "11 attached Energy" with 2 on Mega Manectric ex) show
// how much the Active copy held.
it('reads how much Energy the Active Ogerpon held from the damage breakdown of Myriad Leaf Shower', () => {
  const a = analyze(readFileSync(new URL('../../sample/realLogOgerpon.txt', import.meta.url), 'utf8'), '');
  if ('error' in a) throw new Error(a.error);
  const at = (raw: RegExp, from = 0) => a.snaps.find(s => s.eventIdx >= from && a.parsed.events[s.eventIdx]?.raw.match(raw))!;
  const active = (s: Analysis['snaps'][number]) => s.sides.PlayerMe.active;
  const first = at(/used Myriad Leaf Shower/);
  const second = at(/used Myriad Leaf Shower/, first.eventIdx + 1);
  expect(active(first)?.energy.length).toBe(3);
  expect(active(second)?.energy.length).toBe(9);
  // The Scoop Up Cyclone took a Benched copy: the Active one stayed, as no other Pokémon moved up.
  expect(active(second)?.uid).toBe(active(first)?.uid);
  // The turn the first one attacked starts on the board that breakdown gives: 2 Energy on the copy that moved up.
  expect(active(at(/PlayerMe's Teal Mask Ogerpon ex is now in the Active Spot/))?.energy.length).toBe(2);
  expect(a.reviews.find(r => r.seq === first.seq)?.uncertain).toBeUndefined();
}, 20_000); // a whole review: 3 to 6 seconds on GitHub's machines, over the default limit of 5

it('takes Energy off the Active when a damage breakdown counts fewer than the board, and leaves the turn uncertain', () => {
  const a = run(`Player played Teal Mask Ogerpon ex to the Active Spot.
Player played Teal Mask Ogerpon ex to the Bench.
Opponent played Blaziken ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Basic Grass Energy to Teal Mask Ogerpon ex in the Active Spot.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Basic Grass Energy to Teal Mask Ogerpon ex in the Active Spot.
Player's Teal Mask Ogerpon ex used Myriad Leaf Shower on Opponent's Blaziken ex for 60 damage.
- Damage breakdown:
   • Base damage: 30 damage
   • 1 attached Energy: 30 damage
   • Total damage: 60 damage
`);
  expect(energyOf(a, 'Player')).toEqual(['Teal Mask Ogerpon ex:1', 'Teal Mask Ogerpon ex:1']);
  const fixNote = a.snaps.flatMap(s => s.fixes ?? []).find(f => /was on the other one/.test(f.text));
  expect(fixNote).toBeDefined();
  expect(a.reviews.at(-1)?.uncertain).toEqual(['Player: Teal Mask Ogerpon ex']);
  // The replay's own board needed that fix, so the breakdown can't rule out the other boards (worlds.ts): the turn
  // isn't made sure by them.
  const r = a.reviews.at(-1)!;
  expect(fitsBreakdowns(a.parsed.events, a.snaps, r.startEvent, r.endEvent)).toBe(false);
  expect(r.sameEitherWay).toBeUndefined();
});
