// Search Items that fill the Bench (Buddy-Buddy Poffin) may find another Basic than the user took, when that one can
// attack this turn. From Itchy's game (2026-12-26): on turn 1 going second, Poffin for Budew opened Itchy Pollen, and the
// engine only ever used the Froakie and N's Zorua the log showed.
import { it, expect, describe } from 'vitest';
import { activeItemLock, benchItem } from '../effects';
import { lineHand, orderLine, searchedFor } from '../drawOrder';
import { __test } from '../policy';
import { reviewOk } from './reviewed';

const LOG = `Setup
PlayerTwo won the coin toss.
PlayerTwo decided to go first.
PlayerOne drew 7 cards for the opening hand.
PlayerTwo drew 7 cards for the opening hand.
PlayerOne played Meowth ex to the Active Spot.
PlayerTwo played Dreepy to the Active Spot.
PlayerTwo played Dreepy to the Bench.

PlayerTwo's Turn
PlayerTwo drew a card.
PlayerTwo attached Basic Psychic Energy to Dreepy in the Active Spot.
PlayerTwo ended their turn.

PlayerOne's Turn
PlayerOne drew Buddy-Buddy Poffin.
PlayerOne played Buddy-Buddy Poffin.
- PlayerOne drew 2 cards and played them to the Bench.
   • Froakie, N's Zorua
- PlayerOne shuffled their deck.
PlayerOne attached Basic Water Energy to Froakie on the Bench.
PlayerOne ended their turn.

PlayerTwo's Turn
PlayerTwo drew a card.
PlayerTwo ended their turn.

PlayerOne's Turn
PlayerOne drew a card.
PlayerOne conceded. PlayerTwo wins.
`;
const deck = (budew: number) => `4 Froakie
3 Frogadier
3 Mega Greninja ex
4 N's Zorua
4 N's Zoroark ex
${budew ? `${budew} Budew\n` : ''}2 Meowth ex
4 Buddy-Buddy Poffin
4 Ultra Ball
4 Lillie's Determination
12 Basic Water Energy`;
const usesPoffin = (d: string) => reviewOk(LOG, d).reviews[0].alternatives.map(a => a.plan.map(s => s.text))
  .find(p => p.some(t => /^Buddy-Buddy Poffin: search your deck for /.test(t)));

it('reads the Items that put Basic Pokémon from the deck onto the Bench', () => {
  expect(benchItem('Buddy-Buddy Poffin')).toEqual({ count: 2, maxHp: 70 });
  expect(benchItem('Nest Ball')).toEqual({ count: 1 });
  expect(benchItem("Hop's Bag")).toEqual({ count: 2, named: "Hop's" });
  // Into the hand, not onto the Bench.
  expect(benchItem('Ultra Ball')).toBeNull();
  expect(benchItem("Lillie's Determination")).toBeNull();
});

describe('benchVariants', () => {
  const pool = { Budew: 1, Froakie: 2, Frogadier: 2, "N's Zorua": 2, 'Meowth ex': 1 };
  const quick = { Budew: 1, 'Fan Rotom': 1, 'Meowth ex': 1 };
  const targets = (res: string[], p: Record<string, number>, found = new Map<string, string[]>()) => __test.benchVariants(res, p, found).map(v => v.targets);

  it('swaps one of the two Pokémon the user found for one that can attack at once', () => {
    const found = new Map([['Buddy-Buddy Poffin', ['Froakie', "N's Zorua"]]]);
    const vs = __test.benchVariants(['Buddy-Buddy Poffin', 'Froakie', "N's Zorua", 'Poké Pad'], pool, found);
    expect(vs.map(v => v.targets)).toEqual([['Budew', "N's Zorua"], ['Budew', 'Froakie'], ['Budew']]); // (or just the one, leaving a spot open)
    expect(vs[0].res).toEqual(['Budew', "N's Zorua", 'Poké Pad']);
    expect(vs[0].step.text).toBe("Buddy-Buddy Poffin: search your deck for Budew, N's Zorua");
  });

  it('adds the attacker when the user found fewer than the Item allows', () => {
    expect(targets(['Buddy-Buddy Poffin', 'Froakie'], pool, new Map([['Buddy-Buddy Poffin', ['Froakie']]])).slice(0, 2)).toEqual([['Budew', 'Froakie'], ['Budew']]);
  });

  it('plays an Item the user kept, with the Basic most of the deck evolves from beside the attacker', () => {
    expect(targets(['Buddy-Buddy Poffin'], pool)[0]).toEqual(['Budew', 'Froakie']);
  });

  it('leaves room for a Bench with one free spot, and skips an attacker already in play', () => {
    expect(targets(['Buddy-Buddy Poffin'], pool)).toContainEqual(['Budew']);
    expect(__test.benchVariants(['Buddy-Buddy Poffin'], quick, new Map(), ['Budew']).map(v => v.attacker)).toEqual(['Fan Rotom']);
  });

  it('tries an Item lock first, then the most damage', () => {
    expect(targets(['Buddy-Buddy Poffin'], quick)).toEqual([['Budew'], ['Fan Rotom']]);
  });

  it('skips one already in hand, one no longer in the deck, and one over the HP limit', () => {
    expect(targets(['Buddy-Buddy Poffin', 'Budew'], quick)).toEqual([['Fan Rotom']]);
    expect(targets(['Buddy-Buddy Poffin'], { Budew: 0 })).toEqual([]);
    expect(targets(['Buddy-Buddy Poffin'], { 'Meowth ex': 1 })).toEqual([]);
  });
});

it('keeps the found Pokémon out of the hand, and puts back the ones the user took', () => {
  const plan = ["Buddy-Buddy Poffin: search your deck for Budew, N's Zorua", 'Bench Budew', "Bench N's Zorua"].map(text => ({ text }));
  const mine = [{ by: 'Buddy-Buddy Poffin', ability: false, gains: ['Froakie', "N's Zorua"], benched: ['Froakie', "N's Zorua"], lost: [] }];
  expect(searchedFor(plan)).toEqual(['Budew', "N's Zorua"]);
  expect(orderLine(plan, ['Buddy-Buddy Poffin'], ['Meowth ex'], mine, true)?.plan.map(s => s.text)).toEqual(plan.map(s => s.text));
  const h = lineHand(plan, ['Buddy-Buddy Poffin', 'Rare Candy'], ['Meowth ex'], mine, { supporter: true });
  expect(h.hand).toEqual(['Rare Candy']);
  expect(h.deckBack).toEqual(['Froakie']);
  expect(h.deckOut).toEqual(['Budew']);
  // A second copy in hand stays there: the line made its one search in place of the user's.
  expect(lineHand(plan, ['Buddy-Buddy Poffin', 'Buddy-Buddy Poffin'], ['Meowth ex'], mine, { supporter: true })).toMatchObject({ hand: ['Buddy-Buddy Poffin'], unshown: [] });
});

it('offers Poffin for Budew and Itchy Pollen when Budew is in the deck list', () => {
  const plan = usesPoffin(deck(1));
  expect(plan?.[0]).toMatch(/search your deck for Budew/);
  expect(plan).toContain('Retreat Meowth ex for Budew');
  expect(plan?.at(-1)).toMatch(/^Budew uses Itchy Pollen/);
});

it('offers no Pokémon the player could not know is in the deck', () => {
  expect(usesPoffin(deck(0))).toBeUndefined();
  expect(usesPoffin('')).toBeUndefined();
});

/** Turn 2 of the same game, with Poffin drawn and kept (or not), after `theirs` on the opponent's turn. */
const later = (theirs: string, mine = '') => LOG.replace(/PlayerOne drew Buddy-Buddy Poffin\.[\s\S]*?PlayerOne ended their turn\./, 'PlayerOne drew Buddy-Buddy Poffin.\nPlayerOne ended their turn.')
  .replace('PlayerTwo drew a card.\nPlayerTwo ended their turn.\n\nPlayerOne\'s Turn\nPlayerOne drew a card.\nPlayerOne conceded. PlayerTwo wins.', `PlayerTwo drew a card.
${theirs}

PlayerOne's Turn
PlayerOne drew Basic Water Energy.
${mine}PlayerOne attached Basic Water Energy to Meowth ex in the Active Spot.
PlayerOne ended their turn.

PlayerTwo's Turn
PlayerTwo drew a card.
PlayerTwo ended their turn.

PlayerOne's Turn
PlayerOne drew a card.
PlayerOne played Buddy-Buddy Poffin.
- PlayerOne drew Froakie and played it to the Bench.
- PlayerOne shuffled their deck.
PlayerOne conceded. PlayerTwo wins.`);
const poffinOn = (log: string, turn: number, d = deck(1)) => reviewOk(log, d).reviews.find(r => r.turn === turn)!.alternatives.map(a => a.plan.map(s => s.text))
  .filter(p => p.some(t => /^Buddy-Buddy Poffin: search your deck for /.test(t)));

it('plays no Item on a turn the opponent locked them', () => {
  const budew = `PlayerTwo played Budew to the Bench.
PlayerTwo retreated Dreepy to the Bench.
PlayerTwo's Budew is now in the Active Spot.
PlayerTwo's Budew used Itchy Pollen on PlayerOne's Meowth ex for 10 damage.`;
  // (The same turn with no lock does offer it, so the lock is what stops it.)
  expect(poffinOn(later('PlayerTwo ended their turn.'), 2).length).toBeGreaterThan(0);
  expect(poffinOn(later(budew), 2)).toEqual([]);
});

it('offers no Poffin while an Ability of their Active stops Items', () => {
  expect(['Jellicent ex', 'Tyranitar', 'Dreepy'].map(activeItemLock)).toEqual([true, true, false]);
  const facing = (name: string) => later('PlayerTwo ended their turn.').replaceAll('Dreepy', name);
  expect(poffinOn(facing('Snorlax'), 2).length).toBeGreaterThan(0);
  expect(poffinOn(facing('Jellicent ex'), 2)).toEqual([]);
  expect(poffinOn(facing('Tyranitar'), 2)).toEqual([]);
});

it('counts lines that differ only in what Poffin found beside the attacker as one', () => {
  expect(reviewOk(LOG, deck(1)).reviews[0].alternatives.filter(a => a.plan.some(s => /^Buddy-Buddy Poffin: /.test(s.text)) && a.plan.some(s => /Itchy Pollen/.test(s.text)) && a.plan.some(s => s.text === 'Attach Basic Water Energy to Meowth ex'))).toHaveLength(1);
});

/** The player plays Poffin (or keeps it) on turn 1, and takes a Prize card with a Knock Out on turn 2: Budew. */
const prizeLog = (poffin: string) => {
  const ko = `PlayerOne's Meowth ex used Tuck Tail on PlayerTwo's Dreepy for 70 damage.
PlayerTwo's Dreepy was Knocked Out!
PlayerOne took a Prize card.
Budew was added to PlayerOne's hand.
PlayerTwo's Dreepy is now in the Active Spot.`;
  return LOG.replace(/PlayerOne played Buddy-Buddy Poffin\.[\s\S]*?shuffled their deck\.\n/, poffin).replace('Froakie on the Bench', 'Meowth ex in the Active Spot')
    .replace('PlayerOne conceded. PlayerTwo wins.', `${ko}\nPlayerTwo conceded. PlayerOne wins.`);
};
const FAILED = 'PlayerOne played Buddy-Buddy Poffin.\n- PlayerOne shuffled their deck.\n';

it('does not send Poffin for a Pokémon the failed search showed was a Prize card', () => {
  expect(poffinOn(prizeLog(FAILED), 1).flat().join()).not.toContain('Budew');
  // Kept, it showed nothing: Budew could still be in the deck.
  expect(poffinOn(prizeLog(''), 1).flat().join()).toContain('Budew');
});

it("without a deck list, does not know a Pokémon first shown by this turn's attack", () => {
  const log = LOG.replace(/PlayerOne played Buddy-Buddy Poffin\.[\s\S]*?shuffled their deck\.\n/, '').replace('Froakie on the Bench', 'Meowth ex in the Active Spot')
    .replaceAll('Meowth ex', 'Ralts').replace('PlayerOne ended their turn.', "PlayerOne's Ralts used Collect.\n- PlayerOne drew Budew.");
  expect(poffinOn(log, 1, '').flat().join()).not.toContain('Budew');
  expect(poffinOn(log, 1).flat().join()).toContain('Budew');
});

it('names only the Pokémon the line benches, and leaves the other in the deck', () => {
  const two = [{ by: 'Buddy-Buddy Poffin', ability: false, gains: ["N's Zorua", "N's Zorua"], benched: ["N's Zorua", "N's Zorua"], lost: [] }];
  const ordered = orderLine([{ text: "Bench N's Zorua" }], ['Buddy-Buddy Poffin'], ['Froakie'], two, true)!.plan;
  expect(ordered.map(s => s.text)).toEqual(["Buddy-Buddy Poffin; you get N's Zorua", "Bench N's Zorua"]);
  const h = lineHand(ordered, ['Buddy-Buddy Poffin'], ['Froakie'], two, { supporter: true });
  expect([h.hand, h.deckBack, h.deckOut]).toEqual([[], ["N's Zorua"], []]);
});

/** A fullbench training game (WQW4CYMdAsE51GD-) up to the player's second turn: on their first, Buneary comes from Fan Call and from Poffin. */
const BOTH_WAYS = `Setup
Player chose tails for the opening coin flip.
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
Opponent drew 7 cards for the opening hand.
Opponent took a mulligan.
Player drew 1 more card because opponent took at least 1 mulligan.
- Player drew Wally's Compassion.
Player played Fan Rotom to the Active Spot.
Opponent played Dreepy to the Active Spot.
Opponent played Dreepy to the Bench.

Opponent's Turn
Opponent drew a card.
Opponent played Buddy-Buddy Poffin.
- Opponent drew 2 cards and played them to the Bench.
   • Dreepy, Dreepy
- Opponent shuffled their deck.
Opponent played Poké Pad.
- Opponent drew Duskull.
- Opponent shuffled their deck.
Opponent played Duskull to the Bench.
Opponent attached Basic Fire Energy to Dreepy on the Bench.
Opponent ended their turn.

Player's Turn
Player drew Buddy-Buddy Poffin.
Player's Fan Rotom used Fan Call.
- Player drew 3 cards.
   • Buneary, Dunsparce, Dunsparce
- Player shuffled their deck.
Player played Buneary to the Bench.
Player played Dunsparce to the Bench.
Player played Dunsparce to the Bench.
Player played Buddy-Buddy Poffin.
- Player drew 2 cards and played them to the Bench.
   • Buneary, Dunsparce
- Player shuffled their deck.
Player attached Mist Energy to Fan Rotom in the Active Spot.
Player played Battle Cage to the Stadium spot.
Player played Poké Pad.
- Player drew Dudunsparce.
- Player shuffled their deck.
Player's Fan Rotom used Assault Landing on Opponent's Dreepy for 70 damage.
Opponent's Dreepy was Knocked Out!
Player took a Prize card.
- Wally's Compassion was added to Player's hand.
Opponent's Dreepy is now in the Active Spot.

Opponent's Turn
Opponent drew a card.
Opponent attached Basic Psychic Energy to Dreepy in the Active Spot.
Opponent played Crushing Hammer.
- Opponent flipped a coin and it landed on tails.
Opponent played Lillie's Determination.
- Opponent shuffled a card into their deck.
- Opponent drew 8 cards.
Opponent evolved Duskull to Dusclops on the Bench.
Opponent evolved Dreepy to Drakloak in the Active Spot.
Opponent played Buddy-Buddy Poffin.
- Opponent drew 2 cards and played them to the Bench.
   • Duskull, Budew
- Opponent shuffled their deck.
Opponent's Drakloak used Recon Directive.
- Opponent drew a card.
Opponent retreated Drakloak to the Bench.
- Basic Fire Energy was discarded from Opponent's Drakloak.
- Opponent's Budew is now in the Active Spot.
Opponent's Budew used Itchy Pollen on Player's Fan Rotom for 10 damage.

Player's Turn
Player drew Lillie's Determination.
Player evolved Dunsparce to Dudunsparce on the Bench.
Player evolved Buneary to Mega Lopunny ex on the Bench.
Player played Lillie's Determination.
- Player shuffled 4 cards into their deck.
   • Snorunt, Mega Lopunny ex, Wally's Compassion, Wally's Compassion
- Player drew 6 cards.
   • Poké Pad, Fan Rotom, Mist Energy, Mega Froslass ex, Lillie's Determination, Dudunsparce ex
Player attached Mist Energy to Mega Lopunny ex on the Bench.
Player played Dudunsparce.
- Player drew 3 cards.
   • Lillie's Determination, Snorunt, Mega Lopunny ex
- Player shuffled 2 cards into their deck.
   • Dudunsparce, Dunsparce
Player played Snorunt to the Bench.
Player's Fan Rotom used Assault Landing on Opponent's Budew for 70 damage.
Opponent's Budew was Knocked Out!
Player took a Prize card.
- Battle Cage was added to Player's hand.
Opponent's Drakloak is now in the Active Spot.
`;
const BOTH_WAYS_DECK = `3 Dunsparce
3 Dudunsparce
1 Dudunsparce ex
2 Buneary
2 Mega Lopunny ex
2 Snorunt
2 Mega Froslass ex
2 Fan Rotom
1 Mew ex
1 Meowth ex
1 Abra
4 Lillie's Determination
3 Boss's Orders
3 Wally's Compassion
3 Hilda
1 Lucian
4 Buddy-Buddy Poffin
4 Poké Pad
3 Ultra Ball
2 Pokégear 3.0
2 Air Balloon
1 Hero's Cape
3 Battle Cage
4 Mist Energy
3 Bubbly Water Energy`;

it('may keep every copy of a Pokémon that Poffin also found off the Bench, and bench the rest', () => {
  const plan = reviewOk(BOTH_WAYS, BOTH_WAYS_DECK).reviews[0].plan.map(p => p.text);
  expect(plan).toContain('Buddy-Buddy Poffin; you get Dunsparce');
  expect(plan).not.toContain('Bench Buneary');
  expect(plan.filter(t => t === 'Bench Dunsparce')).toHaveLength(3);
});
