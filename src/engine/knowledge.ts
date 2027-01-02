// What the engine knows about each card: the card database first, then facts learned from the log
// (observed damage, KO thresholds) as a fallback for cards outside the database.
import type { ParsedLog } from './parser';
import type { Snapshot, Mon } from './game';
import { pokemon, canPay, energyOn, energyOfType, energyType, type CardIds, type PokemonCard, type Attack, type TypeLetter } from './cards';
import { energyUnits, exactCounterKO, hpBonus, retreatTools, attachedBoosts, boostDamage, snipeAttack, effectAttack, copiesAttack, isTera, teraBonus, benchBonus, conditionalBonus, holds, readsBenchBonus, LENDS_ATTACKS, bonusDiscardsEnergy, energyBackBonus, energyBackCost, discardAttack, discardable, boardCount, copiesTopDeckAttack, knocksOutBoth, attackDefence, weaknessOf, type DamageBoost, type Snipe, type Stadium } from './effects';

/** `ats`: where in the log each damage was seen (the event index), so a turn is judged only on the ones before it. */
export interface AttackInfo { name: string; damages: number[]; energyAtUse: number[]; ats?: number[] }

export interface MonInfo {
  name: string;
  attacks: Record<string, AttackInfo>;
  hpLower: number;
  hpUpper?: number;
  evolvesFrom?: string;
  candyFrom?: string;
  isBasic: boolean;
  retreatFree?: boolean;
  /** Where each HP limit came from (the event index), so a turn can be judged on what was known before it. */
  hpFacts?: { at: number; lower?: number; upper?: number }[];
}

export interface Knowledge {
  mons: Record<string, MonInfo>;
  /** The game's own set ids, so helpers called outside the analysis (the mat, when rendering) resolve the same printings. */
  ids?: CardIds;
}

export function prizeValue(name: string, ids?: CardIds): number {
  const c = pokemon(name, ids);
  if (c) return c.pv;
  if (/\bVMAX\b|^Mega .* ex$/i.test(name)) return 3;
  if (/\bex\b|\bEX\b|\bV\b|\bVSTAR\b|\bGX\b/.test(name)) return 2;
  return 1;
}

export function stageOf(k: Knowledge, name: string): number {
  const c = pokemon(name, k.ids);
  if (c) return c.st;
  let n = 0; let cur = name; const seen = new Set<string>();
  while (k.mons[cur]?.evolvesFrom && !seen.has(cur)) { seen.add(cur); cur = k.mons[cur].evolvesFrom!; n++; }
  if (n === 0 && k.mons[name]?.candyFrom) return 2;
  return n;
}

export function evolvesFrom(k: Knowledge, name: string): string | undefined {
  return pokemon(name)?.ef ?? k.mons[name]?.evolvesFrom;
}

/** For Rare Candy: the Basic this Stage 2 ultimately comes from. */
export function basicOf(k: Knowledge, name: string): string | undefined {
  const s1 = evolvesFrom(k, name);
  return s1 ? evolvesFrom(k, s1) : k.mons[name]?.candyFrom;
}

export function isBasicPokemon(k: Knowledge, name: string): boolean {
  const c = pokemon(name);
  if (c) return c.st === 0;
  return !!k.mons[name]?.isBasic && !k.mons[name]?.evolvesFrom && !k.mons[name]?.candyFrom;
}

function defaultHp(k: Knowledge, name: string): number {
  const st = stageOf(k, name);
  const pv = prizeValue(name);
  if (pv >= 3) return 330;
  if (pv === 2) return st >= 2 ? 320 : st === 1 ? 260 : 210;
  return st >= 2 ? 150 : st === 1 ? 100 : 70;
}

export function hpEstimate(k: Knowledge, name: string): { hp: number; known: 'exact' | 'bounded' | 'guess' } {
  const c = pokemon(name, k.ids);
  if (c?.hp) return { hp: c.hp, known: 'exact' };
  const m = k.mons[name];
  const d = defaultHp(k, name);
  if (!m) return { hp: d, known: 'guess' };
  if (m.hpUpper !== undefined && m.hpUpper - m.hpLower <= 10) return { hp: m.hpUpper, known: 'exact' };
  let hp = d;
  if (hp <= m.hpLower) hp = Math.ceil((m.hpLower + 10) / 10) * 10;
  if (m.hpUpper !== undefined && hp > m.hpUpper) hp = m.hpUpper;
  return { hp, known: m.hpUpper !== undefined || m.hpLower > 0 ? 'bounded' : 'guess' };
}

/** HP including attached cards (Hero's Cape, Growing Grass Energy). */
export function maxHp(k: Knowledge, mon: Mon): number {
  return hpEstimate(k, mon.name).hp + hpBonus(mon);
}

export function koChance(k: Knowledge, mon: Mon, dmg: number): number {
  if (dmg <= 0) return 0;
  // Extra HP from attached cards counts as damage already absorbed; log-learned HP bounds stay as observed.
  const total = mon.damage + dmg - hpBonus(mon);
  const { hp, known } = hpEstimate(k, mon.name);
  if (known === 'exact') return total >= hp ? 1 : 0;
  const m = k.mons[mon.name];
  if (m?.hpUpper !== undefined && total >= m.hpUpper) return 1;
  if (m && total <= m.hpLower) return 0;
  if (total >= hp) return known === 'guess' ? 0.7 : 0.9;
  return total >= hp - 30 ? 0.2 : 0;
}

/** myBoost / oppBoost: Energy types that count double on the attacker's / defender's side (Wild Growth). */
/** attackerTaken / defenderTaken: Prize cards each side has taken so far ("for each Prize card your opponent has taken"). */
/** turn: this turn's damage boosts from Supporters and Items (Black Belt's Training). twice: the attacker may attack twice
 *  (Festival Lead); the damage is then doubled on the same target, an approximation used for look-ahead replies. */
/** benched: the defender is on the Bench (a snipe hits it there, without Weakness; any other attack needs it gusted up).
 *  snipeOnly: only attacks that can hit it where it is (for a Benched defender nobody brings up).
 *  when: the attacker's turn this is about. 'now' (its owner's current turn) or 'next' (its owner's next one): an attack
 *  lock (Mega Brave) applies on the turn after the attack, so which turn matters. */
export interface AttackCtx {
  defender?: Mon; myBench?: number; oppBench?: number; myBoost?: TypeLetter[]; oppBoost?: TypeLetter[]; attackerTaken?: number; defenderTaken?: number;
  turn?: DamageBoost[]; twice?: boolean; benched?: boolean; snipeOnly?: boolean; when?: 'now' | 'next';
  /** Cards in the attacker's hand when it attacks (Powerful Hand), if known. */
  myHand?: number;
  /** Every Pokemon of the defender's side, and the cards in its hand (Tenacious Tail, Resentful Refrain). */
  theirs?: Mon[]; theirHand?: number;
  /** What a copying attack (Seek Inspiration) did when the user used it this turn: engine lines get the same damage. */
  copied?: { attack: string; damage: number };
  /** The attacker's side's Benched Pokemon: an Ability may lend it their attacks (Mew ex's Memory Helix), and their damage
   *  counters can raise its damage (Dusk Raid). */
  lenders?: Mon[];
  /** The attacker's side's Active Pokemon. */
  own?: Mon;
  /** This turn's facts a bonus may hang on (conditionalBonus). `movedUp` unset: an attacker still on the Bench would move up,
   *  unless the Active Spot is empty (it was promoted on the other player's turn, which is not moving up on its own). */
  movedUp?: boolean; lost?: boolean; discard?: string[];
  /** What the top card of the attacker's deck may be: each Pokemon without a Rule Box, with its odds (Seek Inspiration). */
  topDeck?: { name: string; p: number }[];
  /** The Stadium in play: it can switch off the defender's Abilities (Team Rocket's Watchtower). */
  stadium?: Stadium;
  /** The half-turn (seq) the attack is made in, when known: Growl set on the attacker the half-turn before cuts it. */
  attackSeq?: number;
}

/** "This Pokémon can use the attacks of any of your Benched Pokémon" (Mew ex's Memory Helix). */
export const borrowsBenchAttacks = (c: PokemonCard) => !!c.ab?.some(x => LENDS_ATTACKS.test(x.t));

/** Is this attack locked for the turn in question ("During your next turn, this Pokémon can't use Mega Brave")? */
export function locked(mon: Mon, attack: string, when: 'now' | 'next' = 'now'): boolean {
  const l = mon.lock;
  if (!l || l.pending !== (when === 'next')) return false;
  return !l.attack || l.attack === attack;
}

/**
 * Growl on the attacker ("attacks used by the Defending Pokémon do 20 less damage", before Weakness and Resistance): only
 * on its owner's next turn, the half-turn after Growl was used.
 */
function weakened(me: Mon, ctx: AttackCtx, dmg: number): number {
  return me.weak && ctx.attackSeq === me.weak.seq + 1 && dmg > 0 ? Math.max(0, dmg - me.weak.less) : dmg;
}

/** The defender's Weakness against this attacker, after the Abilities on the attacker's side (Fairy Zone). */
const weaknessFor = (me: Mon, ctx: AttackCtx): TypeLetter | undefined =>
  ctx.defender && weaknessOf(ctx.defender.name, [me, ...(ctx.own ? [ctx.own] : []), ...(ctx.lenders ?? [])], ctx.stadium);

/** Damage of a snipe (any one of the opponent's Pokemon) on the defender, or null when it can't hit it. */
function snipeDamage(card: PokemonCard, s: Snipe, me: Mon, ctx: AttackCtx): number | null {
  if (s.benchOnly && !ctx.benched) return null;
  let count = 1;
  if (s.per === 'own counters') count = me.damage / 10;
  else if (s.per === 'target counters') count = (ctx.defender?.damage ?? 0) / 10;
  else if (s.per === 'prizes taken') count = ctx.defenderTaken ?? 0;
  // Boosted Energy counts twice: under Wild Growth a Basic Grass Energy is 2 Grass Energy (Bug's Cannon).
  else if (s.per === 'own energy') count = energyUnits(s.energyType ? energyOfType(me, s.energyType) : energyOn(me), ctx.myBoost);
  let dmg = s.n * count;
  if (dmg <= 0) return 0;
  // "As long as this Pokémon is on your Bench, prevent all damage done to this Pokémon by attacks" (Tera Pokémon).
  if (ctx.benched && isTera(ctx.defender?.name)) return 0;
  if (ctx.benched) return weakened(me, ctx, dmg); // no Weakness or Resistance on the Bench, and boosts count only against the Active
  const behind = (ctx.attackerTaken ?? 0) < (ctx.defenderTaken ?? 0);
  dmg += boostDamage([...attachedBoosts(me), ...(ctx.turn ?? [])], me, ctx.defender, behind);
  dmg = weakened(me, ctx, dmg);
  const def = ctx.defender ? pokemon(ctx.defender.name) : undefined;
  const weak = weaknessFor(me, ctx);
  if (weak && card.ty.includes(weak)) dmg *= 2;
  if (def?.r && card.ty.includes(def.r[0])) dmg = Math.max(0, dmg - Math.abs(def.r[1]));
  return dmg;
}

/**
 * Damage `mon`'s attack does to ctx.defender over `hits` hits of `d` each, after the defender's own Abilities: none from an
 * attacker they block (Mysterious Rock Inn against Pokémon ex), N less a hit (Bronze Body), and from full HP the first hit
 * leaves it at 10 HP rather than Knocking it Out (Sturdy). Not for damage counters or Knock Outs by effect.
 */
function defended(k: Knowledge, mon: Mon, ctx: AttackCtx, d: number, hits = 1): number {
  const t = ctx.defender;
  if (!t || d <= 0) return d * hits;
  const df = attackDefence(t, mon.name, ctx.stadium);
  if (df.blocked) return 0;
  const one = Math.max(0, d - df.less);
  const first = Math.max(0, one - df.lessFirst);
  const rest = one * (hits - 1);
  if (!df.sturdy || t.damage > 0 || first <= 0) return first + rest;
  return Math.min(first, maxHp(k, t) - 10) + rest;
}

/** Damage used for an attack whose effect is a Knock Out (Terminal Period): large enough that koChance is 1. */
export const KO_DAMAGE = 9999;

/** The Bench `me` attacks beside: one still on it now will have moved up, and the Active will have taken its place. */
function benchOf(me: Mon, ctx: AttackCtx): Mon[] {
  const bench = ctx.lenders ?? [];
  const others = bench.filter(m => m.uid !== me.uid);
  return others.length < bench.length && ctx.own && ctx.own.uid !== me.uid ? [...others, ctx.own] : others;
}

/** The Energy cards `a` can discard for its damage (Voltaic Hammer), in the order to give them up. */
function discardsOf(a: Attack, me: Mon, ctx: AttackCtx): { uid: number; card: string }[] {
  const d = discardAttack(a.t);
  return d ? discardable(d, me, benchOf(me, ctx), a.c, ctx.myBoost) : [];
}

/**
 * How many of what an attack's "for each ..." counts the board shows, for the patterns about the Active Pokemon, the Bench
 * and the Prize cards. Null for the rest: boardCount (effects.ts) reads more, for × attacks.
 */
function perCount(a: Attack, me: Mon, ctx: AttackCtx): number | null {
  const t = (a.t ?? '').toLowerCase();
  const defE = energyUnits(ctx.defender ? energyOn(ctx.defender) : [], ctx.oppBoost);
  const myE = energyUnits(energyOn(me), ctx.myBoost);
  if (/energy attached to both active/.test(t)) return myE + defE;
  if (/energy attached to your opponent's active/.test(t)) return defE;
  if (/energy attached to this pok/.test(t)) {
    // "for each Grass Energy attached to this Pokémon" (Giant Bouquet) counts only that type, boosted Energy twice.
    const ty = t.match(/for each (\w+) energy attached to this pok/)?.[1];
    const letter = ty ? energyType(`Basic ${ty} Energy`) : undefined;
    return letter && letter !== 'C' ? energyUnits(energyOfType(me, letter), ctx.myBoost) : myE;
  }
  if (/damage counter on your opponent's active/.test(t)) return (ctx.defender?.damage ?? 0) / 10;
  if (/damage counter on this pok/.test(t)) return me.damage / 10;
  // "for each Benched Pokémon (both yours and your opponent's)" (Full Moon Rondo).
  if (/for each benched pok[eé]mon \(both yours and your opponent['’]s\)/.test(t)) return (ctx.myBench ?? 0) + (ctx.oppBench ?? 0);
  if (/your benched pok/.test(t)) return ctx.myBench ?? 0;
  if (/your opponent's benched pok/.test(t)) return ctx.oppBench ?? 0;
  if (/prize cards? your opponent has taken/.test(t)) return ctx.defenderTaken ?? null;
  if (/prize cards? you have taken/.test(t)) return ctx.attackerTaken ?? null;
  return null;
}

/**
 * Damage of a database attack, handling the common "+N for each ..." patterns. Null if we can't tell. `extra`: a flat bonus
 * the attacker chose to pay for (Ninja Spinner). `discards`: how many Energy cards it discards, for an attack that counts
 * them (Voltaic Hammer); as many as it can unless given.
 */
function dbDamage(card: PokemonCard, a: Attack, me: Mon, ctx: AttackCtx, extra = 0, discards?: number): number | null {
  const base = parseInt(a.d, 10);
  if (!a.d) return 0;
  if (Number.isNaN(base)) return null;
  let dmg = base;
  const t = (a.t ?? '').toLowerCase();
  const per = t.match(/(\d+) (?:more )?damage for each/);
  const disc = discardAttack(a.t);
  if (disc) dmg = (a.d.endsWith('+') ? base : 0) + disc.each * (discards ?? discardsOf(a, me, ctx).length);
  // A "+" attack without "for each" has a flat bonus, not one to count up (benchBonus, energyBackBonus, teraBonus).
  else if ((a.d.endsWith('+') && per) || a.d.endsWith('×') || a.d.endsWith('x')) {
    const n = per ? +per[1] : base;
    let count = perCount(a, me, ctx);
    if (count === null && !a.d.endsWith('+')) {
      const bench = benchOf(me, ctx);
      count = boardCount(a.t, { ...ctx, mine: [me, ...bench], myBench: bench });
      if (count === null) return null;
    }
    // An unknown count on a "+" attack: assume the base damage (still apply Weakness below).
    dmg = count === null ? base : a.d.endsWith('+') ? base + n * count : n * count;
  }
  // "If your opponent's Active Pokémon is a Tera Pokémon, this attack does 230 more damage" (Jewel Breaker).
  if (!ctx.benched && isTera(ctx.defender?.name)) dmg += teraBonus(a.t);
  const bench = benchOf(me, ctx);
  const onBench = !!ctx.lenders?.some(m => m.uid === me.uid);
  dmg += benchBonus(a.t, bench) + extra + conditionalBonus(a.t, { ...ctx, me, bench, cost: a.c.length, movedUp: ctx.movedUp ?? (onBench && !!ctx.own) });
  // Boosts from Tools, Special Energy and this turn's Trainer cards, before Weakness (rulebook p. 20: none if the damage is 0).
  if (dmg > 0) {
    const behind = (ctx.attackerTaken ?? 0) < (ctx.defenderTaken ?? 0);
    dmg += boostDamage([...attachedBoosts(me), ...(ctx.turn ?? [])], me, ctx.defender, behind);
  }
  dmg = weakened(me, ctx, dmg);
  // Weakness / resistance on the defender
  const def = ctx.defender ? pokemon(ctx.defender.name) : undefined;
  const weak = weaknessFor(me, ctx);
  if (weak && card.ty.includes(weak) && !/isn['’]t affected by Weakness/i.test(t)) dmg *= 2;
  if (def?.r && card.ty.includes(def.r[0])) dmg = Math.max(0, dmg - Math.abs(def.r[1])); // stored as -30
  return dmg;
}

/**
 * The part of an attack's damage dbDamage can't work out: 'extra' when it counts only the printed base ("more damage for
 * each ..." or "If ..., this attack does N more damage", neither of which it can read), 'all' when it has no damage at all
 * for it ("50× for each ..." with an unknown count). Null when it reads the whole damage. For the review's note.
 */
export function unreadDamage(a: Attack, me: Mon, ctx: AttackCtx): 'extra' | 'all' | null {
  const t = a.t ?? '';
  if (!a.d || discardAttack(t)) return null;
  const board = { ...ctx, attackerTaken: ctx.attackerTaken ?? 0, defenderTaken: ctx.defenderTaken ?? 0 };
  const bench = benchOf(me, ctx);
  if (/[×x]$/.test(a.d)) return perCount(a, me, board) === null && boardCount(t, { ...board, mine: [me, ...bench], myBench: bench }) === null ? 'all' : null;
  // A coin flip on top of the printed damage is left at the printed damage on purpose.
  if (a.d.endsWith('+') && /\bheads\b/i.test(t)) return null;
  if (/\d+ less damage for each/i.test(t)) return 'extra';
  if (a.d.endsWith('+') && /\d+ more damage for each/i.test(t)) return perCount(a, me, board) === null ? 'extra' : null;
  const cond = t.match(/(?:^|\. )If ([^.]+?), this attack does (?:\d+|that much) more damage/i)?.[1];
  if (!cond || teraBonus(t) || energyBackBonus(t) || readsBenchBonus(t)) return null;
  return holds(cond, { ...board, me, bench, cost: a.c.length, defender: ctx.defender, benched: false }) === undefined ? 'extra' : null;
}

/**
 * ko: the attack Knocks Out by its effect rather than by damage: 'exact' (exactly N damage counters, Terminal Period) or
 * 'effect' (a Special Condition, Abyss Eye). counters: its damage is damage counters (no Weakness, Resistance or boosts).
 * mix: an attack drawn from the deck (Seek Inspiration): each outcome's odds and damage (KO_DAMAGE for a Knock Out by
 * effect; `both` when it Knocks Out the attacker too, Destined Fight); damage is then the expected damage.
 */
export interface PlannedAttack {
  name: string; damage: number; cost: number; fromDb: boolean; ko?: 'exact' | 'effect'; text?: string; snipe?: boolean; counters?: boolean;
  mix?: { p: number; damage: number; by: string; attack: string; both?: boolean }[];
  /** Energy given up for the damage above (Ninja Spinner, Voltaic Hammer), and where it goes. `from`: the Pokemon each card
   *  comes off, by uid; unset, the attacker. */
  back?: { to: 'hand' | 'deck' | 'discard'; cards: string[]; from?: number[] };
}

/** Chance `atk` Knocks Out `t`: by the odds of each outcome for an attack drawn from the deck. */
export function koOf(k: Knowledge, t: Mon, atk: PlannedAttack): number {
  if (atk.mix) return atk.mix.reduce((n, o) => n + o.p * koChance(k, t, o.damage), 0);
  return atk.ko ? 1 : koChance(k, t, atk.damage);
}

/** Odds `atk` Knocks Out the attacker too (Destined Fight drawn by Seek Inspiration): its `both` outcomes. */
export const koSelfOf = (atk: PlannedAttack): number => atk.mix?.reduce((n, o) => n + (o.both ? o.p : 0), 0) ?? 0;

/** A Pokemon with a Rule Box (ex, V, VMAX, VSTAR, GX, Radiant, Prism Star...): more than one Prize card, or so named. */
export const hasRuleBox = (name: string) => prizeValue(name) > 1 || /^Radiant |\bex\b|\bV(MAX|STAR|-UNION)?\b|\bGX\b|◇|Prism Star/i.test(name);

/**
 * Seek Inspiration on `mon`: for each Pokemon the top card may be, its attack that does the most to the defender (paid
 * by the copied attack, so no Energy check), used as `mon`'s own attack (its type for Weakness). Null with no odds.
 */
function topDeckAttack(k: Knowledge, card: PokemonCard, a: Attack, mon: Mon, ctx: AttackCtx): PlannedAttack | null {
  if (!ctx.topDeck?.length) return null;
  const mix: NonNullable<PlannedAttack['mix']> = [];
  for (const { name, p } of ctx.topDeck) {
    const c2 = pokemon(name);
    if (!c2 || p <= 0) continue;
    let best: { damage: number; attack: string; both?: boolean } | null = null;
    for (const b of c2.at) {
      if (knocksOutBoth(b.t)) { if (ctx.defender && (!best || KO_DAMAGE > best.damage)) best = { damage: KO_DAMAGE, attack: b.n, both: true }; continue; }
      if (copiesTopDeckAttack(b.t)) continue;
      const raw = dbDamage(card, b, mon, ctx);
      const d = raw === null ? null : defended(k, mon, ctx, raw);
      if (d !== null && d > 0 && (!best || d > best.damage)) best = { damage: d, attack: b.n };
    }
    if (best) mix.push({ p, by: name, ...best });
  }
  if (!mix.length) return null;
  const damage = mix.reduce((n, o) => n + o.p * Math.min(o.damage, 400), 0);
  return { name: a.n, damage: Math.round(damage), cost: a.c.length, fromDb: true, text: a.t, mix };
}

/** Best attack this Pokemon can pay for right now (database first, then attacks seen in the log). */
export function bestAttack(k: Knowledge, mon: Mon, ctx: AttackCtx = {}): PlannedAttack | null {
  const c = pokemon(mon.name);
  let best: PlannedAttack | null = null;
  if (c) {
    // Its own attacks, and its Benched Pokemon's when an Ability lends them (still paid with its own Energy).
    const lent = borrowsBenchAttacks(c) ? (ctx.lenders ?? []).filter(l => l.uid !== mon.uid).flatMap(l => pokemon(l.name)?.at ?? []) : [];
    for (const a of [...c.at, ...lent]) {
      if (!canPay(a.c, energyOn(mon), ctx.myBoost) || locked(mon, a.n, ctx.when)) continue;
      const sn = !a.d ? snipeAttack(a.t) : null;
      if (sn) {
        const d = snipeDamage(c, sn, mon, ctx);
        if (d === null || d <= 0) continue;
        const dd = defended(k, mon, ctx, d, ctx.twice ? 2 : 1);
        if (dd <= 0) continue;
        if (!best || dd > best.damage) best = { name: a.n, damage: dd, cost: a.c.length, fromDb: true, text: a.t, snipe: true };
        continue;
      }
      if (ctx.snipeOnly) continue;
      if (copiesTopDeckAttack(a.t) && ctx.copied?.attack !== a.n) {
        const t = topDeckAttack(k, c, a, mon, ctx);
        if (t && (!best || t.damage > best.damage)) best = t;
        continue;
      }
      const exact = exactCounterKO(a.t);
      if (exact && ctx.defender && ctx.defender.damage === exact.n * 10) {
        if (!best || KO_DAMAGE > best.damage) best = { name: a.n, damage: KO_DAMAGE, cost: a.c.length, fromDb: true, ko: 'exact', text: a.t };
        continue;
      }
      if (!a.d && ctx.copied?.attack === a.n && copiesAttack(a.t)) {
        // As the log showed it on this defender: its Abilities are already in it (and it may be damage counters).
        const dc = ctx.copied.damage;
        if (dc > 0 && (!best || dc > best.damage)) best = { name: a.n, damage: dc, cost: a.c.length, fromDb: true, text: a.t };
        continue;
      }
      const fx = !a.d ? effectAttack(a.t) : null;
      if (fx?.kind === 'conditionKO') {
        if ((ctx.defender?.status || ctx.defender?.markers) && (!best || KO_DAMAGE > best.damage)) best = { name: a.n, damage: KO_DAMAGE, cost: a.c.length, fromDb: true, ko: 'effect', text: a.t };
        continue;
      }
      if (fx?.kind === 'handCounters') {
        if (ctx.myHand === undefined) continue;
        const dc = fx.n * 10 * ctx.myHand * (ctx.twice ? 2 : 1);
        if (dc > 0 && (!best || dc > best.damage)) best = { name: a.n, damage: dc, cost: a.c.length, fromDb: true, text: a.t, counters: true };
        continue;
      }
      let d = dbDamage(c, a, mon, ctx);
      const seen = k.mons[mon.name]?.attacks[a.n];
      if (d === null && seen?.damages.length) d = Math.max(...seen.damages);
      if (d === null || d <= 0) continue;
      d = defended(k, mon, ctx, d, ctx.twice ? 2 : 1);
      if (d <= 0) continue;
      // An optional bonus paid with its own Energy (Ninja Spinner): not when the Knock Out is there without it, and all of
      // its Energy (Chrono Burst) only for a better chance of one.
      let back: PlannedAttack['back'];
      const eb = energyBackBonus(a.t);
      const cards = eb && energyBackCost(eb, mon);
      if (eb && cards) {
        const more = defended(k, mon, ctx, dbDamage(c, a, mon, ctx, eb.n) ?? 0, ctx.twice ? 2 : 1);
        const ko = (x: number) => (ctx.defender ? koChance(k, ctx.defender, x) : 0);
        // A discard for good (Metallic Hammer) is only for a better chance of one too.
        if (more > d && (ko(more) > ko(d) || (eb.to !== 'discard' && !eb.all && ko(d) < 0.9))) { d = more; back = { to: eb.to, cards }; }
      }
      // A bonus that takes the Energy with it (Dynamic Blaze): no choice once its condition holds.
      if (!back && mon.energy.length && bonusDiscardsEnergy(a.t) && conditionalBonus(a.t, { ...ctx, me: mon, bench: benchOf(mon, ctx), cost: a.c.length }) > 0) {
        back = { to: 'discard', cards: [...mon.energy] };
      }
      // Energy discarded for the damage (Voltaic Hammer): the fewest cards that Knock Out as surely as all of them, or all of
      // them when none do.
      const disc = discardAttack(a.t);
      if (disc) {
        let give = discardsOf(a, mon, ctx);
        if (ctx.defender && !disc.all && koChance(k, ctx.defender, d) > 0) {
          for (let n = 0; n < give.length; n++) {
            const less = defended(k, mon, ctx, dbDamage(c, a, mon, ctx, 0, n) ?? 0, ctx.twice ? 2 : 1);
            if (koChance(k, ctx.defender, less) >= koChance(k, ctx.defender, d)) { give = give.slice(0, n); d = less; break; }
          }
        }
        if (give.length) back = { to: 'discard', cards: give.map(g => g.card), from: give.map(g => g.uid) };
      }
      if (!best || d > best.damage) best = { name: a.n, damage: d, cost: a.c.length, fromDb: true, text: a.t, ...(back ? { back } : {}) };
    }
    return best;
  }
  const m = k.mons[mon.name];
  if (!m) return null;
  for (const a of Object.values(m.attacks)) {
    if (!a.damages.length) continue;
    const cost = Math.min(...a.energyAtUse);
    if (energyUnits(energyOn(mon), ctx.myBoost) < cost) continue;
    const sorted = [...a.damages].sort((x, y) => x - y);
    const dmg = defended(k, mon, ctx, sorted[Math.floor(sorted.length / 2)]);
    if (dmg <= 0) continue;
    if (!best || dmg > best.damage) best = { name: a.name, damage: dmg, cost, fromDb: false };
  }
  return best;
}

/** Fewest energy any damaging attack needs (null if unknown). */
export function attackCost(k: Knowledge, name: string): number | null {
  const c = pokemon(name);
  if (c) {
    const costs = c.at.filter(a => a.d).map(a => a.c.length);
    return costs.length ? Math.min(...costs) : null;
  }
  const m = k.mons[name];
  if (!m) return null;
  const costs = Object.values(m.attacks).filter(a => a.damages.length).map(a => Math.min(...a.energyAtUse));
  return costs.length ? Math.min(...costs) : null;
}

export function retreatCost(k: Knowledge, name: string): number {
  const c = pokemon(name);
  if (c) return c.rc;
  return k.mons[name]?.retreatFree ? 0 : 1; // GUESS when not in the database
}

/** Retreat Cost of this Pokemon in play, after its Tool (Air Balloon, Rescue Board). */
export function retreatFor(k: Knowledge, mon: Mon): number {
  const t = retreatTools(mon);
  if (t.free) return 0;
  if (t.freeAtHp !== undefined && maxHp(k, mon) - mon.damage <= t.freeAtHp) return 0;
  return Math.max(0, retreatCost(k, mon.name) - t.less);
}

export function buildKnowledge(parsed: ParsedLog, snaps: Snapshot[]): Knowledge {
  const mons: Record<string, MonInfo> = {};
  const get = (n: string) => (mons[n] ??= { name: n, attacks: {}, hpLower: 0, isBasic: false });
  const evs = parsed.events;

  evs.forEach((e, i) => {
    const before = snaps[i];
    const after = snaps[i + 1];
    switch (e.kind) {
      case 'playToSpot': case 'drawToBench':
        if (e.card) get(e.card).isBasic = true;
        break;
      case 'drawManyToBench':
        for (const c of e.cards ?? []) get(c).isBasic = true;
        break;
      case 'evolve':
        if (e.card && e.from) {
          const parent = evs.slice(Math.max(0, i - 3), i).reverse().find(x => !x.sub);
          if (e.sub && parent?.card === 'Rare Candy') { get(e.card).candyFrom = e.from; get(e.from).isBasic = true; }
          else get(e.card).evolvesFrom = e.from;
        }
        break;
      case 'retreat': {
        const sd = e.player ? before?.sides[e.player] : undefined;
        if (e.card && sd?.active?.name === e.card && sd.active.energy.length === 0) get(e.card).retreatFree = true;
        break;
      }
      case 'attack': {
        if (!e.card || !e.player || !e.attack) break;
        const sd = before?.sides[e.player];
        const atk = sd?.active?.name === e.card ? sd.active : sd?.bench.find(b => b.name === e.card);
        const info = (get(e.card).attacks[e.attack] ??= { name: e.attack, damages: [], energyAtUse: [], ats: [] });
        info.damages.push(e.damage ?? 0);
        info.energyAtUse.push(atk?.energy.length ?? 0);
        info.ats!.push(i);
        const next = evs.slice(i + 1).find(x => x.kind !== 'info' && x.kind !== 'discard');
        const koed = next?.kind === 'ko' && next.card === e.target;
        if (!koed && e.target && e.targetOwner) {
          const tgt = after?.sides[e.targetOwner]?.active;
          if (tgt?.name === e.target) {
            const m = get(e.target);
            m.hpLower = Math.max(m.hpLower, tgt.damage);
            (m.hpFacts ??= []).push({ at: i, lower: tgt.damage });
          }
        }
        break;
      }
      case 'ko': {
        if (!e.card || !e.owner) break;
        const sd = before?.sides[e.owner];
        const mon = sd?.active?.name === e.card ? sd.active : sd?.bench.find(b => b.name === e.card);
        if (mon && mon.damage > 0) {
          const m = get(e.card);
          m.hpUpper = m.hpUpper === undefined ? mon.damage : Math.min(m.hpUpper, mon.damage);
          (m.hpFacts ??= []).push({ at: i, upper: mon.damage });
        }
        break;
      }
    }
  });
  return { mons, ids: parsed.cardIds };
}

/**
 * The knowledge as of event `before`: HP limits learned at or after it (a later attack or Knock Out) are left out, so a
 * turn is judged only on what was known when it started. Only cards missing from the card data have such limits. An
 * attack's damage is kept up to `until`, the turn's end: what the player's own attack did this turn is known.
 */
export function knowledgeBefore(k: Knowledge, before: number, until = before): Knowledge {
  let mons: Record<string, MonInfo> | undefined;
  for (const [n, m] of Object.entries(k.mons)) {
    const lateHp = m.hpFacts?.some(f => f.at >= before);
    const lateHits = Object.values(m.attacks).some(a => a.ats?.some(at => at >= until));
    if (!lateHp && !lateHits) continue;
    mons ??= { ...k.mons };
    const known = { ...m };
    if (lateHp) {
      const facts = m.hpFacts!.filter(f => f.at < before);
      const uppers = facts.flatMap(f => (f.upper === undefined ? [] : [f.upper]));
      Object.assign(known, { hpFacts: facts, hpLower: Math.max(0, ...facts.map(f => f.lower ?? 0)), hpUpper: uppers.length ? Math.min(...uppers) : undefined });
    }
    if (lateHits) known.attacks = attacksBefore(m.attacks, until);
    mons[n] = known;
  }
  return mons ? { ...k, mons } : k;
}

/** The attacks seen before event `until`, each with only the uses before it. */
function attacksBefore(attacks: Record<string, AttackInfo>, until: number): Record<string, AttackInfo> {
  const out: Record<string, AttackInfo> = {};
  for (const [n, a] of Object.entries(attacks)) {
    const early = <T>(xs: T[]) => xs.filter((_, i) => !a.ats || a.ats[i] < until);
    const damages = early(a.damages);
    if (damages.length) out[n] = { ...a, damages, energyAtUse: early(a.energyAtUse), ...(a.ats ? { ats: early(a.ats) } : {}) };
  }
  return out;
}

/** Name a deck by its main attackers: most damage dealt, then the biggest Pokemon seen. */
export function archetype(parsed: ParsedLog, k: Knowledge, player: string, seen: Record<string, number>): string {
  const dmg: Record<string, number> = {};
  for (const e of parsed.events) if (e.kind === 'attack' && e.player === player && e.card) dmg[e.card] = (dmg[e.card] ?? 0) + (e.damage ?? 0) + 1;
  const ranked = Object.entries(dmg).sort((a, b) => b[1] - a[1]).map(([n]) => n);
  const pokes = Object.keys(seen).filter(n => pokemon(n) || k.mons[n]);
  const big = pokes.filter(n => stageOf(k, n) >= 1 || prizeValue(n) >= 2)
    .sort((a, b) => (seen[b] - seen[a]) || (stageOf(k, b) - stageOf(k, a)));
  const names = [...new Set([...ranked, ...big])].slice(0, 2);
  if (!names.length && pokes.length) names.push(pokes[0]);
  return names.join(' / ') || 'Unknown deck';
}
