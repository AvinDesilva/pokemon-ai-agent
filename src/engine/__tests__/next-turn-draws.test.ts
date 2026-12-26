// Next turn's odds count the draw Abilities a line keeps in play (docs/realistic-draws-plan.md, step 2).
import { it, expect, describe } from 'vitest';
import { __test, type Outs } from '../policy';
import { drawAbility, energyItem } from '../effects';
import { analyze } from '../analyze';
import { mon, side, k, G, R, F, generator, snap, planText } from './board';

const draws = (active: string, bench: string[], o: { ko?: boolean; hand?: number; energy?: (kind: string, i: number) => number } = {}) =>
  __test.abilityDraws(__test.cloneSide(side('me', mon(active), bench.map(b => mon(b)))), undefined, !!o.ko, o.hand ?? 5, o.energy ?? (() => 1));

describe('drawAbility reads the card', () => {
  it('leaves out what only goes off once, or gives up the hand', () => {
    for (const c of ['Kadabra', 'Alakazam', 'Togekiss', 'Skwovet', 'Squawkabilly ex', 'Crobat', 'Vivillon']) expect(drawAbility(c), c).toBeNull();
  });
  it('reads costs and conditions', () => {
    expect(drawAbility("N's Zoroark ex")).toMatchObject({ name: 'Trade', draws: 2, cards: 1 });
    expect(drawAbility('Mega Kangaskhan ex')).toMatchObject({ draws: 2, active: true, once: true });
    expect(drawAbility('Fezandipiti ex')).toMatchObject({ draws: 3, needKo: true, once: true });
    expect(drawAbility('Teal Mask Ogerpon ex')).toMatchObject({ draws: 1, energy: G });
    expect(drawAbility('Lunatone')).toMatchObject({ draws: 3, energy: F, needs: 'Solrock' });
    expect(drawAbility('Delphox')).toMatchObject({ until: 7, energy: R });
  });
});

it('reads the Items that find an Energy to pay with', () => {
  expect(energyItem('Fighting Gong', F)).toBe('deck');
  expect(energyItem('Fighting Gong', G)).toBeNull();
  expect(energyItem('Energy Search', G)).toBe('deck');
  expect(energyItem('Earthen Vessel', G)).toBe('deck');
  expect(energyItem('Night Stretcher', G)).toBe('discard');
  for (const c of ['Energy Coin', 'Wondrous Patch', 'Letter of Encouragement', 'Hilda', 'Ultra Ball']) expect(energyItem(c, G), c).toBeNull();
});

describe('the cards they bring next turn', () => {
  it('more with two Zoroark kept in play than with one', () => {
    expect(draws('Greninja ex', ["N's Zoroark ex"])).toBe(2);
    expect(draws('Greninja ex', ["N's Zoroark ex", "N's Zoroark ex"])).toBe(4);
    expect(draws('Greninja ex', ["N's Zoroark ex"], { hand: 0 })).toBe(0); // no card to discard
  });
  it('from the Active Spot only, where the card says so, and once for all copies', () => {
    expect(draws('Mega Kangaskhan ex', ['Mega Kangaskhan ex'])).toBe(2);
    expect(draws('Greninja ex', ['Mega Kangaskhan ex'])).toBe(0);
  });
  it('after a Knock Out only, for Flip the Script, whatever the number of copies', () => {
    expect(draws('Greninja ex', ['Fezandipiti ex', 'Fezandipiti ex'])).toBe(0);
    expect(draws('Greninja ex', ['Fezandipiti ex', 'Fezandipiti ex'], { ko: true })).toBe(3);
  });
  it('by the odds of the Energy it costs, one card for each use', () => {
    const one = (_: string, i: number) => (i === 0 ? 1 : i === 1 ? 0.25 : 0);
    expect(draws('Teal Mask Ogerpon ex', ['Teal Mask Ogerpon ex', 'Teal Mask Ogerpon ex'], { energy: one })).toBeCloseTo(1.25);
    expect(draws('Lunatone', ['Solrock'], { energy: () => 0.5 })).toBeCloseTo(1.5);
    expect(draws('Lunatone', ['Toxel'])).toBe(0);
  });
  it('up to the hand the card names', () => {
    expect(draws('Greninja ex', ['Mew ex'], { hand: 1 })).toBe(2);
    expect(draws('Greninja ex', ['Mew ex'], { hand: 5 })).toBe(0);
  });
  it('none where a Stadium turns the Ability off', () => {
    const me = __test.cloneSide(side('me', mon('Greninja ex'), [mon('Dudunsparce')]));
    expect(__test.abilityDraws(me, undefined, false, 5, () => 1)).toBe(3);
    expect(__test.abilityDraws(me, { name: "Team Rocket's Watchtower" } as never, false, 5, () => 1)).toBe(0);
  });
});

it('asks for the odds of each of their replies: the Pokémon they Knocked Out no longer draws', () => {
  const me = side('me', mon("N's Zoroark ex", [], 260), [mon("N's Zoroark ex"), mon('Fezandipiti ex')]);
  const opp = side('opp', mon('Mega Lucario ex', [F, F, F]), [mon('Riolu')]);
  const s = snap(me, opp);
  const asked: { ko: boolean; n: number }[] = [];
  const next = (m: Parameters<typeof __test.abilityDraws>[0], ko: boolean): Outs => {
    asked.push({ ko, n: __test.abilityDraws(m, undefined, ko, 5, () => 1) });
    return { gust: 0 };
  };
  const ctx = __test.oppCtx({ k, stadium: undefined, oppSeen: {}, myEnergy: [], seq: 5 }, s.sides.opp, [], false);
  __test.evalDeep({ me: __test.cloneSide(me), opp: __test.cloneSide(opp), prizesTaken: 0 }, ctx, next);
  expect(asked).toContainEqual({ ko: true, n: 5 }); // one Trade and Flip the Script
  expect(asked).toContainEqual({ ko: false, n: 4 }); // two Trades
});

it('takes the Energy an Ability attached off the hand an attack counts, and adds the card it drew', () => {
  const gen = generator({ defaultEnergy: G });
  const start = snap(side('me', mon('Alakazam', ['Basic Psychic Energy']), [mon('Teal Mask Ogerpon ex')]), side('opp', mon('Blaziken ex')));
  const seen: string[][] = [];
  const cs = gen(start, [G, G], { handAfter: played => { seen.push(played); return 6 - played.length; } });
  const dance = cs.filter(c => /Teal Dance/.test(planText(c)) && !/^Attach/.test(planText(c)) && /Powerful Hand/.test(planText(c)));
  expect(dance.length).toBeGreaterThan(0);
  expect(seen.some(p => p.length === 1 && p[0] === G)).toBe(true);
  for (const c of dance) expect(planText(c)).toMatch(/Powerful Hand: 12 damage counters/); // 6 cards, less the Energy, plus the draw
});

it('takes the Energy the other Abilities attached off that hand too (Electric Streamer)', () => {
  const L = 'Basic Lightning Energy';
  const gen = generator({ defaultEnergy: L });
  const start = snap(side('me', mon('Alakazam', ['Basic Psychic Energy']), [mon("Iono's Bellibolt ex")]), side('opp', mon('Blaziken ex')));
  const cs = gen(start, [L, L], { handAfter: played => 6 - played.length });
  const two = cs.filter(c => planText(c).match(/Electric Streamer/g)?.length === 2 && !/^Attach/.test(planText(c)) && /Powerful Hand/.test(planText(c)));
  expect(two.length).toBeGreaterThan(0);
  for (const c of two) expect(planText(c)).toMatch(/Powerful Hand: 8 damage counters/); // 6 cards, less two Energy
});

it("doesn't judge a Run Away Draw used this turn by the odds of keeping it", () => {
  const deck = ['4 Dunsparce JTG 120', '4 Dudunsparce TEF 129', '4 Riolu MEG 76', '4 Mega Lucario ex MEG 77', '4 Switch MEG 130', '30 Poké Pad ASC 198', '10 Basic Fighting Energy SVE 6'].join('\n');
  const log = (drawn: string) => `Setup
Player chose tails for the opening coin flip.
Opponent won the coin toss.
Opponent decided to go first.
Player drew 7 cards for the opening hand.
- 7 drawn cards.
Opponent drew 7 cards for the opening hand.
- 7 drawn cards.
Player played Mega Lucario ex to the Active Spot.
Player played Dudunsparce to the Bench.
Player played Riolu to the Bench.
Opponent played Dragapult ex to the Active Spot.
Opponent played Riolu to the Bench.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.

Player's Turn
Player drew Basic Fighting Energy.
Player attached Basic Fighting Energy to Mega Lucario ex in the Active Spot.
Player's Dudunsparce used Run Away Draw.
- Player drew 3 cards.
   • ${drawn}
- Player shuffled Dudunsparce into their deck.
Player's Mega Lucario ex used Aura Jab on Opponent's Dragapult ex for 130 damage.

Opponent's Turn
Opponent drew a card.
Opponent ended their turn.
`;
  const review = (drawn: string) => {
    const a = analyze(log(drawn), deck);
    if ('error' in a) throw new Error(a.error);
    expect(a.user).toBe('Player');
    return a.reviews[0];
  };
  expect(review('Poké Pad, Poké Pad, Poké Pad').label).toBe('Best');
  expect(review('Basic Fighting Energy, Poké Pad, Poké Pad').label).toBe('Best');
});
