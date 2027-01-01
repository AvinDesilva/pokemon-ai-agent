// The game simulator's rules core (docs/simulator.md). It plays whole games for self-play: setup, turns, Energy,
// attacks, Weakness and Resistance, Special Conditions, Pokémon Checkup, Knock Outs, Prize cards and the ways to win.
// Card effects live in cards.ts and plug in through the registries below.
//
// The game runs until a player must decide something; then `state.pending` holds the Choice. `step(state, picks)`
// answers it and runs on to the next decision. Continuations are data ({ fn, d }) on `state.stack`, never closures,
// so a game copies with structuredClone at any decision (what search needs).
import { canPay, cardByKey, type Attack, type Card, type PokemonCard, type TrainerCard } from '../engine/cards';
import { evolvesSameTurn } from '../engine/effects';
import type { Choice, Cont, GameState, Mon, Option, Player, PlayerId } from './types';

// ---------- Cards ----------

const cardCache = new Map<string, Card>();
export function card(s: GameState, uid: number): Card {
  const key = s.keys[uid];
  let c = cardCache.get(key);
  if (!c) {
    c = cardByKey(key);
    if (!c) throw new Error(`No card ${key} in the card data`);
    cardCache.set(key, c);
  }
  return c;
}
export const nameOf = (s: GameState, uid: number) => card(s, uid).n;
export const top = (m: Mon) => m.stack[m.stack.length - 1];
export const monCard = (s: GameState, m: Mon) => card(s, top(m)) as PokemonCard;
export const monName = (s: GameState, m: Mon) => monCard(s, m).n;
export const isEx = (s: GameState, m: Mon) => / ex$/.test(monName(s, m));
export const isN = (name: string) => name.startsWith("N's ");
/** Rule Box: Pokémon ex (Mega Evolution Pokémon ex included). */
export const hasRuleBox = (name: string) => / ex$/.test(name);
/**
 * HP with the effects that change it: Growing Grass Energy (+20 for a Grass Pokémon), Gravity Mountain (-30 Stage 2),
 * Lively Stadium (+30 Basic), Hero's Cape (+100).
 */
export function hpOf(s: GameState, m: Mon): number {
  const c = monCard(s, m);
  let hp = c.hp;
  if (c.ty === 'G') hp += 20 * m.energy.filter(u => nameOf(s, u) === 'Growing Grass Energy').length;
  if (c.st === 2 && stadiumIs(s, 'Gravity Mountain')) hp -= 30;
  if (c.st === 0 && stadiumIs(s, 'Lively Stadium')) hp += 30;
  if (toolIs(s, m, "Hero's Cape")) hp += 100;
  return hp;
}
export const isBasicPokemon = (c: Card): c is PokemonCard => c.s === 'P' && c.st === 0;
export const isBasicEnergy = (c: Card) => c.s === 'E' && c.k === 'Basic';
/** What each Special Energy provides, as the name of the Basic Energy it counts as (unlisted: Colorless). */
export const PROVIDES: Record<string, string> = { 'Growing Grass Energy': 'Grass Energy', 'Telepathic Psychic Energy': 'Psychic Energy' };
/** The attached Energy as the names `canPay` reads: Special Energy as what it provides. */
export const energyNames = (s: GameState, m: Mon) => {
  const out: string[] = [];
  let doubled: boolean | undefined;
  for (const u of m.energy) {
    const n = nameOf(s, u);
    // Prism Energy: every type (1 at a time) on a Basic Pokémon, else Colorless.
    if (n === 'Prism Energy') out.push(monCard(s, m).st === 0 ? ANY_TYPE : n);
    else out.push(PROVIDES[n] ?? n);
    // Meganium's Wild Growth: each Basic Grass Energy on its owner's Pokémon provides GrassGrass (listed twice).
    if (n === 'Basic Grass Energy' && (doubled ??= grassDoubled(s, ownerOf(s, m)))) out.push(n);
  }
  return out;
};
/** Meganium's Wild Growth works for player `p` (it doesn't stack, so one is enough). */
export const grassDoubled = (s: GameState, p: PlayerId) => abilityInPlay(s, p, 'Wild Growth');
/**
 * Energy attached to a Pokémon, counted as the Energy it provides: "for each Energy attached" counts a Basic Grass
 * Energy under Wild Growth as 2 (TCG Live: Teal Mask Ogerpon ex with 2 Grass and Meganium counts 4; see the review
 * engine's energyUnits).
 */
export const energyUnits = (s: GameState, m: Mon | null | undefined) => (m ? energyNames(s, m).length : 0);
/** The name `energyNames` gives an Energy that provides any 1 type (`canPayAttack` tries each). */
export const ANY_TYPE = 'Prism Energy (any type)';
const TYPE_ENERGY: Record<string, string> = { G: 'Grass Energy', R: 'Fire Energy', W: 'Water Energy', L: 'Lightning Energy', P: 'Psychic Energy', F: 'Fighting Energy', D: 'Darkness Energy', M: 'Metal Energy', C: 'Colorless' };
/** `canPay`, with each any-type Energy tried as each type the cost names. */
function payable(cost: string, names: string[]): boolean {
  if (!cost) return true; // a free attack
  // The same few hands of Energy are asked about thousands of times a game.
  const key = `${cost}|${names.join('|')}`;
  let can = paid.get(key);
  if (can === undefined) paid.set(key, can = pays(cost, names));
  return can;
}
const paid = new Map<string, boolean>();
function pays(cost: string, names: string[]): boolean {
  const i = names.indexOf(ANY_TYPE);
  if (i < 0) return canPay(cost, names);
  const rest = names.filter((_, j) => j !== i);
  return [...new Set(cost.split(''))].some(t => payable(cost, [...rest, TYPE_ENERGY[t] ?? 'Colorless']));
}
export const opp = (p: PlayerId): PlayerId => (1 - p) as PlayerId;
export const inPlay = (pl: Player): Mon[] => (pl.active ? [pl.active, ...pl.bench] : [...pl.bench]);
/** A Pokémon's place: -1 for the Active Spot, else its Bench index. */
export const monAt = (pl: Player, ref: number): Mon | undefined => (ref < 0 ? pl.active ?? undefined : pl.bench[ref]);
export const where = (ref: number) => (ref < 0 ? 'Active' : `Bench ${ref + 1}`);
export const refsOf = (pl: Player): number[] => [...(pl.active ? [-1] : []), ...pl.bench.map((_, i) => i)];
export const monLabel = (s: GameState, pl: Player, ref: number) => `${monName(s, monAt(pl, ref)!)} (${where(ref)})`;
export const ownerOf = (s: GameState, m: Mon): PlayerId => (inPlay(s.p[0]).includes(m) ? 0 : 1);
export const stadiumIs = (s: GameState, name: string) => !!s.stadium && nameOf(s, s.stadium.uid) === name;
/** Pokémon Tool check; Jamming Tower switches every Tool's effect off. */
export const toolIs = (s: GameState, m: Mon, name: string) =>
  m.tool !== null && nameOf(s, m.tool) === name && !stadiumIs(s, 'Jamming Tower');
/** Whether a player has a Pokémon in play with this Ability, and it works. */
export const abilityInPlay = (s: GameState, p: PlayerId, ability: string) =>
  inPlay(s.p[p]).some(m => (monCard(s, m).ab ?? []).some(a => a.n === ability) && abilitiesWork(s, m));
/**
 * Tera Pokémon (the card data doesn't mark them, so the list is by name). Terapagos ex was missing until the rules check
 * caught Glass Trumpet played with Terapagos ex as the only Tera Pokémon.
 */
export const TERA = new Set(['Teal Mask Ogerpon ex', 'Wellspring Mask Ogerpon ex', 'Hearthflame Mask Ogerpon ex', 'Cornerstone Mask Ogerpon ex', 'Terapagos ex']);
/** Future Pokémon (Initialization spares them). */
export const FUTURE = new Set(['Iron Thorns ex', 'Iron Leaves ex']);
/** How many Pokémon a player's Bench holds: 8 with Area Zero Underdepths and a Tera Pokémon in play, else 5. */
export const benchMax = (s: GameState, p: PlayerId) =>
  stadiumIs(s, 'Area Zero Underdepths') && inPlay(s.p[p]).some(m => TERA.has(monName(s, m))) ? 8 : 5;

// ---------- Randomness (seeded, stored in the state so a copied game replays the same) ----------

export function rand(s: GameState): number {
  s.rng = (s.rng + 0x6d2b79f5) | 0;
  let t = s.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export function flip(s: GameState): boolean {
  if (s.coins) {
    if (s.coins.length) return s.coins.shift()!;
    s.coinsShort = (s.coinsShort ?? 0) + 1;
  }
  return rand(s) < 0.5;
}
export function shuffle(s: GameState, a: number[]) {
  for (const pl of s.p) if (pl.deck === a) { pl.bottom = []; pl.top = []; }
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(rand(s) * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
}

// ---------- Logging (off unless state.log is an array) ----------

export const log = (s: GameState, text: string) => { s.log?.push(`T${s.turn} P${s.cur}: ${text}`); };

// ---------- Registries (cards.ts fills them) ----------

export type Handler = (s: GameState, d: any, picks?: number[][]) => void; // eslint-disable-line @typescript-eslint/no-explicit-any
export const K: Record<string, Handler> = {};
export function defineCont(name: string, fn: Handler) {
  if (K[name]) throw new Error(`Continuation ${name} defined twice`);
  K[name] = fn;
}

export interface TrainerImpl {
  /** Whether the card can be played now (beyond the rules every card of its kind follows). */
  can?: (s: GameState, p: PlayerId, uid: number) => boolean;
  play: (s: GameState, p: PlayerId, uid: number) => void;
}
export interface AttackImpl {
  canUse?: (s: GameState, p: PlayerId) => boolean;
  /** The attack's damage to the Defending Pokémon before modifiers (default: the printed number). */
  base?: (s: GameState, p: PlayerId, atk: Attack) => number;
  /** Effects after damage. Runs only if the Defending Pokémon isn't shielded, unless `always`. */
  after?: (s: GameState, p: PlayerId, atk: Attack) => void;
  always?: boolean;
  /** The whole attack, for attacks that don't hit the Defending Pokémon the usual way. */
  run?: (s: GameState, p: PlayerId, atk: Attack) => void;
  /** Ignore effects on the opponent's Active Pokémon (Shred). */
  ignoreEffects?: boolean;
}
export interface AbilityImpl {
  /** For "once during your turn" Abilities: whether it can be used now. Triggered Abilities leave this out. */
  can?: (s: GameState, p: PlayerId, ref: number) => boolean;
  use?: (s: GameState, p: PlayerId, ref: number) => void;
  /** "You can't use more than 1 <name> Ability each turn": the name every copy shares. */
  onePerPlayer?: string;
  /** "As often as you like during your turn" (Solar Transfer): using it doesn't use it up. */
  repeat?: boolean;
  /** Triggered when this Pokémon is played from the hand onto the Bench. */
  onBench?: (s: GameState, p: PlayerId, ref: number) => void;
  /** Triggered when this card is played from the hand to evolve a Pokémon (Rare Candy too). */
  onEvolve?: (s: GameState, p: PlayerId, ref: number) => void;
  /** "Once during your turn, if this Pokémon is in your hand": offered on the main menu for the card in the hand. */
  fromHand?: { can: (s: GameState, p: PlayerId, uid: number) => boolean; use: (s: GameState, p: PlayerId, uid: number) => void };
}
export const TRAINERS: Record<string, TrainerImpl> = {};
/** Special Energy: what happens when one is attached from the hand (absent: nothing; the entry marks it simulated). */
export const ENERGY_ON_ATTACH: Record<string, ((s: GameState, p: PlayerId, ref: number) => void) | null> = {};
export const ATTACKS: Record<string, AttackImpl> = {};
export const ABILITIES: Record<string, AbilityImpl> = {};

// ---------- Choices ----------

export function ask(s: GameState, c: Omit<Choice, 'min' | 'max'> & { min?: number; max?: number }) {
  if (s.pending) throw new Error(`Asked "${c.prompt}" while "${s.pending.prompt}" waits`);
  s.pending = { min: 1, max: 1, ...c };
}
/** Runs a continuation after whatever is running now (and anything it asks) finishes. */
export const later = (s: GameState, fn: string, d?: unknown) => { s.stack.push({ fn, d }); };
export const yesNo = (s: GameState, p: PlayerId, prompt: string, cont: Cont) =>
  ask(s, { player: p, kind: 'yesno', prompt, options: [{ label: 'Yes', v: [1] }, { label: 'No', v: [0] }], cont });

// ---------- Moving cards ----------

export function draw(s: GameState, p: PlayerId, n: number): number {
  const pl = s.p[p];
  const got = pl.deck.splice(0, n);
  pl.hand.push(...got);
  pl.top = pl.top.filter(u => !got.includes(u));
  return got.length;
}
export function removeFromHand(pl: Player, uid: number) {
  const i = pl.hand.indexOf(uid);
  if (i < 0) throw new Error(`Card ${uid} isn't in the hand`);
  pl.hand.splice(i, 1);
  const j = pl.shown.indexOf(uid);
  if (j >= 0) pl.shown.splice(j, 1);
}
/** How many of each card of player `q`'s are public now: in play, discarded, their Stadium, revealed in the hand. */
function publicCounts(s: GameState, q: PlayerId): Map<string, number> {
  const pl = s.p[q];
  const n = new Map<string, number>();
  const count = (u: number) => { const k = s.keys[u]; n.set(k, (n.get(k) ?? 0) + 1); };
  for (const m of inPlay(pl)) cardsOf(m).forEach(count);
  pl.discard.forEach(count);
  pl.shown.forEach(count);
  if (s.stadium?.owner === q) count(s.stadium.uid);
  return n;
}
/**
 * Folds what is public now into each player's `seenMax`. Public cards only go back into hiding through a few moves (a
 * hand shuffled or sent to the deck, cards from play or the discard pile shuffled into the deck), and each calls this
 * first, so the hot path pays nothing. Read the current value with `seenMax`.
 */
export function notePublic(s: GameState) {
  if (s.phase === 'setup') return;
  for (const q of [0, 1] as PlayerId[]) {
    const pl = s.p[q];
    for (const [k, c] of publicCounts(s, q)) if (c > (pl.seenMax[k] ?? 0)) pl.seenMax[k] = c;
  }
}
/**
 * Evidence memory: the most copies of each of player `q`'s cards (TCGdex key) the other player has seen at once,
 * including cards since shuffled back into hiding. Belief models read this.
 */
export function seenMax(s: GameState, q: PlayerId): Record<string, number> {
  const out = { ...s.p[q].seenMax };
  if (s.phase === 'setup') return out;
  for (const [k, c] of publicCounts(s, q)) if (c > (out[k] ?? 0)) out[k] = c;
  return out;
}
/** Puts cards into a player's hand where the opponent sees them (revealed by a search, or from the discard pile or play). */
export function toHandShown(pl: Player, uids: number[]) {
  pl.hand.push(...uids);
  pl.shown.push(...uids);
}
/** The player looks through their deck: from then on they know which cards are prized. */
export function lookAtDeck(s: GameState, p: PlayerId) {
  if (s.phase !== 'setup') s.p[p].prizesSeen = true;
}
export function removeFromDeck(pl: Player, uid: number) {
  const i = pl.deck.indexOf(uid);
  if (i < 0) throw new Error(`Card ${uid} isn't in the deck`);
  pl.deck.splice(i, 1);
}
export function shuffleHandIntoDeck(s: GameState, p: PlayerId) {
  const pl = s.p[p];
  notePublic(s);
  pl.deck.push(...pl.hand);
  pl.hand = [];
  pl.shown = [];
  shuffle(s, pl.deck);
}
/** Every card of a Pokémon in play (its stack, Energy and Tool). */
export const cardsOf = (m: Mon) => [...m.stack, ...m.energy, ...(m.tool === null ? [] : [m.tool])];

export function newMon(s: GameState, uid: number): Mon {
  return { stack: [uid], energy: [], tool: null, dmg: 0, cond: {}, playedTurn: s.turn, evolvedTurn: -1 };
}

/** Takes a Pokémon out of play (it isn't Knocked Out: no Prize cards). Returns its cards. */
export function leavePlay(s: GameState, p: PlayerId, m: Mon): number[] {
  const pl = s.p[p];
  if (pl.active === m) pl.active = null;
  else pl.bench.splice(pl.bench.indexOf(m), 1);
  return cardsOf(m);
}

/** Puts a Basic Pokémon onto the Bench (from the hand, the deck...). Risky Ruins and on-Bench Abilities apply. */
export function putOnBench(s: GameState, p: PlayerId, uid: number, fromHand: boolean) {
  const pl = s.p[p];
  if (pl.bench.length >= benchMax(s, p)) throw new Error('The Bench is full');
  const m = newMon(s, uid);
  pl.bench.push(m);
  const c = card(s, uid) as PokemonCard;
  log(s, `benches ${c.n}`);
  // Risky Ruins: Basic Pokémon only (Talonflame ex's Excited Dive benches a Stage 1; the rules check caught it).
  if (s.stadium && nameOf(s, s.stadium.uid) === 'Risky Ruins' && s.phase === 'main' && s.cur === p && c.ty !== 'D' && c.st === 0) m.dmg += 20;
  if (fromHand && abilitiesWork(s, m)) {
    for (const ab of c.ab ?? []) ABILITIES[ab.n]?.onBench?.(s, p, pl.bench.length - 1);
  }
}

/** Ends Special Conditions and the effects of attacks on a Pokémon: on moving to the Bench, and on evolving. */
export function clearEffects(m: Mon) {
  m.cond = {};
  delete m.shieldTurn;
  delete m.noAttackTurn;
  delete m.noRetreatTurn;
  delete m.guardTurn;
  delete m.guardBy;
  delete m.lockAttack;
  delete m.weakTurn;
  delete m.weakBy;
}

/** Switches the Active Pokémon with a Benched one. The one that goes to the Bench loses its Special Conditions and
 *  the effects of attacks on it. */
export function switchIn(s: GameState, p: PlayerId, benchIdx: number) {
  const pl = s.p[p];
  const b = pl.bench[benchIdx];
  if (pl.active) {
    clearEffects(pl.active);
    pl.bench[benchIdx] = pl.active;
  } else pl.bench.splice(benchIdx, 1);
  pl.active = b;
}

// ---------- Rules checks ----------

export function abilitiesWork(s: GameState, m: Mon): boolean {
  const c = monCard(s, m);
  // Team Rocket's Watchtower: Colorless Pokémon in play have no Abilities.
  if (stadiumIs(s, "Team Rocket's Watchtower") && c.ty === 'C') return false;
  // Legendary Pyroduct: Evolution Pokémon in play have no Abilities.
  if (stadiumIs(s, 'Legendary Pyroduct') && c.st > 0) return false;
  // Iron Thorns ex's Initialization, while it's an Active Pokémon: Pokémon with a Rule Box have none, bar Future ones.
  if (hasRuleBox(c.n) && !FUTURE.has(c.n) && s.p.some(pl => pl.active && monName(s, pl.active) === 'Iron Thorns ex')) return false;
  return true;
}

export function retreatCost(s: GameState, m: Mon): number {
  const c = monCard(s, m);
  if (stadiumIs(s, "N's Castle") && isN(c.n)) return 0;
  // Latias ex's Skyliner: your Basic Pokémon in play have no Retreat Cost.
  if (c.st === 0 && abilityInPlay(s, ownerOf(s, m), 'Skyliner')) return 0;
  let rc = c.rc;
  if (toolIs(s, m, 'Air Balloon')) rc -= 2;
  return Math.max(0, rc);
}

/** Nighttime Mine: Tera Pokémon's attacks cost 1 Colorless more. */
export const attackCost = (s: GameState, m: Mon, atk: Attack) => atk.c + (stadiumIs(s, 'Nighttime Mine') && TERA.has(monName(s, m)) ? 'C' : '');
export const canPayAttack = (s: GameState, m: Mon, atk: Attack) => payable(attackCost(s, m, atk), energyNames(s, m));

/** The player's turn number counts from 1 for each player; the first player's first turn is game turn 1. */
export const isFirstTurnOf = (s: GameState, p: PlayerId) => s.turn === (p === s.first ? 1 : 2);

// ---------- Damage ----------

export interface HitOpts { ignoreEffects?: boolean; noWeakness?: boolean }

/** An attack's damage to one of the opponent's Pokémon, with modifiers. Weakness and Resistance only for the Active. */
export function hit(s: GameState, p: PlayerId, target: Mon, amount: number, o: HitOpts = {}) {
  const atk = s.p[p].active;
  const def = s.p[opp(p)];
  if (!atk || amount <= 0) return;
  if (target.shieldTurn === s.turn && !o.ignoreEffects) { log(s, `${monName(s, target)} is shielded`); return; }
  const benched = target !== def.active;
  // Rabsca's Spherical Shield, and Shaymin's Flower Curtain for Pokémon without a Rule Box: no damage to the Bench.
  if (benched && (abilityInPlay(s, opp(p), 'Spherical Shield') || (!isEx(s, target) && abilityInPlay(s, opp(p), 'Flower Curtain')))) return;
  let dmg = amount;
  // Growl: the attacker's attacks do less damage this turn (before Weakness and Resistance).
  if (atk.weakTurn === s.turn) dmg = Math.max(0, dmg - (atk.weakBy ?? 0));
  if (!benched) {
    const plain = !isEx(s, atk);
    if (toolIs(s, atk, 'Binding Mochi') && atk.cond.poisoned) dmg += 40;
    if (toolIs(s, atk, 'Brave Bangle') && plain && isEx(s, target)) dmg += 30;
    if (toolIs(s, atk, 'Maximum Belt') && isEx(s, target)) dmg += 50;
    if (s.flags.exBoost && isEx(s, target)) dmg += s.flags.exBoost;
    if (s.flags.plainBoost && plain) dmg += s.flags.plainBoost;
    if (!o.noWeakness) {
      const t = monCard(s, target);
      const aty = monCard(s, atk).ty;
      // Lillie's Clefairy ex's Fairy Zone: the opponent's Dragon Pokémon are weak to Psychic.
      const weak = t.ty === 'N' && abilityInPlay(s, p, 'Fairy Zone') ? 'P' : t.w;
      if (weak && weak === aty) dmg *= 2;
      if (t.r && t.r[0] === aty) dmg = Math.max(0, dmg + t.r[1]);
    }
  }
  if (target.guardTurn === s.turn) dmg = Math.max(0, dmg - (target.guardBy ?? 30));
  // Survival Brace: a Pokémon with full HP that this damage would Knock Out keeps 10 HP; the Tool is discarded.
  if (target.dmg === 0 && dmg >= hpOf(s, target) && toolIs(s, target, 'Survival Brace')) {
    dmg = hpOf(s, target) - 10;
    s.p[opp(p)].discard.push(target.tool!);
    target.tool = null;
    log(s, `Survival Brace keeps ${monName(s, target)} in play`);
  }
  if (dmg > 0) target.hitTurn = s.turn;
  target.dmg += dmg;
  log(s, `${monName(s, atk)} does ${dmg} to ${monName(s, target)}`);
  // Tools that answer damage to the Active Pokémon (even if it's Knocked Out): they act once the attack is done.
  if (!benched && dmg > 0 && target.tool !== null && ON_HIT_TOOLS.has(nameOf(s, target.tool)) && toolIs(s, target, nameOf(s, target.tool))) {
    later(s, 'onHitTool', [opp(p), nameOf(s, target.tool), monCard(s, target).ty, top(atk)]);
  }
}
/** Pokémon Tools whose effect is on 'onHitTool' (cards2.ts): Punk Helmet, Lucky Helmet, Handheld Fan. */
export const ON_HIT_TOOLS = new Set(['Punk Helmet', 'Lucky Helmet', 'Handheld Fan']);

/**
 * Whether the effects of an attack by `p`'s Pokémon can't touch `target` (one of the opponent's): Dig's shield, Mist
 * Energy, or Rabsca's Spherical Shield for a Benched Pokémon.
 */
export function effectsBlocked(s: GameState, p: PlayerId, target: Mon): boolean {
  const o = opp(p);
  if (target.shieldTurn === s.turn) return true;
  if (target.energy.some(u => nameOf(s, u) === 'Mist Energy')) return true;
  return target !== s.p[o].active && abilityInPlay(s, o, 'Spherical Shield');
}

/**
 * Damage counters put on by an effect: no Weakness, Resistance or modifiers. An attack's are stopped by whatever stops
 * its effects; Battle Cage stops any placed on the Bench by the opponent's attacks and Abilities.
 */
export function putCounters(s: GameState, target: Mon, n: number, fromAttack = true) {
  const owner = ownerOf(s, target);
  if (fromAttack && effectsBlocked(s, opp(owner), target)) return;
  if (stadiumIs(s, 'Battle Cage') && target !== s.p[owner].active && owner !== s.cur) return;
  target.dmg += 10 * n;
}

/** Puts a Special Condition on the opponent's Active Pokémon unless something stops it. */
export function inflict(s: GameState, p: PlayerId, cond: 'poisoned' | 'burned' | 'asleep' | 'confused' | 'paralyzed') {
  const m = s.p[opp(p)].active;
  if (!m || effectsBlocked(s, p, m) || conditionProof(s, m)) return;
  if (cond === 'paralyzed') m.cond.paralyzed = s.turn;
  else m.cond[cond] = true;
  if (cond === 'asleep' || cond === 'confused' || cond === 'paralyzed') {
    for (const x of ['asleep', 'confused', 'paralyzed'] as const) if (x !== cond) delete m.cond[x];
  }
}
/** Festival Grounds: Pokémon with Energy attached can't be affected by Special Conditions. */
export const conditionProof = (s: GameState, m: Mon) => stadiumIs(s, 'Festival Grounds') && m.energy.length > 0;
export const heal = (m: Mon, n: number) => { m.dmg = Math.max(0, m.dmg - n); };

// ---------- Knock Outs, promotion, winning ----------

function endGame(s: GameState, result: number, reason: string) {
  s.result = result;
  s.reason = reason;
  s.phase = 'over';
  s.pending = null;
  log(s, `game over: ${reason}`);
}
const winFor = (p: PlayerId) => (p === 0 ? 1 : 0);

function knockOut(s: GameState, owner: PlayerId, m: Mon) {
  const pl = s.p[owner];
  const taker = s.p[opp(owner)];
  let prizes = monCard(s, m).pv;
  // Lillie's Pearl: 1 fewer Prize card when a Lillie's Pokémon is Knocked Out by damage from the opponent's attack.
  if (toolIs(s, m, "Lillie's Pearl") && monName(s, m).startsWith("Lillie's ") && m.hitTurn === s.turn && owner !== s.cur) prizes -= 1;
  log(s, `${monName(s, m)} is Knocked Out`);
  pl.discard.push(...leavePlay(s, owner, m));
  pl.koTurn = s.turn;
  // Prize cards are face down, so which ones a player takes doesn't matter: the top ones.
  taker.hand.push(...taker.prizes.splice(0, prizes));
}

/**
 * The checks the rules make whenever nothing else is running: Knock Outs, the game's end, and a player with no Active
 * Pokémon promoting one. Returns true if it changed something or asked a question.
 */
function forced(s: GameState): boolean {
  let changed = knockOuts(s);
  const won = [0, 1].map(p => prizesWon(s, s.p[p]));
  const lost = [0, 1].map(p => !s.p[p].active && !s.p[p].bench.length);
  const w0 = won[0] || lost[1];
  const w1 = won[1] || lost[0];
  if (s.phase !== 'setup' && w0 && w1) { startTiebreaker(s); return true; }
  if (s.phase !== 'setup' && (w0 || w1)) {
    endGame(s, w0 ? 1 : 0, won[w0 ? 0 : 1] ? (s.tiebreaker ? 'took the first Prize card of the tiebreaker' : 'took every Prize card') : 'opponent has no Pokémon in play');
    return true;
  }
  if (s.phase === 'setup') return changed;
  for (const p of [s.cur, opp(s.cur)] as PlayerId[]) {
    for (const m of inPlay(s.p[p])) if (conditionProof(s, m) && Object.keys(m.cond).length) m.cond = {};
    // A Bench over its size (Area Zero Underdepths left play, or the last Tera Pokémon did): discard down to it.
    const over = s.p[p].bench.length - benchMax(s, p);
    if (over > 0) {
      ask(s, {
        player: p, kind: 'benchTrim', prompt: `Discard ${over} Pokémon from your Bench`,
        options: s.p[p].bench.map((m, i) => ({ label: `${monName(s, m)} (${where(i)})`, v: [top(m)] })), min: over, max: over,
        cont: { fn: 'benchTrim', d: p },
      });
      return true;
    }
  }
  for (const p of [s.cur, opp(s.cur)] as PlayerId[]) {
    const pl = s.p[p];
    if (!pl.active && pl.bench.length) {
      ask(s, {
        player: p, kind: 'promote', prompt: 'Choose your new Active Pokémon',
        options: pl.bench.map((m, i) => ({ label: `${monName(s, m)} (${where(i)})`, v: [i] })),
        cont: { fn: 'promote', d: p },
      });
      return true;
    }
  }
  return changed;
}

/** Knocks Out every Pokémon with damage at least its HP. Returns whether any was. */
export function knockOuts(s: GameState): boolean {
  let changed = false;
  for (const p of [s.cur, opp(s.cur)] as PlayerId[]) {
    for (const m of inPlay(s.p[p])) if (m.dmg >= hpOf(s, m)) { knockOut(s, p, m); changed = true; }
  }
  return changed;
}
defineCont('benchTrim', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  for (const [u] of picks!) { const m = pl.bench.find(x => top(x) === u)!; pl.discard.push(...leavePlay(s, p, m)); }
});

// ---------- The loop ----------

export function run(s: GameState) {
  for (let guard = 0; guard < 100_000; guard++) {
    if (s.pending || s.result !== null) return;
    if (!busy(s) && forced(s)) continue;
    const c = s.stack.pop();
    if (c) { K[c.fn](s, c.d); continue; }
    if (s.phase === 'main') { mainMenu(s); continue; }
    return;
  }
  throw new Error('The game loop ran away');
}
/** During an attack, Knock Outs and promotion wait until it has finished. */
const busy = (s: GameState) => s.stack.some(c => c.fn === 'afterAttack');

/**
 * A copy of a game to play on, for search: like structuredClone and several times faster. The card keys are shared, since a
 * game never changes them (so what the bots remember about a deck carries over to the copies); the log isn't copied.
 */
export function copyGame(s: GameState): GameState {
  const mon = (m: Mon): Mon => ({ ...m, stack: [...m.stack], energy: [...m.energy], cond: { ...m.cond } });
  const player = (x: Player): Player => ({
    ...x, deck: [...x.deck], hand: [...x.hand], discard: [...x.discard], prizes: [...x.prizes], active: x.active && mon(x.active), bench: x.bench.map(mon),
    shown: [...x.shown], bottom: [...x.bottom], top: [...x.top], seenMax: { ...x.seenMax },
  });
  const cont = (c: Cont): Cont => ({ fn: c.fn, d: typeof c.d === 'object' && c.d !== null ? structuredClone(c.d) : c.d });
  const d: GameState = {
    ...s, p: [player(s.p[0]), player(s.p[1])], stadium: s.stadium && { ...s.stadium }, flags: { ...s.flags, used: [...s.flags.used] },
    itemLock: [...s.itemLock], stack: s.stack.map(cont), pending: s.pending && { ...s.pending, cont: cont(s.pending.cont) },
  };
  if (s.coins) d.coins = [...s.coins];
  delete d.log;
  return d;
}

/** Answers the pending choice with option indices, then runs to the next decision. */
export function step(s: GameState, picks: number[]) {
  const ch = s.pending;
  if (!ch) throw new Error('No choice is pending');
  const uniq = new Set(picks);
  if (uniq.size !== picks.length || picks.length < ch.min || picks.length > ch.max || picks.some(i => !(i >= 0 && i < ch.options.length))) {
    throw new Error(`Bad picks ${JSON.stringify(picks)} for "${ch.prompt}" (${ch.min}-${ch.max} of ${ch.options.length})`);
  }
  s.pending = null;
  K[ch.cont.fn](s, ch.cont.d, picks.map(i => ch.options[i].v));
  run(s);
}

// ---------- Setup ----------

export interface NewGame { deckA: string[]; deckB: string[]; seed: number; maxTurns?: number; log?: boolean }

/** A new game: both decks shuffled, opening hands drawn (with mulligans), and the first question asked. */
export function newGame(o: NewGame): GameState {
  const keys: string[] = [];
  const mk = (list: string[]) => list.map(k => keys.push(k) - 1);
  const player = (deck: number[]): Player => ({ deck, hand: [], discard: [], prizes: [], active: null, bench: [], koTurn: -1, mulligans: 0, shown: [], prizesSeen: false, bottom: [], top: [], seenMax: {} });
  const s: GameState = {
    keys, p: [player(mk(o.deckA)), player(mk(o.deckB))], turn: 0, cur: 0, first: 0, phase: 'setup', stadium: null,
    rng: o.seed | 0, flags: freshFlags(), itemLock: [-1, -1], pending: null, stack: [], result: null,
    maxTurns: o.maxTurns ?? 120, ...(o.log ? { log: [] } : {}),
  };
  for (const pl of s.p) if (pl.deck.length !== 60) throw new Error(`A deck has ${pl.deck.length} cards, not 60`);
  deal(s);
  return s;
}

/** Shuffles, opening hands with mulligans and their extra draws, then the coin flip for who goes first. */
function deal(s: GameState) {
  for (const p of [0, 1] as PlayerId[]) {
    const pl = s.p[p];
    for (;;) {
      shuffle(s, pl.deck);
      draw(s, p, 7);
      if (pl.hand.some(u => isBasicPokemon(card(s, u)))) break;
      pl.mulligans++;
      pl.deck.push(...pl.hand);
      pl.hand = [];
    }
  }
  // Each extra mulligan the opponent took lets a player draw a card (the rules say "up to"; drawing them all is the
  // usual play).
  const extra = [s.p[1].mulligans - s.p[0].mulligans, s.p[0].mulligans - s.p[1].mulligans];
  for (const p of [0, 1] as PlayerId[]) if (extra[p] > 0) draw(s, p, extra[p]);
  // The coin flip's winner decides who goes first.
  const winner: PlayerId = flip(s) ? 0 : 1;
  s.cur = winner;
  ask(s, {
    player: winner, kind: 'first', prompt: 'You won the coin flip. Go first or second?',
    options: [{ label: 'Go first', v: [1] }, { label: 'Go second', v: [0] }], cont: { fn: 'chooseFirst', d: winner },
  });
}

/**
 * Both players met a win condition at once: a tiebreaker game (rulebook 2026, p. 21) with every card back in its
 * owner's deck and 6 Prize cards; the first player to take a Prize card wins. TCG Live calls it Sudden Death and sets
 * out 1 Prize card (fullbench 6RRd, nkr2); who wins is decided the same way.
 */
function startTiebreaker(s: GameState) {
  log(s, 'tiebreaker game');
  const all = (p: PlayerId) => {
    const pl = s.p[p];
    return [...pl.deck, ...pl.hand, ...pl.discard, ...pl.prizes, ...inPlay(pl).flatMap(cardsOf), ...(s.stadium?.owner === p ? [s.stadium.uid] : [])];
  };
  const fresh = (p: PlayerId): Player => ({
    deck: all(p), hand: [], discard: [], prizes: [], active: null, bench: [],
    koTurn: -1, mulligans: 0, shown: [], prizesSeen: false, bottom: [], top: [], seenMax: s.p[p].seenMax,
  });
  s.p = [fresh(0), fresh(1)];
  s.maxTurns = Math.max(1, s.maxTurns - s.turn); // the turn limit counts both games together
  Object.assign(s, { turn: 0, cur: 0, first: 0, phase: 'setup', stadium: null, flags: freshFlags(), itemLock: [-1, -1], pending: null, stack: [], tiebreaker: true });
  deal(s);
}
/** Whether a player has met the Prize card win condition: all 6 taken, or any in a tiebreaker game. */
const prizesWon = (s: GameState, pl: Player) => (s.tiebreaker ? pl.prizes.length < 6 : pl.prizes.length === 0);

function freshFlags() {
  return { energyAttached: false, supporterPlayed: false, retreated: false, stadiumPlayed: false, used: [] as string[], exBoost: 0, plainBoost: 0 };
}

defineCont('chooseFirst', (s, winner: PlayerId, picks) => {
  s.first = picks![0][0] ? winner : opp(winner);
  later(s, 'setupDone');
  later(s, 'setupActive', opp(s.first));
  later(s, 'setupActive', s.first);
});
defineCont('setupActive', (s, p: PlayerId) => {
  const pl = s.p[p];
  const basics = [...new Set(pl.hand.filter(u => isBasicPokemon(card(s, u))).map(u => s.keys[u]))];
  ask(s, {
    player: p, kind: 'setupActive', prompt: 'Choose your Active Pokémon',
    options: basics.map(k => ({ label: cardByKey(k)!.n, v: [pl.hand.find(u => s.keys[u] === k)!] })),
    cont: { fn: 'setupActive2', d: p },
  });
});
defineCont('setupActive2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  const uid = picks![0][0];
  removeFromHand(pl, uid);
  pl.active = newMon(s, uid);
  const basics = pl.hand.filter(u => isBasicPokemon(card(s, u)));
  if (!basics.length) return;
  ask(s, {
    player: p, kind: 'setupBench', prompt: 'Put up to 5 Basic Pokémon onto your Bench',
    options: basics.map(u => ({ label: nameOf(s, u), v: [u] })), min: 0, max: Math.min(5, basics.length),
    cont: { fn: 'setupBench', d: p },
  });
});
defineCont('setupBench', (s, p: PlayerId, picks) => {
  for (const [uid] of picks!) { removeFromHand(s.p[p], uid); putOnBench(s, p, uid, false); }
});
defineCont('setupDone', s => {
  for (const pl of s.p) pl.prizes = pl.deck.splice(0, 6);
  startTurn(s);
});

// ---------- Turns ----------

function startTurn(s: GameState) {
  s.turn++;
  s.phase = 'main';
  s.cur = (s.turn % 2 === 1 ? s.first : opp(s.first)) as PlayerId;
  s.flags = freshFlags();
  if (s.turn > s.maxTurns) { endGame(s, 0.5, `turn limit (${s.maxTurns})`); return; }
  if (!draw(s, s.cur, 1)) { endGame(s, winFor(opp(s.cur)), 'no card to draw'); return; }
}
defineCont('startTurn', s => startTurn(s));

function endTurn(s: GameState) {
  log(s, 'ends the turn');
  s.phase = 'between'; // no main menu until the next turn starts
  later(s, 'startTurn');
  // Pokémon Checkup, both Active Pokémon. Knock Outs from it are found before the next turn starts.
  for (const p of [s.cur, opp(s.cur)] as PlayerId[]) {
    const m = s.p[p].active;
    if (!m) continue;
    if (conditionProof(s, m)) m.cond = {};
    if (m.cond.poisoned) m.dmg += 10;
    if (m.cond.burned) { m.dmg += 20; if (flip(s)) m.cond.burned = false; }
    if (m.cond.asleep && flip(s)) m.cond.asleep = false;
    if (p === s.cur && m.cond.paralyzed !== undefined && m.cond.paralyzed < s.turn) delete m.cond.paralyzed;
  }
}
defineCont('endTurn', s => endTurn(s));

// ---------- The main menu ----------

const A = { END: 0, BENCH: 1, EVOLVE: 2, ATTACH: 3, PLAY: 4, RETREAT: 5, ABILITY: 6, ATTACK: 7, HAND_ABILITY: 8, BENCH_ATTACK: 9 } as const;

export function trainerCan(s: GameState, p: PlayerId, uid: number): boolean {
  const c = card(s, uid) as TrainerCard;
  const pl = s.p[p];
  const impl = TRAINERS[c.n];
  if (!impl) return false;
  if (c.k === 'Item' && s.itemLock[p] === s.turn) return false;
  if (c.k === 'Supporter' && (s.flags.supporterPlayed || isFirstTurnOf(s, p) && p === s.first)) return false;
  if (c.k === 'Stadium' && (s.flags.stadiumPlayed || (s.stadium && nameOf(s, s.stadium.uid) === c.n))) return false;
  if (c.k === 'Pokémon Tool' && !inPlay(pl).some(m => m.tool === null)) return false;
  // Genesect's ACE Nullifier (with a Tool attached): the opponent can't play ACE SPEC cards.
  if (c.ace && inPlay(s.p[opp(p)]).some(m => monName(s, m) === 'Genesect' && m.tool !== null && abilitiesWork(s, m))) return false;
  return impl.can ? impl.can(s, p, uid) : true;
}

export function attackAllowed(s: GameState, p: PlayerId, i: number): boolean {
  const m = s.p[p].active;
  return !!m && attackAllowedAtk(s, p, monCard(s, m).at[i]);
}
/** Whether the Active Pokémon can use this attack now (its own, or one Memory Helix lends it). */
export function attackAllowedAtk(s: GameState, p: PlayerId, atk: Attack): boolean {
  const m = s.p[p].active;
  if (!m || s.turn === 1) return false;
  if (m.cond.asleep || m.cond.paralyzed !== undefined) return false;
  if (m.noAttackTurn === s.turn) return false;
  if (m.lockAttack && m.lockAttack[0] === atk.n && m.lockAttack[1] === s.turn) return false;
  if (!canPayAttack(s, m, atk)) return false;
  return ATTACKS[atk.n]?.canUse?.(s, p) ?? true;
}

export function retreatAllowed(s: GameState, p: PlayerId): boolean {
  const pl = s.p[p];
  const m = pl.active;
  if (!m || !pl.bench.length || s.flags.retreated) return false;
  if (m.cond.asleep || m.cond.paralyzed !== undefined || m.noRetreatTurn === s.turn) return false;
  return m.energy.length >= retreatCost(s, m);
}

function abilityReady(s: GameState, p: PlayerId, ref: number, abName: string): boolean {
  const m = monAt(s.p[p], ref)!;
  const impl = ABILITIES[abName];
  if (!impl?.can || !abilitiesWork(s, m)) return false;
  if (s.flags.used.includes(`${top(m)}:${abName}`)) return false;
  if (impl.onePerPlayer && s.flags.used.includes(`p${p}:${impl.onePerPlayer}`)) return false;
  return impl.can(s, p, ref);
}
export function markUsed(s: GameState, p: PlayerId, m: Mon, abName: string) {
  if (!ABILITIES[abName]?.repeat) s.flags.used.push(`${top(m)}:${abName}`);
  const one = ABILITIES[abName]?.onePerPlayer;
  if (one) s.flags.used.push(`p${p}:${one}`);
}

export function mainOptions(s: GameState): Option[] {
  const p = s.cur;
  const pl = s.p[p];
  const opts: Option[] = [];
  const seen = new Set<string>();
  const add = (label: string, v: number[], key: string) => { if (!seen.has(key)) { seen.add(key); opts.push({ label, v }); } };
  for (const uid of pl.hand) {
    const c = card(s, uid);
    const k = s.keys[uid];
    if (c.s === 'P' && c.st === 0 && pl.bench.length < benchMax(s, p)) add(`Bench ${c.n}`, [A.BENCH, uid], `b${k}`);
    if (c.s === 'P' && c.st > 0 && !isFirstTurnOf(s, p)) {
      for (const ref of refsOf(pl)) {
        const m = monAt(pl, ref)!;
        // A Pokémon can't evolve the turn it was played or evolved. A Stadium like Forest of Vitality (read from its text by
        // `evolvesSameTurn`, as the review engine does) lifts both for Grass into Grass: the
        // Evolution card just played is a Pokémon played this turn too, so Bulbasaur -> Ivysaur -> Mega Venusaur ex can all
        // happen in one turn (ruled so for Forest of Giant Plants, which has the same wording).
        const settled = m.playedTurn < s.turn && m.evolvedTurn < s.turn;
        const forest = !!s.stadium && evolvesSameTurn({ name: nameOf(s, s.stadium.uid), owner: '' }, monName(s, m), c.n);
        if (monName(s, m) === c.ef && (settled || forest)) add(`Evolve ${monLabel(s, pl, ref)} into ${c.n}`, [A.EVOLVE, uid, ref], `e${k}${ref}`);
      }
    }
    if (c.s === 'P') {
      for (const ab of c.ab ?? []) {
        const h = ABILITIES[ab.n]?.fromHand;
        if (h && !s.flags.used.includes(`${uid}:${ab.n}`) && h.can(s, p, uid)) add(`Use ${ab.n} (${c.n} in your hand)`, [A.HAND_ABILITY, uid], `h${k}${ab.n}`);
      }
    }
    if (c.s === 'E' && !s.flags.energyAttached) {
      for (const ref of refsOf(pl)) add(`Attach ${c.n} to ${monLabel(s, pl, ref)}`, [A.ATTACH, uid, ref], `a${k}${ref}`);
    }
    if (c.s === 'T' && trainerCan(s, p, uid)) add(`Play ${c.n}`, [A.PLAY, uid], `t${k}`);
  }
  for (const ref of refsOf(pl)) {
    const m = monAt(pl, ref)!;
    (monCard(s, m).ab ?? []).forEach((ab, i) => { if (abilityReady(s, p, ref, ab.n)) add(`Use ${ab.n} (${monLabel(s, pl, ref)})`, [A.ABILITY, ref, i], `ab${ref}${ab.n}`); });
  }
  if (retreatAllowed(s, p)) add('Retreat', [A.RETREAT], 'r');
  if (pl.active) monCard(s, pl.active).at.forEach((atk, i) => { if (attackAllowed(s, p, i)) add(`Attack: ${atk.n}`, [A.ATTACK, i], `atk${i}`); });
  // Mew ex's Memory Helix: the attacks of any of your Benched Pokémon (with this Pokémon's Energy).
  if (pl.active && (monCard(s, pl.active).ab ?? []).some(a => a.n === 'Memory Helix') && abilitiesWork(s, pl.active)) {
    const own = new Set(monCard(s, pl.active).at.map(a => a.n));
    pl.bench.forEach((b, r) => monCard(s, b).at.forEach((atk, i) => {
      if (!own.has(atk.n) && attackAllowedAtk(s, p, atk)) add(`Attack: ${atk.n}`, [A.BENCH_ATTACK, r, i], `atkn${atk.n}`);
    }));
  }
  add('End turn', [A.END], 'end');
  return opts;
}

function mainMenu(s: GameState) {
  ask(s, { player: s.cur, kind: 'main', prompt: 'Your move', options: mainOptions(s), cont: { fn: 'main' } });
}

defineCont('main', (s, _d, picks) => {
  const v = picks![0];
  const p = s.cur;
  const pl = s.p[p];
  switch (v[0]) {
    case A.END: endTurn(s); return;
    case A.BENCH: removeFromHand(pl, v[1]); putOnBench(s, p, v[1], true); return;
    case A.EVOLVE: evolve(s, p, v[2], v[1]); return;
    case A.ATTACH: {
      removeFromHand(pl, v[1]);
      monAt(pl, v[2])!.energy.push(v[1]);
      s.flags.energyAttached = true;
      log(s, `attaches ${nameOf(s, v[1])} to ${monName(s, monAt(pl, v[2])!)}`);
      ENERGY_ON_ATTACH[nameOf(s, v[1])]?.(s, p, v[2]);
      return;
    }
    case A.HAND_ABILITY: {
      const c = card(s, v[1]) as PokemonCard;
      const ab = (c.ab ?? []).find(a => ABILITIES[a.n]?.fromHand)!;
      s.flags.used.push(`${v[1]}:${ab.n}`);
      log(s, `uses ${ab.n} from the hand`);
      ABILITIES[ab.n].fromHand!.use(s, p, v[1]);
      return;
    }
    case A.PLAY: playTrainer(s, p, v[1]); return;
    case A.RETREAT: retreat(s, p); return;
    case A.ABILITY: {
      const ref = v[1];
      const m = monAt(pl, ref)!;
      const ab = (monCard(s, m).ab ?? [])[v[2]]; // the Ability chosen, by its place on the card
      markUsed(s, p, m, ab.n);
      log(s, `uses ${ab.n}`);
      ABILITIES[ab.n].use!(s, p, ref);
      return;
    }
    case A.ATTACK: attack(s, p, monCard(s, pl.active!).at[v[1]]); return;
    case A.BENCH_ATTACK: attack(s, p, monCard(s, pl.bench[v[1]]).at[v[2]]); return;
  }
});

/** Evolves the Pokémon at `ref` with the card `uid` from the hand, and runs its on-evolve Abilities. */
export function evolve(s: GameState, p: PlayerId, ref: number, uid: number) {
  const pl = s.p[p];
  const m = monAt(pl, ref)!;
  removeFromHand(pl, uid);
  m.stack.push(uid);
  clearEffects(m);
  m.evolvedTurn = s.turn;
  log(s, `evolves into ${nameOf(s, uid)}`);
  if (abilitiesWork(s, m)) for (const ab of (card(s, uid) as PokemonCard).ab ?? []) ABILITIES[ab.n]?.onEvolve?.(s, p, ref);
}

// ---------- Trainers ----------

function playTrainer(s: GameState, p: PlayerId, uid: number) {
  const pl = s.p[p];
  const c = card(s, uid) as TrainerCard;
  removeFromHand(pl, uid);
  log(s, `plays ${c.n}`);
  if (c.k === 'Supporter') s.flags.supporterPlayed = true;
  if (c.k === 'Stadium') {
    s.flags.stadiumPlayed = true;
    if (s.stadium) s.p[s.stadium.owner].discard.push(s.stadium.uid);
    s.stadium = { uid, owner: p };
    TRAINERS[c.n].play(s, p, uid);
    return;
  }
  if (c.k === 'Pokémon Tool') {
    const refs = refsOf(pl).filter(r => monAt(pl, r)!.tool === null);
    ask(s, {
      player: p, kind: 'tool', prompt: `Attach ${c.n} to which Pokémon?`,
      options: refs.map(r => ({ label: monLabel(s, pl, r), v: [r] })), cont: { fn: 'attachTool', d: uid },
    });
    return;
  }
  pl.discard.push(uid);
  TRAINERS[c.n].play(s, p, uid);
}
defineCont('attachTool', (s, uid: number, picks) => { monAt(s.p[s.cur], picks![0][0])!.tool = uid; });

// ---------- Retreat ----------

function retreat(s: GameState, p: PlayerId) {
  const pl = s.p[p];
  ask(s, {
    player: p, kind: 'retreatTo', prompt: 'Retreat: choose the Pokémon to switch in',
    options: pl.bench.map((m, i) => ({ label: `${monName(s, m)} (${where(i)})`, v: [i] })), cont: { fn: 'retreat2', d: p },
  });
}
defineCont('retreat2', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  const m = pl.active!;
  const cost = retreatCost(s, m);
  const benchIdx = picks![0][0];
  if (cost > 0 && m.energy.length > cost) {
    ask(s, {
      player: p, kind: 'retreatEnergy', prompt: `Discard ${cost} Energy to retreat`,
      options: m.energy.map(u => ({ label: nameOf(s, u), v: [u] })), min: cost, max: cost,
      cont: { fn: 'retreat3', d: [p, benchIdx] },
    });
    return;
  }
  K.retreat3(s, [p, benchIdx], m.energy.slice(0, cost).map(u => [u]));
});
defineCont('retreat3', (s, [p, benchIdx]: [PlayerId, number], picks) => {
  const pl = s.p[p];
  const m = pl.active!;
  for (const [u] of picks!) { m.energy.splice(m.energy.indexOf(u), 1); pl.discard.push(u); }
  s.flags.retreated = true;
  switchIn(s, p, benchIdx);
  log(s, `retreats into ${monName(s, pl.active!)}`);
});

// ---------- Attacks ----------

function attack(s: GameState, p: PlayerId, atk: Attack) {
  const m = s.p[p].active!;
  log(s, `attacks with ${atk.n}`);
  later(s, 'afterAttack');
  if (m.cond.confused && !flip(s)) { m.dmg += 30; log(s, 'is Confused: tails, the attack fails'); return; }
  // Festival Lead: with Festival Grounds in play, attack a second time once this attack is done.
  if (stadiumIs(s, 'Festival Grounds') && (monCard(s, m).ab ?? []).some(a => a.n === 'Festival Lead') && abilitiesWork(s, m)) later(s, 'festival2', [p, top(m)]);
  doAttack(s, p, atk);
}
defineCont('festival2', (s, [p, uid]: [PlayerId, number]) => {
  // Knock Outs from the first attack happen now; if the opponent must promote, the second attack waits for it.
  knockOuts(s);
  const o = s.p[opp(p)];
  if (prizesWon(s, o) || prizesWon(s, s.p[p]) || (!o.active && !o.bench.length)) return;
  later(s, 'festival3', [p, uid]);
  if (!o.active) {
    ask(s, { player: opp(p), kind: 'promote', prompt: 'Choose your new Active Pokémon', options: o.bench.map((m, i) => ({ label: `${monName(s, m)} (${where(i)})`, v: [i] })), cont: { fn: 'promote', d: opp(p) } });
  }
});
defineCont('festival3', (s, [p, uid]: [PlayerId, number]) => {
  const m = s.p[p].active;
  if (!m || top(m) !== uid || !s.p[opp(p)].active || !stadiumIs(s, 'Festival Grounds')) return;
  const opts = monCard(s, m).at.flatMap((a, i) => (attackAllowed(s, p, i) ? [{ label: `Attack again: ${a.n}`, v: [i] }] : []));
  if (!opts.length) return;
  ask(s, { player: p, kind: 'attackAgain', prompt: 'Festival Lead: attack again?', options: [...opts, { label: "Don't attack again", v: [-1] }], cont: { fn: 'festival4', d: p } });
});
defineCont('festival4', (s, p: PlayerId, picks) => {
  const i = picks![0][0];
  if (i < 0) return;
  const atk = monCard(s, s.p[p].active!).at[i];
  log(s, `attacks again with ${atk.n}`);
  doAttack(s, p, atk);
});

/** Resolves an attack as `p`'s Active Pokémon's (Night Joker uses another Pokémon's attack this way). */
export function doAttack(s: GameState, p: PlayerId, atk: Attack) {
  const impl = ATTACKS[atk.n] ?? {};
  if (impl.run) { impl.run(s, p, atk); return; }
  const def = s.p[opp(p)].active;
  const base = impl.base ? impl.base(s, p, atk) : parseInt(atk.d, 10) || 0;
  const shielded = !!def && def.shieldTurn === s.turn && !impl.ignoreEffects;
  if (def && base > 0) hit(s, p, def, base, { ignoreEffects: impl.ignoreEffects });
  if (impl.after && (!shielded || impl.always)) impl.after(s, p, atk);
}

defineCont('afterAttack', s => endTurn(s));

// ---------- Searching ----------

/**
 * Asks the player to take up to `max` cards matching `ok` from their deck (they may take fewer: a search can fail).
 * Options list each card once per copy that could be taken, so identical cards don't multiply the choices.
 * The continuation gets the picked uids; the deck is shuffled afterwards by `then` (see 'searchToHand').
 */
export function searchDeck(s: GameState, p: PlayerId, prompt: string, ok: (c: Card) => boolean, max: number, cont: Cont, min = 0) {
  const pl = s.p[p];
  lookAtDeck(s, p);
  const count = new Map<string, number>();
  const options: Option[] = [];
  for (const u of pl.deck) {
    const c = card(s, u);
    if (!ok(c)) continue;
    const k = s.keys[u];
    const n = count.get(k) ?? 0;
    if (n >= max) continue;
    count.set(k, n + 1);
    options.push({ label: c.n, v: [u] });
  }
  if (!options.length) { shuffle(s, pl.deck); K[cont.fn](s, cont.d, []); return; }
  ask(s, { player: p, kind: 'search', prompt, options, min: Math.min(min, options.length), max: Math.min(max, options.length), cont });
}
defineCont('searchToHand', (s, p: PlayerId, picks) => {
  const pl = s.p[p];
  for (const [u] of picks!) { removeFromDeck(pl, u); toHandShown(pl, [u]); }
  shuffle(s, pl.deck);
});

/** Asks which of `p`'s Pokémon (refs) to target; the continuation gets [ref]. */
export function pickMon(s: GameState, chooser: PlayerId, owner: PlayerId, refs: number[], prompt: string, cont: Cont, min = 1) {
  const pl = s.p[owner];
  if (!refs.length) { K[cont.fn](s, cont.d, []); return; }
  ask(s, { player: chooser, kind: 'target', prompt, options: refs.map(r => ({ label: monLabel(s, pl, r), v: [r] })), min, max: 1, cont, owner });
}

defineCont('promote', (s, p: PlayerId, picks) => {
  switchIn(s, p, picks![0][0]);
  log(s, `promotes ${monName(s, s.p[p].active!)}`);
});

// ---------- What a player may know ----------

export interface MonView { cards: string[]; energy: string[]; tool: string | null; dmg: number; cond: Mon['cond'] }
export interface PlayerView {
  active: MonView | null; bench: MonView[]; discard: string[]; handCount: number; deckCount: number; prizeCount: number;
  /** Cards in this player's hand that the other player has seen (revealed by a search, taken back from the discard...). */
  shown: string[];
  /** The most copies of each of this player's cards the other player has seen at once (see Player.seenMax). */
  seenMax: Record<string, number>;
}
export interface Observation {
  turn: number; you: PlayerId; toAct: PlayerId; stadium: string | null; hand: string[]; me: PlayerView; them: PlayerView;
  /** Your own Prize cards, once you have looked through your deck (then they are the cards it doesn't hold); else null. */
  prizes: string[] | null;
  /** The cards you put on the bottom of your deck since it was last shuffled, still there (the last is the bottom). */
  bottom: string[];
  /** The cards you put on top of your deck since it was last shuffled, still there (the first is the top). */
  top: string[];
  choice: Choice | null;
}

/** The cards of `top` still at the start of `deck` (Ciphermaniac's Codebreaking put them there). */
export function knownTop(pl: Player): number[] {
  const out: number[] = [];
  for (let i = 0; i < pl.top.length && pl.top[i] === pl.deck[i]; i++) out.push(pl.top[i]);
  return out;
}
/** The cards of `bottom` still at the end of `deck`, in order (draws come off the top, so they stay until drawn). */
export function knownBottom(pl: Player): number[] {
  const out: number[] = [];
  for (let i = pl.bottom.length - 1, j = pl.deck.length - 1; i >= 0 && j >= 0 && pl.bottom[i] === pl.deck[j]; i--, j--) out.unshift(pl.bottom[i]);
  return out;
}

/**
 * The game as player `p` sees it: their own hand, both boards and discard piles, the cards in the opponent's hand they
 * have seen, and only the counts of other hidden cards (decks, Prize cards, the rest of the opponent's hand). What agents
 * and the network read; the full state is for the simulator. Pending choices are shown only to the player making them
 * (a search lists deck cards the searcher may see). `determinise` (sampler.ts) re-deals every card this doesn't show.
 */
export function observe(s: GameState, p: PlayerId): Observation {
  const names = (uids: number[]) => uids.map(u => nameOf(s, u));
  const mv = (m: Mon | null): MonView | null => m && { cards: names(m.stack), energy: names(m.energy), tool: m.tool === null ? null : nameOf(s, m.tool), dmg: m.dmg, cond: { ...m.cond } };
  const pv = (pl: Player): PlayerView => ({ active: mv(pl.active), bench: pl.bench.map(m => mv(m)!), discard: names(pl.discard), handCount: pl.hand.length, deckCount: pl.deck.length, prizeCount: pl.prizes.length, shown: names(pl.shown).sort(), seenMax: seenMax(s, s.p[0] === pl ? 0 : 1) });
  const me = s.p[p];
  return {
    turn: s.turn, you: p, toAct: s.pending?.player ?? s.cur, stadium: s.stadium ? nameOf(s, s.stadium.uid) : null,
    hand: names(me.hand), me: pv(me), them: pv(s.p[opp(p)]),
    prizes: me.prizesSeen ? names(me.prizes).sort() : null, bottom: names(knownBottom(me)), top: names(knownTop(me)),
    choice: s.pending?.player === p ? s.pending : null,
  };
}
