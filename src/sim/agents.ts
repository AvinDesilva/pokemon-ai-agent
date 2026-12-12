// Simple agents for the simulator: a uniform random one, and a scripted one that plays like a beginner (develop the
// board, then attack with the hardest-hitting attack). They are opponents and baselines for self-play, not the policy.
import { energyType, type Attack } from '../engine/cards';
import { ATTACKS, canPayAttack, energyNames, hpOf, retreatCost, monAt, monCard, nameOf, opp, ownerOf } from './engine';
import type { Choice, GameState, Mon, Option } from './types';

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

/** An attack's damage as printed (Night Joker as a strong copied attack; "does N damage to 1 of" from the text). */
const printed = (atk: Attack) => (atk.n === 'Night Joker' ? 120 : parseInt(atk.d, 10) || parseInt(/does (\d+) damage/.exec(atk.t ?? '')?.[1] ?? '', 10) || 0);
const weakTo = (s: GameState, by: Mon, m: Mon | null | undefined) => (m && monCard(s, m).w === monCard(s, by).ty ? 2 : 1);
/** The most damage `m` can do with the Energy it has now (to `def`, with Weakness). */
const ready = (s: GameState, m: Mon, def?: Mon | null) => {
  const p = ownerOf(s, m);
  return Math.max(0, ...monCard(s, m).at.filter(a => canPayAttack(s, m, a) && (ATTACKS[a.n]?.canUse?.(s, p) ?? true)).map(a => printed(a) * weakTo(s, m, def)));
};
const potential = (s: GameState, m: Mon) => Math.max(0, ...monCard(s, m).at.map(printed));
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
    const koable = (m: Mon) => !!active && ready(s, active, m) >= hpLeft(s, m);
    const score = (o: Option): number => {
      const [a] = o.v;
      const label = o.label;
      if (a === 0) return 0;
      if (a === 7 || a === 9) {
        const atk = a === 7 ? monCard(s, active!).at[o.v[1]] : monCard(s, pl.bench[o.v[1]]).at[o.v[2]];
        const dmg = (printed(atk) || 30) * (active ? weakTo(s, active, def) : 1);
        return 50 + Math.min(dmg, def ? hpLeft(s, def) : dmg) / 10 + (def && dmg >= hpLeft(s, def) ? 20 : 0);
      }
      if (a === 2) return 100;
      if (a === 8) return 85;
      if (a === 6 && /Solar Transfer/.test(label)) {
        const benchGrass = pl.bench.some(m => m.energy.some(u => nameOf(s, u) === 'Basic Grass Energy'));
        return !canAttack && benchGrass ? 95 : -1;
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
      if (a === 5) { // retreat for a Benched Pokémon that hits harder now
        const now = active ? ready(s, active, def) : 0;
        const bench = Math.max(0, ...pl.bench.map(m => ready(s, m, def)));
        if (bench > now) return 99;
        return !canAttack && pl.bench.some(m => potential(s, m) > (active ? potential(s, active) : 0)) ? 40 : -1;
      }
      return 1;
    };
    const scored = c.options.map((o, i) => ({ i, k: score(o) }));
    const top = Math.max(...scored.map(x => x.k));
    const pool = scored.filter(x => x.k === top);
    return [pool[Math.floor(seeded(seed + s.turn * 131 + c.options.length)() * pool.length)].i];
  };
};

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
