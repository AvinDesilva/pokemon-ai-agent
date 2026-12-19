// Engine 24: the look-ahead's follow-up counts next turn's outs (docs/turn-order-and-resources-plan.md, Part 2): the
// Energy it is missing by type, a switching card, the Evolution card, a gust, and a draw Supporter's extra draws.
import { it, expect, describe } from 'vitest';
import { __test, type Outs } from '../policy';
import { supporterDraws } from '../effects';
import { P, R, k, mon, side } from './board';

const ctx = { k, pGust: 0, pAttach: 0.85, stadium: undefined, oppSeen: {}, myEnergy: [P, R] };
// Their Mega Kangaskhan ex (300 HP) has 200 damage and no Energy: Phantom Dive (200) Knocks it Out for 3 Prize cards, and
// it can't retreat out of the way.
const theirs = (damage = 200) => side('opp', mon('Mega Kangaskhan ex', [], damage), [mon('Slowpoke')]);
const follow = (me: ReturnType<typeof side>, next: number | Outs, damage = 200) =>
  __test.evalDeep({ me, opp: theirs(damage), prizesTaken: 0 }, ctx, next).detail!.follow.prizes;

describe('the Energy the follow-up is missing, by type', () => {
  const me = () => side('me', mon('Dragapult ex', [R]));
  it('counts the Knock Out by the odds of the Psychic Energy it lacks', () => {
    expect(follow(me(), { gust: 0, energy: { [P]: 1, [R]: 1 } })).toBeCloseTo(3, 5);
    expect(follow(me(), { gust: 0, energy: { [P]: 0.5, [R]: 1 } })).toBeCloseTo(1.5, 5);
    // A Fire Energy doesn't pay for Phantom Dive, and Jet Headbutt (70) doesn't Knock it Out.
    expect(follow(me(), { gust: 0, energy: { [P]: 0, [R]: 1 } })).toBeCloseTo(0, 5);
  });
  it('keeps the old look-ahead (one more Energy of each kind for sure) for a bare gust number', () => {
    expect(follow(me(), 0)).toBeCloseTo(3, 5);
  });
});

describe('the Evolution card', () => {
  // Drakloak's Dragon Headbutt (70) doesn't Knock it Out; evolved into Dragapult ex, Phantom Dive does.
  const me = () => side('me', mon('Drakloak', [R, P], 0, { line: ['Dreepy', 'Drakloak'] }));
  it('counts the evolved attack by the odds of the card', () => {
    const energy = { [P]: 1, [R]: 1 };
    expect(follow(me(), { gust: 0, energy })).toBeCloseTo(0, 5);
    expect(follow(me(), { gust: 0, energy, evolve: { Drakloak: [{ into: 'Dragapult ex', p: 1 }] } })).toBeCloseTo(3, 5);
    expect(follow(me(), { gust: 0, energy, evolve: { Drakloak: [{ into: 'Dragapult ex', p: 0.4 }] } })).toBeCloseTo(1.2, 5);
  });
});

describe('a switching card for a Benched attacker', () => {
  // Pidgey in front can't pay its Retreat Cost; the ready Dragapult ex waits on the Bench.
  const me = () => side('me', mon('Pidgey'), [mon('Dragapult ex', [R, P])]);
  const energy = { [P]: 1, [R]: 1 };
  it('brings the Benched attacker up only by the odds of a switch', () => {
    expect(follow(me(), { gust: 0, energy, switch: 0 })).toBeCloseTo(0, 5);
    expect(follow(me(), { gust: 0, energy, switch: 1 })).toBeCloseTo(3, 5);
    expect(follow(me(), { gust: 0, energy, switch: 0.25 })).toBeCloseTo(0.75, 5);
    // The old look-ahead gave it half a chance.
    expect(follow(me(), 0)).toBeCloseTo(1.5, 5);
  });
  it("needs no card when an Ability in play switches it in (Pecharunt ex's Subjugating Chains, Darkness only)", () => {
    const withChains = (attacker: string, energy: string[]) =>
      follow(side('me', mon('Pidgey'), [mon(attacker, energy), mon('Pecharunt ex')]), { gust: 0, energy: { [P]: 1, [R]: 1 }, switch: 0 });
    expect(withChains('Mega Gengar ex', ['Basic Darkness Energy', 'Basic Darkness Energy'])).toBeCloseTo(3, 5);
    expect(withChains('Dragapult ex', [R, P])).toBeCloseTo(0, 5);
  });
});

describe('cards the game never showed, without a deck list', () => {
  it('fills the unknown cards the shown ones leave unexplained, like the shown ones (4 copies at most)', () => {
    // 10 unknown cards, 2 of them shown ones left in the deck; the 8 others split by the 8 + 2 + 2 + 4 = 16 copies shown.
    const pool = __test.withUnshown({ [P]: 2 }, { [P]: 8, Switch: 2, Iono: 2, 'Rare Candy': 4 }, 10);
    expect(pool[P]).toBeCloseTo(2 + 4, 5);
    expect(pool.Switch).toBeCloseTo(1, 5);
    expect(pool.Iono).toBeCloseTo(1, 5);
    expect(pool['Rare Candy'] ?? 0).toBe(0); // all 4 shown already
    // Nothing to fill when the pool explains every unknown card.
    expect(__test.withUnshown({ [P]: 3 }, { [P]: 8 }, 3)).toEqual({ [P]: 3 });
  });
});

describe('draw Supporters', () => {
  it("reads the cards each draws, only when the draw comes first", () => {
    expect(supporterDraws("Professor's Research", 4, 6)).toBe(7);
    expect(supporterDraws("Lillie's Determination", 4, 6)).toBe(8); // 8 at exactly 6 Prize cards (engine 29)
    expect(supporterDraws("Lillie's Determination", 4, 5)).toBe(6);
    expect(supporterDraws('Judge', 4, 6)).toBe(4);
    expect(supporterDraws('Iono', 4, 3)).toBe(3);
    expect(supporterDraws('Naveen', 2, 6)).toBe(3); // until 5 in hand
    expect(supporterDraws('Emma', 4, 6)).toBeNull(); // a draw behind their hand
    expect(supporterDraws("Boss's Orders", 4, 6)).toBeNull();
    expect(supporterDraws('Rare Candy', 4, 6)).toBeNull();
  });
});

describe('a Special Energy held for next turn', () => {
  // Dragapult ex's Jet Headbutt (C, 70) finishes their Mega Kangaskhan ex at 70 HP with any one Energy. (The engine reads
  // a Special Energy as Colorless.)
  it('counts as the attachment a Colorless cost needs', () => {
    const me = () => side('me', mon('Dragapult ex'));
    expect(follow(me(), { gust: 0, energy: { [P]: 0, [R]: 0 } }, 230)).toBeCloseTo(0, 5);
    expect(follow(me(), { gust: 0, energy: { [P]: 0, [R]: 0, 'Legacy Energy': 1 } }, 230)).toBeCloseTo(3, 5);
  });
});
