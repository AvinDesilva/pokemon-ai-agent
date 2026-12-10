// What each card in the simulator's decks does (docs/simulator.md). Cards are keyed by name (Trainers) or by attack
// and Ability name (Pokémon), and their numbers (HP, costs, damage, Weakness...) come from the card data. A card is
// "supported" when everything its text does has an entry here; `unsupported()` lists the gaps for a deck list, and the
// tests require none for the decks in decks.ts.
import { cardByKey, type Card, type PokemonCard } from '../engine/cards';
import {
  ABILITIES, ATTACKS, ENERGY_ON_ATTACH, K, TRAINERS, benchMax, effectsBlocked, inflict, stadiumIs, ask, card, defineCont, draw, flip, hit, inPlay, isBasicEnergy, isBasicPokemon, isN,
  later, leavePlay, log, monAt, monCard, monLabel, monName, nameOf, opp, pickMon, putCounters, putOnBench, refsOf,
  lookAtDeck, notePublic, removeFromDeck, removeFromHand, searchDeck, toHandShown, shuffle, shuffleHandIntoDeck, switchIn, top, doAttack, where, yesNo,
} from './engine';
import type { GameState, Mon, Option, PlayerId } from './types';

const hasEx = (n: string) => / ex$/.test(n);
const D_ENERGY = 'Basic Darkness Energy';

/** One option per card in `uids`, at most `cap` per distinct card (identical cards are the same choice). */
export function distinct(s: GameState, uids: number[], cap = 1): Option[] {
  const n = new Map<string, number>();
  const out: Option[] = [];
  for (const u of uids) {
    const k = s.keys[u];
    const c = n.get(k) ?? 0;
    if (c >= cap) continue;
    n.set(k, c + 1);
    out.push({ label: nameOf(s, u), v: [u] });
  }
  return out;
}
export const benchRefs = (s: GameState, p: PlayerId, ok: (m: Mon) => boolean = () => true) => s.p[p].bench.flatMap((m, i) => (ok(m) ? [i] : []));
export const allRefs = (s: GameState, p: PlayerId, ok: (m: Mon) => boolean = () => true) => refsOf(s.p[p]).filter(r => ok(monAt(s.p[p], r)!));

// ================= Abilities =================

ABILITIES['Recon Directive'] = { // Drakloak
  can: (s, p) => s.p[p].deck.length > 0,
  use: (s, p) => {
    const pl = s.p[p];
    const look = pl.deck.slice(0, 2);
    if (look.length === 1) { pl.hand.push(pl.deck.shift()!); return; }
    ask(s, { player: p, kind: 'recon', prompt: 'Put 1 into your hand (the other goes to the bottom of your deck)', options: look.map(u => ({ label: nameOf(s, u), v: [u] })), cont: { fn: 'recon2', d: p } });
  },
};
defineCont('recon2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  const [a, b] = pl.deck.splice(0, 2);
  const keep = picks![0][0];
  pl.hand.push(keep);
  pl.deck.push(keep === a ? b : a);
  pl.bottom.push(keep === a ? b : a);
});

ABILITIES['Adrena-Brain'] = { // Munkidori
  can: (s, p, ref) => monAt(s.p[p], ref)!.energy.some(u => nameOf(s, u) === D_ENERGY) && inPlay(s.p[p]).some(m => m.dmg > 0) && inPlay(s.p[opp(p)]).length > 0,
  use: (s, p) => pickMon(s, p, p, allRefs(s, p, m => m.dmg > 0), 'Adrena-Brain: move damage counters from which of your Pokémon?', { fn: 'adrena2', d: p }),
};
defineCont('adrena2', (s, p: PlayerId, picks) => {
  const ref = picks![0][0];
  const most = Math.min(3, monAt(s.p[p], ref)!.dmg / 10);
  ask(s, { player: p, kind: 'count', prompt: 'How many damage counters?', options: Array.from({ length: most }, (_, i) => ({ label: String(i + 1), v: [i + 1] })), cont: { fn: 'adrena3', d: [p, ref] } });
});
defineCont('adrena3', (s, [p, ref]: [PlayerId, number], picks) => {
  pickMon(s, p, opp(p), allRefs(s, opp(p)), 'Adrena-Brain: onto which of their Pokémon?', { fn: 'adrena4', d: [p, ref, picks![0][0]] });
});
defineCont('adrena4', (s, [p, ref, n]: [PlayerId, number, number], picks) => {
  const from = monAt(s.p[p], ref)!;
  const to = monAt(s.p[opp(p)], picks![0][0])!;
  from.dmg -= 10 * n;
  // Battle Cage stops counters being put on the opponent's Bench (they stay where they were).
  if (stadiumIs(s, 'Battle Cage') && to !== s.p[opp(p)].active) { from.dmg += 10 * n; return; }
  to.dmg += 10 * n;
  log(s, `moves ${n} damage counters from ${monName(s, from)} to ${monName(s, to)}`);
});

ABILITIES['Last-Ditch Catch'] = { // Meowth ex: when played from the hand onto the Bench
  onBench: (s, p, ref) => {
    if (s.flags.used.includes(`p${p}:Last-Ditch`)) return;
    yesNo(s, p, 'Use Last-Ditch Catch (search your deck for a Supporter)?', { fn: 'lastDitch', d: [p, top(s.p[p].bench[ref])] });
  },
};
defineCont('lastDitch', (s, [p, uid]: [PlayerId, number], picks) => {
  if (!picks![0][0]) return;
  s.flags.used.push(`p${p}:Last-Ditch`, `${uid}:Last-Ditch Catch`);
  searchDeck(s, p, 'Search your deck for a Supporter', c => c.s === 'T' && c.k === 'Supporter', 1, { fn: 'searchToHand', d: p });
});

ABILITIES['Flip the Script'] = { // Fezandipiti ex
  onePerPlayer: 'Flip the Script',
  can: (s, p) => s.p[p].koTurn === s.turn - 1 && s.p[p].deck.length > 0,
  use: (s, p) => { draw(s, p, 3); },
};

ABILITIES['Run Away Draw'] = { // Dudunsparce
  can: (s, p) => s.p[p].deck.length > 0,
  use: (s, p, ref) => {
    const pl = s.p[p];
    const m = monAt(pl, ref)!;
    if (draw(s, p, 3) > 0) {
      notePublic(s);
      pl.deck.push(...leavePlay(s, p, m));
      shuffle(s, pl.deck);
    }
  },
};

ABILITIES['Trade'] = { // N's Zoroark ex
  can: (s, p) => s.p[p].hand.length > 0 && s.p[p].deck.length > 0,
  use: (s, p) => ask(s, { player: p, kind: 'discard', prompt: 'Trade: discard a card', options: distinct(s, s.p[p].hand), cont: { fn: 'trade2', d: p } }),
};
defineCont('trade2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  removeFromHand(pl, picks![0][0]);
  pl.discard.push(picks![0][0]);
  draw(s, p, 2);
});

const chainsTargets = (s: GameState, p: PlayerId) => benchRefs(s, p, m => monCard(s, m).ty === 'D' && monName(s, m) !== 'Pecharunt ex');
ABILITIES['Subjugating Chains'] = { // Pecharunt ex
  onePerPlayer: 'Subjugating Chains',
  can: (s, p) => !!s.p[p].active && chainsTargets(s, p).length > 0,
  use: (s, p) => pickMon(s, p, p, chainsTargets(s, p), 'Switch which Benched Darkness Pokémon into the Active Spot?', { fn: 'chains2', d: p }),
};
defineCont('chains2', (s, p: PlayerId, picks) => {
  switchIn(s, p, picks![0][0]);
  s.p[p].active!.cond.poisoned = true;
});

// ================= Attacks =================

ATTACKS['Phantom Dive'] = { // Dragapult ex: 200, then 6 damage counters on their Bench in any way
  always: true,
  after: (s, p) => { if (s.p[opp(p)].bench.length) later(s, 'dive', [p, 6]); },
};
defineCont('dive', (s, [p, left]: [PlayerId, number], picks) => {
  const o = opp(p);
  if (picks) putCounters(s, s.p[o].bench[picks[0][0]], 1);
  const remain = picks ? left - 1 : left;
  // Only Pokémon the attack's effects can reach: with Rabsca's Spherical Shield none of the Bench (the rules check
  // caught the simulator asking where to put counters that can't be placed).
  const open = s.p[o].bench.flatMap((m, i) => (effectsBlocked(s, p, m) ? [] : [i]));
  if (remain <= 0 || !open.length) return;
  ask(s, {
    player: p, kind: 'counter', prompt: `Phantom Dive: put a damage counter on which Benched Pokémon? (${remain} left)`,
    options: open.map(i => { const m = s.p[o].bench[i]; return { label: `${monName(s, m)} (${where(i)}, ${monCard(s, m).hp - m.dmg} HP left)`, v: [i] }; }),
    cont: { fn: 'dive', d: [p, remain] },
  });
});

ATTACKS['Mind Bend'] = { after: (s, p) => inflict(s, p, 'confused') }; // Munkidori
ATTACKS['Itchy Pollen'] = { always: true, after: (s, p) => { s.itemLock[opp(p)] = s.turn + 1; } }; // Budew
ATTACKS['Tuck Tail'] = { // Meowth ex: back to the hand with everything attached
  always: true,
  after: (s, p) => { const m = s.p[p].active; if (m) toHandShown(s.p[p], leavePlay(s, p, m)); },
};
ATTACKS['Cruel Arrow'] = { // Fezandipiti ex: 100 to any 1 of their Pokémon
  run: (s, p) => pickMon(s, p, opp(p), allRefs(s, opp(p)), 'Cruel Arrow: 100 damage to which Pokémon?', { fn: 'arrow2', d: p }),
};
defineCont('arrow2', (s, p: PlayerId, picks) => {
  if (!picks!.length) return;
  hit(s, p, monAt(s.p[opp(p)], picks![0][0])!, 100);
});
ATTACKS['Dig'] = { always: true, after: (s, p) => { if (flip(s) && s.p[p].active) s.p[p].active.shieldTurn = s.turn + 1; } }; // Dunsparce
ATTACKS['Shred'] = { ignoreEffects: true }; // N's Zekrom
ATTACKS['Rampaging Thunder'] = { always: true, after: (s, p) => { const m = s.p[p].active; if (m) m.noAttackTurn = s.turn + 2; } };
ATTACKS['Irritated Outburst'] = { base: (s, p) => 60 * (6 - s.p[opp(p)].prizes.length) }; // Pecharunt ex
ATTACKS['Powerful Rage'] = { base: (s, p) => 20 * ((s.p[p].active?.dmg ?? 0) / 10) }; // N's Reshiram
ATTACKS['Clutch'] = { after: (s, p) => { const d = s.p[opp(p)].active; if (d && !effectsBlocked(s, p, d)) d.noRetreatTurn = s.turn + 1; } }; // Yveltal

// N's Zoroark ex: use one of your Benched N's Pokémon's attacks as this attack.
// Another Zoroark's Night Joker is left out: copying a copying attack would only loop.
const jokerOptions = (s: GameState, p: PlayerId): Option[] =>
  s.p[p].bench.flatMap((m, i) => (isN(monName(s, m)) ? monCard(s, m).at.flatMap((a, j) => (a.n === 'Night Joker' ? [] : [{ label: `${a.n} (${monName(s, m)}, ${where(i)})`, v: [i, j] }])) : []));
ATTACKS['Night Joker'] = {
  canUse: (s, p) => jokerOptions(s, p).length > 0,
  run: (s, p) => ask(s, { player: p, kind: 'copy', prompt: 'Night Joker: use which attack?', options: jokerOptions(s, p), cont: { fn: 'joker2', d: p } }),
};
defineCont('joker2', (s, p: PlayerId, picks) => {
  const [i, j] = picks![0];
  const atk = monCard(s, s.p[p].bench[i]).at[j];
  log(s, `copies ${atk.n}`);
  doAttack(s, p, atk);
});

// ================= Trainers =================

const noop = () => {};
for (const n of ['Risky Ruins', "Team Rocket's Watchtower", "N's Castle", 'Binding Mochi']) TRAINERS[n] = { play: noop };

TRAINERS["Lillie's Determination"] = {
  play: (s, p) => { shuffleHandIntoDeck(s, p); draw(s, p, s.p[p].prizes.length === 6 ? 8 : 6); },
};
TRAINERS['Judge'] = {
  play: s => { for (const q of [0, 1] as PlayerId[]) { shuffleHandIntoDeck(s, q); draw(s, q, 4); } },
};
TRAINERS['Unfair Stamp'] = {
  can: (s, p) => s.p[p].koTurn === s.turn - 1,
  play: (s, p) => { shuffleHandIntoDeck(s, p); shuffleHandIntoDeck(s, opp(p)); draw(s, p, 5); draw(s, opp(p), 2); },
};
TRAINERS["Black Belt's Training"] = { play: s => { s.flags.exBoost += 40; } };

TRAINERS['Buddy-Buddy Poffin'] = {
  can: (s, p) => s.p[p].bench.length < benchMax(s, p),
  play: (s, p) => searchDeck(s, p, 'Put up to 2 Basic Pokémon with 70 HP or less onto your Bench', c => isBasicPokemon(c) && c.hp <= 70, Math.min(2, benchMax(s, p) - s.p[p].bench.length), { fn: 'toBench', d: p }),
};
defineCont('toBench', (s, p: PlayerId, picks) => {
  for (const [u] of picks!) { removeFromDeck(s.p[p], u); putOnBench(s, p, u, false); }
  shuffle(s, s.p[p].deck);
});

TRAINERS['Poké Pad'] = {
  play: (s, p) => searchDeck(s, p, "Search your deck for a Pokémon that doesn't have a Rule Box", c => c.s === 'P' && !hasEx(c.n), 1, { fn: 'searchToHand', d: p }),
};
TRAINERS['Cyrano'] = {
  play: (s, p) => searchDeck(s, p, 'Search your deck for up to 3 Pokémon ex', c => c.s === 'P' && hasEx(c.n), 3, { fn: 'searchToHand', d: p }),
};

TRAINERS['Ultra Ball'] = {
  can: (s, p) => s.p[p].hand.length >= 3, // this card and 2 others
  play: (s, p) => ask(s, { player: p, kind: 'discard', prompt: 'Ultra Ball: discard 2 cards', options: distinct(s, s.p[p].hand, 2), min: 2, max: 2, cont: { fn: 'ultra2', d: p } }),
};
defineCont('ultra2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  for (const [u] of picks!) { removeFromHand(pl, u); pl.discard.push(u); }
  searchDeck(s, p, 'Search your deck for a Pokémon', c => c.s === 'P', 1, { fn: 'searchToHand', d: p });
});

TRAINERS["Boss's Orders"] = {
  can: (s, p) => s.p[opp(p)].bench.length > 0,
  play: (s, p) => pickMon(s, p, opp(p), benchRefs(s, opp(p)), "Switch in which of your opponent's Benched Pokémon?", { fn: 'gust', d: p }),
};
defineCont('gust', (s, p: PlayerId, picks) => { switchIn(s, opp(p), picks![0][0]); });

const energyOnOpp = (s: GameState, p: PlayerId): Option[] => {
  const o = s.p[opp(p)];
  return refsOf(o).flatMap(r => distinct(s, monAt(o, r)!.energy).map(x => ({ label: `${x.label} from ${monLabel(s, o, r)}`, v: [r, x.v[0]] })));
};
TRAINERS['Crushing Hammer'] = {
  can: (s, p) => energyOnOpp(s, p).length > 0,
  play: (s, p) => {
    if (!flip(s)) { log(s, 'Crushing Hammer: tails'); return; }
    ask(s, { player: p, kind: 'discardEnergy', prompt: "Discard which Energy from your opponent's Pokémon?", options: energyOnOpp(s, p), cont: { fn: 'hammer2', d: p } });
  },
};
defineCont('hammer2', (s, p: PlayerId, picks) => {
  const o = s.p[opp(p)];
  const [r, u] = picks![0];
  const m = monAt(o, r)!;
  m.energy.splice(m.energy.indexOf(u), 1);
  o.discard.push(u);
});

const stretcherTargets = (s: GameState, p: PlayerId) => s.p[p].discard.filter(u => { const c = card(s, u); return c.s === 'P' || isBasicEnergy(c); });
TRAINERS['Night Stretcher'] = {
  can: (s, p) => stretcherTargets(s, p).length > 0,
  play: (s, p) => ask(s, { player: p, kind: 'recover', prompt: 'Put a Pokémon or a Basic Energy card from your discard pile into your hand', options: distinct(s, stretcherTargets(s, p)), cont: { fn: 'stretcher2', d: p } }),
};
defineCont('stretcher2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  const u = picks![0][0];
  pl.discard.splice(pl.discard.indexOf(u), 1);
  toHandShown(pl, [u]);
});

TRAINERS['Crispin'] = {
  can: (s, p) => s.p[p].deck.some(u => isBasicEnergy(card(s, u))),
  play: (s, p) => (lookAtDeck(s, p), ask(s, {
    player: p, kind: 'search', prompt: 'Crispin: search for up to 2 Basic Energy of different types',
    options: distinct(s, s.p[p].deck.filter(u => isBasicEnergy(card(s, u)))), min: 0, max: 2, cont: { fn: 'crispin2', d: p },
  })),
};
defineCont('crispin2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  const got = picks!.map(x => x[0]);
  for (const u of got) removeFromDeck(pl, u);
  shuffle(s, pl.deck);
  if (got.length < 2) { toHandShown(pl, got); return; }
  ask(s, { player: p, kind: 'crispinHand', prompt: 'Put which one into your hand? (The other is attached.)', options: got.map(u => ({ label: nameOf(s, u), v: [u, got.find(x => x !== u)!] })), cont: { fn: 'crispin3', d: p } });
});
defineCont('crispin3', (s, p: PlayerId, picks) => {
  const [keep, other] = picks![0];
  toHandShown(s.p[p], [keep]);
  pickMon(s, p, p, refsOf(s.p[p]), `Attach ${nameOf(s, other)} to which Pokémon?`, { fn: 'attachFrom', d: [p, [other]] });
});
/** Attaches Energy cards already taken out of their zone to the picked Pokémon. */
defineCont('attachFrom', (s, [p, uids]: [PlayerId, number[]], picks) => {
  if (!picks!.length) { s.p[p].discard.push(...uids); return; }
  monAt(s.p[p], picks![0][0])!.energy.push(...uids);
});

const discardBasics = (s: GameState, p: PlayerId) => s.p[p].discard.filter(u => isBasicEnergy(card(s, u)));
const stage2 = (s: GameState, p: PlayerId) => allRefs(s, p, m => monCard(s, m).st === 2);
TRAINERS["Rosa's Encouragement"] = {
  can: (s, p) => s.p[p].prizes.length > s.p[opp(p)].prizes.length && discardBasics(s, p).length > 0 && stage2(s, p).length > 0,
  play: (s, p) => pickMon(s, p, p, stage2(s, p), "Rosa's Encouragement: attach to which Stage 2 Pokémon?", { fn: 'rosa2', d: p }),
};
defineCont('rosa2', (s, p: PlayerId, picks) => {
  ask(s, { player: p, kind: 'energy', prompt: 'Attach up to 2 Basic Energy from your discard pile', options: distinct(s, discardBasics(s, p), 2), min: 0, max: 2, cont: { fn: 'fromDiscard', d: [p, picks![0][0]] } });
});
/** Moves the picked cards from the discard pile onto the Pokémon at `ref`. */
defineCont('fromDiscard', (s, [p, ref]: [PlayerId, number], picks) => {
  const pl = s.p[p];
  for (const [u] of picks!) { pl.discard.splice(pl.discard.indexOf(u), 1); monAt(pl, ref)!.energy.push(u); }
});

const benchN = (s: GameState, p: PlayerId) => benchRefs(s, p, m => isN(monName(s, m)));
TRAINERS["N's PP Up"] = {
  can: (s, p) => discardBasics(s, p).length > 0 && benchN(s, p).length > 0,
  play: (s, p) => pickMon(s, p, p, benchN(s, p), "N's PP Up: attach to which Benched N's Pokémon?", { fn: 'ppup2', d: p }),
};
defineCont('ppup2', (s, p: PlayerId, picks) => {
  ask(s, { player: p, kind: 'energy', prompt: 'Attach which Basic Energy from your discard pile?', options: distinct(s, discardBasics(s, p)), cont: { fn: 'fromDiscard', d: [p, picks![0][0]] } });
});

const darkMons = (s: GameState, p: PlayerId) => allRefs(s, p, m => monCard(s, m).ty === 'D');
TRAINERS["Janine's Secret Art"] = {
  can: (s, p) => darkMons(s, p).length > 0,
  play: (s, p) => ask(s, {
    player: p, kind: 'targets', prompt: "Janine's Secret Art: choose up to 2 of your Darkness Pokémon",
    options: darkMons(s, p).map(r => ({ label: monLabel(s, s.p[p], r), v: [r] })), min: 1, max: Math.min(2, darkMons(s, p).length), cont: { fn: 'janine2', d: p },
  }),
};
defineCont('janine2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  lookAtDeck(s, p);
  for (const [r] of picks!) {
    const u = pl.deck.find(x => nameOf(s, x) === D_ENERGY);
    if (u === undefined) break;
    removeFromDeck(pl, u);
    monAt(pl, r)!.energy.push(u);
    if (r < 0) pl.active!.cond.poisoned = true;
  }
  shuffle(s, pl.deck);
});

// ================= Coverage =================

/** What a deck list's cards do that the simulator doesn't: an empty list means every card is fully simulated. */
export function unsupported(keys: string[]): string[] {
  const out = new Set<string>();
  for (const k of new Set(keys)) {
    const c: Card | undefined = cardByKey(k);
    if (!c) { out.add(`${k}: not in the card data`); continue; }
    if (c.s === 'T' && !TRAINERS[c.n]) out.add(`${c.n} (${k})`);
    if (c.s === 'E' && c.k !== 'Basic' && !(c.n in ENERGY_ON_ATTACH)) out.add(`${c.n} (${k}): Special Energy`);
    if (c.s === 'P') {
      const pc = c as PokemonCard;
      for (const ab of pc.ab ?? []) if (!ABILITIES[ab.n]) out.add(`${c.n}: Ability ${ab.n}`);
      for (const at of pc.at) if (at.t && !ATTACKS[at.n]) out.add(`${c.n}: attack ${at.n}`);
    }
  }
  return [...out];
}

// Every continuation a card uses must exist (a typo would only show up mid-game otherwise).
for (const fn of ['searchToHand', 'promote']) if (!K[fn]) throw new Error(`Missing continuation ${fn}`);
