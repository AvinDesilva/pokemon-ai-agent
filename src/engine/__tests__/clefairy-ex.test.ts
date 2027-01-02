// Lillie's Clefairy ex: Full Moon Rondo counts both Benches, and Fairy Zone makes the opponent's Dragon Pokémon weak to
// Psychic. The engine once did neither, with no note on the review.
import { describe, it, expect } from 'vitest';
import { bestAttack } from '../knowledge';
import { weaknessOf } from '../effects';
import { __test } from '../policy';
import type { Mon } from '../game';
import type { Stadium } from '../effects';
import { D, G, P, R, generator, k, mon, planText, side, snap } from './board';

const CLEFAIRY = "Lillie's Clefairy ex";
const clefairy = (energy = [P, P]) => mon(CLEFAIRY, energy);
const dreepys = (n: number) => Array.from({ length: n }, () => mon('Dreepy'));
const WATCHTOWER: Stadium = { name: "Team Rocket's Watchtower", owner: 'opp' };

describe('Full Moon Rondo', () => {
  const hit = (mine: number, theirs: number) =>
    bestAttack(k, clefairy(), { defender: mon('Budew'), own: undefined, lenders: dreepys(mine), myBench: mine, oppBench: theirs })!.damage;

  it('does 20, and 20 more for each Benched Pokémon on both sides', () => {
    expect(hit(0, 0)).toBe(20);
    expect(hit(3, 0)).toBe(80);
    expect(hit(0, 2)).toBe(60);
    expect(hit(5, 3)).toBe(180);
  });

  it('is in the engine\'s own lines: a Knock Out on Dragapult ex', () => {
    const start = snap(side('me', clefairy(), dreepys(4)), side('opp', mon('Dragapult ex', [R, P]), dreepys(4)));
    expect(generator()(start).map(planText).join('\n')).toMatch(/Full Moon Rondo for 360 on Dragapult ex, Knocking it Out/);
  });
});

describe('Fairy Zone', () => {
  const foes = (...m: Mon[]) => m;

  it('makes Dragon Pokémon weak to Psychic, and leaves the others alone', () => {
    expect(weaknessOf('Dragapult ex', foes(clefairy()), undefined)).toBe('P');
    expect(weaknessOf('Dragapult ex', foes(mon('Munkidori')), undefined)).toBeUndefined();
    expect(weaknessOf('Mega Kangaskhan ex', foes(clefairy()), undefined)).toBe('F');
  });

  it('works from the Bench, for any Psychic attacker', () => {
    const at = (bench: Mon[]) => bestAttack(k, mon('Munkidori', [P, D]), { defender: mon('Dragapult ex'), lenders: bench, myBench: bench.length })!.damage;
    expect(at([clefairy()])).toBe(2 * at([mon('Budew')]));
  });

  it('does nothing for an attacker of another type', () => {
    const at = (bench: Mon[]) => bestAttack(k, mon('Teal Mask Ogerpon ex', [G, G, G]), { defender: mon('Dragapult ex'), lenders: bench, myBench: bench.length })!.damage;
    expect(at([clefairy()])).toBe(at([mon('Budew')]));
  });

  it('is read for the opponent\'s reply too: their Clefairy ex threatens Dragapult ex', () => {
    const ctx = { k, pGust: 0, pAttach: 0, stadium: undefined, oppSeen: {}, myEnergy: [P] } as never;
    const me = __test.cloneSide(side('me', mon('Dragapult ex', [R, P]), dreepys(4)));
    const opp = __test.cloneSide(side('opp', clefairy(), dreepys(4)));
    expect(__test.bestReply(me, opp, ctx).q).toBe(1);
  });

  it('a Stadium that switches off Abilities only stops it on the Pokémon it names', () => {
    // Watchtower: Colorless Pokémon have no Abilities. Clefairy ex is Psychic.
    expect(weaknessOf('Dragapult ex', foes(clefairy()), WATCHTOWER)).toBe('P');
  });
});
