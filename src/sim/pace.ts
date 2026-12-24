// How soon a deck gets going, in real games and in the simulator's: the share of its sides that, by the end of their own
// third turn, had an attacker ready, had attacked with one, and had taken a Knock Out (docs/simulator.md, "The gate").
// Win rates alone can match for the wrong reasons, so the gate checks this too. Turns 2 to 4 are where real play and the
// bots' can be compared: later, real games end by concession and the bots play on.
import { canPay, cardByKey, energyType, type PokemonCard, type TypeLetter } from '../engine/cards';
import { DECKS } from './decks';
import { monName, nameOf } from './engine';
import type { GameState, PlayerId } from './types';

/** The player's own turn the shares are counted to. */
export const PACE_TURN = 3;
/** How far the bots' share may be from real players' (Avin, 2026-12-24: 10 points). */
export const PACE_GAP = 0.1;

/**
 * The attacks each deck's real players win with, from what they used in the train window (`scripts/sim-pace.ts` prints the
 * counts). Stalling attacks (Budew's Itchy Pollen) and fallbacks (N's Zorua's Scratch) are left out: they say nothing
 * about how soon the deck gets going.
 */
export const PACE_ATTACKERS: Record<string, Record<string, string[]>> = {
  dragapult: { 'Dragapult ex': ['Phantom Dive'] },
  zoroark: { "N's Zoroark ex": ['Night Joker'] },
  festival: { Dipplin: ['Do the Wave'], Seaking: ['Rapid Draw'] },
  kangaskhanRayquaza: { 'Talonflame ex': ['Talon Hunt'], 'Mega Rayquaza ex': ['Storm Emerald'], 'Mega Kangaskhan ex': ['Rapid-Fire Combo'], "Ethan's Ho-Oh ex": ['Shining Feathers'] },
  alakazam: { Alakazam: ['Powerful Hand'] },
  excadrill: { 'Mega Excadrill ex': ['Undermine', 'Maximum Drilling'], Metagross: ['Metallic Hammer'], 'Genesect ex': ['Protect Charge'] },
  kangaskhanOgerpon: { 'Mega Kangaskhan ex': ['Rapid-Fire Combo'], "Lillie's Clefairy ex": ['Full Moon Rondo'], 'Talonflame ex': ['Talon Hunt'], 'Teal Mask Ogerpon ex': ['Myriad Leaf Shower'], 'Wellspring Mask Ogerpon ex': ['Torrential Pump'] },
};

export const PACE_MARKS = ['ready', 'attacked', 'ko'] as const;
export type PaceMark = (typeof PACE_MARKS)[number];
/** Real games in the data all last six game turns, three a side (fullbench keeps no shorter ones), so only such games count. */
const MIN_GAME_TURNS = 2 * PACE_TURN;
/** Sides that played their third turn, and how many of them had reached each mark by its end. */
export interface PaceCount { sides: number; ready: number; attacked: number; ko: number }
export const noPace = (): PaceCount => ({ sides: 0, ready: 0, attacked: 0, ko: 0 });
export function addPace(a: PaceCount, b: PaceCount): PaceCount {
  a.sides += b.sides;
  for (const m of PACE_MARKS) a[m] += b[m];
  return a;
}

/** What a Special Energy counts as here, by the name of a Basic Energy (unlisted: Colorless). */
const PROVIDES: Record<string, string> = { 'Growing Grass Energy': 'Grass Energy', 'Telepathic Psychic Energy': 'Psychic Energy' };
/** Whether these Energy pay `cost`, read the same way for a log's board and the simulator's; Prism Energy is any type on a Basic. */
export function paysFor(cost: string, energies: string[], basic: boolean): boolean {
  const any = basic ? energies.filter(e => e === 'Prism Energy').length : 0;
  const pool = energies.filter(e => !basic || e !== 'Prism Energy').map(e => PROVIDES[e] ?? e);
  // Each any-type Energy pays for the first typed Energy the others can't.
  let need = cost, left = any;
  for (const t of [...cost].filter(x => x !== 'C')) {
    const short = [...need].filter(x => x === t).length > pool.filter(e => energyType(e) === (t as TypeLetter)).length;
    if (short && left > 0) { need = need.replace(t, ''); left--; }
  }
  return canPay(need, [...pool, ...Array<string>(left).fill('Prism Energy')]);
}

/** A deck's main attackers as its simulator list prints them (other cards share some names, such as Dipplin). */
const attackersOf = (deck: string) => new Map(Object.entries(PACE_ATTACKERS[deck] ?? {}).flatMap(([name, attacks]) => {
  const c = (DECKS[deck] ?? []).map(k => cardByKey(k)).find((x): x is PokemonCard => x?.s === 'P' && x.n === name);
  return c ? [[name, { basic: c.st === 0, costs: c.at.filter(a => attacks.includes(a.n)).map(a => a.c) }] as const] : [];
}));

/** Follows one side of a game and keeps the marks it reached by the end of its third turn. */
export class PaceSide {
  private readonly hit = { ready: false, attacked: false, ko: false };
  private turns = 0;
  private readonly deck: string;
  private readonly attackers: ReturnType<typeof attackersOf>;
  constructor(deck: string) { this.deck = deck; this.attackers = attackersOf(deck); }
  private get open() { return this.turns > 0 && this.turns <= PACE_TURN; }
  /** This side's own turn number, as far as the game got. */
  turn(n: number) { this.turns = Math.max(this.turns, n); }
  /** A Pokémon this side has in play during its own turn, with the names of its Energy. */
  mon(name: string, energies: string[]) {
    if (!this.open || this.hit.ready) return;
    const a = this.attackers.get(name);
    if (a?.costs.some(c => paysFor(c, energies, a.basic))) this.hit.ready = true;
  }
  /** An attack this side used; one with a main attacker also shows it was ready (a cost may have been cut). */
  attack(name: string, attack: string) {
    if (this.open && PACE_ATTACKERS[this.deck]?.[name]?.includes(attack)) this.hit.ready = this.hit.attacked = true;
  }
  /** One of the other side's Pokémon was Knocked Out during this side's turn. */
  ko() { if (this.open) this.hit.ko = true; }
  count(): PaceCount {
    if (this.turns < PACE_TURN) return noPace();
    return { sides: 1, ready: +this.hit.ready, attacked: +this.hit.attacked, ko: +this.hit.ko };
  }
}

/** Follows both sides of a simulated game: call `before` with each decision's picks, before the step that applies them. */
export class PaceGame {
  private readonly sides: [PaceSide, PaceSide];
  constructor(deckA: string, deckB: string) { this.sides = [new PaceSide(deckA), new PaceSide(deckB)]; }
  before(s: GameState, picks: number[]) {
    if (s.turn < 1) return;
    this.kos(s);
    const c = s.pending;
    if (c?.kind !== 'main') return;
    const p = c.player, side = this.sides[p], pl = s.p[p];
    side.turn(ownTurn(s, p));
    for (const m of [pl.active, ...pl.bench]) if (m) side.mon(monName(s, m), m.energy.map(u => nameOf(s, u)));
    const attack = /^Attack: (.+)$/.exec(c.options[picks[0]]?.label ?? '')?.[1];
    if (attack && pl.active) side.attack(monName(s, pl.active), attack);
  }
  /** Knock Outs since the last look. */
  private kos(s: GameState) {
    for (const p of [0, 1] as const) {
      const at = s.p[1 - p].koTurn;
      if (at > 0 && turnPlayer(s, at) === p && (at + 1 >> 1) <= PACE_TURN) this.sides[p].ko();
    }
  }
  /** Both sides' marks, once the game is over. */
  counts(s: GameState): [PaceCount, PaceCount] {
    this.kos(s);
    return s.turn < MIN_GAME_TURNS ? [noPace(), noPace()] : [this.sides[0].count(), this.sides[1].count()];
  }
}
/** Whose turn game turn `t` was, and which of player `p`'s own turns this is. */
const turnPlayer = (s: GameState, t: number): PlayerId => (t % 2 === 1 ? s.first : s.first === 0 ? 1 : 0);
const ownTurn = (s: GameState, p: PlayerId) => (p === s.first ? s.turn + 1 >> 1 : s.turn >> 1);

/** Real sides in the train window (2026-10-14 to 12-13), made by `scripts/sim-pace.ts`. */
export const REAL_PACE: Record<string, PaceCount> = {
  dragapult: { sides: 434, ready: 175, attacked: 144, ko: 163 },
  zoroark: { sides: 233, ready: 176, attacked: 153, ko: 147 },
  festival: { sides: 90, ready: 71, attacked: 71, ko: 61 },
  kangaskhanRayquaza: { sides: 221, ready: 194, attacked: 188, ko: 168 },
  alakazam: { sides: 101, ready: 70, attacked: 65, ko: 63 },
  excadrill: { sides: 195, ready: 162, attacked: 155, ko: 159 },
  kangaskhanOgerpon: { sides: 99, ready: 78, attacked: 74, ko: 78 },
};
