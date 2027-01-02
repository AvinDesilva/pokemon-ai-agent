// What the last open Bench spot is worth (docs/bench-room-value.md), measured with the simulator's bots the way the Item
// lock was (itemLock.ts). Each time a bot ends its turn with exactly one spot open, the game is copied as the opponent's
// turn begins and the copies are played out by the same bots on the same shuffles:
//   - open: as it happened;
//   - full: the spot is gone, as if a Pokémon that never does anything stood in it (GameState.benchCut);
//   - fill: the spot is taken by one of the Basic Pokémon left in the player's deck, picked at random, but never one worth
//     keeping the spot for (benchCaller): what Buddy-Buddy Poffin's last pick does, at no cost in cards;
//   - prize: as `open`, but that player has also just taken one Prize card.
// open − full is what being able to use the spot at all adds to the chance to win. fill − open is what a player gains (or,
// if keeping room matters more, loses) by filling it with an ordinary Pokémon now. prize − open is what a Prize card adds from the same positions.
import { cardByKey } from '../engine/cards';
import { benchCaller } from '../engine/effects';
import { heuristicAgent } from './agents';
import { benchMax, newMon } from './engine';
import { newGame, step } from './index';
import { lockValue, playOn, withPrize, type Estimate } from './itemLock';
import type { GameState, PlayerId } from './types';

export interface RoomEvent {
  /** Which game it came from: margins are taken over games. */
  game: number;
  /** The player's own turn number that ended with one spot open. */
  turn: number;
  /** Pokémon worth a spot later (benchCaller) that they haven't put down: in the deck or the Prize cards, and in hand. */
  hidden: string[]; held: string[];
  /** Other Basic Pokémon still to come (deck, Prize cards and hand). */
  basics: number;
  /** The player's result in each copy: 1 win, 0 loss, 0.5 draw. */
  open: number; full: number; prize: number;
  /** As above for the spot filled, and with which Pokémon. Absent when the deck holds none. */
  fill?: number; filler?: string;
}

/** A copy in which player `p` has one Bench spot fewer for the rest of the game. */
export function withoutSpot(s: GameState, p: PlayerId): GameState {
  const d = structuredClone(s);
  const cut: [number, number] = [...(d.benchCut ?? [0, 0])];
  cut[p]++;
  return Object.assign(d, { benchCut: cut });
}

/** A copy in which one of `p`'s Basic Pokémon (never a benchCaller) has gone from the deck to the Bench. Null without one. */
export function withFiller(s: GameState, p: PlayerId, seed: number): { s: GameState; filler: string } | null {
  const nameAt = (u: number) => { const c = cardByKey(s.keys[u]); return c?.s === 'P' && c.st === 0 && !benchCaller(c.n) ? c.n : null; };
  const names = [...new Set(s.p[p].deck.flatMap(u => nameAt(u) ?? []))].sort();
  if (!names.length) return null;
  const filler = names[(Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d) >>> 8) % names.length];
  const d = structuredClone(s), pl = d.p[p];
  const [uid] = pl.deck.splice(pl.deck.findIndex(u => nameAt(u) === filler), 1);
  // It came down on the turn just ended.
  pl.bench.push({ ...newMon(d, uid), playedTurn: s.turn - 1 });
  return { s: d, filler };
}

/** One game between two lists; an event for each turn `player` ends with one Bench spot open and the game still going. */
export function roomEvents(deckA: string[], deckB: string[], seed: number, player: PlayerId): RoomEvent[] {
  const s = newGame({ deckA, deckB, seed });
  const agents = [heuristicAgent(seed * 2 + 1), heuristicAgent(seed * 2 + 2)];
  const out: RoomEvent[] = [];
  let seen = 0;
  for (let n = 0; s.result === null && s.pending; n++) {
    if (n > 50_000) throw new Error('Too many decisions in one game');
    step(s, agents[s.pending.player](s, s.pending));
    // The other player's turn has begun: once each turn.
    if (s.result !== null || s.pending?.kind !== 'main' || s.cur === player || s.turn === seen) continue;
    seen = s.turn;
    const pl = s.p[player];
    if (s.turn < 2 || benchMax(s, player) !== 5 || pl.bench.length !== 4) continue;
    const prized = withPrize(s, player);
    if (!prized) continue;
    const basicsIn = (uids: number[]) => uids.flatMap(u => { const c = cardByKey(s.keys[u]); return c?.s === 'P' && c.st === 0 ? [c.n] : []; });
    const away = basicsIn([...pl.deck, ...pl.prizes]), hand = basicsIn(pl.hand);
    const play = (d: GameState) => playOn(d, player, seed + 500_000_000 + s.turn).result;
    const filled = withFiller(s, player, seed * 31 + s.turn);
    out.push({
      ...(filled ? { fill: play(filled.s), filler: filled.filler } : {}),
      game: seed, turn: Math.ceil((s.turn - 1) / 2), hidden: away.filter(benchCaller), held: hand.filter(benchCaller),
      basics: [...away, ...hand].filter(c => !benchCaller(c)).length,
      open: play(structuredClone(s)), full: play(withoutSpot(s, player)), prize: play(prized),
    });
  }
  return out;
}

export interface RoomValue {
  events: number; games: number;
  /** Added to the chance to win: by having the spot at all, by filling it now with an ordinary Pokémon, and by a Prize card. */
  spot: Estimate; fill: Estimate; prize: Estimate;
  /** The first two in Prize cards. `fill` and `fillRatio` are over the turns that had a Pokémon to fill it with. */
  ratio: Estimate; fillRatio: Estimate;
}
/** The spot's value over some events, with 95% intervals from resampling whole games. */
export function roomValue(events: RoomEvent[]): RoomValue {
  const use = { items: 0, evolved: 0, supporter: 0, attacked: 0, prizes: 0 };
  // lockValue weighs lock − free against prize − lock: `gain` against a Prize card from the same positions.
  const of = (es: RoomEvent[], gain: (e: RoomEvent) => number) =>
    lockValue(es.map(e => ({ game: e.game, turn: e.turn, held: 0, lock: gain(e), free: 0, prize: gain(e) + e.prize - e.open, used: { lock: use, free: use } })));
  const v = of(events, e => e.open - e.full), f = of(events.filter(e => e.fill !== undefined), e => e.fill! - e.open);
  return { events: v.events, games: v.games, spot: v.lock, fill: f.lock, prize: v.prize, ratio: v.ratio, fillRatio: f.ratio };
}
