// Effects in play that the engine doesn't count, for a note on the review. An effect the player uses and the engine can't
// simulate already leaves the turn Unrated (policy.ts). Always-on Abilities, and the part of an attack's damage that hangs
// on a count or a condition, have no such moment: without this the rating would leave them out with no sign of it.
// The note changes no label. It reads only the board at the turn's start and end and the engine's own line.
import { energyOfType, energyOn, pokemon } from './cards';
import { abilities, boostedTypes, energyUnits, holds, inClass, isClass, readsPassive, TYPE_LETTER, type Stadium } from './effects';
import { borrowsBenchAttacks, unreadDamage, type Knowledge } from './knowledge';
import type { Mon, Side, Snapshot } from './game';

/** part: an 'ability'; the 'extra' damage of an attack (only its printed base is counted); or 'all' of an attack's damage. */
export interface UnreadEffect { theirs: boolean; name: string; effect: string; part: 'ability' | 'extra' | 'all' }

/** The effect's words, without reminders in brackets ("Damage is not an effect."). */
const plain = (t: string) => t.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').replace(/’/g, "'").replace(/ ([.,])/g, '$1').trim();
/** Abilities the player uses, or that go off once: their own notes cover them. */
const USED = /\byou may\b|\bonce (?:during|per)\b|\bwhen you play this\b/i;
/** What the engine's score is about: damage, HP, Knock Outs, Retreat Costs, attack costs, Weakness, Prize cards, locks, Abilities switched off. */
const SCORED = /damage|effects of |\+\d+ HP|Knock(?:ed)? Out|Retreat Cost|Weakness|Prize card|in the costs? of|can't (?:attack|use attacks|play)|it is \w+ and \w+ type|(?:have no|lose (?:all|any)) Abilit/i;

const inPlay = (s: Side) => [s.active, ...s.bench].filter((m): m is Mon => !!m);
const texts = (m: Mon) => { const c = pokemon(m.name); return [...(c?.ab ?? []), ...(c?.at ?? [])].map(x => plain(x.t ?? '')); };
const anyText = (side: Side, re: RegExp) => inPlay(side).some(m => texts(m).some(t => re.test(t)));

/** Attacks that do damage to a Benched Pokemon. */
const HITS_BENCH = /damage to (?:\d+|each|all|any) of your opponent's (?:Benched )?Pok[eé]mon|damage to .*your opponent's Benched Pok[eé]mon/i;
/** Effects that put damage counters on the other side. */
const PUTS_COUNTERS = /damage counters? .*(?:on|to) .*(?:opponent|Defending)/i;
const MOVES_COUNTERS = /\bmove\b.*damage counters?/i;
const KNOCKS_ITSELF_OUT = /(?:^|[.,] )(?:this Pok[eé]mon is Knocked Out|Knock Out this Pok[eé]mon)/i;

interface Spot { side: Side; other: Side; stadium: Stadium; plan: string; theirs: boolean;
  /** One of this side's Pokemon was Knocked Out on the other player's last turn, when known. */
  lost?: boolean }
/** Can this Pokemon pay for an attack of `cost` Energy, or is it one short? */
const pays = (m: Mon, cost: number, s: Spot) => energyUnits(energyOn(m), boostedTypes(inPlay(s.side), s.stadium)) + 1 >= cost;
/** A Benched Pokemon the score counts as an attacker to come: it has Energy, and is at most one short of an attack. */
const ready = (m: Mon, s: Spot) => m.energy.length > 0 && !!pokemon(m.name)?.at.some(a => pays(m, a.c.length, s));
/** The Pokemon that fight: the Active one, any the engine's line names, and the Benched ones ready to (replies and next turns). */
const fights = (m: Mon, s: Spot) => m.uid === s.side.active?.uid || (s.plan !== '' && s.plan.includes(m.name)) || ready(m, s);

/** Could this always-on Ability have mattered on this board? When in doubt, yes. */
function matters(text: string, m: Mon, s: Spot): boolean {
  const t = plain(text);
  const { side, other } = s;
  const active = m.uid === side.active?.uid;
  const onBench = /this Pok[eé]mon is on your Bench/i.test(t);
  if (onBench && active) return false;
  if (/this Pok[eé]mon is in the Active Spot/i.test(t) && !active) return false;

  // Shields only matter against something they stop.
  if (/^Prevent all damage done to your Benched/i.test(t) || (onBench && /done to this Pok[eé]mon/i.test(t))) return anyText(other, HITS_BENCH) || (/effects of/i.test(t) && anyText(other, PUTS_COUNTERS));
  if (/^Prevent all effects of/i.test(t) && !/damage/i.test(t)) return anyText(other, PUTS_COUNTERS);
  if (/can't be moved/i.test(t)) return anyText(side, MOVES_COUNTERS) || anyText(other, MOVES_COUNTERS);
  if (/lose (?:all|any) Abilit.*Knock/i.test(t)) return anyText(side, KNOCKS_ITSELF_OUT) || anyText(other, KNOCKS_ITSELF_OUT);

  // About its own Pokemon only: when that one fights.
  if (/\bthis Pok[eé]mon\b/i.test(t) && !onBench && !fights(m, s)) return false;
  // About a class of its side's Pokemon ("your Cynthia's Pokémon"): when one of them fights.
  const cls = t.match(/(?:Attacks used by|All of|If|1 of|each of) your (?:Active )?([\w' ]*?) ?Pok[eé]mon\b/i)?.[1];
  const fighters = inPlay(side).filter(x => fights(x, s) && (!cls || !isClass(cls) || inClass(cls, x)));
  if (cls && !fighters.length) return false;
  const energy = t.match(/your Pok[eé]mon that have any (\w+) Energy attached/i)?.[1];
  const letter = energy && TYPE_LETTER[energy.toLowerCase()];
  if (letter && !fighters.some(x => energyOfType(x, letter).length)) return false;

  // Conditions the board answers.
  const inHand = side.handKnown.length + side.handUnknown;
  const need = t.match(/unless you have (\d+) or more (?:(cards) in your hand|(.+?) Pok[eé]mon in play)/i);
  if (need) return (need[2] ? inHand : inPlay(side).filter(x => inClass(need[3], x)).length) < +need[1];
  const cond = t.match(/^If ([^,]+), /)?.[1];
  const boost = boostedTypes(inPlay(side), s.stadium);
  if (cond && holds(cond, {
    me: m, bench: inPlay(side).filter(x => x.uid !== m.uid), defender: other.active ?? undefined, oppBench: other.bench.length, myBoost: boost,
    attackerTaken: 6 - side.prizesLeft, defenderTaken: 6 - other.prizesLeft, stadium: s.stadium, myHand: inHand, cost: 0, lost: s.lost, discard: side.discard,
  }) === false) return false;
  return true;
}

/** The attacks of `m` whose damage the engine can't fully work out, if it has the Energy for them or is one short. */
function attacksOf(m: Mon, s: Spot, k: Knowledge): { effect: string; part: 'extra' | 'all' }[] {
  const c = pokemon(m.name);
  if (!c || !fights(m, s)) return [];
  const { side, other } = s;
  const boost = boostedTypes(inPlay(side), s.stadium);
  const lent = borrowsBenchAttacks(c) ? side.bench.filter(b => b.uid !== m.uid).flatMap(b => pokemon(b.name)?.at ?? []) : [];
  return [...c.at, ...lent].flatMap(a => {
    if (!pays(m, a.c.length, s)) return [];
    const part = unreadDamage(a, m, {
      defender: other.active ?? undefined, own: side.active ?? undefined, lenders: side.bench, myBench: side.bench.length, oppBench: other.bench.length, myBoost: boost,
      attackerTaken: 6 - side.prizesLeft, defenderTaken: 6 - other.prizesLeft, theirs: inPlay(other), stadium: s.stadium, discard: side.discard, lost: s.lost,
      myHand: side.handKnown.length + side.handUnknown, theirHand: other.handKnown.length + other.handUnknown,
    });
    // Damage seen in the log stands in for an attack the database can't work out (bestAttack).
    return part && !(part === 'all' && k.mons[m.name]?.attacks[a.n]?.damages.length) ? [{ effect: a.n, part }] : [];
  });
}

/**
 * The effects the engine doesn't count that could have mattered this turn: on either board (the turn's start and end), with
 * `plan` the engine's line as text and `lost` whether the user had a Pokemon Knocked Out by an attack last turn. Each effect
 * once.
 */
export function unreadEffects(boards: (Snapshot | undefined)[], user: string, opp: string, k: Knowledge, plan = '', lost?: boolean): UnreadEffect[] {
  const out = new Map<string, UnreadEffect>();
  const add = (u: UnreadEffect) => { const key = `${u.theirs}|${u.name}|${u.effect}`; if (!out.has(key)) out.set(key, u); };
  for (const b of boards) {
    if (!b) continue;
    for (const [me, them] of [[user, opp], [opp, user]]) {
      const side = b.sides[me], other = b.sides[them];
      if (!side || !other) continue;
      const s: Spot = { side, other, stadium: b.stadium, plan, theirs: me === opp, ...(me === user ? { lost } : {}) };
      for (const m of inPlay(side)) {
        for (const a of abilities(m, b.stadium)) {
          if (USED.test(a.t) || !SCORED.test(plain(a.t)) || readsPassive(a.t) || !matters(a.t, m, s)) continue;
          add({ theirs: s.theirs, name: m.name, effect: a.n, part: 'ability' });
        }
        for (const x of attacksOf(m, s, k)) add({ theirs: s.theirs, name: m.name, ...x });
      }
    }
  }
  return [...out.values()];
}
