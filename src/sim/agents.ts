// Simple agents for the simulator: a uniform random one, and a scripted one that plays like a beginner (develop the
// board, then attack with the hardest-hitting attack). They are opponents and baselines for self-play, not the policy.
import { cardByKey, energyType, type Attack, type PokemonCard, type TypeLetter } from '../engine/cards';
import { ATTACKS, PROVIDES, abilitiesWork, abilityInPlay, benchMax, card, canPayAttack, energyNames, hpOf, isEx, isFirstTurnOf, retreatCost, monAt, monCard, monName, nameOf, opp, ownerOf, stadiumIs } from './engine';
import { attackPref, attackWindow, isEngine, ownTurn, planFill, planGap, planOf, plannedAttackers, planRank } from './setup';
import type { Choice, GameState, Mon, Option, PlayerId } from './types';

export type Agent = (s: GameState, c: Choice) => number[];

/** A uniform random number in [0, 1) from a seed that the agent keeps (so games replay exactly). */
export function seeded(seed: number): () => number {
  let x = seed | 0;
  return () => {
    x = (x + 0x6d2b79f5) | 0;
    let t = Math.imul(x ^ (x >>> 15), x | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomPick(r: () => number, c: Choice): number[] {
  const n = c.min + Math.floor(r() * (c.max - c.min + 1));
  const idx = c.options.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
  return idx.slice(0, n);
}

export const randomAgent = (seed: number): Agent => {
  const r = seeded(seed);
  return (_s, c) => randomPick(r, c);
};

/**
 * Plays like a beginner: develops (evolve, Abilities, Bench, Energy to the Active, Trainers), retreats a Pokémon that
 * can't attack for one that can, then uses its hardest-hitting attack. It stops drawing when its deck runs low.
 */
export const scriptedAgent = (seed: number): Agent => {
  const r = seeded(seed);
  return (s, c) => {
    // Solar Transfer: move Grass Energy from the Bench to the Active Pokémon (never back, so it ends).
    if (c.prompt.startsWith('Solar Transfer: move which')) { const i = c.options.findIndex(o => o.v[0] >= 0); return [Math.max(0, i)]; }
    if (c.prompt.startsWith('Solar Transfer: move it to')) { const i = c.options.findIndex(o => o.v[0] === -1); if (i >= 0) return [i]; }
    // Festival Lead: always use the second attack.
    if (c.kind === 'attackAgain') return [0];
    if (c.kind !== 'main') {
      // Take as much as a search or a Bench placement allows; otherwise any allowed number of options.
      const want = Math.max(c.min, c.kind === 'search' || c.kind === 'setupBench' || c.kind === 'energy' ? c.max : c.min);
      return randomPick(r, { ...c, min: want, max: want });
    }
    const p = c.player;
    const pl = s.p[p];
    const lowDeck = pl.deck.length < 12;
    const active = pl.active ? monCard(s, pl.active) : undefined;
    const canAttack = c.options.some(o => o.v[0] === 7);
    const score = (o: Option): number => {
      const [a] = o.v;
      const label = o.label;
      if (a === 0) return 0; // end
      if (a === 7) { // attack: by damage
        const atk = active!.at[o.v[1]];
        return 50 + (atk.n === 'Night Joker' ? 120 : parseInt(atk.d, 10) || 30) / 10;
      }
      if (a === 2) return 100; // evolve
      if (a === 8) return 85; // an Ability used from the hand (Excited Dive)
      if (a === 6 && /Solar Transfer/.test(label)) {
        const benchGrass = pl.bench.some(m => m.energy.some(u => nameOf(s, u) === 'Basic Grass Energy'));
        return !canAttack && benchGrass ? 95 : -1;
      }
      if (a === 6) return lowDeck && /Trade|Run Away Draw|Recon/.test(label) ? -1 : 90;
      if (a === 1) return pl.bench.length >= 4 ? -1 : 80;
      if (a === 3) return o.v[2] < 0 ? 75 : 70; // Energy: the Active first
      if (a === 4) {
        if (/Lillie|Judge|Unfair Stamp/.test(label) && (lowDeck || pl.hand.length >= 6)) return -1;
        return 60;
      }
      if (a === 5) return canAttack ? -1 : 40; // retreat only if the Active can't attack
      return 1;
    };
    const scored = c.options.map((o, i) => ({ i, k: score(o) }));
    const best = Math.max(...scored.map(x => x.k));
    const pool = scored.filter(x => x.k === best);
    return [pool[Math.floor(r() * pool.length)].i];
  };
};

// ---------- A heuristic bot ----------
// The scripted beginner's games run three times as long as real ones and half end in a deck-out (docs/simulator.md,
// "Realism"): it powers up whatever is Active, promotes and retreats at random and gusts nothing in particular. This bot
// keeps its habits but picks its attacker: Energy where it lets a stronger attack be used, the strongest ready Pokémon
// into the Active Spot, Boss's Orders only for a Knock Out, and Knock Outs before raw damage.

/**
 * An attack's damage from its card alone ("does N damage to 1 of" from the text). "20×" and "30+" attacks are guessed
 * (×3 and +60): their real damage depends on the board, which `damageNow` works out for Pokémon in play.
 */
const printedCache = new WeakMap<Attack, number>();
const printedOf = (atk: Attack) => {
  let n = printedCache.get(atk);
  if (n === undefined) printedCache.set(atk, n = readPrinted(atk));
  return n;
};
const readPrinted = (atk: Attack) => {
  // Powerful Hand counts the hand: 7 cards, the average of its 250 uses in the training games.
  const hand = /Place (\d+) damage counters on your opponent's Active Pokémon for each card in your hand/.exec(atk.t ?? '');
  if (hand) return +hand[1] * 10 * 7;
  const n = parseInt(atk.d, 10) || parseInt(/does (\d+) damage/.exec(atk.t ?? '')?.[1] ?? '', 10) || 0;
  return atk.d.endsWith('×') ? n * 3 : atk.d.endsWith('+') ? n + 60 : n;
};
/**
 * What an attack by `m` (one of `p`'s Pokémon in play) would do now if `m` were Active: the simulator's own damage rule
 * for it (ATTACKS[name].base), run with the random state put back, or damage counters placed per card in the hand.
 */
function damageNow(s: GameState, p: PlayerId, m: Mon, atk: Attack): number {
  if (atk.n === 'Night Joker') return jokerBest(s, p);
  const per = /Place (\d+) damage counters on your opponent's Active Pokémon for each card in your hand/.exec(atk.t ?? '');
  if (per) return +per[1] * 10 * s.p[p].hand.length;
  const base = ATTACKS[atk.n]?.base;
  if (!base) return printedOf(atk);
  // "200+, flip a coin until tails": the bot can't see the coins, so it counts on the printed floor (as real players do:
  // Rapid-Fire Combo was used with the Defending Pokémon's HP at 200 or less on 64% of its real uses).
  const floor = atk.d.endsWith('+') && /[Ff]lip a coin/.test(atk.t ?? '');
  const pl = s.p[p];
  const was = pl.active;
  const i = pl.bench.indexOf(m);
  if (i >= 0) { if (was) pl.bench[i] = was; else pl.bench.splice(i, 1); pl.active = m; }
  const rng = s.rng, coins = s.coins?.slice(), short = s.coinsShort;
  try {
    // The floor with the attack's other modifiers (Tools, effects, the Defending Pokémon's reductions): the first coin
    // comes up tails.
    if (floor) s.coins = [false];
    return base(s, p, atk);
  } finally {
    s.rng = rng; s.coins = coins; s.coinsShort = short;
    if (i >= 0) { pl.active = was; if (was) pl.bench[i] = m; else pl.bench.splice(i, 0, m); }
  }
}
/** "During your next turn, this Pokémon can't use attacks": worth about half a turn's damage unless it wins the Prize. */
const locksNext = (atk: Attack) => /next turn, this Pokémon can't use attacks/.test(atk.t ?? '');
/**
 * Whether another Pokémon on the Bench could attack next turn in place of a locked Active: one that can pay for a
 * 60-damage attack, or for a copying one, now.
 */
const lockFree = (s: GameState, p: PlayerId) =>
  s.p[p].bench.some(m => monCard(s, m).at.some(a => canPayAttack(s, m, a) && (a.n === 'Night Joker' || printedOf(a) >= 60)));
/**
 * What a lock on next turn's attack costs, as a share of the damage: nothing with a ready attacker to switch to, a
 * fifth when one more Energy would make one (or another copier waits on the Bench), else half.
 */
const lockShare = (s: GameState, p: PlayerId) => {
  if (lockFree(s, p)) return 1;
  const near = s.p[p].bench.some(m => monCard(s, m).at.some(a => a.n === 'Night Joker' || (printedOf(a) >= 60 && missing(a.c, energyNames(s, m)) <= 1)));
  return near ? 0.8 : 0.5;
};
const steady = (atk: Attack) => printedOf(atk) * (locksNext(atk) && ctx ? lockShare(ctx.s, ctx.p) : 1);
/** Night Joker copies a Benched N's Pokémon's attack: worth the best of those. */
const jokerBest = (s: GameState, p: PlayerId) =>
  Math.max(0, ...s.p[p].bench.filter(m => monName(s, m).startsWith("N's ")).flatMap(m => monCard(s, m).at.filter(a => a.n !== 'Night Joker').map(steady)));
/** What Night Joker could copy once the N's Pokémon still in the deck or hand are benched (for planning, not now). */
const jokerLater = (s: GameState, p: PlayerId) => {
  const pl = s.p[p];
  return Math.max(jokerBest(s, p), ...[...pl.deck, ...pl.hand].map(u => card(s, u)).filter((c): c is PokemonCard => c.s === 'P' && c.n.startsWith("N's ") && c.st === 0).flatMap(c => c.at.map(printedOf)));
};
let ctx: { s: GameState; p: PlayerId } | undefined;
/**
 * The Energy types `p`'s cards can provide (null when a Special Energy might provide any). An attack needing a type
 * none of them gives (N's Zekrom's Lightning in a Darkness deck) is never a target for Energy.
 */
const typeCache = new WeakMap<string[], (Set<string> | null)[]>();
function deckTypes(s: GameState, p: PlayerId): Set<string> | null {
  let c = typeCache.get(s.keys);
  if (!c) typeCache.set(s.keys, (c = []));
  if (c[p] === undefined) {
    const pl = s.p[p];
    const names = [...pl.deck, ...pl.hand, ...pl.prizes, ...pl.discard, ...[pl.active, ...pl.bench].flatMap(m => m?.energy ?? [])].map(u => card(s, u)).filter(x => x.s === 'E').map(x => x.n);
    c[p] = names.some(n => !/^Basic /i.test(n)) ? null : new Set(names.map(energyType));
  }
  return c[p];
}
const payable = (s: GameState, p: PlayerId, atk: Attack) => {
  const t = deckTypes(s, p);
  return !t || atk.c.split('').every(x => x === 'C' || t.has(x));
};
/** The hardest-hitting attack of `m` that `p`'s Energy could pay for (any attack if none could). */
const topOf = (s: GameState, m: Mon) => {
  const p = ownerOf(s, m);
  const at = monCard(s, m).at;
  const ok = at.filter(a => payable(s, p, a));
  return (ok.length ? ok : at).reduce((x, y) => (printed(y) > printed(x) ? y : x), (ok.length ? ok : at)[0]);
};
/** An attack's extra damage to one of the opponent's Benched Pokémon ("also does 120 damage to 1 of …"), else 0. */
const snipe = (atk: Attack) => +(/also does (\d+) damage to 1 of your opponent's Benched Pokémon/.exec(atk.t ?? '')?.[1] ?? 0);
/** Whether `n` damage Knocks Out one of `p`'s opponent's Benched Pokémon. */
const benchKO = (s: GameState, p: PlayerId, n: number) => n > 0 && s.p[opp(p)].bench.some(m => hpLeft(s, m) <= n);
const printed = (atk: Attack) => (atk.n === 'Night Joker' ? (ctx ? jokerBest(ctx.s, ctx.p) : 0) : printedOf(atk));
/** Weakness as the engine applies it: printed, or Psychic for a Dragon while the attacker's side has Fairy Zone in play. */
const weakTo = (s: GameState, by: Mon, m: Mon | null | undefined) => {
  if (!m) return 1;
  const t = monCard(s, m);
  const weak = t.ty === 'N' && abilityInPlay(s, ownerOf(s, by), 'Fairy Zone') ? 'P' : t.w;
  return weak === monCard(s, by).ty ? 2 : 1;
};
/** Damage a card still to be played would add this turn (`koPlan`). */
interface Extra { ex?: number; plain?: number; mochi?: boolean; poisoned?: boolean }
/**
 * What `dmg` from `by`'s attack comes to on `def` (Active): the rules of `hit` in engine.ts, in the same order. Tools and
 * Supporters that add damage, then Weakness, Resistance and effects that take some off.
 */
function dealt(s: GameState, by: Mon, def: Mon | null | undefined, dmg: number, extra: Extra = {}): number {
  if (!def || dmg <= 0) return dmg;
  const plain = !isEx(s, by), ex = isEx(s, def);
  const tool = by.tool !== null && !(s.stadium && nameOf(s, s.stadium.uid) === 'Jamming Tower') ? nameOf(s, by.tool) : '';
  if ((tool === 'Binding Mochi' || extra.mochi) && (by.cond.poisoned || extra.poisoned)) dmg += 40;
  if (tool === 'Brave Bangle' && plain && ex) dmg += 30;
  if (tool === 'Maximum Belt' && ex) dmg += 50;
  if (ex) dmg += s.flags.exBoost + (extra.ex ?? 0);
  if (plain) dmg += s.flags.plainBoost + (extra.plain ?? 0);
  dmg *= weakTo(s, by, def);
  const res = monCard(s, def).r;
  if (res && res[0] === monCard(s, by).ty) dmg += res[1];
  if (def.guardTurn === s.turn) dmg -= def.guardBy ?? 30;
  return Math.max(0, dmg);
}
/**
 * What an attack of `m`'s is worth on `def`: its damage there, except that a copied attack that locks next turn's counts
 * for less (`lockShare`) unless it Knocks Out.
 */
function worthOn(s: GameState, p: PlayerId, m: Mon, atk: Attack, def: Mon | null | undefined, extra: Extra = {}): number {
  // Damage counters placed (Powerful Hand): no Weakness, Resistance or added damage.
  if (/^Place \d+ damage counters/.test(atk.t ?? '')) return damageNow(s, p, m, atk);
  if (atk.n !== 'Night Joker') return dealt(s, m, def, damageNow(s, p, m, atk), extra);
  return Math.max(0, ...s.p[p].bench.filter(b => b !== m && monName(s, b).startsWith("N's ")).flatMap(b => monCard(s, b).at).filter(a => a.n !== 'Night Joker').map(a => {
    const d = dealt(s, m, def, damageNow(s, p, m, a), extra);
    return def && d >= hpLeft(s, def) ? d : d * (locksNext(a) ? lockShare(s, p) : 1);
  }));
}
/** The most damage `m` can do with the Energy it has now (to `def`, with Weakness and the other modifiers). */
const ready = (s: GameState, m: Mon, def?: Mon | null, extra: Extra = {}) => {
  const p = ownerOf(s, m);
  if (m.noAttackTurn === s.turn) return 0;
  return twice(s, m) * Math.max(0, ...monCard(s, m).at.filter(a => canPayAttack(s, m, a) && (ATTACKS[a.n]?.canUse?.(s, p) ?? true)).map(a => worthOn(s, p, m, a, def, extra)));
};
/** Festival Lead with Festival Grounds in play (or in the hand): the attack goes twice. */
const twice = (s: GameState, m: Mon) => {
  if (!(monCard(s, m).ab ?? []).some(a => a.n === 'Festival Lead')) return 1;
  const pl = s.p[ownerOf(s, m)];
  return s.stadium && nameOf(s, s.stadium.uid) === 'Festival Grounds' || !s.flags.stadiumPlayed && pl.hand.some(u => nameOf(s, u) === 'Festival Grounds') ? 2 : 1;
};
/** The best printed attack in a Pokémon's line from here: its own, or a card of its owner's that evolves from it. */
const potential = (s: GameState, m: Mon) => {
  const p = ownerOf(s, m);
  return linePotential(s, p, monName(s, m), Math.max(0, ...monCard(s, m).at.map(a => (a.n === 'Night Joker' ? jokerLater(s, p) : !payable(s, p, a) ? 0 : Math.max(printed(a), damageNow(s, p, m, a)) + (benchKO(s, p, snipe(a)) ? snipe(a) : 0)))));
};
const lineCache = new WeakMap<string[], Map<string, number>>();
function linePotential(s: GameState, p: PlayerId, name: string, own: number, depth = 0): number {
  let cache = lineCache.get(s.keys);
  if (!cache) lineCache.set(s.keys, (cache = new Map()));
  const key = `${p}|${name}`;
  let up = cache.get(key);
  if (up === undefined) {
    up = 0;
    const pl = s.p[p];
    const mine = [...pl.deck, ...pl.hand, ...pl.prizes, ...pl.discard];
    for (const k of new Set(mine.map(u => s.keys[u]))) {
      const c = cardByKey(k);
      if (c?.s === 'P' && (c as PokemonCard).ef === name && depth < 2) {
        const pc = c as PokemonCard;
        up = Math.max(up, linePotential(s, p, pc.n, Math.max(0, ...pc.at.filter(a => payable(s, p, a)).map(printed)), depth + 1));
      }
    }
    cache.set(key, up);
  }
  return Math.max(own, up);
}
const hpLeft = (s: GameState, m: Mon) => hpOf(s, m) - m.dmg;
const prizeOf = (s: GameState, m: Mon) => monCard(s, m).pv ?? 1;
/** How good `m` is as the Active Pokémon against `def`. */
/** Whether an Ability of `p`'s cards works only while the Active Pokémon has one of `c`'s Abilities. */
const leads = (s: GameState, p: PlayerId, c: PokemonCard) => {
  const pl = s.p[p];
  const mine = [...[pl.active, ...pl.bench].filter((m): m is Mon => !!m).map(m => monCard(s, m)), ...[...pl.deck, ...pl.hand].map(u => card(s, u))];
  return (c.ab ?? []).some(a => mine.some(x => x.s === 'P' && ((x as PokemonCard).ab ?? []).some(b => b.t.includes(`Active Pokémon has the ${a.n} Ability`))));
};
/** The Pokémon in play that `p`'s plan keeps Active for now (setup.ts, `hold`: Budew until Dragapult ex is ready). */
const holder = (s: GameState, p: PlayerId): Mon | undefined => {
  const hold = planOf(s, p)?.hold;
  if (!hold || ownTurn(s, p) > hold.to) return undefined;
  const mons = inPlayOf(s.p[p]);
  const built = mons.some(m => monName(s, m) === hold.until && canPayAttack(s, m, topOf(s, m)));
  return built ? undefined : mons.find(m => monName(s, m) === hold.name);
};
/** After the plan's first turns (`pays`), a Pokémon of the main line doesn't pay Energy to retreat for the holder. */
const keepsEnergy = (s: GameState, p: PlayerId, m: Mon) =>
  !!planOf(s, p)?.load?.includes(card(s, m.stack[0]).n) && ownTurn(s, p) > planOf(s, p)!.hold!.pays;
const asActive = (s: GameState, m: Mon, def: Mon | null | undefined) => {
  if (holder(s, ownerOf(s, m)) === m) return 2_000_000;
  const now = ready(s, m, def) + (leads(s, ownerOf(s, m), monCard(s, m)) ? 10 : 0);
  const rank = now > 0 ? attackRank(s, m, def) : null;
  if (rank) return 1_000_000 + rank;
  if (now > 0) return now * 10 + potential(s, m) + hpLeft(s, m) / 100;
  // Not ready: worth its best attack only as far as the Energy it still lacks allows, less what it costs to get out.
  const top = topOf(s, m);
  const short = top ? missing(top.c, energyNames(s, m)) : 4;
  // A Pokémon worth more Prizes is a worse wall while it can't hit back (Mega Skarmory ex, 3).
  return potential(s, m) / (1 + short) - 30 * Math.max(0, retreatCost(s, m) - m.energy.length) - 20 * prizeOf(s, m) + hpLeft(s, m) / 100;
};
/**
 * How good `m` is to attack with now, for a deck whose plan orders its attackers (setup.ts): a Knock Out first, by the
 * plan's preference (an engine Pokémon like Mega Kangaskhan ex last); without one, an attacker in its turn window, then
 * damage; 0 when it can't attack. Null when the
 * plan has no attacker list (the bot then goes by damage alone).
 */
const attackRank = (s: GameState, m: Mon, def: Mon | null | undefined): number | null => {
  const p = ownerOf(s, m);
  const pref = attackPref(s, p, monName(s, m));
  if (pref === null) return null;
  const d = ready(s, m, def);
  if (d <= 0) return 0;
  if (def && d >= hpLeft(s, def)) return 100_000 + 100 * pref + d / 1000;
  // No Knock Out: an attacker in its turn window (Talon Hunt on turns 1 to 3), else the hardest hitter.
  return (attackWindow(s, p, monName(s, m)) ? 10_000 : 0) + d + pref / 100;
};
/** A Benched Pokémon counters could go on: its HP left and the Prizes it gives up. */
export interface CounterTarget { hp: number; prizes: number }
export const counterTarget = (s: GameState, m: Mon): CounterTarget => ({ hp: hpLeft(s, m), prizes: prizeOf(s, m) });
/** How many counters a `counter` question still has to place, this one included. */
export const countersLeft = (c: Choice) => +(/\((\d+) left\)/.exec(c.prompt)?.[1] ?? 1);
/** Every way to split `n` counters over `k` Pokémon. */
export function counterSplits(n: number, k: number): readonly (readonly number[])[] {
  if (k <= 1) return k ? [[n]] : [];
  const key = n * 100 + k;
  let all = splitCache.get(key);
  if (!all) splitCache.set(key, all = Array.from({ length: n + 1 }, (_, i) => counterSplits(n - i, k - 1).map(r => [i, ...r])).flat());
  return all;
}
/** Every Phantom Dive asks for the same few lists. */
const splitCache = new Map<number, readonly (readonly number[])[]>();
/**
 * How good a split of counters is for a "200 and 6 counters" attacker (Phantom Dive): Knock Outs now first, by Prizes;
 * then the Knock Outs it sets up. A Pokémon left on 60 HP or less falls to the next attack's counters, one left on 200
 * or less to its damage. Real Dragapult players left one in such a range on 252 of 325 Phantom Dives that could Knock
 * Out nothing on the Bench (docs/simulator.md, "Phantom Dive's counters").
 */
export const counterScore = (on: CounterTarget[], put: readonly number[]) => on.reduce((sum, m, i) => {
  const hp = m.hp - 10 * put[i];
  if (m.hp <= 0) return sum - put[i]; // already Knocked Out once the attack is done
  if (hp <= 0) return sum + 100 * m.prizes + hp / 1000; // no more counters than it takes
  return sum + m.prizes * (hp <= 60 ? 0.6 : hp <= 200 ? 0.4 : hp <= 260 ? 0.1 : 0) + m.prizes / hp / 10; // else on the one nearest a Knock Out
}, 0);
/** The best split of `n` counters over `on` by `counterScore` (the first on a tie). */
export function placeCounters(on: CounterTarget[], n: number): number[] {
  let out: readonly number[] = [], top = -Infinity;
  for (const put of counterSplits(n, on.length)) { const k = counterScore(on, put); if (k > top) { top = k; out = put; } }
  return [...out];
}
/** Whether `p` could draw with Flip the Script this turn if it had Fezandipiti ex in play. */
const wantsFlip = (s: GameState, p: PlayerId) => s.cur === p && s.p[p].koTurn === s.turn - 1 && s.p[p].deck.length >= 12
  && !s.flags.used.includes(`p${p}:Flip the Script`) && !inPlayOf(s.p[p]).some(m => monName(s, m) === 'Fezandipiti ex');
/** Whether `c` is one of the Pokémon `p`'s plan holds back (`wait`), with no reason to come down now. */
const waits = (s: GameState, p: PlayerId, c: PokemonCard) => {
  if (!planOf(s, p)?.wait?.includes(c.n) || (c.n === 'Fezandipiti ex' && wantsFlip(s, p))) return false;
  const def = s.p[opp(p)].active;
  return !def || monCard(s, def).w !== c.ty;
};
const GUSTS = /Boss's Orders|Prime Catcher|Counter Catcher|Pokémon Catcher/;

const GLADION = "Gladion's Final Battle";
/**
 * Gladion's Final Battle is playable only as the last card in the hand. The way there, when it would make a Knock Out: the cards
 * that can be played off (`shed`), the plays the attack itself needs, which come before any discard (`first`), the card Boom Boom
 * Groove fetches first (`fetch`), or null when there is none, and whether every other card is needed for the discards (`tight`). For 2 Prizes or more: real players (58 turns) take a Knock Out on 81%
 * of the turns they play it, seldom for a single Prize, and it costs the whole hand.
 */
function lastCardPlan(s: GameState, c: Choice, def: Mon | null | undefined): { shed: Set<string>; first: Set<Option>; fetch: string | null; tight: boolean } | null {
  const p = c.player, pl = s.p[p], active = pl.active;
  if (!active || !def || s.flags.supporterPlayed || prizeOf(s, def) < 2) return null;
  const need = hpLeft(s, def), out = c.options.some(o => o.v[0] === 5);
  const paid = (m: Mon, x: Extra, o: Option) => { m.energy.push(o.v[1]); const d = ready(s, m, def, x); m.energy.pop(); return d; };
  const pays = (m: Mon) => c.options.filter(o => o.v[0] === 3 && monAt(pl, o.v[2]) === m);
  const most = (m: Mon, x: Extra) => Math.max(ready(s, m, def, x), ...pays(m).map(o => paid(m, x, o)));
  const able = [active, ...(out ? pl.bench : [])].filter(m => !isEx(s, m));
  if (inPlayOf(pl).some(m => (m === active || out) && most(m, {}) >= need) || !able.some(m => most(m, { plain: 80 }) >= need)) return null;
  // What the attack needs is played, not discarded: this turn's Energy, and Festival Grounds for the second attack.
  const first = new Set<Option>(able.some(m => ready(s, m, def, { plain: 80 }) >= need) ? [] : able.flatMap(m => pays(m).filter(o => paid(m, { plain: 80 }, o) >= need)));
  const attach = first.size > 0;
  const grounds = c.options.find(o => o.label === 'Play Festival Grounds');
  if (grounds) first.add(grounds);
  const festival = !!grounds || !!s.stadium && nameOf(s, s.stadium.uid) === 'Festival Grounds';
  const inDeck = (n: string) => pl.deck.some(u => nameOf(s, u) === n);
  const grooves = c.options.filter(o => o.v[0] === 6 && /Boom Boom Groove/.test(o.label)).length;
  const left = [...pl.hand], at = left.findIndex(u => nameOf(s, u) === GLADION), held = at >= 0;
  if (held) left.splice(at, 1);
  const shed = new Set<string>();
  let room = benchMax(s, p) - pl.bench.length, energy = 1, balls = 0, boxes = 0, stuck = 0;
  const seen: Record<string, number> = {};
  for (const u of left) {
    const n = nameOf(s, u), os = c.options.filter(o => [1, 2, 3, 4].includes(o.v[0]) && nameOf(s, o.v[1]) === n), has = (a: number) => os.some(o => o.v[0] === a);
    const nth = seen[n] = (seen[n] ?? 0) + 1;
    const goes = n === 'Ultra Ball' ? !!++balls : n === 'Secret Box' ? !!++boxes
      : has(2) ? nth <= new Set(os.filter(o => o.v[0] === 2).map(o => o.v[2])).size : has(1) ? room-- > 0 : has(3) ? energy-- > 0
        : has(4) && !(festival && n === 'Forest of Vitality') && (card(s, u) as { k?: string }).k !== 'Supporter' && !['Night Stretcher', 'Switch', 'Rare Candy', 'Sacred Ash'].includes(n) && (nth === 1 || !/Festival Grounds|Forest of Vitality/.test(n));
    if (goes) shed.add(n); else stuck++;
  }
  const toDiscard = 2 * balls + 3 * boxes, others = left.length - balls - boxes - (attach ? 1 : 0) - (grounds ? 1 : 0);
  if (others >= toDiscard && stuck <= toDiscard && (held || (boxes || grooves) && inDeck(GLADION))) return { shed, first, fetch: null, tight: toDiscard > 0 && others <= toDiscard };
  if (grooves && inDeck('Secret Box') && others >= toDiscard + 3 && stuck <= toDiscard + 3 && (held || inDeck(GLADION))) return { shed, first, fetch: 'Secret Box', tight: others <= toDiscard + 3 };
  if (grooves && inDeck('Ultra Ball') && others >= toDiscard + 2 && stuck <= toDiscard + 2 && (held || grooves > 1 && inDeck(GLADION))) return { shed, first, fetch: 'Ultra Ball', tight: others <= toDiscard + 2 };
  return null;
}

export const heuristicAgent = (seed: number): Agent => {
  const fallback = scriptedAgent(seed);
  let plan: ReturnType<typeof switchPlan> = null;
  // The turn this bot is emptying its hand in (`lastCardPlan`), and what Boom Boom Groove fetches for it.
  let emptying = -1, fetching: string | null = null, sheds = new Set<string>();
  return (s, c) => {
    const p = c.player;
    const pl = s.p[p];
    const def = s.p[opp(p)].active;
    ctx = { s, p };
    // Go first or second: as the deck's real players choose (setup.ts), else as the scripted bot does.
    if (c.kind === 'first' && planOf(s, p)?.choose) return [c.options.findIndex(o => o.v[0] === (planOf(s, p)!.choose === 'first' ? 1 : 0))];
    // Night Joker: the attack that Knocks Out without a drawback, else the hardest hitter (halved if it locks next turn
    // and no other attacker on the Bench could take over).
    if (c.kind === 'copy') return [best(c.options, o => {
      const atk = monCard(s, pl.bench[o.v[0]]).at[o.v[1]];
      const raw = pl.active ? damageNow(s, p, pl.active, atk) : printedOf(atk);
      const dmg = pl.active ? dealt(s, pl.active, def, raw) : raw;
      const share = locksNext(atk) ? lockShare(s, p) : 1;
      return def && dmg >= hpLeft(s, def) ? 10_000 - (share < 1 ? 1000 : 0) - dmg / 1000 : raw * share;
    })];
    // Kieran: the damage when it's played for a Knock Out, else the switch.
    if (c.prompt === 'Kieran: choose 1') {
      const boost = c.options.findIndex(o => o.v[0] === 1), swap = c.options.findIndex(o => o.v[0] === 0);
      return [swap < 0 || (pl.active && def && ready(s, pl.active, def, { ex: 30 }) >= hpLeft(s, def)) ? boost : swap];
    }
    // Torrential Pump: give up the 3 Energy only for a Knock Out on the Bench.
    if (c.kind === 'yesno' && c.prompt.startsWith('Torrential Pump:')) return [benchKO(s, p, 120) ? 0 : 1];
    // Energy Switch: the move switchPlan found (which Energy, then where to).
    if (c.prompt === 'Energy Switch: move which Basic Energy?') {
      plan = switchPlan(s, p, def);
      const i = plan ? c.options.findIndex(o => o.v[0] === plan!.r && o.v[1] === plan!.u) : -1;
      if (i >= 0) return [i];
    }
    if (c.kind === 'target' && c.owner === p && /^Move .+ to which Pokémon\?$/.test(c.prompt) && plan) {
      const i = c.options.findIndex(o => o.v[0] === plan!.to);
      plan = null;
      if (i >= 0) return [i];
    }
    // Energy from an effect (Metal Maker, Crispin): the same choice as attaching from the hand.
    if (c.kind === 'target' && c.owner === p && /^Attach (.+) to which Pokémon\?$/.test(c.prompt)) {
      const name = /^Attach (.+) to which/.exec(c.prompt)![1];
      const uid = s.keys.findIndex(k => cardByKey(k)?.n === name);
      if (uid >= 0 && cardByKey(s.keys[uid])?.s === 'E') {
        const canAttack = !!pl.active && ready(s, pl.active, def) > 0;
        return [best(c.options, o => energyScore(s, p, o.v[0], uid, canAttack, def))];
      }
    }
    // N's PP Up and Janine's Secret Art: the same choice as attaching from the hand. (Every Energy in N's Zoroark ex's
    // deck is the same, so any of the player's Basic Energy cards stands for the one attached.)
    if (/^(N's PP Up: attach to which|Janine's Secret Art: choose)/.test(c.prompt)) {
      const uid = [...pl.discard, ...pl.deck, ...pl.hand].find(u => /^Basic .+ Energy$/.test(nameOf(s, u)));
      if (uid !== undefined) {
        const canAttack = !!pl.active && ready(s, pl.active, def) > 0;
        return c.options.map((o, i) => ({ i, k: energyScore(s, p, o.v[0], uid, canAttack, def) })).sort((x, y) => y.k - x.k).slice(0, c.max).map(x => x.i);
      }
    }
    // Phantom Dive's counters, one at a time (`placeCounters`): Knock Outs now, then the ones they set up.
    if (c.kind === 'counter') {
      const refs = c.options.map(o => o.v[0]);
      const put = placeCounters(refs.map(r => counterTarget(s, s.p[opp(p)].bench[r])), countersLeft(c));
      return [Math.max(0, put.findIndex(n => n > 0))];
    }
    // Adrena-Brain and the like: move damage counters onto a Pokémon they Knock Out, most Prizes first, else the Active.
    if (c.kind === 'target' && c.owner === opp(p) && /onto which/.test(c.prompt)) {
      const o = s.p[opp(p)];
      return [best(c.options, x => { const m = monAt(o, x.v[0])!; return (hpLeft(s, m) <= 30 ? 1000 * prizeOf(s, m) : 0) + (x.v[0] < 0 ? 10 : 0) - hpLeft(s, m) / 1000; })];
    }
    if (c.kind === 'count' && /damage counters/.test(c.prompt)) return [c.options.length - 1];
    // Your own Pokémon to receive something (Janine's Secret Art, Glass Trumpet): as many as allowed, attackers first.
    if (c.kind === 'targets' && c.options.every(o => o.v.length === 1 && monAt(pl, o.v[0]))) {
      return c.options.map((o, i) => ({ i, k: potential(s, monAt(pl, o.v[0])!) })).sort((x, y) => y.k - x.k).slice(0, c.max).map(x => x.i);
    }
    // Start with a Pokémon worth few Prizes that retreats cheaply: the attackers stay safe on the Bench.
    // A Pokémon whose Ability the deck's other Abilities need in the Active Spot (Festival Lead for Boom Boom Groove) first.
    // The opening Active: few Prizes and a cheap retreat, but one whose Ability works only from the Active Spot (Run
    // Errand) leads, and one whose Ability works only when played onto the Bench (Last-Ditch Catch) doesn't.
    if (c.kind === 'setupActive') return [best(c.options, o => {
      const pc = card(s, o.v[0]) as PokemonCard;
      const ab = (pc.ab ?? []).map(a => a.t).join(' ');
      return -10 * (pc.pv ?? 1) - pc.rc + (leads(s, p, pc) ? 5 : 0) + (/if this Pokémon is in the Active Spot/.test(ab) ? 15 : 0)
        - (/when you play this Pokémon from your hand onto your Bench/.test(ab) ? 10 : 0)
        // The deck's engine (Mega Kangaskhan ex) leads: real players start it Active to draw and take the first hits.
        + (isEngine(s, p, pc.n) ? 30 : 0);
    })];
    // A Tool goes on the Active Pokémon if it can attack, else on the hardest hitter.
    if (c.kind === 'tool') {
      // A Tool that cuts the Retreat Cost (Air Balloon) goes on an Active that can't attack; others on the attacker.
      const cuts = /Attach (Air Balloon|Float Stone|Rescue Board) /.test(c.prompt);
      return [best(c.options, o => {
        const m = monAt(pl, o.v[0])!;
        if (cuts) return (o.v[0] < 0 && ready(s, m, def) === 0 ? 1000 : 0) + retreatCost(s, m) * 10 - ready(s, m, def) / 100;
        return potential(s, m) + (o.v[0] < 0 && ready(s, m, def) > 0 ? 1000 : 0);
      })];
    }
    // Emptying the hand for Gladion's Final Battle: find it, the card that discards the rest or a Brave Bangle, and take nothing else.
    if (emptying === s.turn && c.kind === 'search') {
      const find = (n: string | null) => c.options.findIndex(o => o.v.length === 1 && nameOf(s, o.v[0]) === n);
      for (const i of [/^Boom Boom/.test(c.prompt) ? find(fetching) : -1, pl.hand.some(u => nameOf(s, u) === GLADION) ? -1 : find(GLADION), pl.active?.tool === null ? find('Brave Bangle') : -1]) if (i >= 0) return [i];
      if (c.min === 0 && !/Bench/.test(c.prompt)) return [];
    }
    // And discard what can't be played this turn first.
    if (emptying === s.turn && c.kind === 'discard' && /^(Ultra Ball|Secret Box):/.test(c.prompt)) {
      const keep = (u: number) => {
        const n = nameOf(s, u);
        return n === GLADION ? 9 : n === 'Ultra Ball' || n === 'Secret Box' ? 4 : !sheds.has(n) ? 0 : card(s, u).s === 'E' ? 1 : 2;
      };
      return c.options.map((o, i) => ({ i, k: keep(o.v[0]) })).sort((x, y) => x.k - y.k).slice(0, c.min).map(x => x.i);
    }
    // Discards (Ultra Ball, Trade): the least useful cards.
    if (c.kind === 'discard' && c.options.length && c.options.every(o => o.v.length === 1)) {
      return c.options.map((o, i) => ({ i, k: cardValue(s, p, o.v[0]) })).sort((x, y) => x.k - y.k).slice(0, Math.max(c.min, Math.min(c.max, c.min))).map(x => x.i);
    }
    // Recon Directive: the more useful of the two cards.
    if (c.kind === 'recon') return [best(c.options, o => cardValue(s, p, o.v[0]))];
    // Crispin in a deck of many Energy types (Mega Kangaskhan ex): the two its attackers can use. A plan with a main line
    // knows the types it needs (`loadCost`).
    if (c.kind === 'search' && c.prompt.startsWith('Crispin') && c.options.length > 1 && isEnginePlan(s, p)) return crispinPair(s, p, c.options, def);
    // Searches and recoveries: take as much as allowed, the most useful cards first.
    if ((c.kind === 'search' || c.kind === 'recover') && c.options.length && typeof c.options[0].v[0] === 'number' && c.options.every(o => o.v.length === 1)) {
      const want = c.kind === 'recover' ? c.max : Math.max(c.min, c.max);
      // One at a time, so a plan's Basic is worth less once enough copies are picked (3 Beldum, then Genesect ex).
      const out: number[] = [];
      picking = {};
      while (out.length < want) {
        let bi = -1, bk = -Infinity;
        c.options.forEach((o, i) => { if (out.includes(i)) return; const k = cardValue(s, p, o.v[0], true); if (k > bk) { bk = k; bi = i; } });
        if (bi < 0) break;
        out.push(bi);
        const n = nameOf(s, c.options[bi].v[0]);
        picking[n] = (picking[n] ?? 0) + 1;
      }
      picking = {};
      return out;
    }
    // Who goes into the Active Spot: the strongest Pokémon ready to attack.
    if (c.kind === 'promote' || c.kind === 'retreatTo' || (c.kind === 'target' && c.owner === p && /Switch|switch|Active/.test(c.prompt))) {
      const extra: Extra = /Darkness Pokémon into the Active Spot/.test(c.prompt) ? { poisoned: true, mochi: false } : {};
      const mochi = extra.poisoned && pl.hand.some(u => nameOf(s, u) === 'Binding Mochi');
      // A free retreat with nothing ready worth attacking with: the engine Pokémon goes in to draw.
      if (c.kind === 'retreatTo' && pl.bench.every(m => ready(s, m, def) < 60 && !(def && ready(s, m, def) >= hpLeft(s, def)))) {
        const i = c.options.findIndex(o => isEngine(s, p, monName(s, pl.bench[o.v[0]] ?? monAt(pl, o.v[0])!)));
        if (i >= 0) return [i];
      }
      return [best(c.options, o => {
        const m = pl.bench[o.v[0]] ?? monAt(pl, o.v[0])!;
        const ko = extra.poisoned && def && ready(s, m, def, { ...extra, mochi: mochi && m.tool === null }) >= hpLeft(s, def);
        return (ko ? 3_000_000 : 0) + asActive(s, m, def);
      })];
    }
    // Their Pokémon to gust or to damage: one this attack (or the Active's best attack) Knocks Out, the one whose loss
    // costs them most first (`koWorth`).
    if (c.kind === 'target' && c.owner === opp(p) && c.options.length) {
      const o = s.p[opp(p)];
      const n = /(\d+) damage/.exec(c.prompt)?.[1];
      return [best(c.options, x => {
        const m = monAt(o, x.v[0])!;
        const dmg = n ? +n : pl.active ? ready(s, pl.active, m) : 0;
        return (dmg >= hpLeft(s, m) ? (n || !pl.active ? koWorth(s, m) : gustWorth(s, pl.active, m)) : 0) - hpLeft(s, m) / 10;
      })];
    }
    // An Ability offered when a card is played or evolved (Psychic Draw, Last-Ditch Catch): use it, unless it draws from a
    // deck about to run out.
    if (c.kind === 'yesno' && c.prompt.startsWith('Use ')) return [/Draw/.test(c.prompt) && pl.deck.length < 8 ? 1 : 0];
    // Crispin's two Energy cards: the one that helps more when attached goes on a Pokémon, the other to the hand.
    if (c.kind === 'crispinHand' && c.options.length > 1) {
      const canAttack = !!pl.active && ready(s, pl.active, def) > 0;
      const use = (u: number) => Math.max(...[-1, ...pl.bench.map((_, i) => i)].filter(x => monAt(pl, x)).map(x => energyScore(s, p, x, u, canAttack, def)));
      return [best(c.options, o => -use(o.v[0]))];
    }
    // The opening Bench: a Pokémon whose Ability works when it's played from the hand (Last-Ditch Catch) waits for a turn, and
    // so do the ones the plan holds back (`wait`).
    if (c.kind === 'setupBench') return c.options.flatMap((o, i) => {
      const pc = card(s, o.v[0]) as PokemonCard;
      return planOf(s, p)?.wait?.includes(pc.n) || (pc.ab ?? []).some(x => /when you play this Pokémon from your hand onto your Bench/i.test(x.t)) ? [] : [i];
    }).slice(0, c.max);
    // An Item or Ability that attaches a Basic Energy (Wondrous Patch, Golden Flame, Rosa's Encouragement).
    if (c.kind === 'target' && c.owner === p && /: attach to which/.test(c.prompt)) return [best(c.options, o => {
      const m = monAt(pl, o.v[0])!, top = topOf(s, m);
      const short = top ? missing(fullCost(top), energyNames(s, m)) : 0;
      return short > 0 ? 1000 - 100 * short + potential(s, m) / 10 : 0;
    })];
    if (c.kind === 'evolve' && c.options.every(o => monAt(pl, o.v[1] ?? NaN))) return [best(c.options, o => candyWorth(s, p, o.v[1], o.v[0]))]; // Rare Candy
    if (c.kind !== 'main') return fallback(s, c);
    const lowDeck = pl.deck.length < 12;
    const active = pl.active;
    const canAttack = c.options.some(o => o.v[0] === 7);
    // Retreat first when a Benched Pokémon would attack better: harder, or for a deck that orders its attackers, ranked
    // higher (Talonflame ex over Mega Kangaskhan ex unless Kangaskhan's 200 Knocks Out).
    const rankOf = (m: Mon) => attackRank(s, m, def) ?? ready(s, m, def);
    const held = holder(s, p);
    // The deck's engine (Mega Kangaskhan ex) doesn't give up its two cards a turn for a token attack (Sob's 20).
    const token = (m: Mon) => { const d = ready(s, m, def); return d < 60 && !(def && d >= hpLeft(s, def)); };
    const drawing = !!active && isEngine(s, p, monName(s, active)) && pl.bench.every(token);
    // And comes back in when the Active has only such an attack and the retreat is free.
    const back = !!active && !isEngine(s, p, monName(s, active)) && token(active) && retreatCost(s, active) === 0
      && pl.bench.some(m => isEngine(s, p, monName(s, m))) && pl.bench.every(token);
    // Nor does an Active with an attack of its own (Budew's Itchy Pollen) make way for one.
    const switchFirst = !held && !drawing && !(canAttack && pl.bench.every(token)) && c.options.some(o => o.v[0] === 5) && Math.max(0, ...pl.bench.map(rankOf)) > (active ? rankOf(active) : 0);
    const koable = (m: Mon) => !!active && ready(s, active, m) >= hpLeft(s, m);
    const ko = canAttack && !switchFirst ? koPlan(s, c, def) : null;
    const last = lastCardPlan(s, c, def);
    emptying = last ? s.turn : -1; fetching = last?.fetch ?? null; sheds = last?.shed ?? new Set();
    const bigHand = s.p[opp(p)].hand.length >= 8 && countsHand(s, opp(p));
    // With five cards or more besides it, Unfair Stamp doesn't thin a deck about to run out.
    const stamps = (!lowDeck || pl.hand.length > 5) && c.options.some(o => o.label === 'Play Unfair Stamp');
    const judges = bigHand && c.options.some(o => o.label === 'Play Judge');
    const keeps = c.options.some(o => o.v[0] === 2) ? candyKeeps(s, p) : null;
    const score = (o: Option): number => {
      const [a] = o.v;
      const label = o.label;
      if (a === 0) return 0;
      if (last) { // emptying the hand for Gladion's Final Battle
        if (last.first.has(o)) return 104;
        if (a === 4 && (card(s, o.v[1]) as { k?: string }).k === 'Supporter' && !ko?.has(o)) return label.startsWith("Play Gladion's") ? 91 : -1;
        if (a === 6 && last.fetch && /Boom Boom Groove/.test(label)) return last.tight ? 103 : 90;
        // A search into the hand (Boom Boom Groove) waits until the card is played.
        if (a === 6 && /Search your deck|Draw/i.test((monCard(s, monAt(pl, o.v[1])!).ab ?? [])[o.v[2]]?.t ?? '') && !last.fetch && pl.hand.length > 0) return -1;
        if ((a === 4 || a === 1 || a === 3) && last.shed.has(nameOf(s, o.v[1]))) {
          if (/^Play (Ultra Ball|Secret Box)/.test(label)) return last.tight && !last.fetch ? 102 : 60.9;
          return a === 3 ? 61.5 + energyScore(s, p, o.v[2], o.v[1], canAttack, def) / 1000 : a === 1 ? 81 : 62;
        }
      }
      if (ko?.has(o)) return 91; // ahead of Trade, which could discard the card
      if (a === 7 || a === 9) {
        if (switchFirst) return 10; // retreat first, then attack with the stronger Pokémon
        const atk = a === 7 ? monCard(s, active!).at[o.v[1]] : monCard(s, pl.bench[o.v[1]]).at[o.v[2]];
        const dmg = a === 7 && active ? worthOn(s, p, active, atk, def) : printed(atk) * (active ? weakTo(s, active, def) : 1);
        const ko = !!def && dmg >= hpLeft(s, def);
        // Attacking ends the turn, so it scores below every useful move (Energy toward an attack 72+, gusts 65,
        // Trainers 60) and above idle ones: 56 to 60 by the share of the Defending Pokémon's HP it takes.
        const share = Math.min(1, Math.min(dmg, def ? hpLeft(s, def) : dmg) / Math.max(1, def ? hpLeft(s, def) : 300));
        // A Knock Out on the Bench (Torrential Pump) counts like one on the Active.
        return 56 + 3.5 * share * (locksNext(atk) && !ko ? lockShare(s, p) : 1) + (ko ? 0.4 : 0) + (benchKO(s, p, snipe(atk)) ? 0.4 : 0);
      }
      // Evolve the Pokémon with the most Energy first (it attacks soonest), the Active on a tie.
      // A Pokémon with a look at the deck (Drakloak's Recon Directive) evolves once every such look is used, so the one
      // with the most Energy goes first and no look is lost: real Dragapult players used Recon Directive first on 505 of
      // the 534 turns they evolved into Dragapult ex.
      const looks = (m: Mon) => (monCard(s, m).ab ?? []).some(x => x.n === 'Recon Directive');
      if (a === 2 && !lowDeck && looks(monAt(pl, o.v[2])!) && c.options.some(x => x.v[0] === 6 && /Recon/.test(x.label))) return 89 + monAt(pl, o.v[2])!.energy.length / 10;
      // The Basic Rare Candy is for waits for the draw Abilities and Trainers, unless one of these shuffles the hand away.
      if (a === 2 && o.v[2] === keeps && !c.options.some(x => /^Play (Lillie's Determination|Judge)/.test(x.label))) return 59.97;
      if (a === 2) { const m = monAt(pl, o.v[2]); return 100 + (m ? m.energy.length / 10 : 0) + (o.v[2] < 0 ? 0.05 : 0); }
      if (a === 8) return 85;
      if (a === 6 && /Solar Transfer/.test(label)) {
        const benchGrass = pl.bench.some(m => m.energy.some(u => nameOf(s, u) === 'Basic Grass Energy'));
        return !canAttack && benchGrass ? 95 : -1;
      }
      if (a === 6) { // Abilities that switch your Active (Subjugating Chains): only to get a stuck Active out
        const ab = (monCard(s, monAt(pl, o.v[1])!).ab ?? [])[o.v[2]];
        if (ab && /switch/i.test(ab.t) && !/opponent's/i.test(ab.t)) return (switchFirst || !canAttack) && pl.bench.some(m => ready(s, m, def) > 0) ? 50 : -1;
      }
      if (a === 6) return lowDeck && /Trade|Run Away Draw|Recon/.test(label) ? -1 : 90;
      if (a === 1) {
        const waiting = !!planOf(s, p)?.wait?.includes(nameOf(s, o.v[1]));
        // Before the draw Abilities and Trainers, so its three cards are there for the rest of the turn.
        if (waiting && nameOf(s, o.v[1]) === 'Fezandipiti ex' && wantsFlip(s, p)) return 91.5;
        if (waiting && pl.bench.length && waits(s, p, card(s, o.v[1]) as PokemonCard)) return -1;
        // A Basic the deck's opening plan still wants (setup.ts) goes down whatever the Bench holds.
        if (planGap(s, p, nameOf(s, o.v[1]), {}, false) > 0) return 81;
        // Latias ex (Skyliner: Basics retreat for free) while the engine Pokémon Active can't get out without it; the
        // last Bench spot waits for it.
        const frees = (n: string) => n === 'Latias ex' && wantsLatias(s, p);
        if (frees(nameOf(s, o.v[1]))) return 82;
        if (pl.bench.length === benchMax(s, p) - 1 && wantsLatias(s, p) && [...pl.deck, ...pl.hand].some(u => frees(nameOf(s, u))) && isEngine(s, p, nameOf(s, o.v[1]))) return -1;
        if (pl.bench.length >= 2 && spareBasic(s, p, card(s, o.v[1]) as PokemonCard, true)) return -1;
        if (pl.bench.length < benchMax(s, p) - 1) return 80;
        // Attacks that count the Bench (Do the Wave) want it full.
        if (inPlayOf(pl).some(m => monCard(s, m).at.some(x => /for each of your Benched Pokémon/.test(x.t ?? '')))) return 77;
        // The last Bench spot: for an attack Night Joker could copy that no Benched Pokémon has yet.
        const c1 = card(s, o.v[1]) as PokemonCard;
        return pl.bench.length === benchMax(s, p) - 1 && copierIn(s, p) && c1.n.startsWith("N's ") && !pl.bench.some(m => monName(s, m) === c1.n) ? 78 : -1;
      }
      if (a === 3) {
        const k = energyScore(s, p, o.v[2], o.v[1], canAttack, def);
        // With none of the plan's main line in play yet, the Energy waits for the card in the hand that finds its Basic.
        const load = planOf(s, p)?.load;
        if (k < 80 && k > 61.5 && load && !inPlayOf(pl).some(m => load.includes(card(s, m.stack[0]).n))
          && c.options.some(x => x.v[0] === 4 && planFill(s, p, (card(s, x.v[1]) as { t?: string }).t ?? '') > 0)) return 61.5;
        // An Energy that readies no attack now waits for the Trainers, which may find a better Pokémon for it. Not in an
        // engine deck (Mega Kangaskhan ex): it costs Kangaskhan/Rayquaza early attacks and Knock Outs (docs/simulator.md).
        if (k < 80 && k > 59.95 && !isEnginePlan(s, p)) {
          const m = monAt(pl, o.v[2])!, was = ready(s, m, def);
          m.energy.push(o.v[1]);
          const now = ready(s, m, def);
          m.energy.pop();
          if (now <= was || now < 60) return 59.95;
        }
        return k;
      }
      if (a === 4) {
        // Unfair Stamp after the Items and the Energy, whatever either hand holds: real players use it on 79% of the turns they hold it after a Knock Out, into
        // big and small hands alike. Before a Supporter that would shuffle it back.
        if (stamps && label === 'Play Unfair Stamp') return 59.94;
        if (stamps && /^Play (Lillie's Determination|Judge)$/.test(label)) return 59.93;
        // Judge cuts the hand an attack counts (Powerful Hand) to four cards, whatever the player's own hand: after the Items and
        // the Energy, which it would shuffle away, and in place of the other Supporters. Real players play it against
        // Alakazam on 9.8% of turns, 6.0% otherwise.
        if (label === 'Play Judge' && bigHand) return 59.94;
        if (/Lillie|Judge|Unfair Stamp/.test(label) && (lowDeck || pl.hand.length >= 6)) {
          // These shuffle the hand back first, so a hand of 6 or more doesn't thin the deck. A full hand that can't
          // attack and has no Energy to attach still draws for a new one.
          return pl.hand.length >= 6 && !canAttack && !c.options.some(x => x.v[0] === 3) ? 58 : -1;
        }
        // "During this turn, your Pokémon's attacks do more damage": only for a Knock Out it makes (`koPlan`).
        // Kieran also switches a stuck Active out.
        if (BOOSTS[nameOf(s, o.v[1])]) return nameOf(s, o.v[1]) === 'Kieran' && (switchFirst || !canAttack) && pl.bench.some(m => ready(s, m, def) > 0) ? 51 : -1;
        // Binding Mochi works only on a Poisoned Pokémon: it waits for the Knock Out it makes, on the Active (`koPlan`) or on
        // a Benched Pokémon Boss's Orders can bring up, ahead of Boss's Orders.
        if (nameOf(s, o.v[1]) === 'Binding Mochi') {
          const gust = canAttack && !!active && active.tool === null && active.cond.poisoned && c.options.some(x => x.v[0] === 4 && GUSTS.test(x.label));
          if (!gust) return -1;
          const now = def && ready(s, active, def) >= hpLeft(s, def) ? prizeOf(s, def) : 0;
          return s.p[opp(p)].bench.some(m => !koable(m) && prizeOf(s, m) > now && ready(s, active, m, { mochi: true }) >= hpLeft(s, m)) ? 65.5 : -1;
        }
        // N's PP Up before a Supporter shuffles it back.
        if (label === "Play N's PP Up") return 61.2;
        const stad = card(s, o.v[1]);
        if (stad.s === 'T' && stad.k === 'Stadium') {
          const hold = planOf(s, p)?.stadium;
          if (hold?.name === stad.n) {
            const at = ownTurn(s, p), into = inPlayOf(s.p[opp(p)]).some(m => hold.into.includes(monName(s, m)));
            const share = into ? (at < hold.from ? 0 : hold.intoShare) : at > 4 ? hold.late : hold.share;
            if (seeded(seed * 7919 + s.turn)() >= share) return -1;
          }
          return stadiumScore(s, p, stad.n);
        }
        // Cards that switch your own Active (Switch, Escape Rope): only when a Benched Pokémon would do better.
        if (/Switch your Active Pokémon with 1 of your Benched|switches? their Active Pokémon/.test((card(s, o.v[1]) as { t?: string }).t ?? '') && !GUSTS.test(label)) {
          return (switchFirst || !canAttack) && pl.bench.some(m => ready(s, m, def) > 0) ? 51 : -1;
        }
        // Boss's Orders: for Knock Outs worth more than this turn's attack gives without it (GUST_MARGIN).
        if (GUSTS.test(label)) {
          if (!canAttack || !active) return -1;
          const now = (def && koable(def) ? koWorth(s, def) : 0) + 1000 * spreadPrizes(s, active, s.p[opp(p)].bench);
          return s.p[opp(p)].bench.some(m => koable(m) && gustWorth(s, active, m) > (now && now + GUST_MARGIN)) ? 65 : -1;
        }
        // Ultra Ball costs two cards: only for a Pokémon worth more than them.
        // Not while it would discard the Lillie's Determination this turn could still play.
        if (label === 'Play Ultra Ball' && !s.flags.supporterPlayed && pl.hand.length <= 5 && pl.hand.some(u => nameOf(s, u) === "Lillie's Determination")
          && pl.hand.filter(u => !['Ultra Ball', "Lillie's Determination"].includes(nameOf(s, u))).length < 2) return 59.95;
        if (judges && (card(s, o.v[1]) as { k?: string }).k === 'Supporter' && !(label === 'Play Crispin' && crispinReadies(s, p, def))) return 59.93;
        // A full new hand before a Supporter that finds less (Judge draws 4), unless one readies an attacker.
        if (/^Play Lillie/.test(label) && pl.hand.length <= 4) return 60.3;
        // N's Zoroark draws a new hand (Lillie's Determination) before it searches for Pokémon ex: it needs Energy and N's PP Up.
        if (label === 'Play Cyrano' && planOf(s, p)?.load?.includes("N's Zorua") && pl.hand.some(u => nameOf(s, u) === "Lillie's Determination")) return 59.9;
        if (label === 'Play Judge' && s.p[opp(p)].hand.length < 6 && pl.hand.length > 2) return 59.9;
        if (label === 'Play Ultra Ball' && Math.max(0, ...pl.deck.filter(u => card(s, u).s === 'P').map(u => cardValue(s, p, u))) < 3) return -1;
        if (/^Play Energy Switch/.test(label)) return switchPlan(s, p, def)?.score ?? -1;
        // Crispin attaches a Basic Energy from the deck: ahead of other Supporters (Cyrano) when that readies an attacker.
        if (label === 'Play Crispin' && crispinReadies(s, p, def)) return 63;
        // Cards that put the opening plan's missing Basics into play (Precious Trolley), or find the card that does
        // (Team Rocket's Petrel for Precious Trolley), go first: before Items that find fewer when it finds three or more.
        const tx = (card(s, o.v[1]) as { t?: string }).t ?? '';
        if (planFill(s, p, tx) > 0) return 62 + planFill(s, p, tx) / 10;
        if (/Search your deck for a Trainer card/.test(tx) && trainerFill(s, p) > 0) return trainerFill(s, p) >= 3 ? 62 + trainerFill(s, p) / 10 : 61;
        return 60;
      }
      if (a === 5) { // retreat (after developing) for a Benched Pokémon that hits harder now
        if (held) {
          // Out for the plan's holder (Budew).
          return held === active || (active?.energy.length && keepsEnergy(s, p, active)) ? -1 : 70.5;
        }
        if (switchFirst) return 49;
        if (back) return 60.35; // once the Trainers and Energy have readied nothing: a turn has one retreat
        // The deck's engine (Mega Kangaskhan ex) stays Active, drawing and taking hits, until a Benched attacker is ready:
        // real players switch it out for a ready attacker (71 to 83% of the time), not for a wall or a half-built one.
        // A badly damaged one (120 HP or less, 3 Prizes if Knocked Out) does come out when the retreat is free: real
        // players moved it on 73% of 250 such turns, ready attacker or not (ops #40).
        if (active && isEngine(s, p, monName(s, active))) return hpLeft(s, active) <= 120 && retreatCost(s, active) === 0 ? 39 : -1;
        // Or, when the Active can't attack, for one that one more Energy would let attack.
        const close = (m: Mon) => { const top = topOf(s, m); return missing(top.c, energyNames(s, m)) <= 1; };
        if (!canAttack && (!active || retreatCost(s, active) === 0 || topOf(s, active) === undefined || potential(s, active) < 60) && pl.bench.some(m => close(m) && potential(s, m) > (active ? potential(s, active) : 0))) return 40;
        // A free retreat when the Active can't attack: for a better Pokémon to have up front (a cheaper wall).
        return !canAttack && active && retreatCost(s, active) === 0 && pl.bench.some(m => asActive(s, m, def) > asActive(s, active, def)) ? 39 : -1;
      }
      return 1;
    };
    const scored = c.options.map((o, i) => ({ i, k: score(o) }));
    const top = Math.max(...scored.map(x => x.k));
    const pool = scored.filter(x => x.k === top);
    return [pool[Math.floor(seeded(seed + s.turn * 131 + c.options.length)() * pool.length)].i];
  };
};

/**
 * What Knocking Out `m` costs its owner, for choosing between Knock Outs: its Prizes first (1000 each; the rest never adds up
 * to one, even with GUST_MARGIN), then the Energy on it, its stage, its attack, and an Ability that works every turn from the Bench (Boom Boom Groove, Recon Directive, Trade).
 * Real players with Boss's Orders left a Budew for a Drakloak and a Dipplin for a Thwackey; the bots took the Pokémon with
 * the least HP (docs/simulator.md, "Boss's Orders brings up what matters").
 */
const koWorth = (s: GameState, m: Mon) => 1000 * prizeOf(s, m) + Math.min(850, 100 * m.energy.length + 60 * (m.stack.length - 1) + potential(s, m) / 5
  + ((monCard(s, m).ab ?? []).some(x => /^Once during your turn, (?!when)|^You must discard a card/.test(x.t) && !/if this Pokémon is in (the Active Spot|your hand)/.test(x.t)) ? 250 : 0));
/** The most Prizes the damage counters `by`'s attack puts on the Bench (Phantom Dive's six) take from `on`. */
function spreadPrizes(s: GameState, by: Mon, on: Mon[]): number {
  if (stadiumIs(s, 'Battle Cage')) return 0;
  const n = Math.max(0, ...monCard(s, by).at.filter(a => canPayAttack(s, by, a)).map(a => +(/^Put (\d+) damage counters on your opponent's Benched/.exec(a.t ?? '')?.[1] ?? 0)));
  const best = (i: number, left: number): number => {
    if (i === on.length || left <= 0) return 0;
    const need = Math.ceil(hpLeft(s, on[i]) / 10);
    return Math.max(best(i + 1, left), need <= left ? prizeOf(s, on[i]) + best(i + 1, left - need) : 0);
  };
  return best(0, n);
}
/** What bringing up `m` for `by` to Knock Out is worth, with the counters its attack then puts on the others, the old Active among them. */
const gustWorth = (s: GameState, by: Mon, m: Mon) => {
  const o = s.p[ownerOf(s, m)];
  return koWorth(s, m) + 1000 * spreadPrizes(s, by, [o.active, ...o.bench].filter((x): x is Mon => !!x && x !== m));
};
/** How much more a Benched Pokémon's Knock Out has to be worth than the Active's (one Energy) to spend Boss's Orders on it. */
const GUST_MARGIN = 100;

const TYPE_OF: Record<string, string> = { Grass: 'G', Fire: 'R', Water: 'W', Lightning: 'L', Psychic: 'P', Fighting: 'F', Darkness: 'D', Metal: 'M' };
/** Supporters that add damage to this turn's attacks. */
const BOOSTS: Record<string, Extra> = { "Black Belt's Training": { ex: 40 }, Kieran: { ex: 30 }, [GLADION]: { plain: 80 } };
/**
 * The plays that turn this turn's attack into a Knock Out it wouldn't make: a Supporter that adds damage, Binding Mochi
 * for a Poisoned attacker, Subjugating Chains (switches in a Benched attacker, Poisoned) for one that holds or can be
 * given a Binding Mochi, or two of these. The Supporter comes before Subjugating Chains, so the Pokémon switched in is
 * chosen with its damage counted. Null when the attack Knocks Out anyway or none is enough.
 */
function koPlan(s: GameState, c: Choice, def: Mon | null | undefined): Set<Option> | null {
  const p = c.player, pl = s.p[p], active = pl.active;
  if (!active || !def || ready(s, active, def) >= hpLeft(s, def)) return null;
  const need = hpLeft(s, def);
  const boosts: [Option | null, Extra][] = [[null, {}], ...c.options.filter(o => o.v[0] === 4 && BOOSTS[nameOf(s, o.v[1])]).map(o => [o, BOOSTS[nameOf(s, o.v[1])]] as [Option, Extra])];
  const mochi = c.options.find(o => o.v[0] === 4 && nameOf(s, o.v[1]) === 'Binding Mochi') ?? null;
  const chains = c.options.find(o => o.v[0] === 6 && /Subjugating Chains/.test(o.label)) ?? null;
  for (const [sup, x] of boosts) {
    const plays = (...os: (Option | null)[]) => new Set(os.filter((o): o is Option => !!o));
    if (sup && ready(s, active, def, x) >= need) return plays(sup);
    if (mochi && active.tool === null && active.cond.poisoned && ready(s, active, def, { ...x, mochi: true }) >= need) return plays(sup, mochi);
    if (!chains) continue;
    for (const b of pl.bench) {
      if (monCard(s, b).ty !== 'D' || monName(s, b) === 'Pecharunt ex') continue;
      if (ready(s, b, def, { ...x, poisoned: true }) >= need) return plays(sup ?? chains);
      if (mochi && b.tool === null && ready(s, b, def, { ...x, poisoned: true, mochi: true }) >= need) return plays(sup ?? chains);
    }
  }
  return null;
}
/** The Abilities of `mons` a Stadium turns off, counted only for those with one. */
const silenced = (s: GameState, mons: Mon[], stadium: string | null) => mons.filter(m => {
  const c = monCard(s, m);
  return (c.ab ?? []).length > 0 && (stadium === 'Legendary Pyroduct' ? c.st > 0 : stadium === "Team Rocket's Watchtower" ? c.ty === 'C' : false);
}).length;
/**
 * When to play a Stadium: before the turn's Abilities when the one in play turns off more of the player's own Abilities
 * than the new one, never when the new one turns off more of theirs than of the opponent's, and not over a Stadium of the
 * player's own that does as much.
 */
function stadiumScore(s: GameState, p: PlayerId, name: string): number {
  const now = s.stadium ? nameOf(s, s.stadium.uid) : null;
  const mine = inPlayOf(s.p[p]), theirs = inPlayOf(s.p[opp(p)]);
  const net = (n: string | null) => silenced(s, theirs, n) - silenced(s, mine, n);
  if (silenced(s, mine, now) > silenced(s, mine, name)) return 95;
  if (net(name) < Math.min(0, net(now))) return -1;
  // A Stadium whose only effect is turning Abilities off waits until it turns off one of theirs, or replaces their Stadium.
  if (name === 'Legendary Pyroduct' && !silenced(s, theirs, name) && s.stadium?.owner !== opp(p)) return -1;
  if (s.stadium?.owner === p && net(name) <= net(now) && !inPlayOf(s.p[p]).some(m => (monCard(s, m).ab ?? []).some(a => a.t.includes(`${name} is in play`)))) return -1;
  return 60;
}
/**
 * How many more Energy `p` can count on attaching this turn after `uid`: the rest of the effect being resolved (Metal
 * Maker's other cards), one from the hand if this turn's attachment is still open, and one for each unused Metal Maker.
 */
function energyToCome(s: GameState, p: PlayerId, uid: number): number {
  const pl = s.p[p], d = s.pending?.cont?.d as unknown;
  const effect = s.pending?.kind === 'target' && Array.isArray(d) && Array.isArray(d[1]) ? d[1].length - 1 : 0;
  const hand = !s.flags.energyAttached && (s.pending?.kind !== 'main') && pl.hand.some(u => u !== uid && card(s, u).s === 'E') ? 1 : 0;
  const makers = inPlayOf(pl).filter(m => abilitiesWork(s, m) && (monCard(s, m).ab ?? []).some(x => x.n === 'Metal Maker') && !s.flags.used.includes(`${m.stack[m.stack.length - 1]}:Metal Maker`)).length;
  return effect + hand + makers;
}
/** The Energy a card provides, by name (Growing Grass Energy provides Grass). */
const gives = (name: string) => PROVIDES[name] ?? name;
/** Whether Energy `uid` gives `m` an attack worth making (60 or more) it can't pay for now. */
const energyReadies = (s: GameState, m: Mon, uid: number) => {
  m.energy.push(uid);
  const now = ready(s, m);
  m.energy.pop();
  return now >= 60;
};
/** Whether `p`'s Active is its engine Pokémon (Mega Kangaskhan ex) with a Retreat Cost Latias ex would remove. */
const wantsLatias = (s: GameState, p: PlayerId) => {
  const a = s.p[p].active;
  return !!a && isEngine(s, p, monName(s, a)) && monCard(s, a).st === 0 && !inPlayOf(s.p[p]).some(m => monName(s, m) === 'Latias ex');
};
const inPlayOf = (pl: GameState['p'][0]) => [pl.active, ...pl.bench].filter((m): m is Mon => !!m);
/** Whether `p` has a Pokémon in play whose line has an attack that counts the hand (Alakazam's Powerful Hand). */
const countsHand = (s: GameState, p: PlayerId) => {
  const pl = s.p[p];
  const hits = (x: PokemonCard) => x.at.some(a => /for each card in your hand/.test(a.t ?? ''));
  // The whole list, wherever its cards are, so this says nothing about what is in the hand or the deck.
  const later = [...pl.deck, ...pl.hand, ...pl.prizes, ...pl.discard].map(u => card(s, u)).filter((x): x is PokemonCard => x.s === 'P');
  return inPlayOf(pl).some(m => {
    const n = monName(s, m);
    return hits(monCard(s, m)) || later.some(x => hits(x) && (x.ef === n || later.some(y => y.ef === n && x.ef === y.n)));
  });
};
/** Whether `p` has a Pokémon with Night Joker (copies Benched N's Pokémon's attacks) in play or still to come. */
const copierIn = (s: GameState, p: PlayerId) => {
  const pl = s.p[p];
  return [...inPlayOf(pl).map(m => monCard(s, m)), ...[...pl.deck, ...pl.hand].map(u => card(s, u))].some(c => c.s === 'P' && (c as PokemonCard).at.some(a => a.n === 'Night Joker'));
};

/**
 * How much attaching Energy `uid` to `p`'s Pokémon at `ref` is worth: toward the hardest-hitting attack it helps pay
 * for (counting the extra Energy an attack like Maximum Drilling asks for); the Active first if it then can attack.
 */
function energyScore(s: GameState, p: PlayerId, ref: number, uid: number, canAttack: boolean, def: Mon | null | undefined): number {
  const pl = s.p[p];
  const m = monAt(pl, ref)!;
  const top = topOf(s, m);
  if (!top) return 55;
  const cost = fullCost(top);
  const before = missing(cost, energyNames(s, m));
  m.energy.push(uid);
  const after = missing(cost, energyNames(s, m));
  const now = ready(s, m, def);
  m.energy.pop();
  // An engine Pokémon (Mega Kangaskhan ex, kept Active for Run Errand) gets its first Energy only once this Energy
  // brings no planned attacker in play closer to its attack (setup.ts).
  if (!m.energy.length && isEngine(s, p, monName(s, m))) {
    const planned = plannedAttackers(s, p);
    const helps = (x: Mon) => {
      const t = topOf(s, x);
      if (!t || ready(s, x, def) > 0) return false;
      const c = fullCost(t), was = missing(c, energyNames(s, x));
      x.energy.push(uid);
      const is = missing(c, energyNames(s, x));
      x.energy.pop();
      return is < was;
    };
    if (inPlayOf(pl).some(x => x !== m && planned.has(monName(s, x)) && helps(x))) return 56;
  }
  // An Active that can't attack, one Energy short of retreating for a Benched Pokémon that can: that Energy is an attack
  // this turn. So are two or more, when this turn can still attach the rest and the Benched attack is worth it.
  // Not when it would then stay for the plan's holder (Budew).
  const short = retreatCost(s, m) - m.energy.length;
  const stays = !!holder(s, p) && keepsEnergy(s, p, m);
  if (ref < 0 && !stays && !canAttack && now === 0 && !s.flags.retreated && !m.cond.asleep && !m.cond.paralyzed && short > 0
    && (short === 1 ? pl.bench.some(b => ready(s, b, def) > 0) : short <= 1 + energyToCome(s, p, uid) && pl.bench.some(b => ready(s, b, def) >= 60))) return 84;
  // Latias ex is there to let the engine Pokémon retreat: real players put almost no Energy on it early.
  if (monName(s, m) === 'Latias ex' && isEnginePlan(s, p) && after > 0) return 57;
  // The deck's main line comes first (setup.ts): Real Dragapult has its attacker ready by turn 3 in half its games.
  const plan = planOf(s, p);
  if (plan?.load?.includes(card(s, m.stack[0]).n)) {
    const want = plan.loadCost?.join('') ?? cost, has = energyNames(s, m);
    // The Active first when that lets it attack this turn.
    if (missing(want, [...has, gives(nameOf(s, uid))]) < missing(want, has)) return 80 + m.energy.length / 10 + m.stack.length / 100 + (ref < 0 && !canAttack && now >= 60 ? 1 : 0);
  }
  // An Active this lets attack, unless a ready Benched Pokémon can already come in.
  if (ref < 0 && !canAttack && now > 0 && (now >= 60 && (short > 0 || s.flags.retreated) || !pl.bench.some(b => ready(s, b, def) > 0))) return 79;
  // An Ability that works only with Energy of a type attached (Adrena-Brain): its first one.
  const needs = (monCard(s, m).ab ?? []).map(x => /has any (\w+) Energy attached/.exec(x.t)?.[1]).find(Boolean);
  if (needs && TYPE_OF[needs] === energyType(nameOf(s, uid)) && !m.energy.some(u => energyType(nameOf(s, u)) === TYPE_OF[needs])) {
    // Ahead of a second attacker once one of the main line is ready and there is damage to move: the counters turn an
    // attack that falls 30 short into a Knock Out, and heal the attacker. But an attack this turn comes before that: not
    // while the Energy would let the Active attack.
    const last = plan?.evolve?.[plan.evolve.length - 1];
    const built = !!plan?.load && inPlayOf(pl).some(x => monName(s, x) === last && missing(plan.loadCost?.join('') ?? '', energyNames(s, x)) === 0);
    const attacks = !canAttack && !!pl.active && pl.active !== m && energyReadies(s, pl.active, uid);
    return built && !attacks && inPlayOf(pl).some(x => x.dmg > 0) ? 82 : 73;
  }
  // A step toward an attack. A Pokémon that can't attack yet comes first when this completes its attack, then the fewer
  // Energy it is short the better; past that, the hardest hitter.
  // Only while no Pokémon of the side can attack, and for an attack worth building (half the side's best or more), so a
  // Basic's small attack doesn't take the Energy and a built attacker keeps growing.
  const worth = damageNow(s, p, m, top) * weakTo(s, m, def) >= 0.5 * Math.max(0, ...inPlayOf(pl).map(x => potential(s, x)));
  const first = worth && !inPlayOf(pl).some(x => ready(s, x, def) > 0);
  const close = first ? (after === 0 ? 0.6 : 0.3 / after) : 0.01 / Math.max(1, after);
  // A Pokémon there for its Ability (Meowth ex) takes Energy only when no better attacker can use it.
  const strongest = Math.max(0, ...inPlayOf(pl).map(x => potential(s, x)));
  if (after < before && !worth && potential(s, m) < 0.4 * strongest) return 57;
  if (after < before) return 72 + close + potential(s, m) / 1000 + (ref < 0 ? 0.0001 : 0);
  // A stuck Active (can't attack, can't pay to retreat) takes Energy to get out.
  if (ref < 0 && !canAttack && pl.active && pl.active.energy.length < retreatCost(s, pl.active)) return 71;
  return 55;
}
/**
 * Energy Switch: the best move of one Basic Energy between your Pokémon, or null when none helps. A move counts when it
 * brings the receiver closer to its best attack and the giver loses nothing it needs, or when it readies the receiver
 * and the giver wasn't ready anyway (and hits no harder). Scored like a play: readying the Active 74, readying another
 * 63, a step closer 61.
 */
function switchPlan(s: GameState, p: PlayerId, def: Mon | null | undefined): { r: number; u: number; to: number; score: number } | null {
  const pl = s.p[p];
  const refs = [-1, ...pl.bench.map((_, i) => i)].filter(r => monAt(pl, r));
  const short = (m: Mon) => { const top = topOf(s, m); return top ? missing(fullCost(top), energyNames(s, m)) : 99; };
  let out: { r: number; u: number; to: number; score: number } | null = null;
  for (const r of refs) {
    const from = monAt(pl, r)!;
    for (const u of [...new Set(from.energy)]) {
      if (!/^Basic .+ Energy$/.test(nameOf(s, u))) continue;
      const fromBefore = short(from), fromReady = ready(s, from, def) > 0;
      from.energy.splice(from.energy.indexOf(u), 1);
      const fromAfter = short(from);
      for (const to of refs) {
        if (to === r) continue;
        const m = monAt(pl, to)!;
        const before = short(m);
        m.energy.push(u);
        const after = short(m), nowReady = ready(s, m, def) > 0;
        m.energy.pop();
        if (after >= before) continue;
        const free = fromAfter <= fromBefore;
        // Teal Mask Ogerpon ex loads itself again next turn (Teal Dance), so it can give up its Energy to ready another.
        const reloads = (monCard(s, from).ab ?? []).some(a => a.n === 'Teal Dance') && after === 0 && !fromReady;
        if (!free && !reloads && !(after === 0 && !fromReady && potential(s, m) >= potential(s, from))) continue;
        const score = after === 0 && nowReady && to < 0 ? 74 : after === 0 ? 63 : free ? 61 : -1;
        if (score > (out?.score ?? 0)) out = { r, u, to, score };
      }
      from.energy.push(u);
    }
  }
  return out;
}
/**
 * Crispin's two Energy types: the pair that lets a Pokémon attack this turn (one attached, the other from the hand while the
 * turn's attachment is still to make), else the one that brings planned attackers closest to their attacks.
 */
function crispinPair(s: GameState, p: PlayerId, options: Option[], def: Mon | null | undefined): number[] {
  const pl = s.p[p], mons = inPlayOf(pl), planned = plannedAttackers(s, p), active = pl.active;
  const canSwitch = !!active && !s.flags.retreated && active.energy.length >= retreatCost(s, active);
  const short = (m: Mon) => { const top = topOf(s, m); return top ? missing(fullCost(top), energyNames(s, m)) : 0; };
  const was = mons.map(short);
  const held = new Set(pl.hand.map(u => nameOf(s, u)));
  const rate = () => {
    let now = 0, steps = 0;
    mons.forEach((m, i) => {
      const d = ready(s, m, def);
      if (d >= 60 && (m === active || canSwitch)) now = Math.max(now, 100 + Math.min(d, 300) / 10);
      steps += (was[i] - short(m)) * (planned.has(monName(s, m)) ? 10 : isEngine(s, p, monName(s, m)) ? 4 : 2);
    });
    return now + steps;
  };
  let out = [0, 1], most = -Infinity;
  options.forEach((a, i) => options.forEach((b, j) => {
    if (i === j) return;
    for (const x of mons) {
      x.energy.push(a.v[0]);
      for (const y of s.flags.energyAttached ? [null] : mons) {
        y?.energy.push(b.v[0]);
        // A type the hand already holds comes last among equals.
        const k = rate() - (held.has(nameOf(s, b.v[0])) ? 1 : 0);
        y?.energy.pop();
        if (k > most) { most = k; out = [i, j]; }
      }
      x.energy.pop();
    }
  }));
  return out;
}
/** Whether one Basic Energy from the deck, attached by Crispin, would let a Pokémon of `p`'s that can't attack yet attack. */
function crispinReadies(s: GameState, p: PlayerId, def: Mon | null | undefined): boolean {
  const pl = s.p[p];
  const kinds = [...new Map(pl.deck.filter(u => /^Basic .+ Energy$/.test(nameOf(s, u))).map(u => [nameOf(s, u), u])).values()];
  return inPlayOf(pl).some(m => {
    if (ready(s, m, def) > 0) return false;
    const works = (us: number[]) => { m.energy.push(...us); const r = ready(s, m, def) >= 60; m.energy.splice(-us.length); return r; };
    // The other Energy goes to the hand, so with this turn's attachment still to make Crispin can bring two.
    return kinds.some(u => works([u]) || (!s.flags.energyAttached && kinds.some(v => v !== u && works([u, v]))));
  });
}
/** Whether `p`'s deck is built round an engine Pokémon (Mega Kangaskhan ex), so its attackers wait on Energy. */
const isEnginePlan = (s: GameState, p: PlayerId) => !!planOf(s, p)?.engine?.length;
/** An attack's cost with the extra Energy its text asks for ("at least 2 extra Energy attached") as Colorless. */
const fullCost = (atk: Attack) => atk.c + 'C'.repeat(+(/at least (\d+) extra Energy/.exec(atk.t ?? '')?.[1] ?? 0));

/**
 * A Basic that is only worth evolving, with as many copies in play as its evolutions left to find (deck and hand): one
 * more on the Bench is a Prize to give up (a gust target), so it stays in the hand.
 */
function spareBasic(s: GameState, p: PlayerId, c: PokemonCard, fromHand = false): boolean {
  if (c.st !== 0 || /ex$/.test(c.n)) return false;
  if (planGap(s, p, c.n, picking, !fromHand) > 0) return false;
  const pl = s.p[p];
  const evos = [...pl.deck, ...pl.hand].filter(u => { const x = card(s, u); return x.s === 'P' && (x as PokemonCard).ef === c.n; }).length;
  if (!evos && !linePotential(s, p, c.n, 0)) return false;
  const best = Math.max(0, ...inPlayOf(pl).map(m => potential(s, m)));
  if (Math.max(0, ...c.at.map(printed)) * 2 >= best && best > 0) return false;
  return inPlayOf(pl).filter(m => monName(s, m) === c.n).length >= evos;
}
/** Whether N's PP Up has a Benched Pokémon of the plan's main line to go on, still short of Energy, now or once one is benched. */
const ppUpTarget = (s: GameState, p: PlayerId): boolean => {
  const pl = s.p[p], plan = planOf(s, p);
  const line = (u: number) => !!plan?.load?.includes(card(s, u).n);
  return pl.bench.some(m => line(m.stack[0]) && missing(plan?.loadCost?.join('') ?? '', energyNames(s, m)) > 0)
    || (pl.bench.length < benchMax(s, p) && pl.hand.some(line));
};
/**
 * Whether evolving `p`'s Active into `uid` now makes an attack of 40 or more ready, with this turn's Energy from the hand.
 * Not on the player's first turn (nothing evolves), nor with an empty Bench (a Basic comes first).
 */
function evolvesIntoAttack(s: GameState, p: PlayerId, uid: number): boolean {
  const pl = s.p[p], act = pl.active, c = card(s, uid) as PokemonCard;
  if (s.cur !== p || s.phase !== 'main' || isFirstTurnOf(s, p) || !planOf(s, p)?.load || !act || !pl.bench.length || c.ef !== monName(s, act) || act.playedTurn >= s.turn || ready(s, act) >= 40) return false;
  return evolvedReady(s, p, -1, uid);
}
/** Whether `p`'s Pokémon at `ref`, evolved into `uid`, can pay for an attack of 40 or more with this turn's Energy from the hand. */
function evolvedReady(s: GameState, p: PlayerId, ref: number, uid: number): boolean {
  const pl = s.p[p], on = monAt(pl, ref)!, c = card(s, uid) as PokemonCard;
  const works = (energy: number[]) => {
    const m: Mon = { ...on, stack: [...on.stack, uid], energy };
    return c.at.some(a => canPayAttack(s, m, a) && printedOf(a) >= 40);
  };
  return works(on.energy) || (!s.flags.energyAttached && pl.hand.some(u => card(s, u).s === 'E' && works([...on.energy, u])));
}
/** Which Pokémon Rare Candy goes on: one it lets attack this turn, else the one with the most Energy, the Active on a tie. */
const candyWorth = (s: GameState, p: PlayerId, ref: number, uid: number) =>
  (evolvedReady(s, p, ref, uid) ? 10 : 0) + monAt(s.p[p], ref)!.energy.length + (ref < 0 ? 0.5 : 0);
/**
 * The Basic Rare Candy would go on (Abra into Alakazam) with half of the pair in the hand, Rare Candy or the Stage 2: it stays a
 * Basic while the turn's Abilities and Trainers look for the other half, and the others evolve. Real Alakazam players keep one
 * Abra back like this.
 */
function candyKeeps(s: GameState, p: PlayerId): number | null {
  const pl = s.p[p];
  if (s.cur !== p || isFirstTurnOf(s, p)) return null;
  // The whole list, wherever its cards are, so this says nothing about what is in the deck or the Prizes.
  const own = [...pl.hand, ...pl.deck, ...pl.prizes, ...pl.discard];
  if (!own.some(u => nameOf(s, u) === 'Rare Candy')) return null;
  const candy = pl.hand.some(u => nameOf(s, u) === 'Rare Candy');
  let keep: number | null = null, top = -1;
  for (const u of own) {
    if (!candy && !pl.hand.includes(u)) continue;
    const from = candyFrom(s, own, u);
    for (const ref of from ? [-1, ...pl.bench.keys()] : []) {
      const m = monAt(pl, ref);
      if (!m || m.stack.length !== 1 || monName(s, m) !== from || m.playedTurn >= s.turn) continue;
      const k = candyWorth(s, p, ref, u);
      if (k > top) { top = k; keep = ref; }
    }
  }
  return keep;
}
/** The Basic that Rare Candy evolves into Stage 2 card `uid`, read off the player's own list. */
const candyFrom = (s: GameState, own: number[], uid: number): string | undefined => {
  const c = card(s, uid);
  if (c.s !== 'P' || c.st !== 2) return undefined;
  return own.map(u => card(s, u)).find((x): x is PokemonCard => x.s === 'P' && x.n === c.ef)?.ef;
};
/** Whether Stage 2 card `uid` completes a Rare Candy in the hand for a Pokémon in play this turn. */
function completesCandy(s: GameState, p: PlayerId, uid: number): boolean {
  const pl = s.p[p];
  if (s.cur !== p || s.phase !== 'main' || isFirstTurnOf(s, p) || !pl.hand.some(u => nameOf(s, u) === 'Rare Candy')) return false;
  const from = candyFrom(s, [...pl.hand, ...pl.deck, ...pl.prizes, ...pl.discard], uid);
  return !!from && inPlayOf(pl).some(m => m.stack.length === 1 && monName(s, m) === from && m.playedTurn < s.turn);
}
/** How much a card is worth taking into the hand now (searches, recoveries). */
function cardValue(s: GameState, p: PlayerId, uid: number, searching = false): number {
  const c = card(s, uid);
  const pl = s.p[p];
  const inPlayNames = new Set([pl.active, ...pl.bench].filter((m): m is Mon => !!m).map(m => monName(s, m)));
  const inHand = (ok: (x: ReturnType<typeof card>) => boolean) => pl.hand.some(u => u !== uid && ok(card(s, u)));
  // A card an Ability or attack of a Pokémon in play names ("if Festival Grounds is in play"), not yet in play or hand.
  if (c.s === 'T' && (s.stadium ? nameOf(s, s.stadium.uid) !== c.n : true) && !inHand(x => x.n === c.n)
    && inPlayOf(pl).some(m => (monCard(s, m).ab ?? []).some(a => a.t.includes(`${c.n} is in play`)))) return 6;
  // The evolution that lets the Active attack this turn, with an Energy in the hand if it needs one (Dipplin on Applin).
  if (c.s === 'P' && !inHand(x => x.n === c.n) && !picking[c.n] && evolvesIntoAttack(s, p, uid)) return 6.2;
  // The Stage 2 for a Rare Candy in the hand (Alakazam on a Benched or Active Abra).
  if (c.s === 'P' && c.st === 2 && !inHand(x => x.n === c.n) && !picking[c.n] && completesCandy(s, p, uid)) return 6.15;
  // Crispin while its Energy would ready an attacker (Meowth ex's Last-Ditch Catch, before Cyrano).
  if (searching && c.n === 'Crispin' && isEnginePlan(s, p) && s.cur === p && s.phase === 'main' && !s.flags.supporterPlayed && !inHand(x => x.n === c.n)
    && crispinReadies(s, p, s.p[opp(p)].active)) return 6.13;
  // The Energy that lets the Active attack this turn, with none in the hand.
  if (c.s === 'E' && s.cur === p && s.phase === 'main' && !s.flags.energyAttached && pl.active && planOf(s, p)?.load && !inHand(x => x.s === 'E')
    && ready(s, pl.active) === 0 && energyReadies(s, pl.active, uid)) return 6.1;
  if (c.s === 'P') {
    const pc = c as PokemonCard;
    // The plan's evolution once its Basic is down (Drakloak before a fourth kind of Basic), up to two held.
    if (planOf(s, p)?.evolve?.includes(pc.n) && inPlayNames.has(pc.ef ?? '')) {
      const held = pl.hand.filter(u => u !== uid && card(s, u).n === pc.n).length + (picking[pc.n] ?? 0);
      const bases = inPlayOf(pl).filter(m => monName(s, m) === pc.ef).length;
      const basic = planOf(s, p)!.load?.[0] ?? '';
      if (held < Math.min(2, bases) && planGap(s, p, basic, picking) <= 1) return 5.9;
    }
    // Latias ex while a ready attacker waits behind the engine Pokémon it would let retreat for free.
    if (pc.n === 'Latias ex' && !inHand(x => x.n === pc.n) && !picking[pc.n] && wantsLatias(s, p) && !s.flags.retreated && pl.bench.some(m => ready(s, m) >= 100)) return 5.95;
    // Flip the Script's three cards this turn, for a plan that holds Fezandipiti ex back until then.
    if (pc.n === 'Fezandipiti ex' && planOf(s, p)?.wait?.includes(pc.n) && wantsFlip(s, p) && !inHand(x => x.n === pc.n) && !picking[pc.n] && pl.bench.length < benchMax(s, p)) return 5.96;
    if (inPlayOf(pl).length > 2 && waits(s, p, pc)) return 1;
    // A Pokémon the opening plan still wants (setup.ts): ahead of everything but a card an Ability in play names.
    if (planGap(s, p, pc.n, picking) > 0) return 5.7 + planRank(s, p, pc.n) / 10;
    if (pc.st === 0 && pc.n.startsWith("N's ") && !inPlayNames.has(pc.n) && copierIn(s, p)) return 5;
    if (pc.st > 0) return inPlayNames.has(pc.ef ?? '') ? 5 + linePotential(s, p, pc.n, Math.max(0, ...pc.at.map(printed))) / 1000 : 2;
    if (pc.n === 'Latias ex' && !inHand(x => x.n === pc.n) && !picking[pc.n] && wantsLatias(s, p)) return 5.65;
    if (spareBasic(s, p, pc)) return 0.5;
    // Another copy of a Pokémon ex already in play adds a Prize target more than an attacker.
    if (/ ex$/.test(pc.n) && !/for each .*Energy/.test(pc.at.map(a => a.t).join(' ')) && (inPlayNames.has(pc.n) || inHand(x => x.n === pc.n) || picking[pc.n])) return 2.2;
    return pl.bench.length < benchMax(s, p) ? 3 + linePotential(s, p, pc.n, Math.max(0, ...pc.at.map(printed))) / 1000 : 0.5;
  }
  // N's Zoroark ex's discards (Trade): real players keep N's Zoroark ex and N's PP Up, and discard an Energy, even the only
  // one, for N's PP Up to attach (18% of discards in turns 1 to 3) or a Buddy-Buddy Poffin the Bench has no room for (17%).
  if (planOf(s, p)?.load?.includes("N's Zorua")) {
    if (c.n === "N's Zoroark ex" && !inPlayNames.has("N's Zorua") && inHand(x => x.n === "N's Zorua")) return 4.2;
    if (c.n === "N's PP Up") return ppUpTarget(s, p) ? 4.1 : 3.9; // 3.9: below the only Energy
    if (c.s === 'E' && inHand(x => x.n === "N's PP Up") && ppUpTarget(s, p) && !pl.discard.some(u => card(s, u).s === 'E')) return 1;
    if (c.n === 'Buddy-Buddy Poffin' && pl.bench.length >= 3) return 1.2;
  }
  if (c.s === 'E' && !inHand(x => x.n === c.n) && !picking[c.n] && loadNeeds(s, p).includes(energyType(gives(c.n)))) {
    // The main line's first Energy comes before a further evolution (5.9), with none in the hand and this turn's still to attach.
    const first = s.cur === p && s.phase === 'main' && !s.flags.energyAttached && !inHand(x => x.s === 'E')
      && !inPlayOf(pl).some(m => planOf(s, p)?.load?.includes(card(s, m.stack[0]).n) && m.energy.length);
    return first ? 6.05 : 5.85;
  }
  // Teal Dance attaches a Grass Energy from the hand and draws, over this turn's attachment: keep one for each.
  if (c.n === 'Basic Grass Energy' && inPlayNames.has('Teal Mask Ogerpon ex')
    && pl.hand.filter(u => u !== uid && nameOf(s, u) === c.n).length + (picking[c.n] ?? 0) < inPlayOf(pl).filter(m => monName(s, m) === 'Teal Mask Ogerpon ex').length) return 4.4;
  // Cards for a late or rare moment go before the hand's second Energy while the side can't attack yet.
  if (c.s === 'T' && (c.n === 'Special Red Card' || c.n === 'Judge')) return 2;
  if (c.s === 'E' && inHand(x => x.s === 'E') && isEnginePlan(s, p) && !inPlayOf(pl).some(m => ready(s, m) >= 100)) return 2.6;
  if (c.s === 'E') return inHand(x => x.s === 'E') ? 1.5 : pl.active && ready(s, pl.active) === 0 ? 5 : 4;
  // Trainers that put the opening plan's missing Basics into play (Precious Trolley over Buddy-Buddy Poffin when it
  // finds more of them), else Items that fill the Bench while it is short.
  const fill = c.s === 'T' ? planFill(s, p, c.t ?? '') : 0;
  // (Not a Supporter once this turn's is played: Team Rocket's Petrel finding Brock's Scouting.)
  if (fill > 0 && !(c.s === 'T' && c.k === 'Supporter' && s.flags.supporterPlayed)) return 4.6 + fill / 10;
  if (c.s === 'T' && c.k === 'Item' && /onto your Bench/.test(c.t ?? '') && pl.bench.length < 3) return 4;
  // A Supporter found after this turn's Supporter (Team Rocket's Petrel) waits a turn: an Item or Stadium comes first.
  // One that adds damage is only for a Knock Out it makes; one that draws a hand is the one to keep.
  // Real players almost never discard it (3 of 434 Dragapult sides; the bots did in 13% of games): it waits for a Knock Out.
  // They rarely search for it: at most 13 of 165 Talon Hunts by Kangaskhan/Rayquaza.
  if (c.n === 'Unfair Stamp' && !searching) return 5.8;
  if (c.s === 'T' && BOOSTS[c.n]) return 2;
  if (c.s === 'T' && c.n === "Lillie's Determination" && !inHand(x => x.n === c.n) && !picking[c.n]) return 4.6 - (s.flags.supporterPlayed ? 0.5 : 0);
  if (c.s === 'T' && c.k === 'Supporter') return (inHand(x => x.s === 'T' && x.k === 'Supporter') ? 3.2 : 4.5) - (s.flags.supporterPlayed ? 2 : 0);
  return 2.5;
}

/** The Energy types the plan's main line (setup.ts, `load`) still needs on its Pokémon nearest its last attack. */
function loadNeeds(s: GameState, p: PlayerId): TypeLetter[] {
  const plan = planOf(s, p);
  if (!plan?.load || !plan.loadCost) return [];
  const lacks = inPlayOf(s.p[p]).filter(m => plan.load!.includes(card(s, m.stack[0]).n)).map(m => {
    const have = energyNames(s, m).map(n => energyType(n));
    // Each Energy pays for one of the cost's symbols (two Darkness for Night Joker).
    return plan.loadCost!.filter(t => { const i = have.indexOf(t); if (i >= 0) have.splice(i, 1); return i < 0; });
  }).filter(x => x.length);
  return lacks.sort((x, y) => x.length - y.length)[0] ?? [];
}

/** Copies of each card already chosen in the search being answered (cardValue counts them toward the plan). */
let picking: Record<string, number> = {};

/** The most opening-plan Basics one Trainer left in `p`'s deck could put into play (for a search that finds a Trainer). */
function trainerFill(s: GameState, p: PlayerId): number {
  const seen = new Set<string>();
  let most = 0;
  for (const u of s.p[p].deck) {
    const c = card(s, u);
    if (c.s !== 'T' || seen.has(c.n)) continue;
    seen.add(c.n);
    most = Math.max(most, planFill(s, p, c.t ?? ''));
  }
  return most;
}

/** How many symbols of `cost` the Energy `names` leave unpaid (typed symbols first, then Colorless). */
function missing(cost: string, names: string[]): number {
  const pool = names.map(n => energyType(n));
  let short = 0;
  for (const t of cost.split('').filter(t => t !== 'C')) { const i = pool.indexOf(t as never); if (i < 0) short++; else pool.splice(i, 1); }
  return short + Math.max(0, cost.split('').filter(t => t === 'C').length - pool.length);
}

/** The index of the option with the highest key (the first on a tie). */
function best(options: Option[], key: (o: Option) => number): number {
  let bi = 0, bk = -Infinity;
  options.forEach((o, i) => { const k = key(o); if (k > bk) { bk = k; bi = i; } });
  return bi;
}
