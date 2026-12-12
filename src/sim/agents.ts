// Simple agents for the simulator: a uniform random one, and a scripted one that plays like a beginner (develop the
// board, then attack with the hardest-hitting attack). They are opponents and baselines for self-play, not the policy.
import { cardByKey, energyType, type Attack, type PokemonCard } from '../engine/cards';
import { ATTACKS, card, canPayAttack, energyNames, hpOf, retreatCost, monAt, monCard, monName, nameOf, opp, ownerOf } from './engine';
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
const printedOf = (atk: Attack) => {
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
  const pl = s.p[p];
  const was = pl.active;
  const i = pl.bench.indexOf(m);
  if (i >= 0) { if (was) pl.bench[i] = was; else pl.bench.splice(i, 1); pl.active = m; }
  const rng = s.rng, coins = s.coins?.slice(), short = s.coinsShort;
  try {
    return base(s, p, atk);
  } finally {
    s.rng = rng; if (coins) s.coins = coins; s.coinsShort = short;
    if (i >= 0) { pl.active = was; if (was) pl.bench[i] = m; else pl.bench.splice(i, 0, m); }
  }
}
/** Night Joker copies a Benched N's Pokémon's attack: worth the best of those. */
const jokerBest = (s: GameState, p: PlayerId) =>
  Math.max(0, ...s.p[p].bench.filter(m => monName(s, m).startsWith("N's ")).flatMap(m => monCard(s, m).at.filter(a => a.n !== 'Night Joker').map(printedOf)));
/** What Night Joker could copy once the N's Pokémon still in the deck or hand are benched (for planning, not now). */
const jokerLater = (s: GameState, p: PlayerId) => {
  const pl = s.p[p];
  return Math.max(jokerBest(s, p), ...[...pl.deck, ...pl.hand].map(u => card(s, u)).filter((c): c is PokemonCard => c.s === 'P' && c.n.startsWith("N's ") && c.st === 0).flatMap(c => c.at.map(printedOf)));
};
let ctx: { s: GameState; p: PlayerId } | undefined;
const printed = (atk: Attack) => (atk.n === 'Night Joker' ? (ctx ? jokerBest(ctx.s, ctx.p) : 0) : printedOf(atk));
const weakTo = (s: GameState, by: Mon, m: Mon | null | undefined) => (m && monCard(s, m).w === monCard(s, by).ty ? 2 : 1);
/** The most damage `m` can do with the Energy it has now (to `def`, with Weakness). */
const ready = (s: GameState, m: Mon, def?: Mon | null) => {
  const p = ownerOf(s, m);
  return Math.max(0, ...monCard(s, m).at.filter(a => canPayAttack(s, m, a) && (ATTACKS[a.n]?.canUse?.(s, p) ?? true)).map(a => damageNow(s, p, m, a) * weakTo(s, m, def)));
};
/** The best printed attack in a Pokémon's line from here: its own, or a card of its owner's that evolves from it. */
const potential = (s: GameState, m: Mon) => {
  const p = ownerOf(s, m);
  return linePotential(s, p, monName(s, m), Math.max(0, ...monCard(s, m).at.map(a => (a.n === 'Night Joker' ? jokerLater(s, p) : Math.max(printed(a), damageNow(s, p, m, a))))));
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
        up = Math.max(up, linePotential(s, p, pc.n, Math.max(0, ...pc.at.map(printed)), depth + 1));
      }
    }
    cache.set(key, up);
  }
  return Math.max(own, up);
}
const hpLeft = (s: GameState, m: Mon) => hpOf(s, m) - m.dmg;
const prizeOf = (s: GameState, m: Mon) => monCard(s, m).pv ?? 1;
/** How good `m` is as the Active Pokémon against `def`. */
const asActive = (s: GameState, m: Mon, def: Mon | null | undefined) => ready(s, m, def) * 10 + potential(s, m) + hpLeft(s, m) / 100;
const GUSTS = /Boss's Orders|Prime Catcher|Counter Catcher|Pokémon Catcher/;

export const heuristicAgent = (seed: number): Agent => {
  const fallback = scriptedAgent(seed);
  return (s, c) => {
    const p = c.player;
    const pl = s.p[p];
    const def = s.p[opp(p)].active;
    ctx = { s, p };
    // Night Joker: copy the hardest-hitting attack.
    if (c.kind === 'copy') return [best(c.options, o => printedOf(monCard(s, pl.bench[o.v[0]]).at[o.v[1]]))];
    // Start with a Pokémon worth few Prizes that retreats cheaply: the attackers stay safe on the Bench.
    if (c.kind === 'setupActive') return [best(c.options, o => { const pc = card(s, o.v[0]) as PokemonCard; return -10 * (pc.pv ?? 1) - pc.rc; })];
    // A Tool goes on the Active Pokémon if it can attack, else on the hardest hitter.
    if (c.kind === 'tool') return [best(c.options, o => { const m = monAt(pl, o.v[0])!; return potential(s, m) + (o.v[0] < 0 && ready(s, m, def) > 0 ? 1000 : 0); })];
    // Discards (Ultra Ball, Trade): the least useful cards.
    if (c.kind === 'discard' && c.options.length && c.options.every(o => o.v.length === 1)) {
      return c.options.map((o, i) => ({ i, k: cardValue(s, p, o.v[0]) })).sort((x, y) => x.k - y.k).slice(0, Math.max(c.min, Math.min(c.max, c.min))).map(x => x.i);
    }
    // Searches and recoveries: take as much as allowed, the most useful cards first.
    if ((c.kind === 'search' || c.kind === 'recover') && c.options.length && typeof c.options[0].v[0] === 'number' && c.options.every(o => o.v.length === 1)) {
      const want = c.kind === 'recover' ? c.max : Math.max(c.min, c.max);
      return c.options.map((o, i) => ({ i, k: cardValue(s, p, o.v[0]) })).sort((x, y) => y.k - x.k).slice(0, want).map(x => x.i);
    }
    // Who goes into the Active Spot: the strongest Pokémon ready to attack.
    if (c.kind === 'promote' || c.kind === 'retreatTo' || (c.kind === 'target' && c.owner === p && /Switch|switch|Active/.test(c.prompt))) {
      return [best(c.options, o => asActive(s, pl.bench[o.v[0]] ?? monAt(pl, o.v[0])!, def))];
    }
    // Their Pokémon to gust or to damage: one this attack (or the Active's best attack) Knocks Out, most Prizes first.
    if (c.kind === 'target' && c.owner === opp(p) && c.options.length) {
      const o = s.p[opp(p)];
      const n = /(\d+) damage/.exec(c.prompt)?.[1];
      return [best(c.options, x => {
        const m = monAt(o, x.v[0])!;
        const dmg = n ? +n : pl.active ? ready(s, pl.active, m) : 0;
        return (dmg >= hpLeft(s, m) ? 1000 * prizeOf(s, m) : 0) - hpLeft(s, m) / 10;
      })];
    }
    if (c.kind !== 'main') return fallback(s, c);
    const lowDeck = pl.deck.length < 12;
    const active = pl.active;
    const canAttack = c.options.some(o => o.v[0] === 7);
    const switchFirst = c.options.some(o => o.v[0] === 5) && Math.max(0, ...pl.bench.map(m => ready(s, m, def))) > (active ? ready(s, active, def) : 0);
    const koable = (m: Mon) => !!active && ready(s, active, m) >= hpLeft(s, m);
    const score = (o: Option): number => {
      const [a] = o.v;
      const label = o.label;
      if (a === 0) return 0;
      if (a === 7 || a === 9) {
        if (switchFirst) return 10; // retreat first, then attack with the stronger Pokémon
        const atk = a === 7 ? monCard(s, active!).at[o.v[1]] : monCard(s, pl.bench[o.v[1]]).at[o.v[2]];
        const dmg = (a === 7 && active ? damageNow(s, p, active, atk) : printed(atk)) * (active ? weakTo(s, active, def) : 1);
        return 50 + Math.min(dmg, def ? hpLeft(s, def) : dmg) / 10 + (def && dmg >= hpLeft(s, def) ? 20 : 0);
      }
      if (a === 2) return 100;
      if (a === 8) return 85;
      if (a === 6 && /Solar Transfer/.test(label)) {
        const benchGrass = pl.bench.some(m => m.energy.some(u => nameOf(s, u) === 'Basic Grass Energy'));
        return !canAttack && benchGrass ? 95 : -1;
      }
      if (a === 6) { // Abilities that switch your Active (Subjugating Chains): only to get a stuck Active out
        const ab = (monCard(s, monAt(pl, o.v[1])!).ab ?? [])[o.v[2]];
        if (ab && /switch/i.test(ab.t) && !/opponent's/i.test(ab.t)) return !canAttack && pl.bench.some(m => ready(s, m, def) > 0) ? 45 : -1;
      }
      if (a === 6) return lowDeck && /Trade|Run Away Draw|Recon/.test(label) ? -1 : 90;
      if (a === 1) return pl.bench.length >= 4 ? -1 : 80;
      if (a === 3) { // Energy: toward the hardest-hitting attacker it helps pay for; the Active first if it then can attack
        const m = monAt(pl, o.v[2])!;
        const top = monCard(s, m).at.reduce((x, y) => (printed(y) > printed(x) ? y : x));
        const before = missing(top.c, energyNames(s, m));
        m.energy.push(o.v[1]);
        const after = missing(top.c, energyNames(s, m));
        const now = ready(s, m, def);
        m.energy.pop();
        if (o.v[2] < 0 && !canAttack && now > 0 && !pl.bench.some(b => ready(s, b, def) > 0)) return 79;
        if (after < before) return 72 + potential(s, m) / 1000 + 0.01 / Math.max(1, after) + (o.v[2] < 0 ? 0.0001 : 0);
        // A stuck Active (can't attack, can't pay to retreat) takes Energy to get out.
        if (o.v[2] < 0 && !canAttack && active && active.energy.length < retreatCost(s, active)) return 71;
        return 55;
      }
      if (a === 4) {
        if (/Lillie|Judge|Unfair Stamp/.test(label) && (lowDeck || pl.hand.length >= 6)) return -1;
        if (GUSTS.test(label)) return canAttack && s.p[opp(p)].bench.some(koable) ? 65 : -1;
        return 60;
      }
      if (a === 5) { // retreat (after developing) for a Benched Pokémon that hits harder now
        if (switchFirst) return 49;
        // Or, when the Active can't attack, for one that one more Energy would let attack.
        const close = (m: Mon) => { const top = monCard(s, m).at.reduce((x, y) => (printed(y) > printed(x) ? y : x)); return missing(top.c, energyNames(s, m)) <= 1; };
        return !canAttack && pl.bench.some(m => close(m) && potential(s, m) > (active ? potential(s, active) : 0)) ? 40 : -1;
      }
      return 1;
    };
    const scored = c.options.map((o, i) => ({ i, k: score(o) }));
    const top = Math.max(...scored.map(x => x.k));
    const pool = scored.filter(x => x.k === top);
    return [pool[Math.floor(seeded(seed + s.turn * 131 + c.options.length)() * pool.length)].i];
  };
};

/** How much a card is worth taking into the hand now (searches, recoveries). */
function cardValue(s: GameState, p: PlayerId, uid: number): number {
  const c = card(s, uid);
  const pl = s.p[p];
  const inPlayNames = new Set([pl.active, ...pl.bench].filter((m): m is Mon => !!m).map(m => monName(s, m)));
  const inHand = (ok: (x: ReturnType<typeof card>) => boolean) => pl.hand.some(u => u !== uid && ok(card(s, u)));
  if (c.s === 'P') {
    const pc = c as PokemonCard;
    if (pc.st > 0) return inPlayNames.has(pc.ef ?? '') ? 5 + linePotential(s, p, pc.n, Math.max(0, ...pc.at.map(printed))) / 1000 : 2;
    return pl.bench.length < 5 ? 3 + linePotential(s, p, pc.n, Math.max(0, ...pc.at.map(printed))) / 1000 : 0.5;
  }
  if (c.s === 'E') return inHand(x => x.s === 'E') ? 1.5 : 4;
  if (c.s === 'T' && c.k === 'Supporter') return inHand(x => x.s === 'T' && x.k === 'Supporter') ? 3.2 : 4.5;
  return 2.5;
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
