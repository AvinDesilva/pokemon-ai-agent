// Card effects the policy can simulate, recognised from card text. Each helper returns null/false when the
// card doesn't have the effect, so unknown cards fall through to "the engine can't simulate this".
import type { Mon } from './game';
import { pokemon, trainer, lookup, energyType, type TypeLetter } from './cards';

const TYPE_LETTER: Record<string, TypeLetter> = {
  grass: 'G', fire: 'R', water: 'W', lightning: 'L', psychic: 'P', fighting: 'F', darkness: 'D', metal: 'M', fairy: 'Y', colorless: 'C',
};

export type Stadium = { name: string; owner: string } | undefined;

/** False when the Stadium in play switches off this Pokemon's Abilities (e.g. Team Rocket's Watchtower). */
export function abilitiesOn(name: string, stadium: Stadium): boolean {
  if (!stadium) return true;
  const m = (trainer(stadium.name)?.t ?? '').match(/(\w+) Pok[eé]mon in play \(both yours and your opponent's\) have no Abilities/i);
  if (!m) return true;
  const c = pokemon(name);
  if (!c) return true;
  const w = m[1].toLowerCase();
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

export interface DeckAttach { name: string; isAttack: boolean; cost: string; perHeads: number; flips: number; type?: TypeLetter; to: 'any' | 'bench' | 'self' }

/** "Search your deck for up to N Basic Energy cards and attach them to your Pokemon in any way you like" (Kaleidowaltz). */
export function deckAttach(name: string, effect: string): DeckAttach | null {
  const c = pokemon(name);
  if (!c) return null;
  const at = c.at.find(a => a.n === effect);
  const ab = c.ab?.find(a => a.n === effect);
  const t = at?.t ?? ab?.t ?? '';
  const m = t.match(/search your deck for (?:up to (\d+)|an?) Basic (?:(\w+) )?Energy cards? and attach (?:them|it) to (your Pok[eé]mon|your Benched Pok[eé]mon|this Pok[eé]mon)/i);
  if (!m) return null;
  const flips = t.match(/Flip (\d+) coins?\. For each heads/i);
  return {
    name: effect, isAttack: !!at, cost: at?.c ?? '', perHeads: m[1] ? +m[1] : 1, flips: flips ? +flips[1] : 0,
    type: m[2] ? TYPE_LETTER[m[2].toLowerCase()] : undefined,
    to: /benched/i.test(m[3]) ? 'bench' : /this/i.test(m[3]) ? 'self' : 'any',
  };
}

/** Energy this effect attaches when we don't know the coin flips: assume below-average luck (floor of the expected heads). */
export function expectedDeckAttach(d: DeckAttach): number {
  return d.flips ? Math.max(1, Math.floor(d.flips / 2)) * d.perHeads : d.perHeads;
}

/** Items/Supporters that move Energy between your own Pokemon (Energy Switch, Poppy). */
export function moveEnergy(card: string): { count: number; basicOnly: boolean } | null {
  const m = (trainer(card)?.t ?? '').match(/^Move (?:an?|up to (\d+)) (Basic )?Energy from 1 of your Pok[eé]mon to another of your Pok[eé]mon/i);
  return m ? { count: m[1] ? +m[1] : 1, basicOnly: !!m[2] } : null;
}

/** "Your (Basic) Pokemon in play have no Retreat Cost" (Latias ex's Skyliner). */
export function freeRetreat(board: Mon[], active: Mon, stadium: Stadium): boolean {
  for (const m of board) {
    for (const a of abilities(m, stadium)) {
      const r = a.t.match(/^Your (Basic )?Pok[eé]mon in play have no Retreat Cost/i);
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
      const r = a.t.match(/Each Basic (\w+) Energy attached to all of your Pok[eé]mon provides/i);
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

/** Does this Pokemon belong to the class a card names ("the Grass Pokemon", "the Basic Pokemon", "the Hop's Pokemon",
 *  "the Pikachu ex")? Classes the card data doesn't record (Ancient, Future) never match. */
function inClass(q: string, m: Mon): boolean {
  q = q.trim();
  if (!q) return true;
  const c = pokemon(m.name);
  if (/^basic$/i.test(q)) return c?.st === 0;
  const t = TYPE_LETTER[q.toLowerCase()];
  if (t) return !!c?.ty.includes(t);
  if (/^poisoned$/i.test(q)) return m.status === 'Poisoned';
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
    const m = a.t.match(/If (.+?) is in play, this Pok[eé]mon may use an attack it has twice/i);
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
