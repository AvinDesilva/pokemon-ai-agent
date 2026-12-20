// Opening plans for the simulator's bots: the board each deck's real players build in their first turns, so the bots
// search and bench toward the same Pokémon (docs/simulator.md, "Setup plans"). A plan names Pokémon by their Basic, so
// a Beldum that has evolved into Metang still counts as one of the plan's Beldum.
import type { PokemonCard } from '../engine/cards';
import { benchMax, card } from './engine';
import type { GameState, Mon, PlayerId } from './types';

export interface SetupPlan {
  /** Cards that identify the deck: the plan applies to a player whose cards include all of them. */
  match: string[];
  /** Basic Pokémon wanted in play, by name, with copies: the board real players have after their second turn. */
  board: Record<string, number>;
  /** Extra Basics wanted against an opponent whose cards include one of `oppHas` (by name). */
  vs?: { oppHas: string[]; board: Record<string, number> }[];
  /** What the deck's players pick on winning the coin flip, where real games show a clear choice. */
  choose?: 'first' | 'second';
  /** Where the numbers come from. */
  source: string;
}

export const SETUP_PLANS: Record<string, SetupPlan> = {
  // 192 Excadrill sides in the 2026-10-14 to 12-13 train window: going second, turn 1 ends with 3 Beldum, 2 Drilbur and
  // Genesect ex in 40 of 152 (Beldum 147, Drilbur 130, Genesect ex 125 of 152); Petrel fetches Precious Trolley.
  excadrill: {
    match: ['Mega Excadrill ex', 'Genesect ex'],
    board: { Beldum: 3, Drilbur: 2, 'Genesect ex': 1 },
    // Second in 152 of 192: a Supporter (Petrel) on turn 1 and an evolution on turn 2.
    choose: 'second',
    source: 'train window 2026-10-14 to 12-13, 192 sides',
  },
};

const planCache = new WeakMap<GameState, (SetupPlan | null)[]>();
const ownNames = (s: GameState, p: PlayerId) => {
  const pl = s.p[p];
  const mons = [pl.active, ...pl.bench].filter((m): m is Mon => !!m);
  const uids = [...pl.deck, ...pl.hand, ...pl.prizes, ...pl.discard, ...mons.flatMap(m => [...m.stack, ...m.energy, ...(m.tool !== null ? [m.tool] : [])])];
  return new Set(uids.map(u => card(s, u).n));
};

/** The opening plan for `p`'s deck, or null when none fits. */
export function planOf(s: GameState, p: PlayerId): SetupPlan | null {
  let cached = planCache.get(s);
  if (!cached) planCache.set(s, (cached = [undefined as never, undefined as never]));
  if (cached[p] !== undefined) return cached[p];
  const names = ownNames(s, p);
  const found = Object.values(SETUP_PLANS).find(pl => pl.match.every(n => names.has(n))) ?? null;
  cached[p] = found;
  return found;
}

/** The Basics `p`'s plan wants in play against this opponent, with copies. */
function wanted(s: GameState, p: PlayerId): Record<string, number> {
  const plan = planOf(s, p);
  if (!plan) return {};
  const out = { ...plan.board };
  if (plan.vs?.length) {
    const theirs = ownNames(s, (1 - p) as PlayerId);
    for (const v of plan.vs) if (v.oppHas.some(n => theirs.has(n))) for (const [k, n] of Object.entries(v.board)) out[k] = Math.max(out[k] ?? 0, n);
  }
  return out;
}

/** How many more of the Basic `name` `p`'s plan wants: in play (by the Basic at the bottom of each stack) and in the hand count. */
export function planGap(s: GameState, p: PlayerId, name: string, extra: Record<string, number> = {}): number {
  const want = wanted(s, p)[name];
  if (!want) return 0;
  const pl = s.p[p];
  const have = [pl.active, ...pl.bench].filter((m): m is Mon => !!m).filter(m => card(s, m.stack[0]).n === name).length
    + pl.hand.filter(u => card(s, u).n === name).length + (extra[name] ?? 0);
  return Math.max(0, want - have);
}

/**
 * How many of the plan's missing Basics a Trainer could put on the Bench or into the hand now: "any number of Basic
 * Pokémon" (Precious Trolley), "up to 2 Basic Pokémon with 70 HP or less" (Buddy-Buddy Poffin), "a Pokémon" (Ultra Ball).
 */
export function planFill(s: GameState, p: PlayerId, text: string): number {
  const m = /Search your deck for (any number of|up to (\d+)|an?) (Basic )?Pokémon(?: with (\d+) HP or less)?/.exec(text);
  if (!m || /Rule Box/.test(text)) return 0;
  const max = m[1] === 'any number of' ? 5 : m[2] ? +m[2] : 1;
  const hp = m[4] ? +m[4] : Infinity;
  const pl = s.p[p];
  let n = 0;
  for (const name of Object.keys(wanted(s, p))) {
    const gap = planGap(s, p, name);
    if (!gap) continue;
    const inDeck = pl.deck.filter(u => { const c = card(s, u); return c.n === name && c.s === 'P' && (c as PokemonCard).hp <= hp; }).length;
    n += Math.min(gap, inDeck);
  }
  const room = benchMax(s, p) - pl.bench.length;
  return Math.min(n, max, /onto your Bench/.test(text) ? room : max);
}
