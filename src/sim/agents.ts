// Simple agents for the simulator: a uniform random one, and a scripted one that plays like a beginner (develop the
// board, then attack with the hardest-hitting attack). They are opponents and baselines for self-play, not the policy.
import { monCard, nameOf } from './engine';
import type { Choice, GameState, Option } from './types';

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
