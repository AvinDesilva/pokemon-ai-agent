import { it, expect } from 'vitest';
import { analyze } from '../analyze';
import { allMons } from '../game';

// Which of two Pikachu ex a Knock Out took, and which one the Energy was on (Avin's game of 2026-12-27, turn 4, cut down to
// the lines that matter). TCG Live writes a Knock Out's list without the "- " when it is one card; read as a line of its
// own, it took Powerglass off the Pikachu ex still in play, and the replay moved the Energy to make sense of that.
const LOG = `
Setup
PlayerMe chose tails for the opening coin flip.
PlayerOpp won the coin toss.
PlayerOpp decided to go first.
PlayerMe drew 7 cards for the opening hand.
PlayerOpp drew 7 cards for the opening hand.
PlayerMe played (me4_1) Mega Greninja ex to the Active Spot.
PlayerOpp played (me2-5_172) Mega Audino ex to the Active Spot.
PlayerOpp played (sv8_57) Pikachu ex to the Bench.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp attached (sv7_142) Sparkling Crystal to (sv8_57) Pikachu ex on the Bench.
PlayerOpp ended their turn.

PlayerMe's Turn
PlayerMe drew (mee_3) Basic Water Energy.
PlayerMe attached (mee_3) Basic Water Energy to (me4_1) Mega Greninja ex in the Active Spot.
PlayerMe ended their turn.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp played (sv8_57) Pikachu ex to the Bench.
PlayerOpp attached (sv6-5_63) Powerglass to (sv8_57) Pikachu ex on the Bench.
PlayerOpp attached (mee_4) Basic Lightning Energy to (me2-5_172) Mega Audino ex in the Active Spot.
PlayerOpp's (me2-5_172) Mega Audino ex used Kaleidowaltz.
- PlayerOpp flipped 3 coins, and 1 landed on heads.
- PlayerOpp attached (mee_4) Basic Lightning Energy to (sv8_57) Pikachu ex on the Bench.
- PlayerOpp attached (mee_8) Basic Metal Energy to (sv8_57) Pikachu ex on the Bench.
- PlayerOpp shuffled their deck.

PlayerMe's Turn
PlayerMe drew (mee_3) Basic Water Energy.
PlayerMe attached (mee_3) Basic Water Energy to (me4_1) Mega Greninja ex in the Active Spot.
PlayerMe played (me1_114) Boss's Orders.
- PlayerOpp's (sv8_57) Pikachu ex was switched with PlayerOpp's (me2-5_172) Mega Audino ex to become the Active Pokémon.
PlayerMe's (me4_1) Mega Greninja ex used Ninja Spinner on PlayerOpp's (sv8_57) Pikachu ex for 200 damage.
- PlayerMe moved PlayerMe's (mee_3) Basic Water Energy to their hand.

PlayerOpp's (sv8_57) Pikachu ex was Knocked Out!
(sv6-5_63) Powerglass was discarded from PlayerOpp's (sv8_57) Pikachu ex.
PlayerMe took 2 Prize cards.
(mee_3) Basic Water Energy was added to PlayerMe's hand.
(mee_3) Basic Water Energy was added to PlayerMe's hand.
PlayerOpp's (sv8_57) Pikachu ex is now in the Active Spot.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp's (sv8_57) Pikachu ex used Topaz Bolt on PlayerMe's (me4_1) Mega Greninja ex for 300 damage.
- 2 cards were discarded from PlayerOpp's (sv8_57) Pikachu ex.
   • (mee_4) Basic Lightning Energy, (mee_8) Basic Metal Energy
PlayerOpp ended their turn.
`;
const review = (log: string) => {
  const a = analyze(log, '');
  if ('error' in a) throw new Error(a.error);
  return a;
};
type Review = ReturnType<typeof review>;
const pikachu = (a: Review, line: RegExp) => {
  const i = a.parsed.events.findIndex(e => line.test(e.raw));
  const sd = a.snaps[i + 1].sides.PlayerOpp;
  return allMons(sd).filter(m => m.name === 'Pikachu ex')
    .map(m => `${m === sd.active ? 'Active' : 'Bench'}: ${[...m.tools, ...m.energy].join(', ')}`);
};

it('brings up and Knocks Out the copy whose one card the Knock Out names', () => {
  const a = review(LOG);
  const charged = 'Sparkling Crystal, Basic Lightning Energy, Basic Metal Energy';
  expect(pikachu(a, /was switched with/)).toEqual(['Active: Powerglass', `Bench: ${charged}`]);
  expect(pikachu(a, /^Powerglass was discarded/)).toEqual([`Bench: ${charged}`]);
  expect(a.snaps.flatMap(s => s.unsure ?? [])).toEqual([]);
});

it('puts a lone Knock Out card in the discard pile once', () => {
  const a = review(`Setup
PlayerMe won the coin toss.
PlayerMe decided to go second.
PlayerMe drew 7 cards for the opening hand.
PlayerOpp drew 7 cards for the opening hand.
PlayerMe played (me4_1) Mega Greninja ex to the Active Spot.
PlayerOpp played (sv8_57) Pikachu ex to the Active Spot.
PlayerOpp played (me2-5_172) Mega Audino ex to the Bench.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp attached (sv6-5_63) Powerglass to (sv8_57) Pikachu ex in the Active Spot.
PlayerOpp ended their turn.

PlayerMe's Turn
PlayerMe drew (mee_3) Basic Water Energy.
PlayerMe's (me4_1) Mega Greninja ex used Ninja Spinner on PlayerOpp's (sv8_57) Pikachu ex for 200 damage.
PlayerOpp's (sv8_57) Pikachu ex was Knocked Out!
(sv6-5_63) Powerglass was discarded from PlayerOpp's (sv8_57) Pikachu ex.
PlayerMe took 2 Prize cards.
PlayerOpp's (me2-5_172) Mega Audino ex is now in the Active Spot.
`);
  expect(a.snaps[a.snaps.length - 1].sides.PlayerOpp.discard.filter(c => c === 'Powerglass')).toHaveLength(1);
});

it('gives a second Tool to the copy without one', () => {
  // Cut before the Knock Out, which would settle it anyway.
  expect(pikachu(review(LOG.slice(0, LOG.indexOf('PlayerMe played (me1_114)'))), /attached Powerglass/)).toEqual(['Bench: Sparkling Crystal', 'Bench: Powerglass']);
});

it('keeps a doubt between two Basics when an Evolution of another copy is Knocked Out', () => {
  const a = review(`Setup
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
Opponent drew 7 cards for the opening hand.
Player played Slowpoke to the Active Spot.
Opponent played Mega Greninja ex to the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Basic Psychic Energy to Slowpoke in the Active Spot.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player evolved Slowpoke to Slowking in the Active Spot.
Player played Slowpoke to the Bench.
Player played Slowpoke to the Bench.
Player attached Basic Psychic Energy to Slowpoke on the Bench.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew a card.
Player attached Basic Psychic Energy to Slowpoke on the Bench.
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent's Mega Greninja ex used Ninja Spinner on Player's Slowking for 200 damage.
Player's Slowking was Knocked Out!
- 2 cards were discarded from Player's Slowking.
   • Basic Psychic Energy, Slowpoke
Opponent took a Prize card.
Player's Slowpoke is now in the Active Spot.
`);
  const i = a.parsed.events.findIndex(e => /used Ninja Spinner/.test(e.raw));
  expect(a.snaps[i].unsure).toEqual(['Player: Slowpoke']);
});

it("reads the Bench cut after Area Zero Underdepths as a discard, not a card named “a card”", () => {
  // Both players' Benches go back to 5: here two alike Pokémon leave, one after the other.
  const bench = ['Fan Rotom', 'Deino', 'Noctowl', 'Fezandipiti ex', 'Teal Mask Ogerpon ex', 'Budew', 'Budew'];
  const a = review(`Setup
PlayerOpp won the coin toss.
PlayerOpp decided to go first.
PlayerMe drew 7 cards for the opening hand.
PlayerOpp drew 7 cards for the opening hand.
PlayerMe played (sv6_25) Teal Mask Ogerpon ex to the Active Spot.
PlayerOpp played (sv8_57) Pikachu ex to the Active Spot.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp played (sv7_131) Area Zero Underdepths to the Stadium spot.
PlayerOpp ended their turn.

PlayerMe's Turn
PlayerMe drew (sv6-5_54) Academy at Night.
${bench.map(c => `PlayerMe drew ${c}.\nPlayerMe played ${c} to the Bench.`).join('\n')}
PlayerMe played (sv6-5_54) Academy at Night to the Stadium spot.
- PlayerOpp discarded (sv7_131) Area Zero Underdepths.
PlayerMe played a card.
- PlayerMe discarded (sv8-5_4) Budew.
- PlayerMe discarded (sv8-5_4) Budew.
PlayerMe ended their turn.

PlayerOpp's Turn
PlayerOpp drew a card.
PlayerOpp ended their turn.
`);
  const end = a.snaps[a.snaps.length - 1].sides.PlayerMe;
  expect(end.bench.map(m => m.name)).toEqual(bench.slice(0, 5));
  expect(end.discard).toEqual(['Budew', 'Budew']);
  const i = a.parsed.events.findIndex(e => /played a card/.test(e.raw));
  expect(a.snaps[i + 1].fixes ?? []).toEqual([]);
  expect(a.reviews.flatMap(r => r.notes ?? []).filter(n => /\ba card isn't in/.test(n))).toEqual([]);
});
