// The simulator's board as the review engine sees it (docs/simulator.md, "Planner-guided bot"): a sim GameState turned
// into an engine Snapshot and Knowledge from one player's seat, so the engine's turn planner (planTurn, policy.ts) can
// plan a sim turn. Only what that player could know goes in: their own hand and the cards left in their own deck (as a
// count of each card, never the order), the opponent's hand only as far as they have seen it (shown), and the
// opponent's Prize cards and deck as counts.
import { cardByKey, nameKey, type CardIds } from '../engine/cards';
import type { Mon as EngineMon, Side, Snapshot } from '../engine/game';
import type { Knowledge } from '../engine/knowledge';
import { nameOf, opp, seenMax } from './engine';
import type { GameState, Mon, PlayerId } from './types';

/** The names the two sides go by in a converted Snapshot. */
export const ME = 'me', THEM = 'opp';

/**
 * Every card in the game, by name, pinned to the printing the simulator plays ('=' + its TCGdex key, see
 * pinPrinting in engine/cards.ts), so the engine reads the same HP and attacks. Where a game has two printings of one
 * name the first one wins (no sim deck has that today).
 */
export function simCardIds(s: GameState): CardIds {
  const ids: CardIds = {};
  for (const key of new Set(s.keys)) {
    const c = cardByKey(key);
    if (c) ids[nameKey(c.n)] ??= `=${key}`;
  }
  return ids;
}

/** The engine's card knowledge for a sim game: the card data, at the sim's printings (nothing learned from a log). */
export const simKnowledge = (s: GameState): Knowledge => ({ mons: {}, ids: simCardIds(s) });

/** A sim Pokémon in play as an engine Mon, at game turn `turn` (the engine's half-turn `seq` is the sim's game turn). */
function toMon(s: GameState, m: Mon, turn: number): EngineMon {
  const line = m.stack.map(u => nameOf(s, u));
  const c = m.cond;
  const status = c.asleep ? 'Asleep' : c.paralyzed !== undefined ? 'Paralyzed' : c.confused ? 'Confused' : undefined;
  const markers = [...(c.poisoned ? ['Poisoned'] : []), ...(c.burned ? ['Burned'] : [])];
  const out: EngineMon = {
    uid: m.stack[0], name: line[line.length - 1], line, energy: m.energy.map(u => nameOf(s, u)),
    tools: m.tool === null ? [] : [nameOf(s, m.tool)], damage: m.dmg, enteredTurn: Math.max(m.playedTurn, m.evolvedTurn),
  };
  if (status) out.status = status;
  if (markers.length) out.markers = markers;
  if (c.paralyzed !== undefined) out.paralyzedSeq = c.paralyzed;
  // "Can't attack during your next turn": pending until that turn starts, then it holds for it.
  if (m.noAttackTurn !== undefined && m.noAttackTurn >= turn) out.lock = { pending: m.noAttackTurn > turn };
  else if (m.lockAttack && m.lockAttack[1] >= turn) out.lock = { attack: m.lockAttack[0], pending: m.lockAttack[1] > turn };
  // The engine keeps the half-turn an attack set these on; they hold on the next one. The sim keeps the turn they hold.
  if (m.shieldTurn !== undefined && m.shieldTurn >= turn) out.shield = { seq: m.shieldTurn - 1, effects: true };
  if (m.weakTurn !== undefined && m.weakTurn >= turn) out.weak = { seq: m.weakTurn - 1, less: m.weakBy ?? 20 };
  if (m.noRetreatTurn !== undefined && m.noRetreatTurn >= turn) out.noRetreat = m.noRetreatTurn - 1;
  return out;
}

/** Card counts by name, from counts by TCGdex key (seenMax). */
function byName(counts: Record<string, number>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [key, n] of Object.entries(counts)) {
    const name = cardByKey(key)?.n;
    if (name) out[name] = (out[name] ?? 0) + n;
  }
  return out;
}

const countNames = (s: GameState, uids: number[]) => {
  const out: Record<string, number> = {};
  for (const u of uids) { const n = nameOf(s, u); out[n] = (out[n] ?? 0) + 1; }
  return out;
};

/**
 * One side of the board as player `viewer` knows it. Their own side: the whole hand named, Prize cards named once they
 * have looked through their deck. The other side: only the cards in hand they saw arrive (`shown`); the rest is a count.
 * `seen` (the engine's floor for a deck list): for the viewer's own side, every card of theirs they have seen (hand,
 * play, discard, known Prize cards); for the other side, the evidence memory (seenMax), which counts cards since hidden.
 */
function toSide(s: GameState, q: PlayerId, viewer: PlayerId): Side {
  const pl = s.p[q];
  const own = q === viewer;
  const names = (uids: number[]) => uids.map(u => nameOf(s, u));
  const handKnown = own ? names(pl.hand) : names(pl.shown);
  const mons = [pl.active, ...pl.bench].filter((m): m is Mon => !!m);
  const prizeCardsSeen = own && pl.prizesSeen ? names(pl.prizes) : [];
  let seen: Record<string, number>;
  if (own) {
    seen = countNames(s, [...pl.hand, ...pl.discard, ...mons.flatMap(m => [...m.stack, ...m.energy, ...(m.tool === null ? [] : [m.tool])]),
      ...(pl.prizesSeen ? pl.prizes : []), ...(s.stadium?.owner === q ? [s.stadium.uid] : [])]);
    for (const [n, c] of Object.entries(byName(seenMax(s, q)))) seen[n] = Math.max(seen[n] ?? 0, c);
  } else {
    seen = byName(seenMax(s, q));
  }
  const turnOwner = s.cur === q && s.phase === 'main';
  return {
    name: q === viewer ? ME : THEM,
    active: pl.active ? toMon(s, pl.active, s.turn) : null,
    bench: pl.bench.map(m => toMon(s, m, s.turn)),
    prizesLeft: pl.prizes.length,
    handKnown,
    handPublic: names(pl.shown),
    handUnknown: pl.hand.length - handKnown.length,
    deck: pl.deck.length,
    discard: names(pl.discard),
    seen,
    prizeCardsSeen,
    supporterPlayed: turnOwner && s.flags.supporterPlayed,
    energyAttached: turnOwner && s.flags.energyAttached,
  };
}

/**
 * The sim board as the engine's Snapshot, from player `p`'s seat: `p` is ME, the other player THEM. The engine counts
 * `seq` from 1 at the first player's first turn, as the sim counts `turn`; `turn` is the turn player's own turn number.
 */
export function toSnapshot(s: GameState, p: PlayerId): Snapshot {
  const mover = s.phase === 'main' ? s.cur : p;
  const ownTurn = mover === s.first ? Math.ceil(s.turn / 2) : Math.floor(s.turn / 2);
  return {
    eventIdx: 0,
    turn: ownTurn,
    seq: s.turn,
    turnPlayer: mover === p ? ME : THEM,
    sides: { [ME]: toSide(s, p, p), [THEM]: toSide(s, opp(p), p) },
    ...(s.stadium ? { stadium: { name: nameOf(s, s.stadium.uid), owner: s.stadium.owner === p ? ME : THEM } } : {}),
  };
}

/**
 * What player `p` may plan with besides the board: their hand by name, and the cards they can't see of their own
 * (deck, and Prize cards until they have looked) as counts: they know their own list, not the order.
 */
export function ownCards(s: GameState, p: PlayerId): { hand: string[]; pool: Record<string, number>; unknown: number } {
  const pl = s.p[p];
  const hidden = [...pl.deck, ...(pl.prizesSeen ? [] : pl.prizes)];
  return { hand: pl.hand.map(u => nameOf(s, u)), pool: countNames(s, hidden), unknown: hidden.length };
}
