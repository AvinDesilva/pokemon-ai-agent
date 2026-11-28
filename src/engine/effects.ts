// Card effects the policy can simulate, recognised from card text. Each helper returns null/false when the
// card doesn't have the effect, so unknown cards fall through to "the engine can't simulate this".
import type { Mon } from './game';
import { pokemon, trainer, energyType, type TypeLetter } from './cards';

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

/** "Attach a Basic X Energy card from your hand/discard pile to this Pokemon / 1 of your Pokemon" (Teal Dance, Ripening Charge). */
export function accelAbility(name: string): { type: TypeLetter; from: 'hand' | 'discard'; self: boolean; times: number; ability: string } | null {
  for (const a of pokemon(name)?.ab ?? []) {
    const m = a.t.match(/attach (?:a|up to \d+) Basic (\w+) Energy cards? from your (hand|discard pile) to (this Pok[eé]mon|1 of your Pok[eé]mon)/i);
    if (m) return { type: energyType(`Basic ${m[1]} Energy`), from: m[2].startsWith('hand') ? 'hand' : 'discard', self: m[3].startsWith('this'), times: /as often as you like/i.test(a.t) ? 3 : 1, ability: a.n };
  }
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
  if (m) return { card, to: +m[1], random: true, selfShuffle: true, ...cond };
  m = t.match(/Each player shuffles their hand into their deck\. Then, you draw \d+ cards, and your opponent draws (\d+) cards/i);
  if (m) return { card, to: +m[1], random: true, selfShuffle: true, ...cond };
  if (/Each player shuffles their hand and puts it on the bottom of their deck.*draws a card for each of their remaining Prize cards/i.test(t)) {
    return { card, to: 'prizes', random: true, selfShuffle: true, ...cond };
  }
  m = t.match(/Each player shuffles their hand and puts it on the bottom of their deck.*If heads, that player draws (\d+) cards\. If tails, they draw (\d+) cards/i);
  if (m) return { card, to: Math.floor((+m[1] + +m[2]) / 2), random: true, selfShuffle: true, ...cond };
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
