// Abilities that search the deck when their Pokémon is benched from the hand (engine 31). From Avin's report
// (2026-12-15, a Dragapult ex game): on their 4th turn the best line benched Meowth ex and never used Last-Ditch Catch,
// as if Meowth ex were a plain 170-HP Basic. A line that benches it now searches with it: for a Supporter the line plays
// this turn (a search variant), or else for the Supporter worth most next turn, which it keeps in hand.
import { it, expect, describe } from 'vitest';
import { benchTutor } from '../effects';
import { orderLine, type Find } from '../drawOrder';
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
    plan: steps(texts), uses: [], deckOut: ["Boss's Orders"], handBack: ["Boss's Orders"], endHand: ['Judge'],
    benchFind: { by: 'Meowth ex', card: "Boss's Orders", step },
  }) as unknown as Parameters<typeof __test.heldAfterShuffle>[0];

  it('makes no search, and holds nothing, when the hand goes after it', () => {
    const c = __test.heldAfterShuffle(line(['Bench Meowth ex', step, lillie, 'Bench Ralts']));
    expect(c.plan.map(p => p.text)).toEqual(['Bench Meowth ex', lillie, 'Bench Ralts']);
    expect(c).toMatchObject({ deckOut: [], handBack: [], endHand: ['Judge'], lostFind: true });
  });

  it('searches with a Meowth ex benched after the draw instead, and holds the card', () => {
    const c = __test.heldAfterShuffle(line(['Bench Meowth ex', step, lillie, 'Bench Meowth ex', 'Bench Ralts']));
    expect(c.plan.map(p => p.text)).toEqual(['Bench Meowth ex', lillie, 'Bench Meowth ex', step, 'Bench Ralts']);
    expect(c).toMatchObject({ deckOut: ["Boss's Orders"], handBack: ["Boss's Orders"], endHand: ['Judge', "Boss's Orders"] });
  });

  it('leaves a line alone when the search comes after the draw, or no draw takes the hand', () => {
    for (const texts of [[lillie, 'Bench Meowth ex', step], ['Bench Meowth ex', step, 'Ultra Ball; you get Ralts (Judge, Iono went to the discard pile)']]) {
      const c = line(texts);
      expect(__test.heldAfterShuffle(c)).toBe(c);
    }
  });
});

describe("a card the player's own search found, sent away by the line's later draw (searchedAway)", () => {
  const catchBoss = "Meowth ex: Last-Ditch Catch; you get Boss's Orders";
  const pad = 'Poké Pad; you get Ralts';
  const lillie = "Lillie's Determination; you get Judge, Iono (your hand went into your deck first)";
  const research = "Professor's Research; you get Judge, Iono (your hand went to the discard pile first)";
  const find = (by: string, gains: string[], wipes?: 'deck'): Find => ({ by, ability: false, gains, lost: [], ...(wipes ? { wipes } : {}) });
  const line = (texts: string[], endHand?: string[]) => ({ plan: steps(texts), endHand });
  const kept = ['Judge', 'Iono', "Boss's Orders", 'Ralts'];
  const finds = [find("Lillie's Determination", ['Judge', 'Iono'], 'deck'), find('Last-Ditch Catch', ["Boss's Orders"]), find('Poké Pad', ['Ralts'])];

  it('is not in the hand the line keeps, and is back in the deck after a shuffle', () => {
    expect(__test.searchedAway(line(['Bench Meowth ex', catchBoss, pad, lillie], ['Judge', 'Iono']), kept, finds))
      .toEqual({ lost: ["Boss's Orders", 'Ralts'], toDeck: ["Boss's Orders", 'Ralts'] });
  });

  it('is in the discard pile, not the deck, after a draw that discards the hand', () => {
    expect(__test.searchedAway(line(['Bench Meowth ex', catchBoss, research], ['Judge', 'Iono']), kept, finds))
      .toEqual({ lost: ["Boss's Orders"], toDeck: [] });
  });

  it('is back in the deck when the line played another copy, but not when the one it played left play', () => {
    const c = line([pad, 'Bench Ralts', lillie], ['Judge', 'Iono']);
    expect(__test.searchedAway(c, kept, finds)).toEqual({ lost: ['Ralts'], toDeck: ['Ralts'] });
    expect(__test.searchedAway(c, kept, finds, [], ['Ralts'])).toEqual({ lost: ['Ralts'], toDeck: [] });
  });

  it('is kept when the copy in hand is a Prize card or came from the attack', () => {
    const c = line(['Bench Meowth ex', catchBoss, lillie], ['Judge', 'Iono']);
    expect(__test.searchedAway(c, kept, finds, ["Boss's Orders"])).toEqual({ lost: [], toDeck: [] });
  });

  it('is kept when the line searches after the draw, has no such draw, or was never reordered', () => {
    const none = { lost: [], toDeck: [] };
    expect(__test.searchedAway(line([lillie, 'Bench Meowth ex', catchBoss], ['Judge', 'Iono', "Boss's Orders"]), kept, finds)).toEqual(none);
    expect(__test.searchedAway(line(['Bench Meowth ex', catchBoss], ["Boss's Orders"]), kept, finds)).toEqual(none);
    expect(__test.searchedAway(line(['Bench Meowth ex', catchBoss, lillie]), kept, finds)).toEqual(none);
  });

  it("keeps a second copy that another of the player's draws brought", () => {
    const twice = [...finds, find('Ultra Ball', ["Boss's Orders"])];
    expect(__test.searchedAway(line(['Bench Meowth ex', catchBoss, lillie], ['Judge', 'Iono']), kept, twice)).toEqual({ lost: [], toDeck: [] });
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
