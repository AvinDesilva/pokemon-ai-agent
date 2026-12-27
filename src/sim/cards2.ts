// Card effects for the decks added 2026-12-01 (docs/simulator.md, "Decks"): Grookey / Dipplin festival, Mega
// Kangaskhan ex with Mega Rayquaza ex, Alakazam, Mega Excadrill ex with Metang, and Mega Kangaskhan ex with Ogerpon.
// Same conventions as cards.ts: Trainers by name, Pokémon by Ability and attack name, numbers from the card data.
import { energyType, type Attack, type Card, type PokemonCard } from '../engine/cards';
import { allRefs, benchRefs, distinct } from './cards';
import {
  ABILITIES, ATTACKS, ENERGY_ON_ATTACH, K, TERA, TRAINERS, abilitiesWork, ask, benchMax, card, defineCont, draw,
  effectsBlocked, energyNames, energyUnits, evolve, flip, heal, hasRuleBox, hit, inPlay, isBasicEnergy, isBasicPokemon, isFirstTurnOf,
  log, lookAtDeck, notePublic, monAt, monCard, monLabel, monName, nameOf, opp, pickMon, putCounters, putOnBench, refsOf,
  removeFromDeck, removeFromHand, searchDeck, shuffle, switchIn, toHandShown, top, where, yesNo,
} from './engine';
import type { GameState, Option, PlayerId } from './types';

// ---------- Helpers ----------

const named = (s: GameState, uids: number[], name: string) => uids.filter(u => nameOf(s, u) === name);
const isType = (c: Card, ty: string) => c.s === 'P' && c.ty === ty;
const findMon = (s: GameState, p: PlayerId, uid: number) => inPlay(s.p[p]).find(m => top(m) === uid);
const roomOnBench = (s: GameState, p: PlayerId) => benchMax(s, p) - s.p[p].bench.length;

/** What a deck search may take, by name, so multi-part searches can keep their steps as data. */
const PRED: Record<string, [string, (c: Card) => boolean]> = {
  basic: ['a Basic Pokémon', c => isBasicPokemon(c)],
  stage1: ['a Stage 1 Pokémon', c => c.s === 'P' && c.st === 1],
  stage2: ['a Stage 2 Pokémon', c => c.s === 'P' && c.st === 2],
  evolution: ['an Evolution Pokémon', c => c.s === 'P' && c.st > 0],
  energy: ['an Energy card', c => c.s === 'E'],
  item: ['an Item card', c => c.s === 'T' && c.k === 'Item'],
  tool: ['a Pokémon Tool card', c => c.s === 'T' && c.k === 'Pokémon Tool'],
  supporter: ['a Supporter card', c => c.s === 'T' && c.k === 'Supporter'],
  stadium: ['a Stadium card', c => c.s === 'T' && c.k === 'Stadium'],
  basicFire: ['a Basic Fire Energy card', c => c.n === 'Basic Fire Energy'],
  basicLightning: ['a Basic Lightning Energy card', c => c.n === 'Basic Lightning Energy'],
};

/** Searches the deck for one card of each kind in `steps` (PRED names), reveals them, then shuffles once. */
function searchSeq(s: GameState, p: PlayerId, steps: string[]) {
  lookAtDeck(s, p);
  K.seq(s, [p, steps]);
}
defineCont('seq', (s, [p, steps]: [PlayerId, string[]]) => {
  if (!steps.length) { shuffle(s, s.p[p].deck); return; }
  const [label, ok] = PRED[steps[0]];
  const options = distinct(s, s.p[p].deck.filter(u => ok(card(s, u))));
  if (!options.length) { K.seq(s, [p, steps.slice(1)]); return; }
  ask(s, { player: p, kind: 'search', prompt: `Search your deck for ${label}`, options, min: 0, max: 1, cont: { fn: 'seq2', d: [p, steps] } });
});
defineCont('seq2', (s, [p, steps]: [PlayerId, string[]], picks) => {
  for (const [u] of picks!) { removeFromDeck(s.p[p], u); toHandShown(s.p[p], [u]); }
  K.seq(s, [p, steps.slice(1)]);
});

/** A search whose cards go into the hand without being shown ("search your deck for a card"). */
defineCont('searchToHandHidden', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  for (const [u] of picks!) { removeFromDeck(pl, u); pl.hand.push(u); }
  shuffle(s, pl.deck);
});

/** Puts Basic Pokémon from the deck onto the Bench, up to the room there. */
function deckToBench(s: GameState, p: PlayerId, prompt: string, ok: (c: Card) => boolean, max: number) {
  const n = Math.min(max, roomOnBench(s, p));
  if (n <= 0) { lookAtDeck(s, p); shuffle(s, s.p[p].deck); return; }
  searchDeck(s, p, prompt, c => isBasicPokemon(c) && ok(c), n, { fn: 'toBench', d: p });
}

/** Looks at the top `n` cards; the player may take up to `max` matching ones (revealed); the deck is then shuffled. */
function lookTop(s: GameState, p: PlayerId, n: number, max: number, prompt: string, ok: (c: Card) => boolean) {
  const pl = s.p[p];
  const options = distinct(s, pl.deck.slice(0, n).filter(u => ok(card(s, u))), max);
  if (!options.length) { shuffle(s, pl.deck); return; }
  ask(s, { player: p, kind: 'search', prompt, options, min: 0, max: Math.min(max, options.length), cont: { fn: 'searchToHand', d: p } });
}

/** Takes the top `n` cards out to look at; `toBottom` shuffles the rest and puts them under the deck. */
const takeTop = (s: GameState, p: PlayerId, n: number) => s.p[p].deck.splice(0, n);
function toBottom(s: GameState, p: PlayerId, uids: number[]) {
  const rest = [...uids];
  shuffle(s, rest);
  s.p[p].deck.push(...rest);
  s.p[p].bottom.push(...rest);
}

/** Every Basic Energy attached to a player's Pokémon, as options [ref, uid]. */
const basicEnergyOn = (s: GameState, p: PlayerId): Option[] =>
  refsOf(s.p[p]).flatMap(r => monAt(s.p[p], r)!.energy.filter(u => isBasicEnergy(card(s, u))).map(u => ({ label: `${nameOf(s, u)} on ${monLabel(s, s.p[p], r)}`, v: [r, u] })));

// ================= Abilities =================

// Passive Abilities: the rules apply them where they matter (engine.ts: hit, retreatCost, abilitiesWork, trainerCan,
// effectsBlocked; Festival Lead in attack()).
for (const n of ['Festival Lead', 'Spherical Shield', 'Flower Curtain', 'Skyliner', 'Initialization', 'Fairy Zone', 'ACE Nullifier']) ABILITIES[n] = {};

ABILITIES['Boom Boom Groove'] = { // Thwackey: if your Active Pokémon has Festival Lead, search for any card
  can: (s, p) => {
    const a = s.p[p].active;
    return !!a && s.p[p].deck.length > 0 && (monCard(s, a).ab ?? []).some(x => x.n === 'Festival Lead') && abilitiesWork(s, a);
  },
  use: (s, p) => searchDeck(s, p, 'Boom Boom Groove: search your deck for a card', () => true, 1, { fn: 'searchToHandHidden', d: p }),
};

ABILITIES['Run Errand'] = { // Mega Kangaskhan ex: in the Active Spot, draw 2
  onePerPlayer: 'Run Errand',
  can: (s, p, ref) => ref < 0 && s.p[p].deck.length > 0,
  use: (s, p) => { draw(s, p, 2); },
};

ABILITIES["Ruler's Roar"] = { // Mega Rayquaza ex: when benched from the hand, attach a Basic Energy from the top 4
  onBench: (s, p, ref) => {
    if (!s.p[p].deck.length) return;
    yesNo(s, p, "Use Ruler's Roar (attach a Basic Energy from the top 4 cards of your deck)?", { fn: 'roar2', d: [p, top(s.p[p].bench[ref])] });
  },
};
defineCont('roar2', (s, [p, uid]: [PlayerId, number], picks) => {
  if (!picks![0][0]) return;
  const look = takeTop(s, p, 4);
  const options = distinct(s, look.filter(u => isBasicEnergy(card(s, u))));
  if (!options.length) { toBottom(s, p, look); return; }
  // The looked-at cards aren't revealed, so finding one is optional (rules: a player may fail to find a card in a search
  // the opponent can't check). The rules check caught this: real players sometimes attach nothing.
  ask(s, { player: p, kind: 'energy', prompt: "Ruler's Roar: attach which Basic Energy?", options, min: 0, max: 1, cont: { fn: 'roar3', d: [p, uid, look] } });
});
defineCont('roar3', (s, [p, uid, look]: [PlayerId, number, number[]], picks) => {
  const e = picks![0]?.[0];
  if (e !== undefined) findMon(s, p, uid)!.energy.push(e);
  toBottom(s, p, look.filter(u => u !== e));
});

ABILITIES['Excited Dive'] = { // Talonflame ex: from the hand onto the Bench, with a Colorless Mega Evolution Pokémon ex in play
  fromHand: {
    can: (s, p) => roomOnBench(s, p) > 0 && inPlay(s.p[p]).some(m => { const c = monCard(s, m); return c.n.startsWith('Mega ') && hasRuleBox(c.n) && c.ty === 'C'; }),
    use: (s, p, uid) => { removeFromHand(s.p[p], uid); putOnBench(s, p, uid, false); },
  },
};

const ethansOnBench = (s: GameState, p: PlayerId) => benchRefs(s, p, m => monName(s, m).startsWith("Ethan's "));
ABILITIES['Golden Flame'] = { // Ethan's Ho-Oh ex: up to 2 Basic Fire Energy from the hand to a Benched Ethan's Pokémon
  can: (s, p) => named(s, s.p[p].hand, 'Basic Fire Energy').length > 0 && ethansOnBench(s, p).length > 0,
  use: (s, p) => pickMon(s, p, p, ethansOnBench(s, p), "Golden Flame: attach to which Benched Ethan's Pokémon?", { fn: 'golden2', d: p }),
};
defineCont('golden2', (s, p: PlayerId, picks) => {
  const fire = named(s, s.p[p].hand, 'Basic Fire Energy');
  ask(s, { player: p, kind: 'energy', prompt: 'Attach how many Basic Fire Energy?', options: distinct(s, fire, 2), min: 1, max: Math.min(2, fire.length), cont: { fn: 'golden3', d: [p, picks![0][0]] } });
});
defineCont('golden3', (s, [p, ref]: [PlayerId, number], picks) => {
  for (const [u] of picks!) { removeFromHand(s.p[p], u); monAt(s.p[p], ref)!.energy.push(u); }
});

ABILITIES['Psychic Draw'] = { // Kadabra (2) and Alakazam (3): when played from the hand to evolve
  onEvolve: (s, p, ref) => {
    if (!s.p[p].deck.length) return;
    const n = monCard(s, monAt(s.p[p], ref)!).st === 2 ? 3 : 2;
    yesNo(s, p, `Use Psychic Draw (draw ${n} cards)?`, { fn: 'psyDraw', d: [p, n] });
  },
};
defineCont('psyDraw', (s, [p, n]: [PlayerId, number], picks) => { if (picks![0][0]) draw(s, p, n); });

ABILITIES['Metal Maker'] = { // Metang: attach any Basic Metal Energy from the top 4 to your Pokémon
  can: (s, p) => s.p[p].deck.length > 0,
  use: (s, p) => {
    const look = takeTop(s, p, 4);
    const metal = named(s, look, 'Basic Metal Energy');
    if (!metal.length) { toBottom(s, p, look); return; }
    ask(s, { player: p, kind: 'energy', prompt: 'Metal Maker: attach which Basic Metal Energy?', options: metal.map(u => ({ label: nameOf(s, u), v: [u] })), min: 0, max: metal.length, cont: { fn: 'mm2', d: [p, look] } });
  },
};
defineCont('mm2', (s, [p, look]: [PlayerId, number[]], picks) => {
  const got = picks!.map(x => x[0]);
  toBottom(s, p, look.filter(u => !got.includes(u)));
  K.mmNext(s, [p, got]);
});
defineCont('mmNext', (s, [p, left]: [PlayerId, number[]]) => {
  if (!left.length) return;
  pickMon(s, p, p, refsOf(s.p[p]), `Attach ${nameOf(s, left[0])} to which Pokémon?`, { fn: 'mmPut', d: [p, left] });
});
defineCont('mmPut', (s, [p, left]: [PlayerId, number[]], picks) => {
  monAt(s.p[p], picks![0][0])!.energy.push(left[0]);
  K.mmNext(s, [p, left.slice(1)]);
});

ABILITIES['Metallic Signal'] = { // Genesect ex: up to 2 Evolution Metal Pokémon
  can: (s, p) => s.p[p].deck.length > 0,
  use: (s, p) => searchDeck(s, p, 'Search your deck for up to 2 Evolution Metal Pokémon', c => isType(c, 'M') && c.s === 'P' && c.st > 0, 2, { fn: 'searchToHand', d: p }),
};

ABILITIES['Teal Dance'] = { // Teal Mask Ogerpon ex: a Basic Grass Energy from the hand to this Pokémon, then draw 1
  can: (s, p) => named(s, s.p[p].hand, 'Basic Grass Energy').length > 0,
  use: (s, p, ref) => {
    const u = named(s, s.p[p].hand, 'Basic Grass Energy')[0];
    removeFromHand(s.p[p], u);
    monAt(s.p[p], ref)!.energy.push(u);
    draw(s, p, 1);
  },
};

ABILITIES['Snow Sink'] = { // Chien-Pao: when benched from the hand, may discard a Stadium in play
  onBench: (s, p) => { if (s.stadium) yesNo(s, p, `Use Snow Sink (discard ${nameOf(s, s.stadium.uid)})?`, { fn: 'snow2', d: p }); },
};
defineCont('snow2', (s, _p: PlayerId, picks) => {
  if (!picks![0][0] || !s.stadium) return;
  s.p[s.stadium.owner].discard.push(s.stadium.uid);
  s.stadium = null;
});

ABILITIES['Rapid Vernier'] = { // Iron Leaves ex: when benched from the hand, may switch in and move Energy to it
  onBench: (s, p, ref) => yesNo(s, p, 'Use Rapid Vernier (switch it into the Active Spot)?', { fn: 'vernier2', d: [p, top(s.p[p].bench[ref])] }),
};
defineCont('vernier2', (s, [p, uid]: [PlayerId, number], picks) => {
  if (!picks![0][0]) return;
  const pl = s.p[p];
  switchIn(s, p, pl.bench.indexOf(findMon(s, p, uid)!));
  const options = pl.bench.flatMap((m, i) => m.energy.map(u => ({ label: `${nameOf(s, u)} from ${monName(s, m)} (${where(i)})`, v: [i, u] })));
  if (!options.length) return;
  ask(s, { player: p, kind: 'energy', prompt: 'Move which Energy to Iron Leaves ex?', options, min: 0, max: options.length, cont: { fn: 'vernier3', d: p } });
});
defineCont('vernier3', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  for (const [i, u] of picks!) { const m = pl.bench[i]; m.energy.splice(m.energy.indexOf(u), 1); pl.active!.energy.push(u); }
});

// ================= Attacks =================

const self = (s: GameState, p: PlayerId) => s.p[p].active;
const def = (s: GameState, p: PlayerId) => s.p[opp(p)].active;
const recoil = (n: number) => ({ always: true, after: (s: GameState, p: PlayerId) => { const m = self(s, p); if (m) m.dmg += n; } });
const cantAttackNextTurn = { always: true, after: (s: GameState, p: PlayerId) => { const m = self(s, p); if (m) m.noAttackTurn = s.turn + 2; } };

// Attacks the simulator knows by name: other Pokémon print the same name with other numbers ("Draw a card." on Noibat,
// "Draw 2 cards." on Seaking), so the numbers come from the attacking card's own text (found by the rules check's audit).
const textNum = (atk: Attack, re: RegExp, fallback: number) => { const m = re.exec(atk.t ?? ''); return m ? (m[1] === 'a' || m[1] === 'an' ? 1 : parseInt(m[1], 10)) : fallback; };
ATTACKS['Do the Wave'] = { // Dipplin: 20 for each Benched Pokémon (Cinccino: 20 + 20 more for each)
  base: (s, p, atk) => (atk.d.endsWith('+') ? parseInt(atk.d, 10) : 0) + textNum(atk, /(\d+) (?:more )?damage for each/, 20) * s.p[p].bench.length,
};
ATTACKS['Tumbling Attack'] = { base: s => 10 + (flip(s) ? 20 : 0) }; // Applin
ATTACKS['Whirlpool'] = { // Goldeen: flip, if heads discard an Energy from their Active Pokémon
  after: (s, p, atk) => {
    const d = def(s, p);
    if (!d || !d.energy.length || (/flip a coin/i.test(atk.t ?? '') && !flip(s))) return; // Floatzel's doesn't flip
    ask(s, { player: p, kind: 'discardEnergy', prompt: "Discard which Energy from your opponent's Active Pokémon?", options: distinct(s, d.energy), cont: { fn: 'whirl2', d: p } });
  },
};
defineCont('whirl2', (s, p: PlayerId, picks) => {
  const o = s.p[opp(p)];
  const u = picks![0][0];
  o.active!.energy.splice(o.active!.energy.indexOf(u), 1);
  o.discard.push(u);
});
ATTACKS['Find a Friend'] = { run: (s, p, atk) => searchDeck(s, p, 'Search your deck for a Pokémon', c => c.s === 'P', textNum(atk, /up to (\d+) Pok/, 1), { fn: 'searchToHand', d: p }) }; // Applin (Zweilous: up to 2)
ATTACKS['Rapid Draw'] = { always: true, after: (s, p, atk) => { draw(s, p, textNum(atk, /Draw (a|\d+) cards?/, 2)); } }; // Seaking (Noibat: a card)
ATTACKS['Slight Intrusion'] = recoil(10); // Rellor
ATTACKS['Iron Tackle'] = recoil(10); // Beldum
ATTACKS['Psychic'] = { base: (s, p, atk) => (parseInt(atk.d, 10) || 0) + textNum(atk, /(\d+) more damage for each Energy/, 30) * energyUnits(s, def(s, p)) }; // Rabsca (Alakazam: 50 more)
ATTACKS['Rapid-Fire Combo'] = { base: s => { let n = 200; while (flip(s)) n += 50; return n; } }; // Mega Kangaskhan ex
ATTACKS['Storm Emerald'] = { // Mega Rayquaza ex: 50 for each Fire and Lightning Energy on your Pokémon
  base: (s, p) => 50 * inPlay(s.p[p]).flatMap(m => energyNames(s, m)).filter(n => ['R', 'L'].includes(energyType(n))).length,
};
ATTACKS['Talon Hunt'] = { // Talonflame ex: may search for up to 2 cards
  always: true,
  after: (s, p) => { if (s.p[p].deck.length) searchDeck(s, p, 'Talon Hunt: search your deck for up to 2 cards', () => true, 2, { fn: 'searchToHandHidden', d: p }); },
};
ATTACKS['Eon Blade'] = cantAttackNextTurn; // Latias ex
ATTACKS['Prism Edge'] = cantAttackNextTurn; // Iron Leaves ex
ATTACKS['Shining Feathers'] = { always: true, after: (s, p) => { for (const m of inPlay(s.p[p])) heal(m, 50); } }; // Ethan's Ho-Oh ex
ATTACKS['Volt Cyclone'] = { // Iron Thorns ex: move an Energy from this Pokémon to a Benched one
  always: true,
  after: (s, p) => {
    const m = self(s, p);
    if (!m || !m.energy.length || !s.p[p].bench.length) return;
    ask(s, { player: p, kind: 'energy', prompt: 'Volt Cyclone: move which Energy?', options: distinct(s, m.energy), cont: { fn: 'volt2', d: p } });
  },
};
defineCont('volt2', (s, p: PlayerId, picks) => pickMon(s, p, p, benchRefs(s, p), 'Move it to which Benched Pokémon?', { fn: 'volt3', d: [p, picks![0][0]] }));
defineCont('volt3', (s, [p, u]: [PlayerId, number], picks) => {
  const m = s.p[p].active!;
  m.energy.splice(m.energy.indexOf(u), 1);
  s.p[p].bench[picks![0][0]].energy.push(u);
});
const switchSelf = { // Teleportation Attack (Abra), Trading Places (Dunsparce), Teleportation Burst (Mew ex: "you may")
  always: true,
  after: (s: GameState, p: PlayerId, atk?: Attack) => {
    if (s.p[p].bench.length) pickMon(s, p, p, benchRefs(s, p), 'Switch with which Benched Pokémon?', { fn: 'switchOwn', d: p }, /you may switch/i.test(atk?.t ?? '') ? 0 : 1);
  },
};
defineCont('switchOwn', (s, p: PlayerId, picks) => { if (picks!.length) switchIn(s, p, picks![0][0]); });
ATTACKS['Teleportation Attack'] = switchSelf;
ATTACKS['Trading Places'] = switchSelf;
ATTACKS['Teleportation Burst'] = switchSelf;
ATTACKS['Powerful Hand'] = { // Alakazam: 2 damage counters on their Active Pokémon for each card in your hand
  run: (s, p) => { const d = def(s, p); if (d) putCounters(s, d, 2 * s.p[p].hand.length); },
};
ATTACKS['Full Moon Rondo'] = { base: s => 20 + 20 * (s.p[0].bench.length + s.p[1].bench.length) }; // Lillie's Clefairy ex
ATTACKS['Call for Family'] = { run: (s, p, atk) => { const n = textNum(atk, /up to (\d+) Basic/, 1); deckToBench(s, p, `Put up to ${n} Basic Pokémon onto your Bench`, () => true, n); } }; // Drilbur (Mimikyu: a Basic Pokémon)
ATTACKS['Protect Charge'] = { always: true, after: (s, p, atk) => { const m = self(s, p); if (m) { m.guardTurn = s.turn + 1; m.guardBy = textNum(atk, /takes (\d+) less damage/, 30); } } }; // Genesect ex (Cloyster: 80 less)
ATTACKS['Undermine'] = { // Mega Excadrill ex: discard the top 2 cards of their deck
  always: true,
  after: (s, p) => { const o = s.p[opp(p)]; o.discard.push(...o.deck.splice(0, 2)); o.top = o.top.filter(u => o.deck.includes(u)); },
};
ATTACKS['Maximum Drilling'] = { base: (s, p) => 200 + ((self(s, p)?.energy.length ?? 0) >= 5 ? 130 : 0) }; // Mega Excadrill ex
ATTACKS['Bounce Back'] = { // Metagross: their Active Pokémon goes to the Bench; they choose the new one
  after: (s, p) => { if (s.p[opp(p)].bench.length) pickMon(s, opp(p), opp(p), benchRefs(s, opp(p)), 'Bounce Back: choose your new Active Pokémon', { fn: 'gust', d: p }); },
};
ATTACKS['Metallic Hammer'] = { // Metagross: may discard 3 Metal Energy for 150 more
  run: (s, p) => {
    if (named(s, self(s, p)!.energy, 'Basic Metal Energy').length >= 3) yesNo(s, p, 'Metallic Hammer: discard 3 Metal Energy for 150 more damage?', { fn: 'mhammer', d: p });
    else K.mhammer(s, p, [[0]]);
  },
};
defineCont('mhammer', (s, p: PlayerId, picks) => {
  const m = self(s, p)!;
  let dmg = 150;
  if (picks![0][0]) {
    for (const u of named(s, m.energy, 'Basic Metal Energy').slice(0, 3)) { m.energy.splice(m.energy.indexOf(u), 1); s.p[p].discard.push(u); }
    dmg += 150;
  }
  const d = def(s, p);
  if (d) hit(s, p, d, dmg);
});
ATTACKS['Sonic Ripper'] = { // Mega Skarmory ex: shuffle its Energy into the deck, 220 to any 1 of their Pokémon
  run: (s, p) => {
    const m = self(s, p)!;
    notePublic(s);
    s.p[p].deck.push(...m.energy);
    m.energy = [];
    shuffle(s, s.p[p].deck);
    pickMon(s, p, opp(p), allRefs(s, opp(p)), 'Sonic Ripper: 220 damage to which Pokémon?', { fn: 'ripper2', d: p });
  },
};
defineCont('ripper2', (s, p: PlayerId, picks) => { if (picks!.length) hit(s, p, monAt(s.p[opp(p)], picks![0][0])!, 220); });
// Counts Energy provided, so Wild Growth's doubled Grass counts 2 on each side (energyUnits).
ATTACKS['Myriad Leaf Shower'] = { base: (s, p) => 30 + 30 * (energyUnits(s, self(s, p)) + energyUnits(s, def(s, p))) }; // Teal Mask Ogerpon ex
ATTACKS['Sob'] = { after: (s, p) => { const d = def(s, p); if (d && !effectsBlocked(s, p, d)) d.noRetreatTurn = s.turn + 1; } }; // Wellspring Mask Ogerpon ex
ATTACKS['Torrential Pump'] = { // Wellspring Mask Ogerpon ex: may shuffle 3 Energy into the deck for 120 to a Benched Pokémon
  always: true,
  after: (s, p) => {
    const m = self(s, p);
    if (!m || m.energy.length < 3 || !s.p[opp(p)].bench.length) return;
    yesNo(s, p, 'Torrential Pump: shuffle 3 Energy into your deck to do 120 to a Benched Pokémon?', { fn: 'pump2', d: p });
  },
};
defineCont('pump2', (s, p: PlayerId, picks) => {
  if (!picks![0][0]) return;
  const m = self(s, p)!;
  ask(s, { player: p, kind: 'energy', prompt: 'Shuffle which 3 Energy into your deck?', options: m.energy.map(u => ({ label: nameOf(s, u), v: [u] })), min: 3, max: 3, cont: { fn: 'pump3', d: p } });
});
defineCont('pump3', (s, p: PlayerId, picks) => {
  const m = self(s, p)!;
  notePublic(s);
  for (const [u] of picks!) { m.energy.splice(m.energy.indexOf(u), 1); s.p[p].deck.push(u); }
  shuffle(s, s.p[p].deck);
  pickMon(s, p, opp(p), benchRefs(s, opp(p)), 'Torrential Pump: 120 damage to which Benched Pokémon?', { fn: 'pump4', d: p });
});
defineCont('pump4', (s, p: PlayerId, picks) => { if (picks!.length) hit(s, p, monAt(s.p[opp(p)], picks![0][0])!, 120); });
ATTACKS['Icicle Loop'] = { // Chien-Pao: an Energy from this Pokémon into your hand
  always: true,
  after: (s, p) => {
    const m = self(s, p);
    if (m?.energy.length) ask(s, { player: p, kind: 'energy', prompt: 'Icicle Loop: put which Energy into your hand?', options: distinct(s, m.energy), cont: { fn: 'icicle2', d: p } });
  },
};
defineCont('icicle2', (s, p: PlayerId, picks) => {
  const m = self(s, p)!;
  const u = picks![0][0];
  m.energy.splice(m.energy.indexOf(u), 1);
  toHandShown(s.p[p], [u]);
});
ATTACKS['Burst Roar'] = { // Raging Bolt ex: discard your hand, draw 6
  run: (s, p) => {
    notePublic(s);
    const pl = s.p[p];
    pl.discard.push(...pl.hand);
    pl.hand = [];
    pl.shown = [];
    draw(s, p, 6);
  },
};
ATTACKS['Bellowing Thunder'] = { // Raging Bolt ex: discard any Basic Energy from your Pokémon, 70 for each
  run: (s, p) => {
    const options = basicEnergyOn(s, p);
    ask(s, { player: p, kind: 'energy', prompt: 'Bellowing Thunder: discard which Basic Energy (70 damage each)?', options, min: 0, max: options.length, cont: { fn: 'thunder2', d: p } });
  },
};
defineCont('thunder2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  for (const [r, u] of picks!) { const m = monAt(pl, r)!; m.energy.splice(m.energy.indexOf(u), 1); pl.discard.push(u); }
  const d = def(s, p);
  if (d) hit(s, p, d, 70 * picks!.length);
});
ATTACKS['Orichalcum Fang'] = { base: (s, p) => 50 + (s.p[p].koTurn === s.turn - 1 ? 120 : 0) }; // Koraidon ex
ATTACKS['Impact Blow'] = { always: true, after: (s, p) => { const m = self(s, p); if (m) m.lockAttack = ['Impact Blow', s.turn + 2]; } }; // Koraidon ex

// ================= Trainers =================

const noop = () => {};
for (const n of ['Festival Grounds', 'Forest of Vitality', 'Legendary Pyroduct', 'Battle Cage', 'Gravity Mountain', 'Jamming Tower', 'Area Zero Underdepths', 'Air Balloon', 'Brave Bangle', "Lillie's Pearl"]) TRAINERS[n] = { play: noop };

TRAINERS["Gladion's Final Battle"] = {
  can: (s, p) => s.p[p].hand.length === 1, // only when it is the last card in the hand
  play: s => { s.flags.plainBoost += 80; },
};

TRAINERS['Secret Box'] = {
  can: (s, p) => s.p[p].hand.length >= 4, // this card and 3 others
  play: (s, p) => ask(s, { player: p, kind: 'discard', prompt: 'Secret Box: discard 3 cards', options: distinct(s, s.p[p].hand, 3), min: 3, max: 3, cont: { fn: 'sbox2', d: p } }),
};
defineCont('sbox2', (s, p: PlayerId, picks) => {
  for (const [u] of picks!) { removeFromHand(s.p[p], u); s.p[p].discard.push(u); }
  searchSeq(s, p, ['item', 'tool', 'supporter', 'stadium']);
});

TRAINERS['Kieran'] = {
  play: (s, p) => ask(s, {
    player: p, kind: 'mode', prompt: 'Kieran: choose 1',
    options: [...(s.p[p].bench.length ? [{ label: 'Switch your Active Pokémon with a Benched one', v: [0] }] : []), { label: '30 more damage to their Active Pokémon ex this turn', v: [1] }],
    cont: { fn: 'kieran2', d: p },
  }),
};
defineCont('kieran2', (s, p: PlayerId, picks) => {
  if (picks![0][0]) { s.flags.exBoost += 30; return; }
  pickMon(s, p, p, benchRefs(s, p), 'Switch in which Benched Pokémon?', { fn: 'switchOwn', d: p });
});

TRAINERS['Bug Catching Set'] = {
  play: (s, p) => lookTop(s, p, 7, 2, 'Bug Catching Set: take up to 2 Grass Pokémon and Basic Grass Energy', c => isType(c, 'G') || c.n === 'Basic Grass Energy'),
};
TRAINERS['Pokégear 3.0'] = {
  play: (s, p) => lookTop(s, p, 7, 1, 'Pokégear 3.0: take a Supporter', c => c.s === 'T' && c.k === 'Supporter'),
};

TRAINERS['Switch'] = {
  can: (s, p) => s.p[p].bench.length > 0,
  play: (s, p) => pickMon(s, p, p, benchRefs(s, p), 'Switch in which Benched Pokémon?', { fn: 'switchOwn', d: p }),
};

/** Shuffles up to `max` cards matching `ok` from the discard pile into the deck. */
function discardToDeck(name: string, ok: (c: Card) => boolean, max: number) {
  const targets = (s: GameState, p: PlayerId) => s.p[p].discard.filter(u => ok(card(s, u)));
  TRAINERS[name] = {
    can: (s, p) => targets(s, p).length > 0,
    play: (s, p) => ask(s, { player: p, kind: 'recover', prompt: `${name}: shuffle up to ${max} into your deck`, options: distinct(s, targets(s, p), max), min: 1, max: Math.min(max, targets(s, p).length), cont: { fn: 'discardToDeck', d: p } }),
  };
}
defineCont('discardToDeck', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  notePublic(s);
  for (const [u] of picks!) { pl.discard.splice(pl.discard.indexOf(u), 1); pl.deck.push(u); }
  shuffle(s, pl.deck);
});
discardToDeck('Sacred Ash', c => c.s === 'P', 5);
discardToDeck('Energy Recycler', c => isBasicEnergy(c), 5);

const lanaTargets = (s: GameState, p: PlayerId) => s.p[p].discard.filter(u => { const c = card(s, u); return (c.s === 'P' && !hasRuleBox(c.n)) || isBasicEnergy(c); });
TRAINERS["Lana's Aid"] = {
  can: (s, p) => lanaTargets(s, p).length > 0,
  play: (s, p) => ask(s, { player: p, kind: 'recover', prompt: "Lana's Aid: put up to 3 into your hand", options: distinct(s, lanaTargets(s, p), 3), min: 1, max: Math.min(3, lanaTargets(s, p).length), cont: { fn: 'discardToHand', d: p } }),
};
defineCont('discardToHand', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  for (const [u] of picks!) { pl.discard.splice(pl.discard.indexOf(u), 1); toHandShown(pl, [u]); }
});

TRAINERS['Energy Switch'] = {
  can: (s, p) => refsOf(s.p[p]).length > 1 && basicEnergyOn(s, p).length > 0,
  play: (s, p) => ask(s, { player: p, kind: 'energy', prompt: 'Energy Switch: move which Basic Energy?', options: basicEnergyOn(s, p), cont: { fn: 'eswitch2', d: p } }),
};
defineCont('eswitch2', (s, p: PlayerId, picks) => {
  const [r, u] = picks![0];
  pickMon(s, p, p, refsOf(s.p[p]).filter(x => x !== r), `Move ${nameOf(s, u)} to which Pokémon?`, { fn: 'eswitch3', d: [p, r, u] });
});
defineCont('eswitch3', (s, [p, r, u]: [PlayerId, number, number], picks) => {
  const from = monAt(s.p[p], r)!;
  from.energy.splice(from.energy.indexOf(u), 1);
  monAt(s.p[p], picks![0][0])!.energy.push(u);
});

TRAINERS['Adventure Lantern'] = { play: (s, p) => searchSeq(s, p, ['basicFire', 'basicLightning']) };
TRAINERS['Dawn'] = { play: (s, p) => searchSeq(s, p, ['basic', 'stage1', 'stage2']) };
TRAINERS['Hilda'] = { play: (s, p) => searchSeq(s, p, ['evolution', 'energy']) };
TRAINERS["Team Rocket's Petrel"] = { play: (s, p) => searchDeck(s, p, 'Search your deck for a Trainer card', c => c.s === 'T', 1, { fn: 'searchToHand', d: p }) };
TRAINERS["Team Rocket's Transceiver"] = {
  play: (s, p) => searchDeck(s, p, 'Search your deck for a Team Rocket Supporter', c => c.s === 'T' && c.k === 'Supporter' && c.n.includes('Team Rocket'), 1, { fn: 'searchToHand', d: p }),
};
TRAINERS["Brock's Scouting"] = {
  play: (s, p) => ask(s, {
    player: p, kind: 'mode', prompt: "Brock's Scouting: choose 1",
    options: [{ label: 'Up to 2 Basic Pokémon', v: [0] }, { label: '1 Evolution Pokémon', v: [1] }], cont: { fn: 'brock2', d: p },
  }),
};
defineCont('brock2', (s, p: PlayerId, picks) => {
  if (picks![0][0]) searchDeck(s, p, 'Search your deck for an Evolution Pokémon', c => c.s === 'P' && c.st > 0, 1, { fn: 'searchToHand', d: p });
  else searchDeck(s, p, 'Search your deck for up to 2 Basic Pokémon', c => isBasicPokemon(c), 2, { fn: 'searchToHand', d: p });
});
TRAINERS['Precious Trolley'] = {
  can: (s, p) => roomOnBench(s, p) > 0,
  play: (s, p) => deckToBench(s, p, 'Put any number of Basic Pokémon onto your Bench', () => true, 8),
};

TRAINERS["Ciphermaniac's Codebreaking"] = {
  can: (s, p) => s.p[p].deck.length > 0,
  play: (s, p) => searchDeck(s, p, 'Search your deck for 2 cards (they go on top of it)', () => true, 2, { fn: 'cipher2', d: p }, 2),
};
defineCont('cipher2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  const got = picks!.map(x => x[0]);
  for (const u of got) removeFromDeck(pl, u);
  shuffle(s, pl.deck);
  if (got.length < 2) { K.cipher3(s, p, [got]); return; }
  ask(s, { player: p, kind: 'order', prompt: 'Which card goes on top?', options: got.map(u => ({ label: nameOf(s, u), v: [u, got.find(x => x !== u)!] })), cont: { fn: 'cipher3', d: p } });
});
defineCont('cipher3', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  const order = picks![0];
  pl.deck.unshift(...order);
  pl.top = [...order];
});

const tera = (s: GameState, p: PlayerId) => inPlay(s.p[p]).some(m => TERA.has(monName(s, m)));
const colorlessBench = (s: GameState, p: PlayerId) => benchRefs(s, p, m => monCard(s, m).ty === 'C');
const discardBasics = (s: GameState, p: PlayerId) => s.p[p].discard.filter(u => isBasicEnergy(card(s, u)));
TRAINERS['Glass Trumpet'] = {
  can: (s, p) => tera(s, p) && colorlessBench(s, p).length > 0 && discardBasics(s, p).length > 0,
  play: (s, p) => {
    const refs = colorlessBench(s, p);
    ask(s, { player: p, kind: 'targets', prompt: 'Glass Trumpet: choose up to 2 Benched Colorless Pokémon', options: refs.map(r => ({ label: monLabel(s, s.p[p], r), v: [r] })), min: 1, max: Math.min(2, refs.length), cont: { fn: 'trumpet2', d: p } });
  },
};
defineCont('trumpet2', (s, p: PlayerId, picks) => K.trumpetNext(s, [p, picks!.map(x => x[0])]));
defineCont('trumpetNext', (s, [p, refs]: [PlayerId, number[]]) => {
  if (!refs.length || !discardBasics(s, p).length) return;
  ask(s, { player: p, kind: 'energy', prompt: `Attach which Basic Energy from your discard pile to ${monLabel(s, s.p[p], refs[0])}?`, options: distinct(s, discardBasics(s, p)), cont: { fn: 'trumpetPut', d: [p, refs] } });
});
defineCont('trumpetPut', (s, [p, refs]: [PlayerId, number[]], picks) => {
  const pl = s.p[p];
  const u = picks![0][0];
  pl.discard.splice(pl.discard.indexOf(u), 1);
  monAt(pl, refs[0])!.energy.push(u);
  K.trumpetNext(s, [p, refs.slice(1)]);
});

const psychicBench = (s: GameState, p: PlayerId) => benchRefs(s, p, m => monCard(s, m).ty === 'P');
TRAINERS['Wondrous Patch'] = {
  can: (s, p) => named(s, s.p[p].discard, 'Basic Psychic Energy').length > 0 && psychicBench(s, p).length > 0,
  play: (s, p) => pickMon(s, p, p, psychicBench(s, p), 'Wondrous Patch: attach to which Benched Psychic Pokémon?', { fn: 'patch2', d: p }),
};
defineCont('patch2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  const u = named(s, pl.discard, 'Basic Psychic Energy')[0];
  pl.discard.splice(pl.discard.indexOf(u), 1);
  monAt(pl, picks![0][0])!.energy.push(u);
});

/** Rare Candy pairs: a Stage 2 card in the hand and a Basic in play it evolves from through its Stage 1. */
function candyOptions(s: GameState, p: PlayerId): Option[] {
  const pl = s.p[p];
  const out: Option[] = [];
  const seen = new Set<string>();
  for (const u of pl.hand) {
    const c = card(s, u);
    if (c.s !== 'P' || c.st !== 2) continue;
    const stage1 = s.keys.findIndex((_, i) => { const x = card(s, i); return x.s === 'P' && x.n === c.ef; });
    const basicName = stage1 < 0 ? undefined : (card(s, stage1) as PokemonCard).ef;
    for (const r of refsOf(pl)) {
      const m = monAt(pl, r)!;
      if (m.stack.length !== 1 || monName(s, m) !== basicName || m.playedTurn >= s.turn) continue;
      const key = `${s.keys[u]}:${r}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ label: `${c.n} onto ${monLabel(s, pl, r)}`, v: [u, r] });
    }
  }
  return out;
}
TRAINERS['Rare Candy'] = {
  can: (s, p) => !isFirstTurnOf(s, p) && candyOptions(s, p).length > 0,
  play: (s, p) => ask(s, { player: p, kind: 'evolve', prompt: 'Rare Candy: evolve which Pokémon?', options: candyOptions(s, p), cont: { fn: 'candy2', d: p } }),
};
defineCont('candy2', (s, p: PlayerId, picks) => { const [u, r] = picks![0]; evolve(s, p, r, u); });

TRAINERS['Jumbo Ice Cream'] = {
  can: (s, p) => (s.p[p].active?.energy.length ?? 0) >= 3,
  play: (s, p) => heal(s.p[p].active!, 80),
};

TRAINERS['Special Red Card'] = {
  can: (s, p) => s.p[opp(p)].prizes.length <= 3,
  play: (s, p) => {
    notePublic(s);
    const o = s.p[opp(p)];
    const hand = o.hand;
    o.hand = [];
    o.shown = [];
    if (!hand.length) return;
    toBottom(s, opp(p), hand);
    draw(s, opp(p), 3);
    log(s, 'Special Red Card: their hand goes to the bottom of their deck; they draw 3');
  },
};

// ================= Special Energy =================

ENERGY_ON_ATTACH['Growing Grass Energy'] = null; // +20 HP: hpOf
ENERGY_ON_ATTACH['Mist Energy'] = null; // effectsBlocked
ENERGY_ON_ATTACH['Enriching Energy'] = (s, p) => { draw(s, p, 4); };
ENERGY_ON_ATTACH['Telepathic Psychic Energy'] = (s, p, ref) => { // to a Psychic Pokémon: up to 2 Basic Psychic Pokémon onto the Bench
  if (monCard(s, monAt(s.p[p], ref)!).ty !== 'P') return;
  deckToBench(s, p, 'Put up to 2 Basic Psychic Pokémon onto your Bench', c => isType(c, 'P'), 2);
};

// ================= Tech cards real decks play (the rules check's stops, 2026-12-08) =================

TRAINERS['Tera Orb'] = { play: (s, p) => searchDeck(s, p, 'Search your deck for a Tera Pokémon', c => c.s === 'P' && TERA.has(c.n), 1, { fn: 'searchToHand', d: p }) };
TRAINERS['Dusk Ball'] = { // the bottom 7 cards: a Pokémon into the hand, the rest shuffled back
  play: (s, p) => {
    const pl = s.p[p];
    lookAtDeck(s, p);
    const options = distinct(s, pl.deck.slice(-7).filter(u => card(s, u).s === 'P'));
    if (!options.length) { shuffle(s, pl.deck); return; }
    ask(s, { player: p, kind: 'search', prompt: 'Dusk Ball: take a Pokémon from the bottom 7 cards', options, min: 0, max: 1, cont: { fn: 'searchToHand', d: p } });
  },
};
TRAINERS["Ethan's Adventure"] = { // up to 3 Ethan's Pokémon and Basic Fire Energy
  play: (s, p) => searchDeck(s, p, "Search your deck for up to 3 Ethan's Pokémon and Basic Fire Energy", c => (c.s === 'P' && c.n.startsWith("Ethan's ")) || c.n === 'Basic Fire Energy', 3, { fn: 'searchToHand', d: p }),
};
TRAINERS["Explorer's Guidance"] = { // the top 6: 2 into the hand, the rest discarded
  can: (s, p) => s.p[p].deck.length > 0,
  play: (s, p) => {
    const look = s.p[p].deck.slice(0, 6);
    ask(s, { player: p, kind: 'search', prompt: "Explorer's Guidance: put 2 into your hand (the rest are discarded)", options: look.map(u => ({ label: nameOf(s, u), v: [u] })), min: Math.min(2, look.length), max: Math.min(2, look.length), cont: { fn: 'guidance2', d: p } });
  },
};
defineCont('guidance2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  const keep = picks!.map(x => x[0]);
  const look = pl.deck.splice(0, 6);
  pl.hand.push(...keep);
  pl.discard.push(...look.filter(u => !keep.includes(u)));
});
TRAINERS['Prime Catcher'] = { // gust, then switch your own Active
  can: (s, p) => s.p[opp(p)].bench.length > 0,
  play: (s, p) => pickMon(s, p, opp(p), benchRefs(s, opp(p)), "Switch in which of your opponent's Benched Pokémon?", { fn: 'prime2', d: p }),
};
defineCont('prime2', (s, p: PlayerId, picks) => {
  switchIn(s, opp(p), picks![0][0]);
  if (s.p[p].bench.length) pickMon(s, p, p, benchRefs(s, p), 'Switch in which of your Benched Pokémon?', { fn: 'switchOwn', d: p });
});
// Tools whose effect is in the engine's damage and HP (engine.ts): Hero's Cape +100 HP, Maximum Belt +50 to an Active ex.
for (const n of ["Hero's Cape", 'Maximum Belt']) TRAINERS[n] = { play: () => {} };

ABILITIES['Restart'] = { // Mew ex: draw until you have 3 cards in your hand
  can: (s, p) => s.p[p].hand.length < 3 && s.p[p].deck.length > 0,
  use: (s, p) => { draw(s, p, 3 - s.p[p].hand.length); },
};
ATTACKS['Fighting Wings'] = { base: (s, p, atk) => parseInt(atk.d, 10) + (def(s, p) && / ex$/.test(monName(s, def(s, p)!)) ? 90 : 0) }; // Moltres
ATTACKS['Tenacious Tail'] = { base: (s, p) => 60 * inPlay(s.p[opp(p)]).filter(m => / ex$/.test(monName(s, m))).length }; // Dudunsparce ex
ATTACKS['Destructive Drill'] = { ignoreEffects: true }; // Dudunsparce ex
ATTACKS['Thunderous Fist'] = { base: (s, p) => 60 * energyNames(s, self(s, p)!).filter(n => energyType(n) === 'L').length }; // Mega Zeraora ex
ATTACKS['Zepto Turn'] = { always: true, after: (s, p) => { if (s.p[p].bench.length) pickMon(s, p, p, benchRefs(s, p), 'Switch in which of your Benched Pokémon?', { fn: 'switchOwn', d: p }); } }; // Mega Zeraora ex

// ================= Tech cards from the 2026-12-11 rules check's stops =================
// Their text, and how TCG Live logs them, are in the fullbench training games (docs/simulator.md, "Rules check").

// Passive: Memory Helix (Mew ex) lends the Benched Pokémon's attacks (engine.ts mainOptions). Lively Stadium (+30 HP to
// Basic Pokémon) is in hpOf, Nighttime Mine (Tera Pokémon's attacks cost 1 more) in attackCost, Prism Energy in
// energyNames, Survival Brace in hit(), and the three Tools below trigger from hit().
ABILITIES['Memory Helix'] = {};
for (const n of ['Lively Stadium', 'Nighttime Mine', 'Punk Helmet', 'Lucky Helmet', 'Handheld Fan', 'Survival Brace']) TRAINERS[n] = { play: () => {} };
// Damp (Psyduck, Golduck): no simulated Ability needs its user to Knock Itself Out, so it changes nothing yet.
ABILITIES['Damp'] = {};
ATTACKS['Coordinated Throwing'] = { base: (s, p) => 20 * inPlay(s.p[p]).filter(m => monCard(s, m).st === 0).length }; // Passimian
ATTACKS['Unified Beatdown'] = { // Terapagos ex
  canUse: (s, p) => !(p !== s.first && isFirstTurnOf(s, p)),
  base: (s, p) => 30 * s.p[p].bench.length,
};
ENERGY_ON_ATTACH['Prism Energy'] = null;

/** After an attack damaged the Active Pokémon holding one of these Tools (`owner`'s): its effect on the attacker. */
defineCont('onHitTool', (s, [owner, tool, type, atkUid]: [PlayerId, string, string, number]) => {
  const atkr = inPlay(s.p[opp(owner)]).find(m => top(m) === atkUid);
  if (tool === 'Lucky Helmet') { log(s, 'Lucky Helmet: draw 2'); draw(s, owner, 2); return; }
  if (!atkr) return;
  // Punk Helmet: only on a Darkness Pokémon; 4 damage counters on the Attacking Pokémon.
  if (tool === 'Punk Helmet') { if (type === 'D') { log(s, 'Punk Helmet: 4 counters on the attacker'); putCounters(s, atkr, 4, false); } return; }
  // Handheld Fan: an Energy from the Attacking Pokémon to 1 of its owner's Benched Pokémon (the Fan's owner chooses).
  if (tool === 'Handheld Fan' && atkr.energy.length && s.p[opp(owner)].bench.length) {
    ask(s, { player: owner, kind: 'energy', prompt: 'Handheld Fan: move which Energy from the Attacking Pokémon?', options: distinct(s, atkr.energy), cont: { fn: 'fan2', d: [owner, atkUid] } });
  }
});
defineCont('fan2', (s, [owner, atkUid]: [PlayerId, number], picks) => {
  pickMon(s, owner, opp(owner), benchRefs(s, opp(owner)), 'Handheld Fan: move it to which of their Benched Pokémon?', { fn: 'fan3', d: [owner, atkUid, picks![0][0]] });
});
defineCont('fan3', (s, [owner, atkUid, u]: [PlayerId, number, number], picks) => {
  const atkr = inPlay(s.p[opp(owner)]).find(m => top(m) === atkUid);
  if (!atkr || !picks?.length) return;
  atkr.energy.splice(atkr.energy.indexOf(u), 1);
  monAt(s.p[opp(owner)], picks[0][0])!.energy.push(u);
});

TRAINERS['Tool Scrapper'] = { // up to 2 Tools from any Pokémon in play
  can: s => [0, 1].some(q => inPlay(s.p[q]).some(m => m.tool !== null)),
  play: (s, p) => {
    const options = ([p, opp(p)] as PlayerId[]).flatMap(q => refsOf(s.p[q]).flatMap(r => {
      const m = monAt(s.p[q], r)!;
      return m.tool === null ? [] : [{ label: `${nameOf(s, m.tool)} on ${monLabel(s, s.p[q], r)}`, v: [q, r] }];
    }));
    ask(s, { player: p, kind: 'discardFrom', prompt: 'Tool Scrapper: discard which Pokémon Tools?', options, min: 1, max: Math.min(2, options.length), cont: { fn: 'scrapper2', d: p } });
  },
};
defineCont('scrapper2', (s, _p: PlayerId, picks) => {
  const mons = picks!.map(([q, r]) => [q, monAt(s.p[q], r)!] as const); // read every pick before changing anything
  for (const [q, m] of mons) { s.p[q].discard.push(m.tool!); m.tool = null; }
});

TRAINERS['Blowtorch'] = { // discards a Basic Fire Energy to discard a Tool or Special Energy from an opponent's Pokémon, or a Stadium
  can: (s, p) => named(s, s.p[p].hand, 'Basic Fire Energy').length > 0
    && (!!s.stadium || inPlay(s.p[opp(p)]).some(m => m.tool !== null || m.energy.some(u => !isBasicEnergy(card(s, u))))),
  play: (s, p) => {
    const pl = s.p[p], q = opp(p), fire = named(s, pl.hand, 'Basic Fire Energy')[0];
    removeFromHand(pl, fire);
    pl.discard.push(fire);
    const options = refsOf(s.p[q]).flatMap(r => {
      const m = monAt(s.p[q], r)!, on = monLabel(s, s.p[q], r);
      return [...m.tool === null ? [] : [m.tool], ...m.energy.filter(u => !isBasicEnergy(card(s, u)))].map(u => ({ label: `${nameOf(s, u)} on ${on}`, v: [r, u] }));
    });
    if (s.stadium) options.push({ label: `${nameOf(s, s.stadium.uid)} (Stadium)`, v: [-2, s.stadium.uid] });
    ask(s, { player: p, kind: 'discardFrom', prompt: 'Blowtorch: discard which card?', options, min: 1, max: 1, cont: { fn: 'blowtorch2', d: p } });
  },
};
defineCont('blowtorch2', (s, p: PlayerId, picks) => {
  const [r, uid] = picks![0], q = opp(p);
  if (r === -2) { s.p[s.stadium!.owner].discard.push(uid); s.stadium = null; return; }
  const m = monAt(s.p[q], r)!;
  if (m.tool === uid) m.tool = null; else m.energy = m.energy.filter(u => u !== uid);
  s.p[q].discard.push(uid);
});

TRAINERS["N's Plan"] = { // up to 2 Energy from your Benched Pokémon to your Active Pokémon
  can: (s, p) => !!s.p[p].active && s.p[p].bench.some(m => m.energy.length > 0),
  play: (s, p) => {
    const pl = s.p[p];
    const options = pl.bench.flatMap((m, r) => m.energy.map(u => ({ label: `${nameOf(s, u)} on ${monLabel(s, pl, r)}`, v: [r, u] })));
    ask(s, { player: p, kind: 'energy', prompt: "N's Plan: move which Energy to your Active Pokémon?", options, min: 1, max: Math.min(2, options.length), cont: { fn: 'nplan2', d: p } });
  },
};
defineCont('nplan2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  for (const [r, u] of picks!) { const m = pl.bench[r]; m.energy.splice(m.energy.indexOf(u), 1); pl.active!.energy.push(u); }
});

TRAINERS['Eri'] = { // the opponent reveals their hand; discard up to 2 Item cards from it
  play: (s, p) => {
    const o = s.p[opp(p)];
    notePublic(s);
    o.shown = [...o.hand];
    const items = o.hand.filter(u => card(s, u).s === 'T' && (card(s, u) as { k?: string }).k === 'Item');
    if (!items.length) return;
    ask(s, { player: p, kind: 'discard', prompt: "Eri: discard which of your opponent's Item cards?", options: distinct(s, items, 2), min: 1, max: Math.min(2, items.length), cont: { fn: 'eri2', d: p } });
  },
};
defineCont('eri2', (s, p: PlayerId, picks) => {
  const o = s.p[opp(p)];
  for (const [u] of picks!) { removeFromHand(o, u); o.discard.push(u); }
});

/** Transformation Tome's options: a Basic Pokémon in the discard pile for one of your Basic Pokémon in play. */
function tomeOptions(s: GameState, p: PlayerId): Option[] {
  const pl = s.p[p];
  const from = distinct(s, pl.discard.filter(u => isBasicPokemon(card(s, u))));
  return refsOf(pl).flatMap(r => {
    const m = monAt(pl, r)!;
    if (m.stack.length !== 1 || !isBasicPokemon(monCard(s, m))) return [];
    return from.map(o => ({ label: `${o.label} for ${monLabel(s, pl, r)}`, v: [o.v[0], r] }));
  });
}
TRAINERS['Transformation Tome'] = { // played 2 at once: swap a Basic in the discard pile with a Basic in play
  can: (s, p, uid) => s.p[p].hand.filter(u => u !== uid && nameOf(s, u) === 'Transformation Tome').length > 0 && tomeOptions(s, p).length > 0,
  play: (s, p, uid) => {
    const pl = s.p[p];
    const other = pl.hand.find(u => u !== uid && nameOf(s, u) === 'Transformation Tome')!;
    removeFromHand(pl, other);
    pl.discard.push(other);
    ask(s, { player: p, kind: 'tome', prompt: 'Transformation Tome: which Basic Pokémon from your discard pile, for which in play?', options: tomeOptions(s, p), cont: { fn: 'tome2', d: p } });
  },
};
defineCont('tome2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  const [u, r] = picks![0];
  const m = monAt(pl, r)!;
  pl.discard.splice(pl.discard.indexOf(u), 1);
  pl.discard.push(m.stack[0]);
  m.stack[0] = u; // attached cards, damage counters, Special Conditions and turns in play stay
});

TRAINERS['Energy Retrieval'] = { // up to 2 Basic Energy from the discard pile into the hand
  can: (s, p) => s.p[p].discard.some(u => isBasicEnergy(card(s, u))),
  play: (s, p) => {
    const targets = s.p[p].discard.filter(u => isBasicEnergy(card(s, u)));
    ask(s, { player: p, kind: 'recover', prompt: 'Energy Retrieval: put up to 2 Basic Energy into your hand', options: distinct(s, targets, 2), min: 1, max: Math.min(2, targets.length), cont: { fn: 'discardToHand', d: p } });
  },
};
