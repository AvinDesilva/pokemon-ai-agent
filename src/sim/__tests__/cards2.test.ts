// Rules for the decks added 2026-12-01, on set-up boards (see sim.test.ts for the first two decks).
import { describe, expect, it } from 'vitest';
import { DECKS, determinise, newGame, observe, randomAgent, scriptedAgent, step, unsupported, type GameState } from '../index';
import { cardsOf } from '../engine';
import { hpOf, mainOptions, newMon, retreatCost, run } from '../engine';
import type { Mon } from '../types';
import { ALIASES } from '../aliases';
import { printingFor } from '../replayCheck';

const DECK_NAMES = ['festival', 'kangaskhanRayquaza', 'alakazam', 'excadrill', 'kangaskhanOgerpon'];

interface Board {
  a: string[]; b: string[]; benchA?: string[][]; benchB?: string[][]; hand?: string[]; energyA?: string[]; energyB?: string[];
  toolA?: string; toolB?: string; stadium?: string; deckTop?: string[]; deckA?: string[];
}
/** A game at the start of player 0's second turn (game turn 3), with boards and hands replaced by the given cards. */
function board(o: Board): GameState {
  const s = newGame({ deckA: o.deckA ?? DECKS.festival, deckB: DECKS.alakazam, seed: 3 });
  const give = (key: string) => s.keys.push(key) - 1;
  const mon = (keys: string[]): Mon => { const m = newMon(s, give(keys[0])); m.stack.push(...keys.slice(1).map(give)); m.playedTurn = 0; return m; };
  s.pending = null;
  s.stack = [];
  s.phase = 'main';
  s.turn = 3;
  s.first = 0;
  s.cur = 0;
  for (const pl of s.p) { pl.deck.push(...pl.hand); pl.hand = []; pl.prizes = pl.deck.splice(0, 6); }
  s.p[0].active = mon(o.a);
  s.p[1].active = mon(o.b);
  s.p[0].bench = (o.benchA ?? []).map(mon);
  s.p[1].bench = (o.benchB ?? []).map(mon);
  s.p[0].active.energy = (o.energyA ?? []).map(give);
  s.p[1].active.energy = (o.energyB ?? []).map(give);
  if (o.toolA) s.p[0].active.tool = give(o.toolA);
  if (o.toolB) s.p[1].active.tool = give(o.toolB);
  if (o.stadium) s.stadium = { uid: give(o.stadium), owner: 0 };
  if (o.deckTop) s.p[0].deck.unshift(...o.deckTop.map(give));
  s.p[0].hand = (o.hand ?? []).map(give);
  run(s);
  return s;
}
const pick = (s: GameState, label: string | RegExp) => {
  const i = s.pending!.options.findIndex(o => (typeof label === 'string' ? o.label === label : label.test(o.label)));
  if (i < 0) throw new Error(`No option ${label} in ${s.pending!.options.map(o => o.label).join(' | ')}`);
  step(s, [i]);
};
const labels = (s: GameState) => s.pending!.options.map(o => o.label);
const G = 'mee-9', R = 'mee-10', P = 'mee-13', M = 'mee-16';
const DIPPLIN = ['sv06-17', 'sv06-18'], FESTIVAL = 'sv06-149';

describe('the new decks', () => {
  it('are 60 cards, at most 4 of a card bar Basic Energy, and fully simulated', () => {
    for (const n of DECK_NAMES) {
      const d = DECKS[n];
      expect(d, n).toHaveLength(60);
      const count = new Map<string, number>();
      for (const k of d) count.set(k, (count.get(k) ?? 0) + 1);
      expect([...count].filter(([k, c]) => c > 4 && !k.startsWith('mee-')), n).toEqual([]);
      expect(unsupported(d), n).toEqual([]);
    }
  });

  it('play whole games against every deck, keeping all 60 cards each, and sample worlds mid-game', () => {
    const names = Object.keys(DECKS);
    for (const a of names) for (const b of names) for (let seed = 1; seed <= 2; seed++) {
      const s = newGame({ deckA: DECKS[a], deckB: DECKS[b], seed: seed * 31 + a.length });
      const ag = seed % 2 ? [randomAgent(seed), randomAgent(seed + 9)] : [scriptedAgent(seed), scriptedAgent(seed + 9)];
      let n = 0;
      while (s.result === null) {
        step(s, ag[s.pending!.player](s, s.pending!));
        if (++n > 30_000) throw new Error(`runaway ${a} v ${b}`);
        if (s.pending?.kind !== 'main') continue;
        for (const p of [0, 1] as const) {
          const pl = s.p[p];
          const all = [...pl.deck, ...pl.hand, ...pl.discard, ...pl.prizes, ...(pl.active ? cardsOf(pl.active) : []), ...pl.bench.flatMap(cardsOf), ...(s.stadium?.owner === p ? [s.stadium.uid] : [])];
          expect(new Set(all).size, `${a} v ${b}`).toBe(60);
        }
        if (n % 17 === 0) determinise(s, s.pending.player, n);
      }
    }
  });
});

describe('rules for the new cards', () => {
  it('Festival Lead attacks twice with Festival Grounds, after the opponent promotes', () => {
    const s = board({ a: DIPPLIN, b: ['me01-54'], benchA: [['sv06-14'], ['sv06-14']], benchB: [['me01-54']], energyA: [G], stadium: FESTIVAL });
    pick(s, 'Attack: Do the Wave'); // 40 to Abra (50 HP): no Knock Out yet
    expect(s.pending!.kind).toBe('attackAgain');
    pick(s, 'Attack again: Do the Wave'); // 40 more Knocks it Out
    expect(s.p[0].prizes).toHaveLength(5);
    expect(s.pending!.kind).toBe('promote');

    // Without Festival Grounds, one attack.
    const t = board({ a: DIPPLIN, b: ['me01-54'], benchA: [['sv06-14']], benchB: [['me01-54']], energyA: [G] });
    pick(t, 'Attack: Do the Wave');
    expect(t.cur).toBe(1);
  });

  it('Festival Lead: a Knock Out with the first attack lets the second hit the new Active', () => {
    const s = board({ a: DIPPLIN, b: ['me01-54'], benchA: [['sv06-14'], ['sv06-14'], ['sv06-14']], benchB: [['me01-54']], energyA: [G], stadium: FESTIVAL });
    pick(s, 'Attack: Do the Wave'); // 60 Knocks Out Abra
    expect(s.pending!.kind).toBe('promote');
    pick(s, /Abra/);
    pick(s, 'Attack again: Do the Wave');
    expect(s.p[0].prizes).toHaveLength(4);
  });

  it('Area Zero Underdepths gives a Bench of 8 with a Tera Pokémon, and trims it when it goes', () => {
    const bench = Array.from({ length: 5 }, () => ['me01-54']);
    const s = board({ a: ['sv06-25'], b: ['me01-54'], benchA: bench, hand: ['me01-54', 'sv08-56'], stadium: 'sv07-131' });
    expect(labels(s)).toContain('Bench Abra');
    pick(s, 'Bench Abra');
    pick(s, 'Bench Chien-Pao');
    pick(s, 'Yes'); // Snow Sink discards Area Zero Underdepths
    expect(s.pending!.kind).toBe('benchTrim');
    step(s, [0, 1]);
    expect(s.p[0].bench).toHaveLength(5);
  });

  it("Iron Thorns ex in the Active Spot turns off Rule Box Pokémon's Abilities, Legendary Pyroduct Evolution ones'", () => {
    const s = board({ a: ['me01-104'], b: ['sv06-77'] });
    expect(labels(s).some(l => l.startsWith('Use Run Errand'))).toBe(false);
    const t = board({ a: ['me01-104'], b: ['me01-54'] });
    expect(labels(t).some(l => l.startsWith('Use Run Errand'))).toBe(true);
    const u = board({ a: ['sv05-113', 'sv05-114'], b: ['me01-54'], stadium: 'me06-95' });
    expect(labels(u).some(l => l.startsWith('Use Metal Maker'))).toBe(false);
  });

  it('Skyliner and Air Balloon lower Retreat Costs', () => {
    const s = board({ a: ['me01-104'], b: ['me01-54'], benchA: [['sv08-76']] });
    expect(retreatCost(s, s.p[0].active!)).toBe(0);
    const t = board({ a: ['me01-104'], b: ['me01-54'], toolA: 'me02.5-181' });
    expect(retreatCost(t, t.p[0].active!)).toBe(1);
  });

  it("protects the Bench: Shaymin's Flower Curtain, Rabsca's Spherical Shield, Battle Cage", () => {
    // Fezandipiti ex's Cruel Arrow at a Benched Abra: stopped by the opponent's Shaymin.
    const s = board({ a: ['me02.5-142'], b: ['me01-54'], benchB: [['me01-54'], ['sv10-10']], energyA: [P, P, P] });
    pick(s, 'Attack: Cruel Arrow');
    pick(s, /Abra \(Bench 1\)/);
    expect(s.p[1].bench[0].dmg).toBe(0);
    // Battle Cage stops counters from the opponent's attacks on the Bench: Phantom Dive puts none there.
    const t = board({ a: ['sv06-128', 'sv06-129', 'sv06-130'], b: ['me01-54'], benchB: [['sv09-120']], energyA: [R, P], stadium: 'me02-85' });
    pick(t, 'Attack: Phantom Dive');
    while (t.pending?.kind === 'counter') pick(t, /./);
    expect(t.p[1].bench[0].dmg).toBe(0);
  });

  it("Fairy Zone makes the opponent's Dragon Pokémon weak to Psychic", () => {
    const s = board({ a: ['me01-54'], b: ['sv06-128'], benchA: [['sv09-56']], energyA: [P] });
    pick(s, 'Attack: Teleportation Attack');
    expect(s.p[1].active!.dmg).toBe(20);
  });

  it('changes HP: Growing Grass Energy +20, Gravity Mountain -30 for Stage 2', () => {
    const s = board({ a: ['sv06-14'], b: ['me01-54', 'me01-55', 'me01-56'], energyA: ['me03-86'], stadium: 'sv08-177' });
    expect(hpOf(s, s.p[0].active!)).toBe(90);
    expect(hpOf(s, s.p[1].active!)).toBe(110);
  });

  it("Lillie's Pearl: 1 fewer Prize card when a Lillie's Pokémon is Knocked Out by an attack", () => {
    const s = board({ a: ['me01-104'], b: ['sv09-56'], benchB: [['me01-54']], energyA: [R, R, R], toolB: 'sv09-151' });
    s.p[1].active!.dmg = 180;
    pick(s, 'Attack: Rapid-Fire Combo');
    expect(s.p[0].prizes).toHaveLength(5);
  });

  it('Rare Candy evolves a Basic into Stage 2 and Psychic Draw triggers', () => {
    const s = board({ a: ['me01-54'], b: ['sv06-14'], hand: ['me01-125', 'me01-56'] });
    pick(s, 'Play Rare Candy');
    pick(s, /Alakazam onto Abra/);
    expect(s.pending!.prompt).toMatch(/Psychic Draw \(draw 3/);
    const before = s.p[0].hand.length;
    pick(s, 'Yes');
    expect(s.p[0].hand.length).toBe(before + 3);
    expect(s.p[0].active!.stack).toHaveLength(2);
  });

  it('Telepathic Psychic Energy benches Basic Psychic Pokémon; Enriching Energy draws 4', () => {
    const s = board({ a: ['me01-54'], b: ['sv06-14'], hand: ['me03-88'], deckA: DECKS.alakazam });
    pick(s, 'Attach Telepathic Psychic Energy to Abra (Active)');
    expect(s.pending!.kind).toBe('search');
    expect(s.pending!.options.every(o => /Abra|Lillie's Clefairy ex|Fezandipiti ex/.test(o.label))).toBe(true);
    const t = board({ a: ['me01-54'], b: ['sv06-14'], hand: ['sv08-191'] });
    pick(t, /Attach Enriching Energy/);
    expect(t.p[0].hand).toHaveLength(4);
  });

  it('Excited Dive benches Talonflame ex from the hand with a Colorless Mega Pokémon ex in play', () => {
    const s = board({ a: ['me01-104'], b: ['sv06-14'], hand: ['me06-88'] });
    pick(s, 'Use Excited Dive (Talonflame ex in your hand)');
    expect(s.p[0].bench.map(m => s.keys[m.stack[0]])).toEqual(['me06-88']);
    const t = board({ a: ['me01-54'], b: ['sv06-14'], hand: ['me06-88'] });
    expect(labels(t).some(l => l.includes('Excited Dive'))).toBe(false);
  });

  it('Mist Energy blocks effects of attacks; Protect Charge takes 30 off', () => {
    // Wellspring Mask Ogerpon ex's Sob can't stop a Pokémon with Mist Energy retreating.
    const t = board({ a: ['sv06-64'], b: ['sv06-128'], energyA: [G], energyB: ['sv05-161'] });
    pick(t, 'Attack: Sob');
    expect(t.p[1].active!.noRetreatTurn).toBeUndefined();
    const u = board({ a: ['sv10.5b-67'], b: ['sv06-14'], energyA: [M, M, M] });
    pick(u, 'Attack: Protect Charge');
    expect(u.p[0].active!.guardTurn).toBe(4);
  });

  it('Brave Bangle and Gladion\'s Final Battle add damage for attackers without a Rule Box', () => {
    const s = board({ a: ['sv06-14'], b: ['me01-104'], energyA: [G], toolA: 'sv10.5w-80', hand: ['me05-77'] });
    pick(s, "Play Gladion's Final Battle");
    pick(s, 'Attack: Smash Kick');
    expect(s.p[1].active!.dmg).toBe(10 + 30 + 80);
  });

  it('Metal Maker puts the rest on the bottom, and the sampler keeps that bottom', () => {
    const s = board({ a: ['sv05-113', 'sv05-114'], b: ['sv06-14'], deckTop: [M, M, 'me01-130', 'me01-114'] });
    pick(s, 'Use Metal Maker (Metang (Active))');
    step(s, [0, 1]);
    pick(s, /Active/);
    pick(s, /Active/);
    expect(s.p[0].active!.energy).toHaveLength(2);
    const ob = observe(s, 0);
    expect([...ob.bottom].sort()).toEqual(["Boss's Orders", 'Switch']);
    const d = determinise(s, 0, 5);
    expect(d.p[0].deck.slice(-2)).toEqual(s.p[0].deck.slice(-2));
  });

  it('Special Red Card puts their hand on the bottom of their deck and they draw 3', () => {
    const s = board({ a: ['sv06-14'], b: ['me01-54'], hand: ['me04-82'] });
    s.p[1].prizes.splice(0, 3);
    s.p[1].hand = s.p[1].deck.splice(0, 5);
    const hand = [...s.p[1].hand];
    s.pending = null;
    run(s);
    pick(s, 'Play Special Red Card');
    expect(s.p[1].hand).toHaveLength(3);
    expect([...s.p[1].deck.slice(-5)].sort()).toEqual([...hand].sort());
  });
});

describe('rules the rules check caught', () => {
  it("Ruler's Roar may find no Energy: the looked-at cards aren't revealed", () => {
    const s = board({ a: ['me01-104'], b: ['me01-54'], hand: ['me06-84'], deckTop: [R, R, 'sv07-135', 'sv07-135'], deckA: DECKS.kangaskhanRayquaza });
    const deck = s.p[0].deck.length;
    pick(s, 'Bench Mega Rayquaza ex');
    step(s, [s.pending!.options.findIndex(o => /yes/i.test(o.label))]);
    expect(s.pending!.min).toBe(0);
    step(s, []);
    expect(s.p[0].bench[0].energy).toEqual([]);
    expect(s.p[0].deck).toHaveLength(deck); // all four went to the bottom
  });

  it('Glass Trumpet counts Terapagos ex as a Tera Pokémon', () => {
    const s = board({ a: ['me01-104'], b: ['me01-54'], benchA: [['sv07-128'], ['me03-62']], hand: ['sv07-135'], deckA: DECKS.kangaskhanRayquaza });
    s.p[0].discard.push(s.keys.push(R) - 1);
    s.pending!.options = mainOptions(s);
    expect(labels(s)).toContain('Play Glass Trumpet');
  });
});

// Found by the rules check against real games (scripts/sim-rules-check.ts).
describe('rules check fixes', () => {
  it('Jamming Tower switches Pokémon Tools off', () => {
    const cape = board({ a: ['me01-104'], b: ['me01-54'], toolA: 'sv05-152' });
    const jammed = board({ a: ['me01-104'], b: ['me01-54'], toolA: 'sv05-152', stadium: 'sv06-153' });
    expect(hpOf(cape, cape.p[0].active!) - hpOf(jammed, jammed.p[0].active!)).toBe(100);
  });

  it('reads an unsimulated older attack by its text: Chi-Yu’s Allure is Rapid Draw', () => {
    expect(ALIASES.get('Allure')).toMatch(/Rapid Draw/);
    const s = board({ a: ['sv06-39'], b: ['me01-54'], energyA: [R], deckTop: ['sv07-135', 'sv07-135'] });
    const hand = s.p[0].hand.length;
    pick(s, 'Attack: Allure');
    expect(s.p[0].hand.length).toBe(hand + 2);
  });

  it("Mew ex's Teleportation Burst may switch (min 0)", () => {
    const s = board({ a: ['30th-66'], b: ['me01-54'], benchA: [['me01-104']], energyA: [P] });
    pick(s, 'Attack: Teleportation Burst');
    expect(s.pending!.min).toBe(0);
  });

  it('picks the printing with the most of the moves the log used', () => {
    // Memory Helix uses a Benched Koraidon ex's Orichalcum Fang, which no Mew ex printing has.
    expect(printingFor('Mew ex', ['Teleportation Burst', 'Orichalcum Fang'])).toBe('30th-66');
  });
});
