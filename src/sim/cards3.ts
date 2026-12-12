// Card effects for Avin's two Teal Mask Ogerpon ex lists of 2026-12-12 (docs/simulator.md, "Deck comparison"): Mega
// Venusaur ex with Meganium, and Mega Venusaur ex with Tera Orb and Regigigas. Same conventions as cards.ts: Trainers by
// name, Pokémon by Ability and attack name, numbers from the card data.
import { allRefs, distinct } from './cards';
import {
  ABILITIES, ATTACKS, TERA, TRAINERS, ask, card, defineCont, effectsBlocked, energyNames, heal, hit, inPlay, isBasicEnergy,
  leavePlay, monAt, monName, nameOf, opp, pickMon, refsOf, searchDeck, switchIn, toHandShown, where,
} from './engine';
import { energyType } from '../engine/cards';
import type { GameState, PlayerId } from './types';

const self = (s: GameState, p: PlayerId) => s.p[p].active;
const def = (s: GameState, p: PlayerId) => s.p[opp(p)].active;
/** Grass Energy a Pokémon has, as provided (Wild Growth counts a Basic Grass Energy twice). */
const grassOn = (s: GameState, p: PlayerId, ref = -1) => { const m = monAt(s.p[p], ref); return m ? energyNames(s, m).filter(n => energyType(n) === 'G').length : 0; };

// ================= Abilities =================

ABILITIES['Wild Growth'] = {}; // Meganium: passive, read by energyNames (engine.ts grassDoubled)

/** Each of `p`'s Pokémon's Basic Grass Energy, as [ref, uid]: one option per Pokémon (the copies are the same card). */
const grassSources = (s: GameState, p: PlayerId) => refsOf(s.p[p]).flatMap(r => {
  const u = monAt(s.p[p], r)!.energy.find(x => nameOf(s, x) === 'Basic Grass Energy');
  return u === undefined ? [] : [{ label: `Basic Grass Energy from ${monName(s, monAt(s.p[p], r)!)} (${where(r)})`, v: [r, u] }];
});
ABILITIES['Solar Transfer'] = { // Mega Venusaur ex: as often as you like, move a Basic Grass Energy between your Pokémon
  repeat: true,
  can: (s, p) => refsOf(s.p[p]).length > 1 && grassSources(s, p).length > 0,
  use: (s, p) => ask(s, { player: p, kind: 'energy', prompt: 'Solar Transfer: move which Basic Grass Energy?', options: grassSources(s, p), cont: { fn: 'solar2', d: p } }),
};
defineCont('solar2', (s, p: PlayerId, picks) => {
  const [r, u] = picks![0];
  pickMon(s, p, p, refsOf(s.p[p]).filter(x => x !== r), 'Solar Transfer: move it to which Pokémon?', { fn: 'solar3', d: [p, r, u] });
});
defineCont('solar3', (s, [p, r, u]: [PlayerId, number, number], picks) => {
  const from = monAt(s.p[p], r)!;
  from.energy.splice(from.energy.indexOf(u), 1);
  monAt(s.p[p], picks![0][0])!.energy.push(u);
});

// ================= Attacks =================

ATTACKS['Push Down'] = { // Bayleef: the opponent switches their Active Pokémon with a Benched one of their choice
  after: (s, p) => {
    const o = opp(p);
    const d = def(s, p);
    if (!d || !s.p[o].bench.length || effectsBlocked(s, p, d)) return;
    pickMon(s, o, o, s.p[o].bench.map((_, i) => i), 'Push Down: choose your new Active Pokémon', { fn: 'pushDown2', d: o });
  },
};
defineCont('pushDown2', (s, o: PlayerId, picks) => { if (picks!.length) switchIn(s, o, picks![0][0]); });

ATTACKS['Growl'] = { // Chikorita: the Defending Pokémon's attacks do 20 less next turn
  after: (s, p) => { const d = def(s, p); if (d && !effectsBlocked(s, p, d)) { d.weakTurn = s.turn + 1; d.weakBy = 20; } },
};
ATTACKS['Giant Bouquet'] = { base: (s, p) => 70 + 50 * grassOn(s, p) }; // Mega Meganium ex: 50 more per Grass Energy
ATTACKS['Jungle Dump'] = { always: true, after: (s, p) => { const m = self(s, p); if (m) heal(m, 30); } }; // Mega Venusaur ex
ATTACKS["Bug's Cannon"] = { // Genesect: 20 per Grass Energy on it, to any 1 of their Pokémon
  run: (s, p) => pickMon(s, p, opp(p), allRefs(s, opp(p)), "Bug's Cannon: damage which Pokémon?", { fn: 'cannon2', d: [p, 20 * grassOn(s, p)] }),
};
defineCont('cannon2', (s, [p, n]: [PlayerId, number], picks) => { if (picks!.length) hit(s, p, monAt(s.p[opp(p)], picks![0][0])!, n); });
ATTACKS['Mountain Stroll'] = { // Teal Mask Ogerpon: up to 2 Basic Energy into the hand
  run: (s, p) => searchDeck(s, p, 'Search your deck for up to 2 Basic Energy cards', c => isBasicEnergy(c), 2, { fn: 'searchToHand', d: p }),
};
ATTACKS['Ogre Comeback'] = { base: (s, p) => 20 + 20 * s.p[opp(p)].bench.length }; // Teal Mask Ogerpon
ATTACKS['Traverse Time'] = { // Celebi: up to 3 Grass Pokémon and Stadiums into the hand
  run: (s, p) => searchDeck(s, p, 'Search your deck for up to 3 Grass Pokémon and Stadium cards', c => (c.s === 'P' && c.ty === 'G') || (c.s === 'T' && c.k === 'Stadium'), 3, { fn: 'searchToHand', d: p }),
};
ATTACKS['Wood Hammer'] = { always: true, after: (s, p) => { const m = self(s, p); if (m) m.dmg += 30; } }; // Tapu Bulu
ATTACKS['Jewel Breaker'] = { base: (s, p) => { const d = def(s, p); return 100 + (d && TERA.has(monName(s, d)) ? 230 : 0); } }; // Regigigas

// ================= Trainers =================

const rodTargets = (s: GameState, p: PlayerId) => s.p[p].discard.filter(u => { const c = card(s, u); return c.s === 'P' || isBasicEnergy(c); });
TRAINERS['Max Rod'] = { // up to 5 Pokémon and Basic Energy from the discard pile into the hand
  can: (s, p) => rodTargets(s, p).length > 0,
  play: (s, p) => ask(s, {
    player: p, kind: 'recover', prompt: 'Max Rod: put up to 5 Pokémon and Basic Energy cards into your hand',
    options: distinct(s, rodTargets(s, p), 5), min: 1, max: Math.min(5, rodTargets(s, p).length), cont: { fn: 'discardToHand', d: p },
  }),
};
TRAINERS['Scoop Up Cyclone'] = { // 1 of your Pokémon and everything attached back to the hand
  can: (s, p) => inPlay(s.p[p]).length > 1,
  play: (s, p) => pickMon(s, p, p, allRefs(s, p), 'Scoop Up Cyclone: put which Pokémon into your hand?', { fn: 'cyclone2', d: p }),
};
defineCont('cyclone2', (s, p: PlayerId, picks) => {
  if (!picks!.length) return;
  toHandShown(s.p[p], leavePlay(s, p, monAt(s.p[p], picks![0][0])!));
});
