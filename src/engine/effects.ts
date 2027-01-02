// Card effects the policy can simulate, recognised from card text. Each helper returns null/false when the
// card doesn't have the effect, so unknown cards fall through to "the engine can't simulate this".
import type { Mon } from './game';
import { pokemon, trainer, lookup, canPay, energyOn, energyOfType, givesType, isOfType, unitsOf, energyType, remembered, type TypeLetter, type PokemonCard } from './cards';

export const TYPE_LETTER: Record<string, TypeLetter> = {
  grass: 'G', fire: 'R', water: 'W', lightning: 'L', psychic: 'P', fighting: 'F', darkness: 'D', metal: 'M', fairy: 'Y', colorless: 'C',
};

export type Stadium = { name: string; owner: string } | undefined;

// Stadium text -> the kind of Pokemon it switches Abilities off for ('colorless', 'evolution'), or '' for none. Keyed by
// the text itself, so each printing answers for its own text; the engine asks for every Pokemon on every board it tries.
const noAbilitiesFor = remembered((text: string) =>
  text.match(/(\w+) Pok[eé]mon in play \(both yours and your opponent's\) have no Abilities/i)?.[1].toLowerCase() ?? '');

/** False when the Stadium in play switches off this Pokemon's Abilities (e.g. Team Rocket's Watchtower). */
export function abilitiesOn(name: string, stadium: Stadium): boolean {
  if (!stadium) return true;
  const w = noAbilitiesFor(trainer(stadium.name)?.t ?? '');
  if (!w) return true;
  const c = pokemon(name);
  if (!c) return true;
  if (w === 'evolution') return c.st === 0;
  const t = TYPE_LETTER[w];
  return !(t && c.ty.includes(t));
}

export const abilities = (m: Mon, stadium: Stadium) => (abilitiesOn(m.name, stadium) ? pokemon(m.name)?.ab ?? [] : []);

export interface AccelAbility {
  type: TypeLetter; from: 'hand' | 'discard'; self: boolean; times: number; ability: string;
  /** "1 of your Psychic Pokémon": only Pokemon of this type can take the Energy. */
  targetType?: TypeLetter;
  /** "1 of your Benched Pokémon": only a Benched Pokemon can take it. */
  benchOnly?: boolean;
  /** Damage counters put on the Pokemon that took the Energy, each time (Psychic Embrace: 2). */
  counters: number;
}

/**
 * "Attach a Basic X Energy card from your hand/discard pile to this Pokemon / 1 of your [Psychic | Benched] Pokemon"
 * (Teal Dance, Ripening Charge, Psychic Embrace).
 */
export function accelAbility(name: string): AccelAbility | null {
  for (const a of pokemon(name)?.ab ?? []) {
    const m = a.t.match(/attach (?:a|up to \d+) Basic (\w+) Energy cards? from your (hand|discard pile) to (this Pok[eé]mon|1 of your (?:(\w+) )?Pok[eé]mon)/i);
    if (!m) continue;
    const word = m[4]?.toLowerCase();
    if (word && word !== 'benched' && !TYPE_LETTER[word]) continue; // a condition this doesn't model
    const counters = a.t.match(/put (\d+) damage counters? on that Pok[eé]mon/i);
    return {
      type: energyType(`Basic ${m[1]} Energy`), from: m[2].startsWith('hand') ? 'hand' : 'discard', self: m[3].startsWith('this'),
      times: /as often as you like/i.test(a.t) ? 3 : 1, ability: a.n,
      targetType: word && word !== 'benched' ? TYPE_LETTER[word] : undefined, benchOnly: word === 'benched',
      counters: counters ? +counters[1] : 0,
    };
  }
  return null;
}

/**
 * "Attach a Basic Fire Energy card, a Basic Lightning Energy card, or 1 of each from your hand to your Electivire and
 * Magmortar in any way you like" (Buddy Boost, Pyro Dance): the two types, one card of each at most, and the Pokemon that
 * can take them, by name or by type (none listed: any).
 */
export function eachKindAbility(name: string): { types: TypeLetter[]; names: string[]; targetTypes: TypeLetter[] } | null {
  for (const a of pokemon(name)?.ab ?? []) {
    const m = a.t.match(/attach a Basic (\w+) Energy card, a Basic (\w+) Energy card, or 1 of each from your hand to your (.+?) in any way you like/i);
    if (!m) continue;
    const types = [m[1], m[2]].map(w => TYPE_LETTER[w.toLowerCase()]);
    if (types.some(t => !t)) continue;
    const names: string[] = []; const targetTypes: TypeLetter[] = [];
    for (const who of m[3].split(' and ')) {
      const word = who.match(/^(?:(\w+) )?Pok[eé]mon$/i);
      if (!word) names.push(who);
      else if (word[1] && TYPE_LETTER[word[1].toLowerCase()]) targetTypes.push(TYPE_LETTER[word[1].toLowerCase()]);
      else if (word[1]) return null; // a class this doesn't model
    }
    return { types, names, targetTypes };
  }
  return null;
}

/** Can `target` take Energy from that Ability? */
export function eachKindFits(ab: { names: string[]; targetTypes: TypeLetter[] }, target: Mon): boolean {
  if (!ab.names.length && !ab.targetTypes.length) return true;
  return ab.names.includes(target.name) || ab.targetTypes.some(t => pokemon(target.name)?.ty.includes(t));
}

/** Can `target` take Energy from this Ability (its type, and the Bench if the Ability says so)? */
export function accelFits(ab: AccelAbility, target: Mon, onBench: boolean): boolean {
  if (ab.benchOnly && !onBench) return false;
  return !ab.targetType || !!pokemon(target.name)?.ty.includes(ab.targetType);
}

/**
 * "When you play this Pokémon from your hand to evolve 1 of your Pokémon during your turn, you may search your deck for
 * up to 3 Basic Fire Energy cards and attach them to your Pokémon in any way you like" (Infernal Reign).
 */
export function onEvolveAttach(name: string): DeckAttach | null {
  const a = pokemon(name)?.ab?.find(x => /^When you play this Pok[eé]mon from your hand to evolve/i.test(x.t));
  return a ? deckAttach(name, a.n) : null;
}

/**
 * "During your opponent's next turn, prevent all damage from attacks done to this Pokémon" (Chaos Crawler). Not when a
 * coin flip decides it (Deep Submergence): the log doesn't say how the flip went in a way the replay reads.
 * effects: it also stops the attacks' effects ("prevent all damage from and effects of attacks"), so a Knock Out by effect
 * (Terminal Period) is stopped too.
 */
export function attackShield(text: string | undefined): { effects: boolean } | null {
  if (!text || /flip a coin/i.test(text)) return null;
  const m = text.match(/During your opponent['’]s next turn, prevent all damage (from and effects of|from) attacks done to this Pok[eé]mon/i);
  return m ? { effects: /effects/i.test(m[1]) } : null;
}

/**
 * A Trainer that searches the deck for one Trainer card and puts it in the hand: Team Rocket's Petrel ("a Trainer card"),
 * Team Rocket's Transceiver ("a Supporter card that has \"Team Rocket\" in its name"). find: the kind it finds; named:
 * text the found card's name must have.
 */
export function tutor(card: string): { find: 'Trainer' | 'Supporter' | 'Item' | 'Pokémon Tool'; named?: string } | null {
  const m = (trainer(card)?.t ?? '').match(/^Search your deck for an? (Trainer|Supporter|Item|Pok[eé]mon Tool) card(?: that has "(.+?)" in its name)?, reveal it, and put it into your hand/i);
  if (!m) return null;
  const find = /^pok/i.test(m[1]) ? 'Pokémon Tool' : (m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()) as 'Trainer' | 'Supporter' | 'Item';
  return { find, named: m[2] };
}

/**
 * An Item that searches the deck for Basic Pokémon and puts them straight onto the Bench: Buddy-Buddy Poffin (up to 2 with
 * 70 HP or less), Nest Ball (1), Hop's Bag (up to 2 "Hop's" Pokémon). count: how many; maxHp, named: what they must be.
 */
export function benchItem(card: string): { count: number; maxHp?: number; named?: string } | null {
  const tr = trainer(card);
  const m = tr?.k === 'Item' && tr.t.match(/^Search your deck for (?:up to (\d+)|an?) Basic (?:([\w.-]+['’]s) )?Pok[eé]mon(?: with (\d+) HP or less)? and put (?:them|it) onto your Bench/i);
  if (!m) return null;
  return { count: Number(m[1] ?? 1), ...(m[3] ? { maxHp: Number(m[3]) } : {}), ...(m[2] ? { named: m[2] } : {}) };
}

/**
 * An Ability that searches the deck for a Trainer when its Pokémon is played from the hand onto the Bench (Meowth ex's
 * Last-Ditch Catch: "when you play this Pokémon from your hand onto your Bench, you may use this Ability. Search your deck
 * for a Supporter card, reveal it, and put it into your hand"). `ability`: its name; `find`, `named`: as tutor's.
 */
export function benchTutor(card: string): { ability: string; find: 'Trainer' | 'Supporter' | 'Item' | 'Pokémon Tool'; named?: string } | null {
  for (const ab of pokemon(card)?.ab ?? []) {
    const t = (ab.t ?? '').replace(/\s+/g, ' ');
    if (!/when you play this Pok[eé]mon from your hand onto your Bench/i.test(t)) continue;
    const m = t.match(/Search your deck for an? (Trainer|Supporter|Item|Pok[eé]mon Tool) card(?: that has "(.+?)" in its name)?, reveal it, and put it into your hand/i);
    if (!m) continue;
    const find = /^pok/i.test(m[1]) ? 'Pokémon Tool' : (m[1][0].toUpperCase() + m[1].slice(1).toLowerCase()) as 'Trainer' | 'Supporter' | 'Item';
    return { ability: ab.n, find, named: m[2] };
  }
  return null;
}

/**
 * "During your next turn, this Pokémon can't use <attack> / can't use attacks / can't attack" (Mega Brave, Eon Blade).
 * `attack` names the one attack it locks; without it, every attack is locked. Only as a sentence of its own: a lock that
 * hangs on a condition ("Flip a coin. If tails, during your next turn ...") isn't treated as certain.
 */
export function attackLock(text: string | undefined): { attack?: string } | null {
  const m = text?.match(/(?:^|[.!]\s+)During your next turn, this Pok[eé]mon can['’]t (?:use (.+?)|attack)\./);
  if (!m) return null;
  return m[1] && !/^attacks$/i.test(m[1]) ? { attack: m[1] } : {};
}

/**
 * Attacks that hit any one of the opponent's Pokemon, the Bench included, with no damage printed in the corner (Roaring
 * Scream, Cruel Arrow): "This attack does 20 damage to 1 of your opponent's Pokémon for each damage counter on this
 * Pokémon." No Weakness or Resistance on the Bench. Null for wordings this doesn't model (conditions, coin flips).
 */
export interface Snipe { n: number; benchOnly: boolean; per?: 'own counters' | 'target counters' | 'own energy' | 'prizes taken'; energyType?: TypeLetter }
export function snipeAttack(text: string | undefined): Snipe | null {
  if (!text || /^flip/i.test(text)) return null;
  const m = text.match(/this attack does (\d+) damage to 1 of your opponent's (Benched )?Pok[eé]mon(?: for each ([^.(]+?))?\s*(?:\.|\()/i);
  if (!m) return null;
  const base = { n: +m[1], benchOnly: !!m[2] };
  const each = m[3]?.toLowerCase();
  if (!each) return base;
  if (/^damage counter on this pok/.test(each)) return { ...base, per: 'own counters' };
  if (/^damage counter on that pok/.test(each)) return { ...base, per: 'target counters' };
  if (/^prize cards? your opponent has taken/.test(each)) return { ...base, per: 'prizes taken' };
  const e = each.match(/^(?:(\w+) )?energy attached to this pok/);
  if (e && (!e[1] || TYPE_LETTER[e[1]])) return { ...base, per: 'own energy', energyType: e[1] ? TYPE_LETTER[e[1]] : undefined };
  return null;
}

export interface DeckAttach { name: string; isAttack: boolean; cost: string; perHeads: number; flips: number; type?: TypeLetter; to: 'any' | 'bench' | 'self' | 'eachBench';
  /** Only Pokemon whose name starts with this ("Marnie's"). */
  cls?: string }

/** "Search your deck for up to N Basic Energy cards and attach them to your Pokemon in any way you like" (Kaleidowaltz). */
export function deckAttach(name: string, effect: string): DeckAttach | null {
  const c = pokemon(name);
  if (!c) return null;
  const at = c.at.find(a => a.n === effect);
  const ab = c.ab?.find(a => a.n === effect);
  const t = at?.t ?? ab?.t ?? '';
  // "For each of your Benched Pokémon, search your deck for a Basic Psychic Energy card and attach it to that Pokémon"
  // (Overflowing Wishes).
  const each = t.match(/^For each of your Benched Pok[eé]mon, search your deck for a Basic (\w+) Energy card and attach it to that Pok[eé]mon/i);
  if (each && TYPE_LETTER[each[1].toLowerCase()]) {
    return { name: effect, isAttack: !!at, cost: at?.c ?? '', perHeads: 1, flips: 0, type: TYPE_LETTER[each[1].toLowerCase()], to: 'eachBench' };
  }
  // "Flip a coin until you get tails. Search your deck for an amount of Basic Energy up to the number of heads and attach
  // it to this Pokémon" (Gormandizer): one heads, the usual.
  const tails = t.match(/^Flip a coin until you get tails\. Search your deck for an amount of Basic (?:(\w+) )?Energy up to the number of heads and attach it to this Pok[eé]mon/i);
  if (tails) return { name: effect, isAttack: !!at, cost: at?.c ?? '', perHeads: 1, flips: 0, type: tails[1] ? TYPE_LETTER[tails[1].toLowerCase()] : undefined, to: 'self' };
  // "attach them to your Marnie's Pokémon in any way you like" (Punk Up): cls names the Pokemon that can take them.
  const m = t.match(/search your deck for (?:up to (\d+)|an?) Basic (?:(\w+) )?Energy cards? and attach (?:them|it) to (your (?:([\w.-]+['’]s) )?Pok[eé]mon|your Benched Pok[eé]mon|this Pok[eé]mon)/i);
  if (!m) return null;
  const flips = t.match(/Flip (\d+) coins?\. For each heads/i);
  return {
    name: effect, isAttack: !!at, cost: at?.c ?? '', perHeads: m[1] ? +m[1] : 1, flips: flips ? +flips[1] : 0,
    type: m[2] ? TYPE_LETTER[m[2].toLowerCase()] : undefined,
    to: /benched/i.test(m[3]) ? 'bench' : /this/i.test(m[3]) ? 'self' : 'any', cls: m[4]?.replace('’', "'"),
  };
}

/** Energy this effect attaches when we don't know the coin flips: assume below-average luck (floor of the expected heads). */
export function expectedDeckAttach(d: DeckAttach): number {
  return d.flips ? Math.max(1, Math.floor(d.flips / 2)) * d.perHeads : d.perHeads;
}

/** Items/Supporters that move Energy between your own Pokemon (Energy Switch, Poppy). */
export function moveEnergy(card: string): { count: number; basicOnly: boolean; benchToActive?: boolean } | null {
  const t = trainer(card)?.t ?? '';
  const m = t.match(/^Move (?:an?|up to (\d+)) (Basic )?Energy from 1 of your Pok[eé]mon to another of your Pok[eé]mon/i);
  if (m) return { count: m[1] ? +m[1] : 1, basicOnly: !!m[2] };
  // N's Plan: "Move up to 2 Energy from your Benched Pokémon to your Active Pokémon."
  const b = t.match(/^Move (?:an?|up to (\d+)) (Basic )?Energy from your Benched Pok[eé]mon to your Active Pok[eé]mon\.?$/i);
  return b ? { count: b[1] ? +b[1] : 1, basicOnly: !!b[2], benchToActive: true } : null;
}

/**
 * Abilities that move Energy between your own Pokemon as often as you like: "Move a Basic Grass Energy from 1 of your
 * Pokémon to another of your Pokémon" (Solar Transfer), "...from 1 of your Benched Pokémon to your Active Pokémon" (Wash
 * Out, Fire Off), "Move an Energy from 1 of your other Pokémon to this Pokémon" (Bubble Gathering). type: the only Energy
 * type it moves, if it names one; to: where the Energy may go.
 */
export interface EnergyMoveAbility { ability: string; type?: TypeLetter; basicOnly: boolean; benchOnly: boolean; to: 'any' | 'active' | 'self' }
export function energyMoveAbility(name: string): EnergyMoveAbility | null {
  for (const a of pokemon(name)?.ab ?? []) {
    const m = a.t.match(/^As often as you like during your turn, you may (?:use this Ability\. )?move an? (Basic )?(?:(\w+) )?Energy from 1 of your (Benched |other )?Pok[eé]mon to (another of your Pok[eé]mon|your Active Pok[eé]mon|this Pok[eé]mon)\.?$/i);
    if (!m) continue;
    const word = m[2]?.toLowerCase();
    if (word && !TYPE_LETTER[word]) continue;
    const to = /^another/i.test(m[4]) ? 'any' : /active/i.test(m[4]) ? 'active' : 'self';
    return { ability: a.n, type: word ? TYPE_LETTER[word] : undefined, basicOnly: !!m[1], benchOnly: /benched/i.test(m[3] ?? ''), to };
  }
  return null;
}

// The always-on Abilities the engine reads. One copy each: readsPassive (the review's "not counted" note, unread.ts) must
// say "read" exactly where the code below reads them.
const ITEM_LOCK = /As long as this Pok[eé]mon is in the Active Spot, your opponent can['’]t play any Item cards/i;
const ENERGY_BOOST = /Each Basic (\w+) Energy attached to all of your Pok[eé]mon provides/i;
const TWICE = /If (.+?) is in play, this Pok[eé]mon may use an attack it has twice/i;
const BLOCKS = /^Prevent all damage done to this Pok[eé]mon by attacks from your opponent's (.+?)\.$/i;
const TAKES_LESS = /^(If this Pok[eé]mon has full HP, it|This Pok[eé]mon) takes (\d+) less damage from attacks(?: from your opponent's Pok[eé]mon)? \(after applying Weakness and Resistance\)\.$/i;
const STURDY = /^If this Pok[eé]mon has full HP and would be Knocked Out by damage from an attack, it is not Knocked Out, and its remaining HP becomes 10\.$/i;
const NEW_WEAKNESS = /The Weakness of each of your opponent['’]s (\w+) Pok[eé]mon in play is now (\w+)/i;
export const LENDS_ATTACKS = /can use the attacks of any of your Benched Pok[eé]mon/i;

/** Does the engine count this always-on Ability? `theirs`: it is on the opponent's side (only their Item lock is counted). */
export function readsPassive(text: string, theirs: boolean): boolean {
  const t = text.replace(/\s+/g, ' ').trim();
  const b = t.match(BLOCKS);
  if (b) return b[1].split(/ and /i).every(knownBlockedClass);
  if (ITEM_LOCK.test(t)) return theirs && !/Pok[eé]mon Tool/i.test(t);
  return [FREE_RETREAT, ENERGY_BOOST, TWICE, TAKES_LESS, STURDY, NEW_WEAKNESS, LENDS_ATTACKS].some(re => re.test(t));
}

const FREE_RETREAT = /^Your (Basic )?Pok[eé]mon in play have no Retreat Cost/i;
/** Has this Pokemon an Ability that takes away the Retreat Cost of your others in play (Latias ex's Skyliner)? */
export const freesRetreat = (name: string) => !!pokemon(name)?.ab?.some(a => FREE_RETREAT.test(a.t));
/** "Your (Basic) Pokemon in play have no Retreat Cost" (Latias ex's Skyliner). */
export function freeRetreat(board: Mon[], active: Mon, stadium: Stadium): boolean {
  for (const m of board) {
    for (const a of abilities(m, stadium)) {
      const r = a.t.match(FREE_RETREAT);
      if (r && (!r[1] || pokemon(active.name)?.st === 0)) return true;
    }
  }
  return false;
}

/** Types whose Basic Energy counts double on this side ("Each Basic Grass Energy ... provides GrassGrass Energy", Wild Growth). */
export function boostedTypes(board: Mon[], stadium: Stadium): TypeLetter[] {
  const out: TypeLetter[] = [];
  for (const m of board) {
    for (const a of abilities(m, stadium)) {
      const r = a.t.match(ENERGY_BOOST);
      const t = r && TYPE_LETTER[r[1].toLowerCase()];
      if (t && !out.includes(t)) out.push(t);
    }
  }
  return out;
}

/**
 * "Discard the top card of your deck, and if that card is a Pokémon that doesn't have a Rule Box, choose 1 of its attacks
 * and use it as this attack" (Slowking's Seek Inspiration): the attack is a draw from the deck.
 */
export const copiesTopDeckAttack = (text: string | undefined) =>
  /discard the top card of your deck, and if that card is a Pok[eé]mon that doesn't have a Rule Box, choose 1 of its attacks and use it as this attack/i.test(text ?? '');

/** "Both Active Pokémon are Knocked Out." (Annihilape's Destined Fight.) */
export const knocksOutBoth = (text: string | undefined) => /^Both Active Pok[eé]mon are Knocked Out\.?$/i.test((text ?? '').trim());

/**
 * "Put N damage counters on your opponent's (Benched) Pokemon in any way you like" as part of a damaging attack
 * (Phantom Dive: 6 on the Bench; Hollow Hands, Hex Hurl). Counters aren't damage: no Weakness, Resistance or boosts.
 */
export function spreadCounters(text: string | undefined): { n: number; benchOnly: boolean } | null {
  const m = text?.match(/put (\d+) damage counters on your opponent's (Benched )?Pok[eé]mon in any way you like/i);
  return m ? { n: +m[1], benchOnly: !!m[2] } : null;
}

/** "If this Pokemon has any X Energy attached, you may move up to N damage counters from 1 of your Pokemon to 1 of
 *  your opponent's Pokemon" (Munkidori's Adrena-Brain). */
export function counterMove(name: string): { count: number; needType?: TypeLetter; ability: string } | null {
  for (const a of pokemon(name)?.ab ?? []) {
    const m = a.t.match(/move up to (\d+) damage counters? from 1 of your Pok[eé]mon to 1 of your opponent's Pok[eé]mon/i);
    if (!m) continue;
    const need = a.t.match(/if this Pok[eé]mon has any (\w+) Energy attached/i);
    return { count: +m[1], needType: need ? TYPE_LETTER[need[1].toLowerCase()] : undefined, ability: a.n };
  }
  return null;
}

/** The Energy type an Ability needs on its own Pokemon ("if this Pokémon has any Darkness Energy attached"), if any. */
export function abilityNeedsEnergy(name: string, ability: string | undefined): TypeLetter | null {
  const a = pokemon(name)?.ab?.find(x => x.n === ability);
  const m = a?.t.match(/if this Pok[eé]mon has any (\w+) Energy attached/i);
  return m ? TYPE_LETTER[m[1].toLowerCase()] ?? null : null;
}

/** "If your opponent's Active Pokemon has exactly N damage counters on it, that Pokemon is Knocked Out" (Terminal Period),
 *  or "Knock Out 1 of your opponent's Pokemon that has exactly N damage counters on it" (Euclase). */
export function exactCounterKO(text: string | undefined): { n: number; any: boolean } | null {
  if (!text) return null;
  const a = text.match(/Active Pok[eé]mon has exactly (\d+) damage counters on it, that Pok[eé]mon is Knocked Out/i);
  if (a) return { n: +a[1], any: false };
  const b = text.match(/Knock Out 1 of your opponent's Pok[eé]mon that has exactly (\d+) damage counters on it/i);
  return b ? { n: +b[1], any: true } : null;
}

/** "Switch 1 of your Benched X Pokemon, except any Y, with your Active Pokemon. If you do, the new Active Pokemon is now Z"
 *  (Pecharunt ex's Subjugating Chains). */
export function abilitySwitch(name: string): { type?: TypeLetter; except?: string; status?: string; ability: string } | null {
  for (const a of pokemon(name)?.ab ?? []) {
    const m = a.t.match(/switch 1 of your Benched (?:(\w+) )?Pok[eé]mon(?:, except any ([^,]+),)? with your Active Pok[eé]mon/i);
    if (!m) continue;
    const st = a.t.match(/the new Active Pok[eé]mon is now (\w+)/i);
    return { type: m[1] ? TYPE_LETTER[m[1].toLowerCase()] : undefined, except: m[2]?.trim(), status: st?.[1], ability: a.n };
  }
  return null;
}

/** "Heal N damage from your Active Pokemon (that has M or more Energy attached)" (Jumbo Ice Cream). */
export function healItem(card: string): { amount: number; minEnergy: number } | null {
  const m = (trainer(card)?.t ?? '').match(/^Heal (\d+) damage from your Active Pok[eé]mon(?: that has (\d+) or more Energy attached)?/i);
  return m ? { amount: +m[1], minEnergy: m[2] ? +m[2] : 0 } : null;
}

export interface Disruption {
  card: string;
  /** Opponent's hand size afterwards; 'prizes' = one card per remaining Prize card (Iono). */
  to: number | 'prizes';
  /** True when the new hand is random (shuffled and redrawn); false when the opponent chooses what to keep. */
  random: boolean;
  /** The user's own hand is shuffled away too. */
  selfShuffle: boolean;
  /** With selfShuffle: the cards the user draws afterwards ('prizes': one per Prize card they have left). */
  selfDraw?: number | 'prizes';
  maxOppPrizes?: number;
  needKoLastTurn?: boolean;
}

/**
 * Cards a draw Supporter draws for the user, for next turn's outs (policy.ts Outs): "Draw N cards", "Discard your hand and
 * draw N", "Shuffle your hand into your deck. Then, draw N", Judge's "each player ... draws N"; "Draw cards until you have N
 * cards in your hand" counts N less `hand`; Iono-style "a card for each of their remaining Prize cards" counts `prizes`.
 * Only a card whose text starts with the draw counts: a draw behind a condition or a cost (Emma, Gwynn, Kofu) doesn't.
 * Null when it isn't one.
 */
export function supporterDraws(card: string, hand: number, prizes: number): number | null {
  const tr = trainer(card);
  if (tr?.k !== 'Supporter') return null;
  const t = tr.t.replace(/\s+/g, ' ');
  let m = t.match(/^(?:Discard your hand and draw|Shuffle your hand into your deck\. Then, draw|Draw|Each player shuffles their hand into their deck and draws) (\d+) cards/i);
  // "If you have exactly 6 Prize cards remaining, draw 8 cards instead" (Lillie's Determination).
  const more = t.match(/If you have exactly (\d+) Prize cards? remaining, draw (\d+) cards instead/i);
  if (m) return more && prizes === +more[1] ? +more[2] : +m[1];
  m = t.match(/^Draw cards until you have (\d+) cards in your hand/i);
  if (m) return Math.max(0, +m[1] - hand);
  if (/^Each player shuffles (?:their|his or her) hand.*draws? a card for each of (?:their|his or her) remaining Prize cards/i.test(t)) return prizes;
  return null;
}

/** What an Ability that draws cards needs and gives, from its text (drawAbility). */
export interface DrawAbility {
  name: string;
  /** Draws this many cards (`activeMore` more from the Active Spot), or until the hand holds `until`. */
  draws: number; activeMore: number; until?: number;
  /** Only from the Active Spot (Run Errand); only after a Knock Out on their last turn (Flip the Script); only with this
   *  Pokémon in play (Lunar Cycle's Solrock); one use a turn for all copies. */
  active: boolean; needKo: boolean; needs?: string; once: boolean;
  /** Cards from the hand it costs (Trade), or one Energy card from it, discarded or attached (Teal Dance): its kind, or
   *  'any'. `benchTo`: it goes onto a Benched Pokémon. */
  cards: number; energy?: string; benchTo: boolean;
  /** Basic Energy of this kind it discards from the Pokémon itself (Flashing Draw). */
  ownEnergy?: string;
  /** The Pokémon goes back into the deck with it (Run Away Draw). */
  leaves: boolean;
}

/**
 * An Ability of this Pokémon the user can use again each turn to draw cards. Null for one that goes off only as the
 * Pokémon comes into play (Psychic Draw), at the end of the turn, on the first turn or after another card, and for one that
 * gives up the hand (Nest Stash).
 */
export function drawAbility(name: string): DrawAbility | null {
  for (const ab of pokemon(name)?.ab ?? []) {
    const t = (ab.t ?? '').replace(/\s+/g, ' ');
    if (!/once during your turn/i.test(t) || /when you play this|at the end of your turn|if you played |shuffle your hand|discard your hand|your opponent shuffles?|have your opponent/i.test(t)) continue;
    const until = t.match(/draws? cards until you have (\d+) cards in your hand/i);
    const n = until ? null : t.match(/\bdraws? (a|\d+) cards?\b/i);
    if (!until && !n) continue;
    const cost = t.match(/(?:discard|put) (a|\d+) cards? from your hand(?: on the bottom of your deck)? in order to/i);
    const energy = t.match(/(?:discard|attach) an? (?:(Basic \w+) )?Energy card from your hand/i);
    return {
      name: ab.n, draws: n ? (/^a$/i.test(n[1]) ? 1 : +n[1]) : 0, until: until ? +until[1] : undefined,
      activeMore: +(t.match(/if this Pok[eé]mon is in the Active Spot, draw (\d+) more/i)?.[1] ?? 0),
      active: /if this Pok[eé]mon is in the Active Spot, you may/i.test(t),
      needKo: /Knocked Out during your opponent[’']s last turn/i.test(t),
      needs: t.match(/if you have ([^,]+?) in play/i)?.[1],
      once: /can[’']t use more than 1 /i.test(t),
      cards: cost ? (/^a$/i.test(cost[1]) ? 1 : +cost[1]) : 0,
      energy: energy ? (energy[1] ? `${energy[1]} Energy` : 'any') : undefined,
      benchTo: /to 1 of your Benched Pok[eé]mon/i.test(t),
      ownEnergy: t.match(/discard an? (Basic \w+ Energy) from this Pok[eé]mon/i)?.[1],
      leaves: /shuffle this Pok[eé]mon/i.test(t),
    };
  }
  return null;
}

/**
 * A Basic Pokémon players keep a Bench spot for until its moment comes: its Ability searches the deck as it is benched
 * (Meowth ex) or draws after a Knock Out (Fezandipiti ex).
 */
export const benchCaller = (name: string): boolean => pokemon(name)?.st === 0 && (!!benchTutor(name) || !!drawAbility(name)?.needKo);

/** An Item that puts a Basic Energy card of this kind ("Basic Fighting Energy") into the hand, and from where: the deck
 *  (Fighting Gong, Energy Search) or the discard pile (Night Stretcher). Not one with a condition or a coin. Null when it doesn't. */
export function energyItem(card: string, kind: string): 'deck' | 'discard' | null {
  const tr = trainer(card);
  if (tr?.k !== 'Item') return null;
  const t = tr.t.replace(/\s+/g, ' ').replace(/^You can use this card only if you discard another card from your hand\. /i, '');
  const m = t.match(/^Search your deck for ([^.]*?), reveal (?:it|them), and put (?:it|them) into your hand/i) ?? t.match(/^Put ([^.]*?) from your (discard) pile into your hand/i);
  if (!m || !(/\bBasic Energy cards?\b/i.test(m[1]) || new RegExp(`\\b${kind} cards?\\b`, 'i').test(m[1]))) return null;
  return m[2] ? 'discard' : 'deck';
}

/** Trainer cards that shrink or refresh the opponent's hand (Xerosic's Machinations, Special Red Card, Judge, Iono...). */
export function handDisruption(card: string): Disruption | null {
  const t = (trainer(card)?.t ?? '').replace(/\s+/g, ' ');
  if (!t) return null;
  const cond = {
    maxOppPrizes: (m => (m ? +m[1] : undefined))(t.match(/only if your opponent has (\d+) or fewer Prize cards remaining/i)),
    needKoLastTurn: /only if any of your (?:[\w' ]+ )?Pok[eé]mon were Knocked Out during your opponent's last turn/i.test(t) || undefined,
  };
  let m = t.match(/(Your opponent|Each player) discards cards from their hand until they have (\d+) cards/i);
  if (m) return { card, to: +m[2], random: false, selfShuffle: false, ...cond };
  m = t.match(/Your opponent shuffles their hand (?:and puts it on the bottom of their deck|into their deck)\..*?they draw (\d+) cards/i);
  if (m) return { card, to: +m[1], random: true, selfShuffle: false, ...cond };
  m = t.match(/Each player shuffles their hand into their deck and draws (\d+) cards/i);
  if (m) return { card, to: +m[1], random: true, selfShuffle: true, selfDraw: +m[1], ...cond };
  m = t.match(/Each player shuffles their hand into their deck\. Then, you draw (\d+) cards, and your opponent draws (\d+) cards/i);
  if (m) return { card, to: +m[2], random: true, selfShuffle: true, selfDraw: +m[1], ...cond };
  if (/Each player shuffles their hand and puts it on the bottom of their deck.*draws a card for each of their remaining Prize cards/i.test(t)) {
    return { card, to: 'prizes', random: true, selfShuffle: true, selfDraw: 'prizes', ...cond };
  }
  m = t.match(/Each player shuffles their hand and puts it on the bottom of their deck.*If heads, that player draws (\d+) cards\. If tails, they draw (\d+) cards/i);
  if (m) { const n = Math.floor((+m[1] + +m[2]) / 2); return { card, to: n, random: true, selfShuffle: true, selfDraw: n, ...cond }; }
  return null;
}

/** An attack that makes the opponent reveal their hand and lets you discard a card from it (Claw of Darkness). */
export const attackDiscardsFromHand = (text: string | undefined) => /reveals their hand, and you discard (?:a|1) card/i.test(text ?? '');

/**
 * The odds that an attack stops the opponent playing Items on their next turn (Itchy Pollen: 1; Enveloping Shadow, on a
 * coin flip: 0.5), else 0.
 */
export function itemLockOdds(text: string | undefined): number {
  if (!/during your opponent's next turn, they can't play any Item cards/i.test(text ?? '')) return 0;
  return /flip a coin\. if heads, during/i.test(text!) ? 0.5 : 1;
}

/** An Ability that keeps the other player from playing Items while its Pokémon is Active (Jellicent ex's Oceanic Curse, Tyranitar's Daunting Gaze). */
export function activeItemLock(name: string): boolean {
  return !!pokemon(name)?.ab?.some(a => ITEM_LOCK.test(a.t ?? ''));
}

/** Energy this Pokemon provides, counting boosted Basic Energy twice. */
export function energyUnits(energies: string[], boost: TypeLetter[] = []): number {
  let n = 0;
  for (const e of energies) n += boost.length && /^basic /i.test(e) && boost.includes(energyType(e)) ? 2 : 1;
  return n;
}

// ---------------------------------------------------------------------------------------------------------
// Phase 2b: attached cards (Tools, Special Energy) and turn-long effects that change HP, damage and Retreat Cost.
// ---------------------------------------------------------------------------------------------------------

/** Pokemon ex, V, VSTAR, VMAX and Radiant Pokemon have Rule Boxes. */
export const hasRuleBox = (name: string) => /\bex\b|\bEX\b|\bV\b|\bVSTAR\b|\bVMAX\b|\bGX\b|^Radiant /.test(name);
const isEx = (name: string) => /\bex\b/.test(name);
const isV = (name: string) => /\bV\b|\bVSTAR\b|\bVMAX\b/.test(name);

/**
 * Ancient and Future Pokemon, which the card data doesn't mark: the Paradox Pokemon, whose every Scarlet & Violet card
 * carries the mark. Koraidon and Miraidon are left out (their first ex cards don't have it).
 */
const PARADOX: Record<'ancient' | 'future', RegExp> = {
  ancient: /^(Great Tusk|Scream Tail|Brute Bonnet|Flutter Mane|Slither Wing|Sandy Shocks|Roaring Moon|Walking Wake|Gouging Fire|Raging Bolt)( ex)?$/,
  future: /^(Iron Treads|Iron Bundle|Iron Hands|Iron Jugulis|Iron Moth|Iron Thorns|Iron Valiant|Iron Leaves|Iron Boulder|Iron Crown)( ex)?$/,
};

/** Does this Pokemon belong to the class a card names ("the Grass Pokemon", "the Basic Pokemon", "the Hop's Pokemon",
 *  "the Pikachu ex", "Ancient")? Other classes the card data doesn't record never match. */
export function inClass(q: string, m: Mon): boolean {
  q = q.trim();
  if (!q) return true;
  const px = PARADOX[q.toLowerCase() as 'ancient' | 'future'];
  if (px) return px.test(m.name);
  const c = pokemon(m.name);
  if (/^basic$/i.test(q)) return c?.st === 0;
  const t = TYPE_LETTER[q.toLowerCase()];
  if (t) return !!c?.ty.includes(t);
  if (/^poisoned$/i.test(q)) return m.status === 'Poisoned' || !!m.markers?.includes('Poisoned');
  if (/'s$/.test(q)) return m.name.startsWith(`${q} `);
  return m.name.toLowerCase() === q.toLowerCase();
}

const cardText = (name: string) => (lookup(name) as { t?: string } | undefined)?.t?.replace(/\s+/g, ' ') ?? '';
const attached = (m: Mon) => [...m.tools, ...m.energy];
// The class is at most two words ("Grass", "Hop's", "Pikachu ex"), so "The attacks of the Pokemon ..." doesn't capture "attacks of the".
const ATTACHED_TO = String.raw`\bthe ((?:(?!the\b|of\b|attacks\b)[\w']+ ){0,2}?)(?:Pok[eé]mon )?this card is attached to`;

/** Extra HP from attached cards ("The Pokemon this card is attached to gets +100 HP", Hero's Cape, Growing Grass Energy). */
export function hpBonus(m: Mon): number {
  let n = 0;
  for (const c of attached(m)) {
    const r = cardText(c).match(new RegExp(`${ATTACHED_TO} gets \\+(\\d+) HP`, 'i'));
    if (r && inClass(r[1], m)) n += +r[2];
  }
  return n;
}

/** How a Tool lowers its Pokemon's Retreat Cost (Air Balloon: 2 less; Rescue Board: 1 less, none at 30 HP or less). */
export function retreatTools(m: Mon): { less: number; free: boolean; freeAtHp?: number } {
  const out = { less: 0, free: false, freeAtHp: undefined as number | undefined };
  for (const c of m.tools) {
    const t = cardText(c);
    const less = t.match(new RegExp(`The Retreat Cost of ${ATTACHED_TO} is ((?:Colorless)+) less`, 'i'));
    if (less && inClass(less[1], m)) out.less += less[2].length / 'Colorless'.length;
    const free = t.match(new RegExp(`${ATTACHED_TO} has no Retreat Cost`, 'i'));
    if (free && inClass(free[1], m)) out.free = true;
    const at = t.match(/If that Pok[eé]mon's remaining HP is (\d+) or less, it has no Retreat Cost/i);
    if (at) out.freeAtHp = +at[1];
  }
  return out;
}

/** A Tool that only changes Retreat Cost (worth attaching just before retreating). */
export const isRetreatTool = (card: string) => trainer(card)?.k === 'Pokémon Tool' && /Retreat Cost of the Pok[eé]mon this card is attached to/i.test(cardText(card));

/** "do N more damage to your opponent's Active Pokemon (ex / V)" before Weakness and Resistance. */
export interface DamageBoost {
  card: string;
  amount: number;
  /** The attacking Pokemon's class ("Fighting", "Lightning"), if the card names one. */
  who?: string;
  noRuleBox?: boolean;
  vs: 'any' | 'ex' | 'V' | 'exOrV';
  /** Defiance Band: only while the attacker's side has more Prize cards left. */
  behind?: boolean;
}

const VS = String.raw`do (\d+) more damage to your opponent's Active Pok[eé]mon( ex and Active Pok[eé]mon V| ex| V)? \(before applying Weakness`;
const vsOf = (s?: string): DamageBoost['vs'] => (!s ? 'any' : /and/.test(s) ? 'exOrV' : /ex/.test(s) ? 'ex' : 'V');

/** Damage boosts from a Pokemon's attached Tools and Special Energy (Brave Bangle, Maximum Belt, Defiance Band...). */
export function attachedBoosts(m: Mon): DamageBoost[] {
  const out: DamageBoost[] = [];
  for (const c of attached(m)) {
    const t = cardText(c);
    // "the X Pokemon this card is attached to [doesn't have a Rule Box, the attacks it uses | cost C less and] do N more damage"
    const r = t.match(new RegExp(`${ATTACHED_TO}(?: doesn't have a Rule Box, the attacks it uses| has no Retreat Cost, and the attacks it uses| cost \\w+ less and)? ${VS}`, 'i'));
    if (!r) continue;
    out.push({
      card: c, amount: +r[2], who: r[1].trim() || undefined, vs: vsOf(r[3]),
      noRuleBox: /doesn't have a Rule Box/i.test(t) || undefined,
      behind: /If you have more Prize cards remaining than your opponent/i.test(t) || undefined,
    });
  }
  return out;
}

/** Supporters and Items that boost this turn's attacks (Black Belt's Training, Kieran's second option, Premium Power Pro).
 *  lastCard: Gladion's Final Battle needs to be the last card in your hand, which the engine can't check. */
export function turnBoost(card: string): (DamageBoost & { lastCard?: boolean }) | null {
  const t = cardText(card);
  if (!trainer(card)) return null;
  const r = t.match(new RegExp(`During this turn, attacks used by your ([\\w' ]*?)\\s*Pok[eé]mon( that don't have a Rule Box)? ${VS}`, 'i'));
  if (!r) return null;
  return {
    card, amount: +r[3], who: r[1].trim() || undefined, vs: vsOf(r[4]), noRuleBox: !!r[2] || undefined,
    lastCard: /only when it is the last card in your hand/i.test(t) || undefined,
  };
}

/** Kieran: "Choose 1: switch ... or the damage boost". */
export const choiceSwitchOrBoost = (card: string) => /^Choose 1:.*Switch your Active Pok[eé]mon/i.test(cardText(card)) && !!turnBoost(card);

/** Total boost for this attacker hitting this defender. attackerBehind: the attacker's side has more Prize cards left. */
export function boostDamage(boosts: DamageBoost[], attacker: Mon, defender: Mon | undefined, attackerBehind: boolean): number {
  let n = 0;
  for (const b of boosts) {
    if (b.who && !inClass(b.who, attacker)) continue;
    if (b.noRuleBox && hasRuleBox(attacker.name)) continue;
    if (b.behind && !attackerBehind) continue;
    if (b.vs !== 'any') {
      if (!defender) continue;
      const ok = b.vs === 'ex' ? isEx(defender.name) : b.vs === 'V' ? isV(defender.name) : isEx(defender.name) || isV(defender.name);
      if (!ok) continue;
    }
    n += b.amount;
  }
  return n;
}

/** Crispin: "Search your deck for up to 2 Basic Energy cards of different types ... put 1 of them into your hand. Attach the other". */
export const energySearchSupporter = (card: string) =>
  trainer(card)?.k === 'Supporter' && /Search your deck for up to 2 Basic Energy cards of different types.*put 1 of them into your hand\. Attach the other to 1 of your Pok[eé]mon/i.test(cardText(card));

/** "Put this Pokemon and all attached cards into your hand" (Tuck Tail): 'must', or 'may' (Shadowy Wind). */
export function returnsToHand(text: string | undefined): 'must' | 'may' | null {
  const m = (text ?? '').match(/(You may )?put this Pok[eé]mon and all attached cards into your hand/i);
  return m ? (m[1] ? 'may' : 'must') : null;
}

/** "If Festival Grounds is in play, this Pokemon may use an attack it has twice" (Festival Lead). */
export function attacksTwice(name: string, stadium: Stadium): boolean {
  if (!stadium || !abilitiesOn(name, stadium)) return false;
  for (const a of pokemon(name)?.ab ?? []) {
    const m = a.t.match(TWICE);
    if (m && m[1].toLowerCase() === stadium.name.toLowerCase()) return true;
  }
  return false;
}

/** Would attaching this Tool to this Pokemon change its HP or its damage (it has no Tool yet: 1 per Pokemon, rulebook p. 44)? */
export function toolHelps(card: string, m: Mon): boolean {
  if (trainer(card)?.k !== 'Pokémon Tool' || m.tools.length) return false;
  const t = { ...m, tools: [card] };
  if (hpBonus(t) > hpBonus(m)) return true;
  return attachedBoosts(t).some(b => b.card === card && (!b.who || inClass(b.who, t)) && !(b.noRuleBox && hasRuleBox(t.name)));
}

// ---------------------------------------------------------------------------------------------------------
// Effects that only move cards between the deck, the hand and the discard pile.
// ---------------------------------------------------------------------------------------------------------

/** What an effect does to the board, in words that rule out "it only moves cards around" (handOnly). */
const BOARD_WORDS = /attach|damage|heal|\bmove\b|switch (?:in|your|1 of|this)|Knocked Out|devolve|Poisoned|Asleep|Paralyzed|Burned|Confused|Special Condition|Prize|Retreat|can't|prevent|this attack does/i;
/** And words that show it does move cards: draws, searches, looks at the deck, discards from the hand. */
const CARD_WORDS = /\bdraws?\b|search your deck|look at the top|into your hand|discard your hand|discards? (?:a|\d+|up to \d+)[^.]* from your hand|shuffles? their hand|onto your Bench|with the top card of your deck|discard the top \d+ cards? of your opponent's deck/i;

/**
 * An Ability, attack or Trainer that only draws, searches, looks at the deck, discards from the hand or benches Pokémon
 * from the deck (Run Errand, Flip the Script, Recon Directive, Call for Family): its result is the cards the log names,
 * which the replay already reads, and an engine line can use those cards as it uses a draw Supporter's. Conditions
 * ("if any of your Pokémon were Knocked Out during your opponent's last turn", "if this Pokémon is in the Active Spot")
 * and the "can't use more than 1" limit are about when it can be used, not what it does, so they don't count. Run Away
 * Draw's "shuffle this Pokémon and all attached cards into your deck" is read from the log too.
 */
export function handOnly(text: string | undefined): boolean {
  if (!text) return false;
  const t = text.replace(/\s+/g, ' ')
    .replace(/\b(?:if|when|as long as) [^.,]*?(?:,|(?=\. ))/gi, ' ')
    .replace(/You can't use more than 1 [^.]+?\./gi, ' ')
    .replace(/You must discard [^.]+? in order to use this Ability\./gi, ' discard a card from your hand. ')
    .replace(/shuffle this Pok[eé]mon and all attached cards into your deck/gi, ' ')
    .replace(/(?:Choose|Search your deck for) [^.]*?Pok[eé]mon(?: with \d+ HP or less)?[^.]*?(?:put (?:them|it) into your hand|onto your Bench)/gi, m => m.replace(/Pok[eé]mon/gi, 'card'));
  return CARD_WORDS.test(t) && !BOARD_WORDS.test(t);
}

// ---------------------------------------------------------------------------------------------------------
// Energy acceleration from card text, in one shape for Abilities, Trainers and attacks.
// ---------------------------------------------------------------------------------------------------------

export interface Accel {
  from: 'hand' | 'discard' | 'deck';
  /** The Basic Energy type it takes; undefined: any Basic Energy (or "an Energy card"). */
  type?: TypeLetter;
  /** Energy it attaches when used once (a look at the top of the deck or a coin flip: the floor of what it usually finds). */
  count: number;
  /** self: this Pokemon; one: all onto 1 Pokemon; spread: "in any way you like"; each: one Energy to each Pokemon that fits. */
  to: 'self' | 'one' | 'spread' | 'each';
  bench?: boolean; active?: boolean;
  /** The class each Pokemon it attaches to must be in ("Psychic", "Iono's", "Basic Fighting"). */
  cls?: string;
  /** With 'each': at most this many Pokemon ("Choose up to 2 of your ..."). */
  most?: number;
  /** Times a turn: "As often as you like" counts as 3. */
  times: number;
  /** Damage counters put on each Pokemon that took the Energy (Sinister Surge: 2). */
  counters: number;
  /** "If you attached Energy to your Active Pokémon in this way, it is now Poisoned" (Janine's Secret Art). */
  poisonsActive?: boolean;
  /** "Your turn ends" (Misty's Vitality). */
  endsTurn?: boolean;
  /** "When you play this Pokémon from your hand onto your Bench" (Ruler's Roar): only on the turn it was benched. */
  onBench?: boolean;
  /** A condition the engine doesn't check ("only if you have any Tera Pokémon in play", "if you have Solrock in play"):
   *  an engine line may use it only when the user did this turn. */
  conditional?: boolean;
}

/**
 * Energy acceleration in any of its common wordings: "attach a Basic Psychic Energy card from your discard pile to 1 of
 * your Benched Psychic Pokémon" (Wondrous Patch), "attach up to 2 Basic Fire Energy cards from your hand to 1 of your
 * Benched Ethan's Pokémon" (Golden Flame), "search your deck for a Basic Darkness Energy card and attach it to 1 of your
 * Benched Darkness Pokémon ... place 2 damage counters on that Pokémon" (Sinister Surge), "look at the top 4 cards of your
 * deck and attach any number of Basic Metal Energy cards you find there to your Pokémon in any way you like" (Metal
 * Maker), "Choose up to 2 of your Darkness Pokémon. For each of those Pokémon, search your deck ..." (Janine's Secret Art).
 * Null for wordings it doesn't model: Energy that isn't Basic by name (Therapeutic Energy), a Knock Out of its own user,
 * a switch or heal tied to it, an attack lock, a count that depends on the board.
 */
export function energyAccel(text: string | undefined): Accel | null {
  if (!text) return null;
  const t = text.replace(/\s+/g, ' ');
  if (!/attach/i.test(t) || /Knocked Out|heal|switch|can't attack|up to the (?:amount|number) of (?!heads)|Plasma|Spiky|Therapeutic|opponent's Active Pok[eé]mon into their hand|whenever you attach/i.test(t)) return null;
  const from = /search your deck|look at the top/i.test(t) ? 'deck' : /from your hand/i.test(t) ? 'hand' : /from your discard pile/i.test(t) ? 'discard' : null;
  if (!from) return null;
  // The Energy: "Basic X Energy", "Basic Energy" or "an Energy card"; two types at once (Electivire) aren't modelled.
  const kinds = [...t.matchAll(/Basic (\w+ )?Energy/gi)].map(m => m[1]?.trim().toLowerCase());
  if (new Set(kinds).size > 1) return null;
  if (!kinds.length && !/\ban? Energy card|Energy cards/i.test(t)) return null;
  const word = kinds[0];
  if (word && !TYPE_LETTER[word]) return null;
  const type = word ? TYPE_LETTER[word] : undefined;
  const top = t.match(/look at the top (\d+) cards/i);
  const upTo = t.match(/up to (\d+) (?:Basic|Energy)/i);
  const flips = t.match(/Flip (\d+) coins?/i);
  let count = upTo ? +upTo[1] : /any number/i.test(t) ? 3 : 1;
  // A look at the top few cards finds about one Energy; coin flips go by below-average luck (expectedDeckAttach).
  if (top) count = 1;
  if (/flip a coin until you get tails/i.test(t)) count = 1;
  else if (flips) count = Math.max(1, Math.floor(+flips[1] / 2)) * (/for each heads/i.test(t) ? count : 1);
  else if (/flip a coin/i.test(t)) return null; // one flip decides whether it does anything
  const out: Accel = { from, type, count, to: 'one', times: /as often as you like/i.test(t) ? 3 : 1, counters: 0 };
  const cls = (s?: string) => s?.trim() || undefined;
  let m: RegExpMatchArray | null;
  // "(?<!up )to": not the "to" of "up to 2".
  if (/(?<!up )to (?:this Pok[eé]mon|it)\b/i.test(t)) out.to = 'self';
  else if ((m = t.match(/Choose up to (\d+) of your (Benched )?([\w' ]*?)\s*Pok[eé]mon/i))) Object.assign(out, { to: 'each', most: +m[1], bench: !!m[2], cls: cls(m[3]) });
  else if ((m = t.match(/(?:(?<!up )to each of your|For each of your) (Benched )?([\w' ]*?)\s*Pok[eé]mon/i))) Object.assign(out, { to: 'each', bench: !!m[1], cls: cls(m[2]) });
  else if ((m = t.match(/(?<!up )to (?:your )?(Benched )?([\w' ]*?)\s*Pok[eé]mon in any way you like/i))) Object.assign(out, { to: 'spread', bench: !!m[1], cls: cls(m[2]) });
  else if ((m = t.match(/(?<!up )to 1 of your (Benched )?([\w' ]*?)\s*Pok[eé]mon/i))) Object.assign(out, { to: 'one', bench: !!m[1], cls: cls(m[2]) });
  else if ((m = t.match(/(?<!up )to your Active ([\w' ]*?)\s*Pok[eé]mon/i))) Object.assign(out, { to: 'one', active: true, cls: cls(m[1]) });
  else return null;
  // "your Psychic Pokémon and Metal Pokémon", "Stage 2", "Ancient": classes inClass can't check.
  if (out.cls && !/^(?:basic )?(?:\w+|[\w]+'s)$/i.test(out.cls)) return null;
  if (out.cls && /^(tera|stage)$/i.test(out.cls)) return null;
  const c = t.match(/(?:put|place) (\d+) damage counters? on that Pok[eé]mon/i);
  if (c) out.counters = +c[1];
  if (/it is now Poisoned/i.test(t)) out.poisonsActive = true;
  if (/Your turn ends/i.test(t)) out.endsTurn = true;
  if (/when you play this Pok[eé]mon from your hand onto your Bench/i.test(t)) out.onBench = true;
  if (/when you play this Pok[eé]mon from your hand to evolve|when this Pok[eé]mon moves|if this Pok[eé]mon is (?:on your Bench|in the Active)/i.test(t)) return null;
  if (/only if|if you have|if you played|if your opponent has|if you go first|in play, you may/i.test(t)) out.conditional = true;
  return out;
}

/** Does this Pokemon fit where the effect attaches (its class, and the Bench or Active it names)? */
export function accelTargets(a: Accel, m: Mon, onBench: boolean): boolean {
  if (a.bench && !onBench) return false;
  if (a.active && onBench) return false;
  if (!a.cls) return true;
  const basic = a.cls.match(/^basic (\w+)$/i);
  if (basic) return pokemon(m.name)?.st === 0 && inClass(basic[1], m);
  return inClass(a.cls, m);
}

// ---------------------------------------------------------------------------------------------------------
// Attacks and Abilities that place damage counters or Knock Out by effect.
// ---------------------------------------------------------------------------------------------------------

/**
 * Attacks with no printed damage that act on the opponent's Active by effect: "Place 2 damage counters on your opponent's
 * Active Pokémon for each card in your hand" (Powerful Hand; counters, so no Weakness, Resistance or boosts), and "If your
 * opponent's Active Pokémon is affected by a Special Condition, it is Knocked Out" (Abyss Eye).
 */
export type EffectAttack = { kind: 'handCounters'; n: number } | { kind: 'conditionKO' };
export function effectAttack(text: string | undefined): EffectAttack | null {
  if (!text) return null;
  const h = text.match(/^Place (\d+) damage counters on your opponent's Active Pok[eé]mon for each card in your hand\.?$/i);
  if (h) return { kind: 'handCounters', n: +h[1] };
  if (/^If your opponent's Active Pok[eé]mon is affected by a Special Condition, it is Knocked Out\.?$/i.test(text)) return { kind: 'conditionKO' };
  return null;
}

/**
 * Abilities that put damage counters on any 1 of the opponent's Pokemon, at a price: "If you use this Ability, this Pokémon
 * is Knocked Out" (Dusknoir's and Dusclops's Cursed Blast: selfKO), or "discard a Basic Water Energy card from your hand
 * in order to use this Ability" (Mega Greninja ex's Mortal Shuriken: discard). activeOnly: "if this Pokémon is in the
 * Active Spot". Null for other prices and conditions.
 */
export interface CounterPlace { count: number; ability: string; selfKO: boolean; discard?: TypeLetter; activeOnly: boolean }
export function counterPlace(name: string): CounterPlace | null {
  for (const a of pokemon(name)?.ab ?? []) {
    const m = a.t.match(/(?:put|place) (\d+) damage counters on 1 of your opponent's Pok[eé]mon/i);
    if (!m) continue;
    const t = a.t.replace(/^Once during your turn, /i, '').replace(/,? ?if this Pok[eé]mon is in the Active Spot,?/i, '').replace(/you may use this Ability\. /i, '');
    const selfKO = /If you use this Ability, this Pok[eé]mon is Knocked Out/i.test(t);
    const d = t.match(/discard a Basic (\w+) Energy card from your hand in order to use this Ability/i);
    if (d && !TYPE_LETTER[d[1].toLowerCase()]) continue;
    if (!selfKO && !d && !/^you may (?:put|place)/i.test(t.trim())) continue;
    return { count: +m[1], ability: a.n, selfKO, discard: d ? TYPE_LETTER[d[1].toLowerCase()] : undefined, activeOnly: /if this Pok[eé]mon is in the Active Spot/i.test(a.t) };
  }
  return null;
}
/** The Cursed Blast kind (counterPlace with a Knock Out of its own user). */
export const selfKoCounters = (name: string) => { const c = counterPlace(name); return c?.selfKO ? c : null; };

/** "If this Pokémon is in the Active Spot, you may shuffle it and all attached cards into your deck" (Abra's Teleporter):
 *  a way to bring up a Benched Pokemon. */
export function selfShuffleSwitch(name: string): string | null {
  return pokemon(name)?.ab?.find(a => /if this Pok[eé]mon is in the Active Spot, you may shuffle it and all attached cards into your deck/i.test(a.t))?.n ?? null;
}

/** "When you play this Pokémon from your hand to evolve 1 of your Pokémon ... Switch in 1 of your opponent's Benched
 *  Pokémon to the Active Spot" (Hariyama's Heave-Ho Catcher): a gust that comes with the evolution. */
export function evolveGust(name: string): string | null {
  return pokemon(name)?.ab?.find(a => /when you play this Pok[eé]mon from your hand to evolve[^.]*\. Switch in 1 of your opponent's Benched Pok[eé]mon to the Active Spot/i.test(a.t))?.n ?? null;
}

/** "Heal all damage from 1 of your Mega Evolution Pokémon ex. If you healed any damage in this way, put all Energy
 *  attached to that Pokémon into your hand" (Wally's Compassion). */
export const megaFullHeal = (card: string) =>
  /^Heal all damage from 1 of your Mega Evolution Pok[eé]mon ex\. If you healed any damage in this way, put all Energy attached to that Pok[eé]mon into your hand/i.test(cardText(card));

/** "When you play this Pokémon from your hand to evolve 1 of your Pokémon ... Heal all damage from 1 of your Pokémon"
 *  (Primarina's Enriching Melody). */
export function evolveHeal(name: string): string | null {
  return pokemon(name)?.ab?.find(a => /when you play this Pok[eé]mon from your hand to evolve[^.]*\. Heal all damage from 1 of your Pok[eé]mon\.?$/i.test(a.t))?.n ?? null;
}

/**
 * Attacks with no printed damage that change the opponent's board: "Move an Energy from 1 of your opponent's Pokémon to
 * another of their Pokémon" (Slight Shift), "Choose 3 of your opponent's Benched Pokémon. If you do, shuffle all of your
 * opponent's Benched Pokémon that you didn't choose ... into their deck" (Expelling Tornado), "place 4 damage counters on
 * each of your opponent's Pokémon" (Matcha Spin; conditional: its condition isn't checked, so only when the user used it).
 */
export type BoardAttack = { kind: 'moveOppEnergy' } | { kind: 'trimBench'; keep: number } | { kind: 'spread'; counters: number; conditional: boolean }
  | { kind: 'multiply'; targets: number; times: number; conditional: boolean };
export function boardAttack(text: string | undefined): BoardAttack | null {
  if (!text) return null;
  if (/^Move an Energy from 1 of your opponent's Pok[eé]mon to another of their Pok[eé]mon\.?$/i.test(text)) return { kind: 'moveOppEnergy' };
  const t = text.match(/^Choose (\d+) of your opponent's Benched Pok[eé]mon\. If you do, shuffle all of your opponent's Benched Pok[eé]mon that you didn't choose, and all cards attached to those Pok[eé]mon, into their deck\.?$/i);
  if (t) return { kind: 'trimBench', keep: +t[1] };
  const s = text.match(/^(If [^,]+, )?place (\d+) damage counters on each of your opponent's Pok[eé]mon\.?$/i);
  if (s) return { kind: 'spread', counters: +s[2], conditional: !!s[1] };
  // Spiritual End: "choose 2 of your opponent's Pokémon and quadruple the number of damage counters on each of them".
  const q = text.match(/^(If [^,]+, )?choose (\d+) of your opponent's Pok[eé]mon and (double|triple|quadruple) the number of damage counters on each of them\.?$/i);
  if (q) return { kind: 'multiply', targets: +q[2], times: { double: 2, triple: 3, quadruple: 4 }[q[3].toLowerCase() as 'double'] ?? 2, conditional: !!q[1] };
  return null;
}

/** "Choose 1 of its attacks and use it as this attack" (Seek Inspiration): what it copies depends on the deck. */
export const copiesAttack = (text: string | undefined) => /choose 1 of (?:its|their) attacks and use it as this attack/i.test(text ?? '');

/** "Devolve 1 of your evolved ... Pokémon by putting any number of Evolution cards on it into your hand" (Strange Timepiece). */
export const devolveItem = (card: string) => /^Devolve 1 of your evolved (?:\w+ )?Pok[eé]mon by putting any number of Evolution cards on it into your hand/i.test(cardText(card));

// ---------------------------------------------------------------------------------------------------------
// The defender's own Abilities against attack damage (Mysterious Rock Inn, Sturdy, Bronze Body).
// ---------------------------------------------------------------------------------------------------------

/**
 * What the defender's Abilities do to attack damage done to it:
 * - blocked: "Prevent all damage done to this Pokémon by attacks from your opponent's Pokémon ex" (Mysterious Rock Inn),
 *   "... Basic Pokémon ex" (Armor Tail), "... Pokémon ex and Pokémon V" (Mysterious Shield), "... Fire Pokémon" (Well-Baked
 *   Body): true when this attacker is one of them.
 * - less / lessFirst: "This Pokémon takes 30 less damage from attacks (after applying Weakness and Resistance)" (Bronze Body), also
 *   "If this Pokémon has full HP, it takes 60 less damage from attacks from your opponent's Pokémon" (High Density Armor), which cuts only the first hit (lessFirst).
 * - sturdy: "If this Pokémon has full HP and would be Knocked Out by damage from an attack, it is not Knocked Out, and its
 *   remaining HP becomes 10" (Sturdy, Resolute Heart).
 * Abilities that hang on a coin flip, the Bench, Energy counts or other conditions are left out.
 */
export function attackDefence(defender: Mon, attacker: string, stadium: Stadium): { blocked: boolean; less: number; lessFirst: number; sturdy: boolean } {
  const out = { blocked: false, less: 0, lessFirst: 0, sturdy: false };
  const att = pokemon(attacker);
  for (const a of abilities(defender, stadium)) {
    const t = a.t.replace(/\s+/g, ' ').trim();
    const b = t.match(BLOCKS);
    if (b && att && blockedClass(b[1], attacker, att)) out.blocked = true;
    const l = t.match(TAKES_LESS);
    // The full-HP cut is for the first hit only: after it the Pokemon no longer has full HP.
    if (l && !/full HP/i.test(l[1])) out.less += +l[2];
    else if (l && defender.damage === 0) out.lessFirst += +l[2];
    if (STURDY.test(t)) out.sturdy = true;
  }
  return out;
}

/**
 * The type a defender is weak to: the printed one, unless an Ability on the attacker's side (`foes`) changes it: "The
 * Weakness of each of your opponent's Dragon Pokémon in play is now Psychic" (Lillie's Clefairy ex's Fairy Zone).
 */
export function weaknessOf(defender: string, foes: Mon[], stadium: Stadium): TypeLetter | undefined {
  const c = pokemon(defender);
  for (const m of foes) {
    for (const a of abilities(m, stadium)) {
      const r = a.t.match(NEW_WEAKNESS);
      const of = r && (r[1].toLowerCase() === 'dragon' ? 'N' : TYPE_LETTER[r[1].toLowerCase()]);
      if (of && c?.ty.includes(of)) return TYPE_LETTER[r[2].toLowerCase()] ?? c.w as TypeLetter | undefined;
    }
  }
  return c?.w as TypeLetter | undefined;
}

/** One part of a blocked class that blockedClass can tell. */
const knownBlockedClass = (part: string) => {
  const m = part.trim().match(/^(?:(Basic )?Pok[eé]mon ex|Pok[eé]mon V|(\w+) Pok[eé]mon)$/i);
  return !!m && (!m[2] || !!TYPE_LETTER[m[2].toLowerCase()]);
};

/** "Pokémon ex", "Basic Pokémon ex", "Pokémon ex and Pokémon V", "Fire Pokémon": does the attacker belong? */
function blockedClass(cls: string, name: string, c: PokemonCard): boolean {
  return cls.split(/ and /i).some(part => {
    const p = part.trim();
    if (/^Pok[eé]mon ex$/i.test(p)) return /\bex\b/.test(name);
    if (/^Basic Pok[eé]mon ex$/i.test(p)) return /\bex\b/.test(name) && c.st === 0;
    if (/^Pok[eé]mon V$/i.test(p)) return /\bV(?:MAX|STAR)?$/.test(name);
    const ty = p.match(/^(\w+) Pok[eé]mon$/i);
    const letter = ty && TYPE_LETTER[ty[1].toLowerCase()];
    return !!letter && c.ty.includes(letter);
  });
}

// ---------------------------------------------------------------------------------------------------------
// Engine 29: the cards of Avin's two Ogerpon / Mega Venusaur ex lists (2026-12-12).
// ---------------------------------------------------------------------------------------------------------

/**
 * "Each player's Grass Pokémon can evolve into Grass Pokémon during the turn they play those Pokémon, except during their
 * first turn" (Forest of Vitality): may `from`, put into play (or evolved) this turn, evolve into `into` now? The first-turn
 * rule is the caller's, as for any evolution.
 */
export function evolvesSameTurn(stadium: Stadium, from: string, into: string): boolean {
  const m = (stadium ? trainer(stadium.name)?.t ?? '' : '').match(/Each player's (\w+) Pok[eé]mon can evolve into (\w+) Pok[eé]mon during the turn they play those Pok[eé]mon/i);
  if (!m) return false;
  const a = TYPE_LETTER[m[1].toLowerCase()], b = TYPE_LETTER[m[2].toLowerCase()];
  return !!a && !!b && !!pokemon(from)?.ty.includes(a) && !!pokemon(into)?.ty.includes(b);
}

/**
 * Tera Pokémon. The card data doesn't mark them, so the list is by name; src/sim/engine.ts TERA holds the same names
 * (the simulator keeps its own copy).
 */
const TERA = new Set(['Teal Mask Ogerpon ex', 'Wellspring Mask Ogerpon ex', 'Hearthflame Mask Ogerpon ex', 'Cornerstone Mask Ogerpon ex', 'Terapagos ex']);
export const isTera = (name: string | undefined) => !!name && TERA.has(name);

/** "If your opponent's Active Pokémon is a Tera Pokémon, this attack does 230 more damage" (Jewel Breaker): the bonus. */
export function teraBonus(text: string | undefined): number {
  const m = (text ?? '').match(/If your opponent's Active Pok[eé]mon is a Tera Pok[eé]mon, this attack does (\d+) more damage/i);
  return m ? +m[1] : 0;
}

/**
 * "You may put a Water Energy attached to this Pokémon into your hand and have this attack do 80 more damage" (Ninja
 * Spinner), "You may shuffle all Energy attached to this Pokémon into your deck and have this attack do 80 more damage"
 * (Chrono Burst): the bonus, once, and the Energy it costs. No `type`: any Energy.
 */
export function energyBackBonus(text: string | undefined): { n: number; all: boolean; count?: number; type?: TypeLetter; to: 'hand' | 'deck' | 'discard' } | null {
  // "You may discard all Energy from this Pokémon ..." (Riotous Blasting), "... 3 Metal Energy from ..." (Metallic Hammer).
  const d = (text ?? '').match(/^You may discard (?:(all)|(\d+) (\w+)) Energy from this Pok[eé]mon (?:and|to) have this attack do (\d+) more damage/i);
  if (d) {
    const type = d[3] ? TYPE_LETTER[d[3].toLowerCase()] : undefined;
    return d[3] && !type ? null : { n: +d[4], all: !!d[1], ...(type ? { type, count: +d[2] } : {}), to: 'discard' };
  }
  const m = (text ?? '').match(/^You may (?:put|shuffle) (?:an? (?:(\w+) )?|(all) )Energy attached to this Pok[eé]mon into your (hand|deck) (?:and|to) have this attack do (\d+) more damage/i);
  if (!m) return null;
  const type = m[1] ? TYPE_LETTER[m[1].toLowerCase()] : undefined;
  if (m[1] && !type) return null;
  return { n: +m[4], all: !!m[2], ...(type ? { type } : {}), to: m[3].toLowerCase() as 'hand' | 'deck' };
}

/** "... this attack does 140 more damage, and discard all Energy from this Pokémon" (Dynamic Blaze): a price that isn't optional. */
export const bonusDiscardsEnergy = (text: string | undefined) => /this attack does \d+ more damage, and discard all Energy from this Pok[eé]mon/i.test(text ?? '');

/** The Energy `m` gives up for that bonus, the cards that provide least first (a Basic before a Neo Upper Energy), or null
 *  when it has none to give. */
export function energyBackCost(b: { all: boolean; count?: number; type?: TypeLetter }, m: Mon): string[] | null {
  if (b.all) return m.energy.length ? [...m.energy] : null;
  const fit = m.energy.filter(x => !b.type || givesType(m, x, b.type))
    .sort((x, y) => unitsOf(m, x).length - unitsOf(m, y).length).slice(0, b.count ?? 1);
  return fit.length === (b.count ?? 1) ? fit : null;
}

/**
 * "Discard any amount of Basic Energy from this Pokémon, and this attack does 60 damage for each card you discarded in
 * this way" (Voltaic Hammer, Bellowing Thunder, Erasure Ball): the damage per card, and which Energy cards in play can be
 * discarded. `all`: every one must be ("Discard all Lightning Energy"). Not for cards discarded from the hand.
 */
export interface DiscardAttack { each: number; max: number; all: boolean; basic: boolean; type?: TypeLetter; from: 'self' | 'any' | 'bench' }
export function discardAttack(text: string | undefined): DiscardAttack | null {
  const m = (text ?? '').match(/^(?:You may )?discard (?:any (?:amount|number) of|up to (\d+)|(all)) (Basic )?(?:(\w+) )?Energy(?: cards?)? from (this Pok[eé]mon|(?:among )?your (Benched )?Pok[eé]mon)(?:, and|\.) this attack does (\d+) (?:more )?damage for each card you discarded in this way/i);
  if (!m) return null;
  const type = m[4] ? TYPE_LETTER[m[4].toLowerCase()] : undefined;
  if (m[4] && !type) return null;
  return { each: +m[7], max: m[1] ? +m[1] : Infinity, all: !!m[2], basic: !!m[3], ...(type ? { type } : {}), from: /^this/i.test(m[5]) ? 'self' : m[6] ? 'bench' : 'any' };
}

/**
 * The Energy cards that attack can discard, in the order to give them up: the attacker's it can lose and still pay `cost`
 * with the rest, then the other Pokemon's, then the rest of the attacker's.
 */
export function discardable(d: DiscardAttack, me: Mon, others: Mon[], cost: string, boost?: TypeLetter[]): { uid: number; card: string }[] {
  const fits = (m: Mon) => m.energy.filter(e => (!d.basic || /^Basic /.test(e)) && (!d.type || givesType(m, e, d.type))).map(card => ({ uid: m.uid, card }));
  const spare: { uid: number; card: string }[] = [];
  const needed: typeof spare = [];
  let left = me.energy;
  for (const e of d.from === 'bench' ? [] : fits(me)) {
    const i = left.indexOf(e.card);
    const rest = left.filter((_, j) => j !== i);
    if (canPay(cost, energyOn({ name: me.name, energy: rest }), boost)) { spare.push(e); left = rest; } else needed.push(e);
  }
  return [...spare, ...(d.from === 'self' ? [] : others.flatMap(fits)), ...needed].slice(0, d.max);
}

/** What an attack that counts cards on the board can see: every Pokemon of each side, and both hands. */
export interface CountBoard { mine: Mon[]; myBench: Mon[]; theirs?: Mon[]; myHand?: number; theirHand?: number; myBoost?: TypeLetter[]; oppBoost?: TypeLetter[] }

/**
 * How many the board shows of what "this attack does N damage for each ..." counts, where that isn't about the two Active
 * Pokemon or the Prize cards (dbDamage reads those): Energy across a side (Storm Emerald), Pokemon in play (Rumbling
 * Bees, Rocket Rush, Tenacious Tail), damage counters across the Bench (Raging Curse), cards in a hand (Resentful
 * Refrain). Null for a count the board can't tell: coin flips, cards revealed or discarded from a hand or deck.
 */
export function boardCount(text: string | undefined, b: CountBoard): number | null {
  const what = (text ?? '').match(/damage for each (.+?)\.(?: |$)/i)?.[1];
  if (!what) return null;
  let m: RegExpMatchArray | null;
  if ((m = what.match(/^(?:(\w+) Energy(?: and each (\w+) Energy)?|Energy) attached to all (?:(of your opponent['’]s)|(of your)|) ?Pok[eé]mon$/i))) {
    const types = [m[1], m[2]].filter(Boolean).map(w => TYPE_LETTER[w.toLowerCase()]);
    if (types.some(t => !t) || (!m[4] && !b.theirs)) return null;
    const units = (side: Mon[], boost?: TypeLetter[]) => energyUnits(side.flatMap(x => energyOn(x)).filter(e => !types.length || types.some(t => isOfType(e, t))), boost);
    return (m[3] ? 0 : units(b.mine, b.myBoost)) + (m[4] ? 0 : units(b.theirs!, b.oppBoost));
  }
  if (/^card in your opponent['’]s hand$/i.test(what)) return b.theirHand ?? null;
  if (/^card in your hand$/i.test(what)) return b.myHand ?? null;
  if (/^of your opponent['’]s Pok[eé]mon ex in play$/i.test(what)) return b.theirs?.filter(x => / ex$/.test(x.name)).length ?? null;
  if ((m = what.match(/^of your (?:([\w' ’]+) )?Pok[eé]mon in play$/i))) {
    const stage = m[1]?.match(/^Stage (\d)$/i);
    if (stage) return b.mine.filter(x => pokemon(x.name)?.st === +stage[1]).length;
    const cls = m[1]?.replace(/’/g, "'");
    return isClass(cls) ? b.mine.filter(x => inClass(cls ?? '', x)).length : null;
  }
  if ((m = what.match(/^of your ([\w' ]+?) and ([\w' ]+) in play$/i))) return b.mine.filter(x => x.name === m![1] || x.name === m![2]).length;
  if ((m = what.match(/^damage counter on all of your Benched ([\w' ’]+?)( Pok[eé]mon)?$/i))) {
    const cls = m[1].replace(/’/g, "'");
    if (m[2] && !isClass(cls)) return null;
    return b.myBench.filter(x => (m![2] ? inClass(cls, x) : x.name === cls)).reduce((n, x) => n + x.damage / 10, 0);
  }
  return null;
}

/** A class of Pokemon inClass can check for sure: a type, Basic, Ancient or Future, or an owner ("Team Rocket's"). */
export const isClass = (q: string | undefined) => !q || !!TYPE_LETTER[q.toLowerCase()] || /^(?:basic|ancient|future)$/i.test(q) || /'s$/.test(q);

/** What a conditional flat bonus can read about the board. */
export interface BonusBoard {
  me: Mon; bench: Mon[]; defender?: Mon; benched?: boolean; oppBench?: number;
  myBoost?: TypeLetter[]; attackerTaken?: number; defenderTaken?: number; stadium?: Stadium; myHand?: number;
  /** Energy the attack costs ("at least 2 extra Energy attached"). */
  cost: number;
  /** It came from the Bench to the Active Spot this turn. */
  movedUp?: boolean;
  /** One of its side's Pokémon was Knocked Out during the opponent's last turn. */
  lost?: boolean;
  /** The attacker's side's discard pile. */
  discard?: string[];
  /** The half-turn the attack is made in ("evolved during this turn"). */
  attackSeq?: number;
}

/** Whether the condition of "If <cond>, this attack does N more damage" holds; undefined for one the engine can't read. */
export function holds(cond: string, b: BonusBoard): boolean | undefined {
  const { me, bench, defender } = b;
  let m: RegExpMatchArray | null;
  const type = (w: string) => TYPE_LETTER[w.toLowerCase()];
  const has = (mon: Mon, letter: TypeLetter | undefined) => !!letter && energyOfType(mon, letter).length > 0;

  // The defender: only for an attack on their Active.
  if ((m = cond.match(/^(?:your opponent['’]s Active Pok[eé]mon|the Retreat Cost of your opponent['’]s Active Pok[eé]mon)(.*)$/i))) {
    if (!defender || b.benched) return false;
    const t = pokemon(defender.name); const rest = m[1].trim();
    const state = [defender.status, ...(defender.markers ?? [])];
    if (/^is a Pok[eé]mon ex or Pok[eé]mon V$/i.test(rest)) return / (ex|V|VMAX|VSTAR)$/.test(defender.name);
    if (/^is a Pok[eé]mon ex$/i.test(rest)) return / ex$/.test(defender.name);
    if (/^is an Evolution Pok[eé]mon$/i.test(rest)) return (t?.st ?? 0) > 0;
    let r = rest.match(/^is a Stage (\d) Pok[eé]mon$/i);
    if (r) return t?.st === +r[1];
    r = rest.match(/^is a (\w+) Pok[eé]mon$/i);
    if (r) return !!t && !!type(r[1]) && t.ty.includes(type(r[1])!);
    if (/^already has any damage counters on it$/i.test(rest)) return defender.damage > 0;
    r = rest.match(/^is (Poisoned|Burned|Confused)$/i);
    if (r) return state.includes(r[1]);
    if (/^is affected by a Special Condition$/i.test(rest)) return state.some(Boolean);
    if (/^has no Retreat Cost$/i.test(rest)) return t?.rc === 0;
    if (/^is ColorlessColorless or more$/i.test(rest)) return (t?.rc ?? 0) >= 2;
    if (/^has a Pok[eé]mon Tool attached$/i.test(rest)) return defender.tools.length > 0;
    r = rest.match(/^has (\w+) Resistance$/i);
    if (r) return !!t?.r && t.r[0] === type(r[1]);
    return undefined;
  }

  // The attacker itself.
  if (/^this Pok[eé]mon has no damage counters on it$/i.test(cond)) return me.damage === 0;
  if (/^this Pok[eé]mon has any damage counters on it$/i.test(cond)) return me.damage > 0;
  if ((m = cond.match(/^this Pok[eé]mon has (\d+) or more damage counters on it$/i))) return me.damage >= +m[1] * 10;
  if (/^this Pok[eé]mon has a Pok[eé]mon Tool attached$/i.test(cond)) return me.tools.length > 0;
  if (/^this Pok[eé]mon has any Special Energy attached$/i.test(cond)) return me.energy.some(e => !/^Basic /.test(e));
  if (/^this Pok[eé]mon has any Team Rocket['’]s Energy attached$/i.test(cond)) return me.energy.some(e => /^Team Rocket['’]s .*Energy$/.test(e));
  if ((m = cond.match(/^this Pok[eé]mon has any (\w+) Energy attached$/i))) return has(me, type(m[1]));
  if ((m = cond.match(/^this Pok[eé]mon has (\d+) or more (\w+) Energy attached$/i))) {
    return !!type(m[2]) && energyUnits(energyOfType(me, type(m[2])!), b.myBoost) >= +m[1];
  }
  if ((m = cond.match(/^this Pok[eé]mon has at least (\d+) extra Energy attached/i))) return energyUnits(energyOn(me), b.myBoost) - b.cost >= +m[1];
  if ((m = cond.match(/^this Pok[eé]mon is (Poisoned|Burned|Burned or Poisoned)$/i))) return [me.status, ...(me.markers ?? [])].some(s => !!s && m![1].includes(s));
  if (/^this Pok[eé]mon moved from your Bench to the Active Spot this turn$/i.test(cond)) return !!b.movedUp;
  if ((m = cond.match(/^this Pok[eé]mon evolved from (.+?) during this turn$/i))) return b.attackSeq !== undefined && me.enteredTurn === b.attackSeq && me.line.at(-2) === m[1];
  if (/^this Pok[eé]mon and your opponent['’]s Active Pok[eé]mon have the same amount of Energy attached$/i.test(cond)) {
    return !b.benched && !!defender && energyUnits(energyOn(me), b.myBoost) === energyUnits(energyOn(defender));
  }
  if (/^this Pok[eé]mon has more Energy attached than your opponent['’]s Active Pok[eé]mon$/i.test(cond)) {
    return !b.benched && !!defender && energyUnits(energyOn(me), b.myBoost) > energyUnits(energyOn(defender));
  }

  // Prize cards.
  const theirs = b.defenderTaken === undefined ? undefined : 6 - b.defenderTaken;
  const mine = b.attackerTaken === undefined ? undefined : 6 - b.attackerTaken;
  if ((m = cond.match(/^your opponent has (\d+) or fewer Prize cards remaining$/i))) return theirs !== undefined && theirs <= +m[1];
  if ((m = cond.match(/^your opponent has exactly (\d+)(?: or (\d+))? Prize cards? remaining$/i))) return theirs !== undefined && (theirs === +m[1] || theirs === +(m[2] ?? NaN));
  if ((m = cond.match(/^you have exactly (\d+) Prize cards remaining$/i))) return mine === +m[1];
  if (/^you have more Prize cards remaining than your opponent$/i.test(cond)) return mine !== undefined && theirs !== undefined && mine > theirs;

  // Bench, Stadium, hand, discard pile, last turn.
  if (/^your opponent has (\d+) or more Benched Pok[eé]mon$/i.test(cond)) return (b.oppBench ?? 0) >= +cond.match(/\d+/)![0];
  if ((m = cond.match(/^you have any Stage 2 (\w+) Pok[eé]mon on your Bench$/i))) return bench.some(x => pokemon(x.name)?.st === 2 && !!pokemon(x.name)?.ty.includes(type(m![1])!));
  if (/^you have any Tera Pok[eé]mon on your Bench$/i.test(cond)) return bench.some(x => isTera(x.name));
  if ((m = cond.match(/^you have any (\w+) Pok[eé]mon on your Bench$/i))) return bench.some(x => !!pokemon(x.name)?.ty.includes(type(m![1])!));
  if ((m = cond.match(/^a Pok[eé]mon that has ["“](.+?)["”] in its name is on your Bench$/i))) return bench.some(x => x.name.includes(m![1]));
  if ((m = cond.match(/^(.+?) and (.+?) are on your Bench$/i))) return [m[1], m[2]].every(n => bench.some(x => x.name === n));
  if ((m = cond.match(/^(.+?) is on your Bench$/i))) return bench.some(x => x.name === m![1]);
  if ((m = cond.match(/^you have at least (\d+) (\w+) Energy in play$/i))) {
    const letter = type(m[2]);
    return !!letter && energyUnits([me, ...bench].flatMap(x => energyOfType(x, letter)), b.myBoost) >= +m[1];
  }
  if (/^a Stadium is in play$/i.test(cond)) return !!b.stadium;
  if ((m = cond.match(/^a Stadium that has ["“](.+?)["”] in its name is in play$/i))) return !!b.stadium?.name.includes(m[1]);
  if (/^you have no cards in your hand$/i.test(cond)) return b.myHand === 0;
  if ((m = cond.match(/^you have (\d+) or more (?:Basic (\w+) Energy cards|Pok[eé]mon that have the (.+?) Ability) in your discard pile$/i))) {
    const n = (b.discard ?? []).filter(c => (m![2] ? c === `Basic ${m![2]} Energy` : !!pokemon(c)?.ab?.some(a => a.n === m![3]))).length;
    return n >= +m[1];
  }
  if (/^any of your (?:.+? )?Pok[eé]mon were Knocked Out by damage from an attack during your opponent['’]s last turn$/i.test(cond)) {
    // A named owner ("your Hop's Pokémon") isn't known from the board.
    return /^any of your Pok[eé]mon /i.test(cond) ? !!b.lost : b.lost === false ? false : undefined;
  }
  return undefined;
}

/**
 * "If <condition>, this attack does N more damage": N when the board shows the condition holds. The attacker's-Bench
 * damage counter bonuses (benchBonus) and the Tera one (teraBonus) have their own readers; coin flips and optional costs
 * aren't read here.
 */
export function conditionalBonus(text: string | undefined, b: BonusBoard): number {
  const m = (text ?? '').match(/(?:^|\. )If ([^.]+?), this attack does (\d+) more damage/i);
  if (!m || /Tera Pok[eé]mon,|Benched .*damage counter/i.test(`${m[1]},`)) return 0;
  return holds(m[1], b) ? +m[2] : 0;
}

const BENCH_HURT = /If your Benched Pok[eé]mon have any damage counters on them, this attack does (\d+) more damage/i;
const BENCH_ALL_HURT = /If all of your Benched Pok[eé]mon have at least 1 damage counter on them, this attack does (\d+) more damage/i;
const BENCH_ENERGY = /If your Benched Pok[eé]mon have any ([\w' ]+ Energy) attached, this attack does (\d+) more damage/i;

/**
 * A flat bonus that hangs on the attacker's Bench: "If your Benched Pokémon have any damage counters on them, this attack
 * does 110 more damage" (Dusk Raid), all of them (Raging Cannon), or a named Energy on any of them (Shadowy Whip).
 */
export function benchBonus(text: string | undefined, bench: Mon[]): number {
  const t = text ?? '';
  let m = t.match(BENCH_HURT);
  if (m) return bench.some(b => b.damage > 0) ? +m[1] : 0;
  m = t.match(BENCH_ALL_HURT);
  if (m) return bench.length && bench.every(b => b.damage > 0) ? +m[1] : 0;
  m = t.match(BENCH_ENERGY);
  return m && bench.some(b => b.energy.includes(m![1])) ? +m[2] : 0;
}

/** Is the attack's flat bonus one that benchBonus reads? */
export const readsBenchBonus = (text: string) => [BENCH_HURT, BENCH_ALL_HURT, BENCH_ENERGY].some(re => re.test(text));

/**
 * What an attack does to its own user after the damage: "Heal 30 damage from this Pokémon" (Jungle Dump) and "This
 * Pokémon also does 30 damage to itself" (Wood Hammer).
 */
export function attackSelf(text: string | undefined): { heal: number; recoil: number } {
  const t = text ?? '';
  const h = t.match(/^Heal (\d+) damage from this Pok[eé]mon\.?$/i);
  const r = t.match(/This Pok[eé]mon also does (\d+) damage to itself/i);
  return { heal: h ? +h[1] : 0, recoil: r ? +r[1] : 0 };
}

/**
 * What an attack leaves on the Defending Pokémon for its owner's next turn: "During your opponent's next turn, attacks
 * used by the Defending Pokémon do 20 less damage (before applying Weakness and Resistance)" (Growl) and "During your
 * opponent's next turn, the Defending Pokémon can't retreat" (Bind Down). Null for neither.
 */
export function defenderEffect(text: string | undefined): { less: number; noRetreat: boolean } | null {
  const t = text ?? '';
  if (/flip a coin/i.test(t)) return null;
  const l = t.match(/During your opponent's next turn, attacks used by the Defending Pok[eé]mon do (\d+) less damage \(before applying Weakness and Resistance\)/i);
  const r = /During your opponent's next turn, the Defending Pok[eé]mon can't retreat/i.test(t);
  return l || r ? { less: l ? +l[1] : 0, noRetreat: r } : null;
}

/** "Switch out your opponent's Active Pokémon to the Bench. (Your opponent chooses the new Active Pokémon.)" (Push Down). */
export const pushesOut = (text: string | undefined) => /^Switch out your opponent's Active Pok[eé]mon to the Bench\. \(Your opponent chooses the new Active Pok[eé]mon\.\)$/i.test((text ?? '').trim());

/**
 * The Energy a Pokemon discards to retreat for `cost`: the set that pays it with the least Energy thrown away (then the
 * fewest cards), with boosted Basic Energy paying 2 (Wild Growth: each Basic Grass Energy provides GrassGrass) and
 * a Special Energy what its text says (energyOn). Null when its Energy can't pay.
 */
export function retreatDiscard(m: { name: string; energy: string[] }, cost: number, boost: TypeLetter[] = []): string[] | null {
  if (cost <= 0) return [];
  const energies = m.energy;
  const units = energies.map(e => energyUnits(energyOn({ name: m.name, energy: [e] }), boost));
  if (units.reduce((a, b) => a + b, 0) < cost) return null;
  if (energies.length > 10) return energies.slice(0, cost); // never seen; keep the search small
  let best: number | null = null, bestU = Infinity, bestN = Infinity;
  for (let mask = 1; mask < 1 << energies.length; mask++) {
    let u = 0, n = 0;
    for (let i = 0; i < energies.length; i++) if (mask & (1 << i)) { u += units[i]; n++; }
    if (u >= cost && (u < bestU || (u === bestU && n < bestN))) { best = mask; bestU = u; bestN = n; }
  }
  return energies.filter((_, i) => best! & (1 << i));
}

/** "Put 1 of your Pokémon and all attached cards into your hand" (Scoop Up Cyclone). */
export const scoopsUp = (card: string) => /^Put 1 of your Pok[eé]mon and all attached cards into your hand\.?$/i.test((trainer(card)?.t ?? '').trim());
