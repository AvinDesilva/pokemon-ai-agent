// Abilities that search the deck when their Pokémon is benched from the hand (engine 31). From Avin's report
// (2026-12-15, a Dragapult ex game): on their 4th turn the best line benched Meowth ex and never used Last-Ditch Catch,
// as if Meowth ex were a plain 170-HP Basic. A line that benches it now searches with it: for a Supporter the line plays
// this turn (a search variant), or else for the Supporter worth most next turn, which it keeps in hand.
import { it, expect, describe } from 'vitest';
import { benchTutor } from '../effects';
import { lineHand, orderLine, type Find } from '../drawOrder';
import { __test } from '../policy';
import { realLog, reviewOk } from './reviewed';

const steps = (xs: string[]) => xs.map(text => ({ text }));
const texts = (o: { plan: { text: string }[] } | null) => o?.plan.map(s => s.text) ?? null;

it('reads an Ability that searches for a Trainer when its Pokémon is benched (Last-Ditch Catch)', () => {
  expect(benchTutor('Meowth ex')).toEqual({ ability: 'Last-Ditch Catch', find: 'Supporter', named: undefined });
  // Searches that don't put a Trainer into the hand aren't one: Impromptu Carrier attaches its Tool, Insta-Flock finds Pokémon.
  expect(benchTutor("Farfetch'd")).toBeNull();
  expect(benchTutor('Flamigo')).toBeNull();
  expect(benchTutor('Fezandipiti ex')).toBeNull();
});

describe('search variants', () => {
  const pool = { "Boss's Orders": 2, Crispin: 1, 'Rare Candy': 1 };
  const wanted = (c: string) => (c === "Boss's Orders" ? 6 : c === 'Crispin' ? 2 : 0);

  it('lets a line search with Meowth ex when it benches it, without spending a card or the Supporter', () => {
    const vs = __test.searchVariants(['Meowth ex', 'Dreepy'], pool, new Map(), wanted, ['Meowth ex']);
    expect(vs.map(v => v.target)).toEqual(["Boss's Orders", 'Crispin']);
    const boss = vs[0];
    expect(boss.by).toBe('Meowth ex');
    expect(boss.uses).toEqual([]);
    expect(boss.supporter).toBe(false);
    // Meowth ex stays among the cards, to be benched; the Supporter it found joins them.
    expect(boss.res).toEqual(['Meowth ex', 'Dreepy', "Boss's Orders"]);
    expect(boss.steps.map(s => s.text)).toEqual(["Meowth ex: Last-Ditch Catch; you get Boss's Orders"]);
  });

  it('only searches with Meowth ex when the review allows it (not when the user already used Last-Ditch Catch)', () => {
    expect(__test.searchVariants(['Meowth ex'], pool, new Map(), wanted, [])).toEqual([]);
  });

  it('writes the search right after the step that benches Meowth ex, and not at all on a line that does not bench it', () => {
    const plan = steps(['Bench Dreepy', 'Bench Meowth ex', 'Attach Basic Psychic Energy to Dreepy']);
    const s = steps(["Meowth ex: Last-Ditch Catch; you get Boss's Orders"]);
    expect(texts({ plan: __test.afterBench(plan, 'Meowth ex', s)! })).toEqual(['Bench Dreepy', 'Bench Meowth ex', "Meowth ex: Last-Ditch Catch; you get Boss's Orders", 'Attach Basic Psychic Energy to Dreepy']);
    expect(__test.afterBench(plan.slice(0, 1), 'Meowth ex', s)).toBeNull();
  });
});

describe('ordering a line with an on-Bench search', () => {
  it('plays a Supporter Last-Ditch Catch found only after Meowth ex is benched and the search made', () => {
    const plan = steps(["Boss's Orders on Dragapult ex", "Meowth ex: Last-Ditch Catch; you get Boss's Orders", 'Bench Meowth ex']);
    expect(texts(orderLine(plan, ['Meowth ex'], ['Drakloak'], [], true)))
      .toEqual(['Bench Meowth ex', "Meowth ex: Last-Ditch Catch; you get Boss's Orders", "Boss's Orders on Dragapult ex"]);
    // Without Meowth ex to bench there is no search, and no Boss's Orders.
    expect(orderLine(plan.slice(0, 2), [], ['Drakloak'], [], true)).toBeNull();
  });

  it("writes in the user's own Last-Ditch Catch right after the line benches Meowth ex", () => {
    const catchFind: Find = { by: 'Last-Ditch Catch', user: 'Meowth ex', ability: true, gains: ["Lisia's Appeal"], lost: [] };
    const plan = steps(['Bench Meowth ex', 'Attach Basic Psychic Energy to Mega Audino ex']);
    expect(texts(orderLine(plan, ['Meowth ex', 'Basic Psychic Energy'], ['Mega Audino ex'], [catchFind], true)))
      .toEqual(['Bench Meowth ex', "Meowth ex: Last-Ditch Catch; you get Lisia's Appeal", 'Attach Basic Psychic Energy to Mega Audino ex']);
  });
});

it("does not hand the user's Last-Ditch Catch to a Meowth ex already in play", () => {
  // The user benched a second Meowth ex and found Boss's Orders with it; a line that doesn't bench one can't use that search.
  const catchFind: Find = { by: 'Last-Ditch Catch', user: 'Meowth ex', ability: true, gains: ["Boss's Orders"], lost: [] };
  const plan = steps(["Boss's Orders on Dragapult ex"]);
  expect(orderLine(plan, ['Meowth ex'], ['Meowth ex', 'Drakloak'], [catchFind], true)).toBeNull();
  expect(texts(orderLine([{ text: 'Bench Meowth ex' }, ...plan], ['Meowth ex'], ['Meowth ex', 'Drakloak'], [catchFind], true)))
    .toEqual(['Bench Meowth ex', "Meowth ex: Last-Ditch Catch; you get Boss's Orders", "Boss's Orders on Dragapult ex"]);
});

describe('a card found to hold, then a draw that takes the hand (heldAfterShuffle)', () => {
  const step = "Meowth ex: Last-Ditch Catch; you get Boss's Orders";
  const lillie = "Lillie's Determination; you get Judge, Meowth ex (your hand went into your deck first)";
  const line = (texts: string[]) => ({
    plan: steps(texts), uses: [],
    benchFind: { by: 'Meowth ex', card: "Boss's Orders", step },
  }) as unknown as Parameters<typeof __test.heldAfterShuffle>[0];

  const held = (c: { plan: { text: string }[] }) => lineHand(c.plan, ['Meowth ex', 'Ralts', "Lillie's Determination"], [], [], { supporter: true });

  it('makes no search, and holds nothing, when the hand goes after it', () => {
    const c = __test.heldAfterShuffle(line(['Bench Meowth ex', step, lillie, 'Bench Ralts']));
    expect(c.plan.map(p => p.text)).toEqual(['Bench Meowth ex', lillie, 'Bench Ralts']);
    expect(c).toMatchObject({ lostFind: true });
    expect(held(c).hand).not.toContain("Boss's Orders");
    expect(held(c).deckOut).not.toContain("Boss's Orders");
  });

  it('searches with a Meowth ex benched after the draw instead, and holds the card', () => {
    const c = __test.heldAfterShuffle(line(['Bench Meowth ex', step, lillie, 'Bench Meowth ex', 'Bench Ralts']));
    expect(c.plan.map(p => p.text)).toEqual(['Bench Meowth ex', lillie, 'Bench Meowth ex', step, 'Bench Ralts']);
    expect(c.lostFind).toBeUndefined();
    expect(held(c).hand).toEqual(['Judge', "Boss's Orders"]);
    expect(held(c).deckOut).toContain("Boss's Orders");
  });

  it('leaves a line alone when the search comes after the draw, or no draw takes the hand', () => {
    for (const texts of [[lillie, 'Bench Meowth ex', step], ['Bench Meowth ex', step, 'Ultra Ball; you get Ralts (Judge, Iono went to the discard pile)']]) {
      const c = line(texts);
      expect(__test.heldAfterShuffle(c)).toBe(c);
    }
  });
});

describe("a card the player's own search found, sent away by the line's later draw (lineHand)", () => {
  const catchBoss = "Meowth ex: Last-Ditch Catch; you get Boss's Orders";
  const pad = 'Poké Pad; you get Ralts';
  const lillie = "Lillie's Determination; you get Judge, Iono (your hand went into your deck first)";
  const research = "Professor's Research; you get Judge, Iono (your hand went to the discard pile first)";
  const start = ['Meowth ex', 'Poké Pad', "Lillie's Determination", "Professor's Research"];
  // The user made both searches after their Lillie's Determination, so their own hand still has what they found.
  const catchFind: Find = { by: 'Last-Ditch Catch', user: 'Meowth ex', ability: true, gains: ["Boss's Orders"], lost: [] };
  const finds: Find[] = [
    { by: "Lillie's Determination", ability: false, gains: ['Judge', 'Iono'], lost: [], wipes: 'deck', sent: ["Professor's Research"] },
    catchFind, { by: 'Poké Pad', ability: false, gains: ['Ralts'], lost: [] },
  ];
  const held = (texts: string[], o: Partial<Parameters<typeof lineHand>[4]> = {}, fs = finds) => lineHand(steps(texts), start, [], fs, { supporter: true, ...o });

  it('is not in the hand the line keeps, and is back in the deck after a shuffle', () => {
    const h = held(['Bench Meowth ex', catchBoss, pad, lillie]);
    expect(h.hand).toEqual(['Judge', 'Iono']);
    expect(h.deckBack).toEqual(["Boss's Orders", 'Ralts']);
    expect(h.deckOut).toEqual([]);
  });

  it('is in the discard pile, not the deck, after a draw that discards the hand', () => {
    const own: Find = { by: "Professor's Research", ability: false, gains: ['Judge', 'Iono'], lost: [], wipes: 'discard' };
    const h = held(['Bench Meowth ex', catchBoss, research], {}, [own, catchFind]);
    expect(h.hand).toEqual(['Judge', 'Iono']);
    expect(h.deckBack).toEqual([]);
  });

  it('is in neither the hand nor the deck once the line played it, whatever became of it', () => {
    const h = held([pad, 'Bench Ralts', lillie]);
    expect(h.hand).toEqual(['Judge', 'Iono']);
    expect(h.deckBack).not.toContain('Ralts');
  });

  it('is held when a copy is a Prize card or came from the attack', () => {
    const line = ['Bench Meowth ex', catchBoss, lillie];
    expect(held(line, { prizes: ["Boss's Orders"] }).hand).toEqual(['Judge', 'Iono', "Boss's Orders"]);
    expect(held(line, { attack: ["Boss's Orders"] }).hand).toEqual(['Judge', 'Iono', "Boss's Orders"]);
  });

  it('is kept when the line searches after the draw, or has no such draw', () => {
    expect(held([lillie, 'Bench Meowth ex', catchBoss]).hand).toContain("Boss's Orders");
    expect(held(['Bench Meowth ex', catchBoss], { supporter: false }).hand).toContain("Boss's Orders");
  });
});

describe('the hand a line keeps, in a full review', () => {
  // A made-up game up to the player's second turn: `opening` (their Pokémon and first turn), then that turn's lines.
  const game = (opening: { active: string; bench?: string[]; opp: string; first: string }, turn: string) => `Setup
Player chose heads for the opening coin flip.
Player won the coin toss.
Player decided to go first.
Player drew 7 cards for the opening hand.
Opponent drew 7 cards for the opening hand.
Player played ${opening.active} to the Active Spot.
${(opening.bench ?? []).map(b => `Player played ${b} to the Bench.\n`).join('')}Opponent played ${opening.opp} to the Active Spot.

Player's Turn
${opening.first}
Player ended their turn.

Opponent's Turn
Opponent drew a card.
Opponent played Dreepy to the Bench.
Opponent played Fezandipiti ex to the Bench.
Opponent ended their turn.

Player's Turn
${turn}

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.
`;
  const lastTurn = (log: string) => reviewOk(log).reviews.at(-1)!;
  const followUp = (log: string, has: RegExp) => {
    const line = lastTurn(log).alternatives.find(a => has.test(a.plan.map(p => p.text).join(' > ')));
    expect(line).toBeDefined();
    return line!.terms.followUp;
  };
  // Last-Ditch Catch finds Boss's Orders, Lillie's Determination shuffles it away.
  const catchThenLillie = /Last-Ditch Catch; you get Boss's Orders > .*Lillie's Determination; you get .*Knocking it Out/;
  const caught = (drew: string) => `Player drew Meowth ex.
Player played Meowth ex to the Bench.
Player's Meowth ex used Last-Ditch Catch.
- Player drew Boss's Orders.
- Player shuffled their deck.
Player played Lillie's Determination.
- Player shuffled 3 cards into their deck.
   • Boss's Orders, Tapu Bulu, Switch
- Player drew 8 cards.
   • ${drew}, Chikorita, Night Stretcher, Bug Catching Set, Tera Orb, Celebi, Bayleef
Player played Chikorita to the Bench.`;

  it("counts a Prize card of the same name as held", () => {
    const log = (prize: string) => game(
      { active: 'Teal Mask Ogerpon ex', opp: 'Solrock', first: 'Player drew Basic Grass Energy.\nPlayer attached Basic Grass Energy to Teal Mask Ogerpon ex in the Active Spot.' },
      `${caught('Basic Grass Energy, Basic Grass Energy')}
Player attached Basic Grass Energy to Teal Mask Ogerpon ex in the Active Spot.
Player's Teal Mask Ogerpon ex used Teal Dance.
- Player attached Basic Grass Energy to Teal Mask Ogerpon ex in the Active Spot.
- Player drew Poké Pad.
Player's Teal Mask Ogerpon ex used Myriad Leaf Shower on Opponent's Solrock for 240 damage.
Opponent's Solrock was Knocked Out!
Player took a Prize card.
- ${prize} was added to Player's hand.
Opponent's Fezandipiti ex is now in the Active Spot.`);
    // With Boss's Orders in hand, next turn's gust is there; with another Prize it is only a draw away.
    expect(followUp(log("Boss's Orders"), catchThenLillie)).toBeGreaterThan(100);
    expect(followUp(log('Iono'), catchThenLillie)).toBeLessThan(50);
  });

  it('counts a card of the same name that the attack found as held', () => {
    const log = (found: string) => game(
      { active: 'Talonflame ex', opp: 'Solrock', first: 'Player drew Basic Fire Energy.\nPlayer attached Ignition Energy to Talonflame ex in the Active Spot.' },
      `${caught('Ignition Energy, Basic Fire Energy')}
Player attached Ignition Energy to Talonflame ex in the Active Spot.
Player's Talonflame ex used Talon Hunt on Opponent's Solrock for 150 damage.
- Player drew 2 cards.
   • ${found}, Rare Candy
- Player shuffled their deck.
Opponent's Solrock was Knocked Out!
Player took a Prize card.
- Switch was added to Player's hand.
Opponent's Fezandipiti ex is now in the Active Spot.`);
    expect(followUp(log("Boss's Orders"), catchThenLillie)).toBeGreaterThan(100);
    expect(followUp(log('Iono'), catchThenLillie)).toBeLessThan(50);
  });

  it("puts a found card that the line played and lost in neither the hand nor the deck", () => {
    // The line finds Duskull and Dusclops, Knocks Out its Dusclops with Cursed Blast, then shuffles its hand away. The
    // hand and deck it leaves are the same whether the player used Cursed Blast too or kept Dusclops on the Bench.
    const log = (blast: boolean) => game(
      { active: 'Mega Kangaskhan ex', bench: ['Latias ex', 'Duskull'], opp: 'Tatsugiri', first: 'Player drew Talonflame ex.\nPlayer played Talonflame ex to the Bench.' },
      `Player drew Ignition Energy.
Player's Mega Kangaskhan ex used Run Errand.
- Player drew 2 cards.
   • Duskull, Dusclops
Player played Duskull to the Bench.
Player evolved Duskull to Dusclops on the Bench.
Player attached Ignition Energy to Talonflame ex on the Bench.
${blast ? `Player's Dusclops used Cursed Blast.
- Player put 5 damage counters on Opponent's Fezandipiti ex.
Player's Dusclops was Knocked Out!
- 2 cards were discarded from Player's Dusclops.
   • Duskull, Dusclops
Opponent took a Prize card.
` : ''}Player played Lillie's Determination.
- Player shuffled 3 cards into their deck.
   • Night Stretcher, Switch, Special Red Card
- Player drew 8 cards.
   • Dusclops, Dusknoir, Fezandipiti ex, Jamming Tower, Meowth ex, Dawn, Ignition Energy, Boss's Orders
Player played Fezandipiti ex to the Bench.
Player ended their turn.`);
    const line = /Run Errand; you get Duskull, Dusclops > .*Cursed Blast .*Dusclops is Knocked Out.* > Lillie's Determination; you get /;
    expect(followUp(log(false), line)).toBeCloseTo(followUp(log(true), line), 6);
  });

  it('does not count a card held from the start, played and lost, as still held', () => {
    // The player draws Dusclops and evolves into it. The line Knocks it Out with Cursed Blast; the player did that too, or
    // kept theirs on the Bench. Either way the line has no Dusclops in hand, so its next turn is the same.
    const log = (blast: boolean) => game(
      { active: 'Dusclops', bench: ['Latias ex', 'Duskull'], opp: 'Solrock', first: 'Player drew Dusknoir.\nPlayer attached Basic Psychic Energy to Dusclops in the Active Spot.' },
      `Player drew Dusclops.
Player evolved Duskull to Dusclops on the Bench.
Player evolved Dusclops to Dusknoir in the Active Spot.
Player attached Basic Psychic Energy to Dusknoir in the Active Spot.
${blast ? `Player's Dusclops used Cursed Blast.
- Player put 5 damage counters on Opponent's Dreepy.
Player's Dusclops was Knocked Out!
- 2 cards were discarded from Player's Dusclops.
   • Duskull, Dusclops
Opponent took a Prize card.
` : ''}Player ended their turn.`);
    const line = /Evolve .*Duskull into Dusclops > .*Dusclops: Cursed Blast .*Solrock \(Dusclops is Knocked Out/;
    expect(followUp(log(false), line)).toBeCloseTo(followUp(log(true), line), 6);
  });
});

describe('real games', () => {
  it('a line that benches Meowth ex uses Last-Ditch Catch (realLog3 turn 7)', () => {
    // The user had Meowth ex in hand; every engine line that benches it searches with it, here for Boss's Orders to hold.
    const t7 = reviewOk(realLog(3)).reviews.find(r => r.turn === 7)!;
    const lines = [t7.plan, ...t7.alternatives.map(x => x.plan)].map(p => p.map(s => s.text));
    const benching = lines.filter(l => l.includes('Bench Meowth ex'));
    expect(benching.length).toBeGreaterThan(0);
    for (const l of benching) expect(l[l.indexOf('Bench Meowth ex') + 1]).toMatch(/^Meowth ex: Last-Ditch Catch; you get /);
  }, 30_000); // the first review of realLog3 in this file: ~5 s on the CI runner, right at the default timeout

  it("shows the user's own Last-Ditch Catch on a line that benches Meowth ex (realLog4 turn 4)", () => {
    // The user benched Meowth ex and found Lisia's Appeal with it; the engine's line benches it too, and says so.
    const t = reviewOk(realLog(4)).reviews.find(r => r.plan.some(s => s.text === 'Bench Meowth ex') && r.plan.some(s => /Claw of Darkness/.test(s.text)))!;
    const plan = t.plan.map(s => s.text);
    expect(plan[plan.indexOf('Bench Meowth ex') + 1]).toBe("Meowth ex: Last-Ditch Catch; you get Lisia's Appeal");
  });
});
