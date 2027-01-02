// "30 more damage for each Grass Energy attached to all of your Pokémon" (Hydrapple ex's Syrup Storm, Mewtwo ex's Photon
// Kinesis with Psychic): a "+" attack that counts Energy across its whole side. The engine once counted only the base 30.
import { describe, it, expect } from 'vitest';
import { bestAttack } from '../knowledge';
import { unreadEffects } from '../unread';
import { D, G, P, generator, k, mon, planText, side, snap } from './board';

const hydrapple = (energy = [G, D]) => mon('Hydrapple ex', energy);

describe('Syrup Storm', () => {
  const hit = (me = hydrapple(), bench = [] as ReturnType<typeof mon>[], extra = {}) =>
    bestAttack(k, me, { defender: mon('Mega Kangaskhan ex'), own: me, lenders: bench, myBench: bench.length, oppBench: 0, ...extra })!.damage;

  it('does 30, and 30 more for each Grass Energy on the whole side', () => {
    expect(hit()).toBe(60);
    expect(hit(hydrapple([G, G]), [mon('Teal Mask Ogerpon ex', [G, G, G]), mon('Budew')])).toBe(180);
  });

  it('leaves out other Energy and the opponent\'s', () => {
    expect(hit(hydrapple(), [mon('Munkidori', [D, P])], { theirs: [mon('Teal Mask Ogerpon ex', [G, G])] })).toBe(60);
  });

  it('counts Basic Grass Energy twice under Wild Growth', () => {
    expect(hit(hydrapple([G, G]), [mon('Meganium')], { myBoost: ['G'] })).toBe(150);
  });

  it("is in the engine's own lines, and no longer in the \"not counted\" note", () => {
    const start = snap(side('me', hydrapple([G, G]), [mon('Teal Mask Ogerpon ex', [G, G, G, G])]), side('opp', mon('Fezandipiti ex'), [mon('Budew')]));
    expect(generator()(start).map(planText).join('\n')).toMatch(/Syrup Storm for 210 on Fezandipiti ex, Knocking it Out/);
    expect(unreadEffects([start], 'me', 'opp', k)).toEqual([]);
  });
});
