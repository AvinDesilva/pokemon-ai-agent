// Card effects for Avin's two Teal Mask Ogerpon ex lists (src/sim/cards3.ts), on set-up boards, and whole games.
import { describe, expect, it } from 'vitest';
import { COMPARE_LISTS, DECKS, newGame, scriptedAgent, step, unsupported } from '../index';
import { ATTACKS, cardsOf, energyUnits, hit, mainOptions, nameOf } from '../engine';
import { board, labels, pick } from './board';

const G = 'mee-1';
const OGERPON_EX = 'sv06-25', OGERPON = 'sv06-24', VENUSAUR = ['me01-1', 'me01-2', 'me01-177'], MEGANIUM = ['me02.5-8', 'me01-9', 'me01-10'];
const BAYLEEF = ['me02.5-8', 'me01-9'], CHIKORITA = 'me02.5-8', REGIGIGAS = 'sv08.5-86', ABRA = 'me01-54', KADABRA = ['me01-54', 'me01-55'];

describe('Meganium: Wild Growth', () => {
  it('makes each Basic Grass Energy provide GrassGrass: costs, and Myriad Leaf Shower counts it twice', () => {
    // Without Meganium, 2 Grass can't pay Myriad Leaf Shower (GGG).
    const plain = board({ a: [OGERPON_EX], b: [OGERPON_EX], energyA: [G, G], energyB: [G] });
    expect(labels(plain)).not.toContain('Attack: Myriad Leaf Shower');
    const s = board({ a: [OGERPON_EX], b: [OGERPON_EX], energyA: [G, G], energyB: [G], benchA: [MEGANIUM] });
    expect(energyUnits(s, s.p[0].active)).toBe(4);
    expect(energyUnits(s, s.p[1].active)).toBe(1); // only its owner's Energy doubles
    pick(s, 'Attack: Myriad Leaf Shower');
    expect(s.p[1].active!.dmg).toBe(30 + 30 * (4 + 1));
  });

  it('counts twice for Giant Bouquet', () => {
    const s = board({ a: ['me02.5-10'], b: [ABRA], energyA: [G, G], benchA: [MEGANIUM] });
    expect(ATTACKS['Giant Bouquet'].base!(s, 0, { n: 'Giant Bouquet', c: 'CCC', d: '70+' })).toBe(70 + 50 * 4);
    s.p[0].bench = [];
    expect(ATTACKS['Giant Bouquet'].base!(s, 0, { n: 'Giant Bouquet', c: 'CCC', d: '70+' })).toBe(70 + 50 * 2);
  });
});

describe('Mega Venusaur ex', () => {
  it('Solar Transfer moves Basic Grass Energy as often as you like', () => {
    const s = board({ a: [OGERPON_EX], b: [ABRA], benchA: [VENUSAUR] });
    s.p[0].bench[0].energy.push(s.keys.push(G) - 1, s.keys.push(G) - 1);
    for (let i = 0; i < 2; i++) {
      s.pending = { player: 0, kind: 'main', prompt: 'Your move', options: mainOptions(s), min: 1, max: 1, cont: { fn: 'main' } };
      pick(s, /^Use Solar Transfer/);
      pick(s, /^Basic Grass Energy from Mega Venusaur ex/);
      pick(s, /Teal Mask Ogerpon ex \(Active\)/);
    }
    expect(s.p[0].active!.energy).toHaveLength(2);
    expect(s.p[0].bench[0].energy).toHaveLength(0);
    // Nothing left to move from the Bench, but the Active's Energy could still go back: the Ability stays on the menu.
    expect(labels(s).some(l => l.startsWith('Use Solar Transfer'))).toBe(true);
  });

  it('Jungle Dump heals 30 from itself', () => {
    const s = board({ a: VENUSAUR, b: VENUSAUR, energyA: [G, G, G, G] });
    s.p[0].active!.dmg = 100;
    pick(s, 'Attack: Jungle Dump');
    expect(s.p[0].active!.dmg).toBe(70);
    expect(s.p[1].active!.dmg).toBe(240);
  });
});

describe('the other attacks', () => {
  it('Push Down: the opponent picks their new Active Pokémon', () => {
    const s = board({ a: BAYLEEF, b: KADABRA, benchB: [[ABRA], [OGERPON]], energyA: [G, G] });
    pick(s, 'Attack: Push Down');
    expect(s.pending!.player).toBe(1);
    pick(s, /Teal Mask Ogerpon/);
    expect(nameOf(s, s.p[1].active!.stack.at(-1)!)).toBe('Teal Mask Ogerpon');
    expect(s.p[1].bench.map(m => [nameOf(s, m.stack.at(-1)!), m.dmg])).toContainEqual(['Kadabra', 50]);
  });

  it("Growl: the Defending Pokémon's attacks do 20 less during the opponent's next turn", () => {
    const s = board({ a: [CHIKORITA], b: [OGERPON_EX], energyA: [G] });
    pick(s, 'Attack: Growl');
    const d = s.p[1].active!;
    expect([d.weakTurn, d.weakBy]).toEqual([4, 20]);
    s.turn = 4;
    s.p[0].active!.dmg = 0;
    hit(s, 1, s.p[0].active!, 30);
    expect(s.p[0].active!.dmg).toBe(10);
  });

  it('Jewel Breaker does 230 more to a Tera Pokémon', () => {
    const atk = { n: 'Jewel Breaker', c: 'CCCC', d: '100+' };
    expect(ATTACKS['Jewel Breaker'].base!(board({ a: [REGIGIGAS], b: [OGERPON_EX] }), 0, atk)).toBe(330);
    expect(ATTACKS['Jewel Breaker'].base!(board({ a: [REGIGIGAS], b: [OGERPON] }), 0, atk)).toBe(100);
  });

  it("Ogre Comeback: 20 more for each of the opponent's Benched Pokémon", () => {
    const s = board({ a: [OGERPON], b: [ABRA], benchB: [[ABRA], KADABRA], energyA: [G, G] });
    expect(ATTACKS['Ogre Comeback'].base!(s, 0, { n: 'Ogre Comeback', c: 'GC', d: '20+' })).toBe(60);
  });
});

describe('Trainers', () => {
  it('Scoop Up Cyclone puts the Active Pokémon and its cards into the hand, then a new one is promoted', () => {
    const s = board({ a: VENUSAUR, b: [ABRA], benchA: [[OGERPON_EX]], energyA: [G, G], hand: ['sv06-162'] });
    pick(s, 'Play Scoop Up Cyclone');
    pick(s, /Mega Venusaur ex \(Active\)/);
    pick(s, /Teal Mask Ogerpon ex/);
    expect(s.p[0].hand.map(u => nameOf(s, u)).sort()).toEqual(['Basic Grass Energy', 'Basic Grass Energy', 'Bulbasaur', 'Ivysaur', 'Mega Venusaur ex']);
    expect(nameOf(s, s.p[0].active!.stack[0])).toBe('Teal Mask Ogerpon ex');
  });

  it('Max Rod takes up to 5 Pokémon and Basic Energy back', () => {
    const s = board({ a: [OGERPON_EX], b: [ABRA], hand: ['sv08.5-116'] });
    s.p[0].discard.push(...[G, G, G, OGERPON_EX, 'me01-1', 'me01-119'].map(k => s.keys.push(k) - 1));
    s.pending = { player: 0, kind: 'main', prompt: 'Your move', options: mainOptions(s), min: 1, max: 1, cont: { fn: 'main' } };
    pick(s, 'Play Max Rod');
    expect(s.pending!.options).toHaveLength(5); // three Grass Energy offered once per copy, no Supporter
    step(s, [0, 1, 2, 3, 4]);
    expect(s.p[0].hand).toHaveLength(5);
    expect(s.p[0].discard.map(u => nameOf(s, u))).toEqual(['Lillie\'s Determination', 'Max Rod']);
  });
});

describe("Avin's Ogerpon lists", () => {
  it('are 60 cards and fully simulated', () => {
    for (const [n, d] of Object.entries(COMPARE_LISTS)) { expect(d, n).toHaveLength(60); expect(unsupported(d), n).toEqual([]); }
  });

  it('play whole games against every meta deck, keeping all 60 cards each', () => {
    for (const [a, deck] of Object.entries(COMPARE_LISTS)) for (const [b, other] of Object.entries(DECKS)) {
      const s = newGame({ deckA: deck, deckB: other, seed: a.length * 7 + b.length });
      const ag = [scriptedAgent(1), scriptedAgent(2)];
      let n = 0;
      while (s.result === null) {
        step(s, ag[s.pending!.player](s, s.pending!));
        if (++n > 30_000) throw new Error(`runaway ${a} v ${b}`);
        if (s.pending?.kind !== 'main') continue;
        const pl = s.p[0];
        const all = [...pl.deck, ...pl.hand, ...pl.discard, ...pl.prizes, ...(pl.active ? cardsOf(pl.active) : []), ...pl.bench.flatMap(cardsOf), ...(s.stadium?.owner === 0 ? [s.stadium.uid] : [])];
        expect(new Set(all).size, `${a} v ${b}`).toBe(60);
      }
    }
  });
});
