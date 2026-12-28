// Opening plans for the simulator's bots: the board each deck's real players build in their first turns, so the bots
// search and bench toward the same Pokémon (docs/simulator.md, "Opening plans"). A plan names Pokémon by the card they
// come into play as, so a Beldum that has evolved into Metang still counts as one of the plan's Beldum.
import { benchMax, card, seenMax } from './engine';
import { cardByKey, type PokemonCard, type TypeLetter } from '../engine/cards';
import type { GameState, Mon, PlayerId } from './types';

export interface SetupPlan {
  /** Cards that identify the deck: the plan applies to a player whose cards include all of them. */
  match: string[];
  /**
   * Pokémon wanted in play, most important first (searches take them in this order), by the name they come into play as (a Basic, or one an Ability benches from the hand like
   * Talonflame ex), with copies: the board real players have after their second turn.
   */
  board: Record<string, number>;
  /** Extra Pokémon wanted against an opponent whose cards include one of `oppHas` (by name). */
  vs?: { oppHas: string[]; board: Record<string, number> }[];
  /**
   * Pokémon kept in the Active Spot for an Ability (Mega Kangaskhan ex's Run Errand): it leads, isn't retreated until a
   * Benched attacker ranks higher, and takes its first Energy only when that Energy brings no planned attacker in play
   * closer to its attack.
   */
  engine?: string[];
  /**
   * Attackers in order of preference, each for the player's turns `from` to `to` (all turns when left out). The bot
   * attacks with the first ready one that Knocks Out, else with one inside its turn window, else with the hardest
   * hitter; an engine Pokémon, or any Pokémon the list leaves out, comes last among those that Knock Out.
   */
  attackers?: { name: string; from?: number; to?: number }[];
  /** Lines, by the Basic's name, that take an Energy their last Stage's attack still needs before any other Pokémon does. */
  load?: string[];
  /**
   * The Energy the `load` lines' last attack needs, a type once per Energy: the line takes Energy toward it from its
   * Basic on, and a search takes a type it still lacks ahead of a new Basic.
   */
  loadCost?: TypeLetter[];
  /**
   * A Pokémon that holds the Active Spot through the player's turn `to`, until the attacker `until` is ready (Budew's
   * Itchy Pollen stops the opponent's Items). Through turn `pays`, a Pokémon of the main line retreats for it even when that
   * costs its Energy.
   */
  hold?: { name: string; until: string; to: number; pays: number };
  /**
   * Pokémon that stay in the hand (from the opening set-up on) and out of searches, as each is one more Prize target on the
   * Bench: put down only against an Active weak to their type, when nothing else is on the Bench, or (Fezandipiti ex) to
   * draw after a Knock Out.
   */
  wait?: string[];
  /** Evolutions searched for ahead of the board's other Basics once two of what they evolve from, or the last, is down. */
  evolve?: string[];
  /**
   * A Stadium real players often hold back. Against a Pokémon in `into` (one it hinders), it is played on
   * `intoShare` of the turns the bot otherwise would, none before the player's turn `from`; against others on `share` of
   * them, `late` after turn 4.
   */
  stadium?: { name: string; into: string[]; from: number; intoShare: number; share: number; late: number };
  /** What the deck's players pick on winning the coin flip, where real games show a clear choice. */
  choose?: 'first' | 'second';
  /** Where the numbers come from. */
  source: string;
}

export const SETUP_PLANS: Record<string, SetupPlan> = {
  // Numbers: train-window sides of each deck (games 2026-10-14 to 12-13, train split, validation and engine-test games
  // left out), the board at the end of the player's second turn counted by line (a Drakloak counts as its Dreepy).
  // 434 sides. Turn 1: 2 to 3 Dreepy and Budew; turn 2: Drakloak on 82%, Dunsparce and Munkidori on about half.
  // All real Dragapult sides (676): Drakloak in play by turn 2 on 82% and Dragapult ex by turn 3 on 45%; of the
  // Energy put on the Dreepy line or Munkidori, Fire and Psychic go to the line (Munkidori mostly takes Darkness).
  dragapult: {
    match: ['Dragapult ex', 'Dreepy'],
    board: { Dreepy: 3, Budew: 1, Dunsparce: 1, Munkidori: 1 },
    // With Budew in play and no Dragapult ex holding Fire and Psychic, Budew ends the turn Active on 226 of 277 first
    // turns, 273 of 309 second and 125 of 155 third. When it is on the Bench behind an Active of the Dreepy line, they
    // retreat for it on 73% of first turns and 80% of second ones, Energy or not, and on 22% of third ones.
    load: ['Dreepy'],
    loadCost: ['R', 'P'],
    hold: { name: 'Budew', until: 'Dragapult ex', to: 3, pays: 2 },
    evolve: ['Drakloak', 'Dragapult ex'],
    source: 'train window, 434 sides',
  },
  // 228 sides. 2+ N's Zorua on turn 1, N's Zekrom (the attack Night Joker copies 463 of 520 times) on the Bench by turn
  // 2 on about 60% and by turn 3 on 80%, Pecharunt ex on half.
  zoroark: {
    match: ["N's Zoroark ex"],
    board: { "N's Zorua": 2, "N's Zekrom": 1, 'Pecharunt ex': 1 },
    // The Energy from the hand goes on the line (0.67 of the 0.68 a side attaches on turn 1), so N's Zoroark ex holds two
    // by turn 3 in 70% of games. N's PP Up goes on the line too (98% of 384).
    load: ["N's Zorua"],
    loadCost: ['D', 'D'],
    evolve: ["N's Zoroark ex"],
    source: 'train window, 228 sides',
  },
  // 89 sides. Grookey, Applin and Goldeen via Poffin on turn 1; Thwackey and Dipplin by turn 2. Went first in 67.
  festival: {
    match: ['Dipplin', 'Thwackey'],
    board: { Grookey: 2, Applin: 2, Goldeen: 1 },
    // By the end of turn 2 real players put about nine in ten Energy on these lines (Dipplin and Seaking have Festival
    // Lead), nearly none on Thwackey, Rellor or Shaymin; one pays for the attack.
    load: ['Applin', 'Goldeen'],
    loadCost: ['G'],
    evolve: ['Dipplin', 'Thwackey'],
    choose: 'first',
    source: 'train window, 89 sides',
  },
  // 216 sides. Going second, turn 1 is Ho-Oh, Latias, Kangaskhan and Talonflame (Cyrano); Talonflame ex and Mega
  // Rayquaza ex are the main attackers (312 and 223 attacks, Kangaskhan 74). Went second in 150.
  // Attacks: Mega Kangaskhan ex is a draw engine first (74 Rapid-Fire Combos in 1,114 turns, against 312 Talon Hunts
  // and 223 Storm Emeralds). The Energy from the hand skips an empty Kangaskhan while Talonflame ex or Mega Rayquaza ex
  // still lacks Energy (96% of 431); Talon Hunt on 93% of turns 1 to 3 with Talonflame ready; Kangaskhan attacks only
  // when its 200 Knocks Out or nothing else is ready (96% of its attacks). It pivots out for free (Latias ex).
  kangaskhanRayquaza: {
    match: ['Mega Rayquaza ex', 'Mega Kangaskhan ex'],
    board: { 'Mega Kangaskhan ex': 1, 'Latias ex': 1, "Ethan's Ho-Oh ex": 1, 'Talonflame ex': 1, 'Mega Rayquaza ex': 1 },
    engine: ['Mega Kangaskhan ex'],
    attackers: [{ name: 'Talonflame ex', to: 3 }, { name: 'Mega Rayquaza ex' }, { name: 'Talonflame ex' }, { name: "Ethan's Ho-Oh ex" }],
    // Legendary Pyroduct (Evolution Pokémon have no Abilities), with one of theirs to turn off. Against Festival and
    // Alakazam: played on none of 10 second turns, then on 15 of 34. Against every other deck: 52 of 251 turns up to turn 4,
    // 9 of 124 later. The bots did on about 40% of all such turns.
    // They hold it back, they don't lack it: with the card known to be in the hand (95 sides whose log shows their hand),
    // it was played on 0 of 7 turns 1 and 2 and 13 of 21 later ones against these Pokémon, and on 33 of 109 against others.
    stadium: { name: 'Legendary Pyroduct', into: ['Thwackey', 'Dipplin', 'Seaking', 'Kadabra', 'Alakazam', 'Dudunsparce'], from: 3, intoShare: 0.6, share: 0.4, late: 0.15 },
    choose: 'second',
    source: 'train window, 216 sides',
  },
  // 99 sides. Abra ×2 to 3 and Dunsparce on turn 1, Kadabra on 80% by turn 2. Went first in 72.
  alakazam: {
    match: ['Alakazam', 'Abra'],
    board: { Abra: 3, Dunsparce: 1 },
    load: ['Abra'],
    loadCost: ['P'],
    choose: 'first',
    // Battle Cage (no damage counters on Benched Pokémon from attacks and Abilities). Real players hold it back: 43 of 101
    // sides ever played one, 3 of them on turn 1 and 11 to 13 on each of turns 2 to 4; the bot played it on a third of its
    // first turns. Against Dragapult (Phantom Dive's counters) 5 of 12 sides had by turn 3.
    stadium: { name: 'Battle Cage', into: ['Dragapult ex', 'Drakloak', 'Dreepy'], from: 2, intoShare: 0.4, share: 0.25, late: 0.15 },
    source: 'train window, 99 sides',
  },
  // 192 sides. Going second, turn 1 ends with 3 Beldum, 2 Drilbur and Genesect ex in 40 of 152 (Beldum 147, Drilbur
  // 130, Genesect ex 125 of 152); Petrel fetches Precious Trolley. Went second in 152: Petrel on turn 1.
  excadrill: {
    match: ['Mega Excadrill ex', 'Genesect ex'],
    board: { Beldum: 3, Drilbur: 2, 'Genesect ex': 1 },
    // By the end of turn 2 the hand's Energy went on the Drilbur line 0.90 times a side, on Beldum or Metang 0.36 (nearly
    // all Active, to retreat); two Metal pay for Undermine, used on 30% of second turns. Metang came down 1.94 times.
    load: ['Drilbur'],
    loadCost: ['M', 'M'],
    evolve: ['Mega Excadrill ex', 'Metang'],
    choose: 'second',
    source: 'train window, 192 sides',
  },
  // 145 sides. Teal Mask Ogerpon ex, Mega Kangaskhan ex and Latias ex by turn 2. Against Dragapult, Lillie's Clefairy ex
  // (Fairy Zone: Dragons weak to Psychic) used Full Moon Rondo 17 times in 21 games and Knocked Out 11 of the 14
  // Dragapult ex lost, so it is wanted against a deck with Dragon Pokémon.
  kangaskhanOgerpon: {
    match: ['Teal Mask Ogerpon ex', 'Mega Kangaskhan ex'],
    // Teal Mask Ogerpon ex: 0.80 a side played on turn 1 and 1.09 by turn 2, besides any in the opening hand. Each one is an
    // Energy and a card a turn (Teal Dance).
    board: { 'Mega Kangaskhan ex': 1, 'Latias ex': 1, 'Teal Mask Ogerpon ex': 2, 'Talonflame ex': 1 },
    vs: [{ oppHas: ['Dragapult ex', 'Drakloak', 'Dreepy'], board: { "Lillie's Clefairy ex": 1 } }],
    // Kangaskhan leads and walls here too (Active at the end of 74% of the turns before another Pokémon's first
    // attack, 29% of that early Energy), but it is also a real attacker (84 Rapid-Fire Combos in 712 turns, the most
    // used attack). Real players attack with it only when its 200 Knocks Out or nothing else is ready (92%), and Full
    // Moon Rondo Knocked Out on 91% of the turns it could (21 of 21 against Dragapult). An earlier engine rule (no Energy
    // while any planned attacker lacked some) took the bots from 44% to 32% pooled. Under the current rule, naming it
    // costs about a point (43% against 44% without, heuristic bots, 300 games a pair, PR 100).
    engine: ['Mega Kangaskhan ex'],
    // By the end of turn 2 real players have one in play on: Wellspring 26% of sides, Fezandipiti ex 25%, Raging Bolt ex
    // 18%, the other three 3% each. After turn 1 the bots had 14 to 18% of each, whatever they faced (99 sides of the same list).
    // Raging Bolt ex is a Dragon type, and nothing in the simulator's decks is weak to it, so it only reaches an empty Bench.
    // Letting it down freely didn't help (Scratchy's review of PR 156).
    wait: ['Iron Leaves ex', 'Koraidon ex', 'Chien-Pao', 'Raging Bolt ex', 'Wellspring Mask Ogerpon ex', 'Fezandipiti ex'],
    attackers: [{ name: "Lillie's Clefairy ex" }, { name: 'Teal Mask Ogerpon ex' }, { name: 'Wellspring Mask Ogerpon ex' }, { name: 'Talonflame ex' }],
    source: 'train window, 145 sides',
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

/**
 * The plan is for the opening: through the player's third turn. Later, a Basic it named that was Knocked Out is not
 * put down again just because the plan named it (a Budew benched every turn is a Prize every turn).
 */
export const PLAN_TURNS = 3;
export const ownTurn = (s: GameState, p: PlayerId) => (s.turn === 0 ? 0 : Math.ceil((s.turn - (p === s.first ? 0 : 1)) / 2));

/** The Pokémon `p`'s plan wants in play against this opponent, with copies. */
function wanted(s: GameState, p: PlayerId): Record<string, number> {
  const plan = planOf(s, p);
  if (!plan || ownTurn(s, p) > PLAN_TURNS) return {};
  const out = { ...plan.board };
  if (plan.vs?.length) {
    // Only what the opponent has shown (in play, discarded, revealed): a real player can't see their deck or hand.
    const theirs = new Set(Object.keys(seenMax(s, (1 - p) as PlayerId)).map(k => cardByKey(k)?.n));
    for (const v of plan.vs) if (v.oppHas.some(n => theirs.has(n))) for (const [k, n] of Object.entries(v.board)) out[k] = Math.max(out[k] ?? 0, n);
  }
  return out;
}

/**
 * How much `p`'s plan prefers attacking with `name` now: 0 for an engine Pokémon, higher for earlier attackers in the
 * list (in their turns), 1 for any other; null when the plan has no attacker list.
 */
export function attackPref(s: GameState, p: PlayerId, name: string): number | null {
  const plan = planOf(s, p);
  if (!plan?.attackers) return null;
  if (plan.engine?.includes(name)) return 0;
  const t = ownTurn(s, p);
  const i = plan.attackers.findIndex(a => a.name === name && (a.from ?? 1) <= t && t <= (a.to ?? Infinity));
  return i < 0 ? 1 : 2 + plan.attackers.length - i;
}
/** Whether `name` leads `p`'s attacks in this turn by a turn window (Talonflame ex on turns 1 to 3), damage aside. */
export function attackWindow(s: GameState, p: PlayerId, name: string): boolean {
  const t = ownTurn(s, p);
  return !!planOf(s, p)?.attackers?.some(a => a.name === name && (a.from !== undefined || a.to !== undefined) && (a.from ?? 1) <= t && t <= (a.to ?? Infinity));
}

/** Whether `name` is an engine Pokémon of `p`'s plan. */
export const isEngine = (s: GameState, p: PlayerId, name: string) => !!planOf(s, p)?.engine?.includes(name);
/** The attackers `p`'s plan names. */
export const plannedAttackers = (s: GameState, p: PlayerId) => new Set((planOf(s, p)?.attackers ?? []).map(a => a.name));

/** How early `name` comes in `p`'s plan: 1 for the first entry, less for later ones, 0 when the plan doesn't name it. */
export function planRank(s: GameState, p: PlayerId, name: string): number {
  const names = Object.keys(wanted(s, p));
  const i = names.indexOf(name);
  return i < 0 ? 0 : 1 - i / names.length;
}

/**
 * How many more of `name` `p`'s plan wants: in play (by the card at the bottom of each stack) and, unless `hand` is false
 * (benching from the hand, where the card itself is one of them), in the hand count.
 */
export function planGap(s: GameState, p: PlayerId, name: string, extra: Record<string, number> = {}, hand = true): number {
  const want = wanted(s, p)[name];
  if (!want) return 0;
  const pl = s.p[p];
  const have = [pl.active, ...pl.bench].filter((m): m is Mon => !!m).filter(m => card(s, m.stack[0]).n === name).length
    + (hand ? pl.hand.filter(u => card(s, u).n === name).length : 0) + (extra[name] ?? 0);
  return Math.max(0, want - have);
}

/**
 * How many of the plan's missing Pokémon a Trainer could put on the Bench or into the hand now: "any number of Basic
 * Pokémon" (Precious Trolley), "up to 2 Basic Pokémon with 70 HP or less" (Buddy-Buddy Poffin), "up to 3 Pokémon ex"
 * (Cyrano), "a Pokémon" (Ultra Ball), one without a Rule Box (Poké Pad).
 */
export function planFill(s: GameState, p: PlayerId, text: string): number {
  const m = /Search your deck for (any number of|up to (\d+)|an?) (Basic )?Pokémon( ex)?(?: with (\d+) HP or less)?/.exec(text);
  if (!m) return 0;
  const max = m[1] === 'any number of' ? 5 : m[2] ? +m[2] : 1;
  const hp = m[5] ? +m[5] : Infinity;
  const fits = (c: PokemonCard) => c.hp <= hp && (!m[3] || c.st === 0) && (!m[4] || / ex$/.test(c.n))
    && (!/doesn't have a Rule Box/.test(text) || !/ ex$/.test(c.n));
  const pl = s.p[p];
  let n = 0;
  for (const name of Object.keys(wanted(s, p))) {
    const gap = planGap(s, p, name);
    if (!gap) continue;
    const inDeck = pl.deck.filter(u => { const c = card(s, u); return c.n === name && c.s === 'P' && fits(c as PokemonCard); }).length;
    n += Math.min(gap, inDeck);
  }
  const room = benchMax(s, p) - pl.bench.length;
  return Math.min(n, max, /onto your Bench/.test(text) ? room : max);
}
