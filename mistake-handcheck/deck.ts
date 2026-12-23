// Where the player's cards are on a board, for the deck list beside the mat (DeckPanels.tsx). Pure, so it is tested in
// node (deck.test.ts).
import type { Analysis } from '../src/engine/analyze';
import type { Side, Snapshot } from '../src/engine/game';
import { lookup } from '../src/engine/cards';

export type Kind = 'Pokémon' | 'Trainer' | 'Energy';
export const KINDS: Kind[] = ['Pokémon', 'Trainer', 'Energy'];

export function kindOf(name: string, a: Analysis): Kind {
  const c = lookup(name, a.parsed.cardIds);
  if (c) return c.s === 'P' ? 'Pokémon' : c.s === 'E' ? 'Energy' : 'Trainer';
  if (/energy$/i.test(name)) return 'Energy';
  return a.k.mons[name] ? 'Pokémon' : 'Trainer';
}

export const count = (cards: string[]) => {
  const out: Record<string, number> = {};
  for (const c of cards) if (c !== '(card)') out[c] = (out[c] ?? 0) + 1;
  return out;
};

/** Where each copy of the player's cards is on this board: in hand, in play, in the discard pile, or neither. */
export interface Placed { name: string; kind: Kind; list: number; hand: number; play: number; discard: number; rest: number }
export function placeCards(a: Analysis, side: Side, stadium: Snapshot['stadium']): { rows: Placed[]; known: number } {
  const list = a.snaps[a.snaps.length - 1].sides[a.user].seen;
  const hand = count(side.handKnown);
  const play = count([
    ...[side.active, ...side.bench].flatMap(m => (m ? [...m.line, ...m.energy, ...m.tools] : [])),
    ...(stadium?.owner === side.name ? [stadium.name] : []),
  ]);
  const discard = count(side.discard);
  const rows = Object.entries(list).map(([name, n]) => {
    const h = hand[name] ?? 0, p = play[name] ?? 0, d = discard[name] ?? 0;
    return { name, kind: kindOf(name, a), list: n, hand: h, play: p, discard: d, rest: Math.max(0, n - h - p - d) };
  });
  rows.sort((x, y) => KINDS.indexOf(x.kind) - KINDS.indexOf(y.kind) || y.list - x.list || x.name.localeCompare(y.name));
  return { rows, known: rows.reduce((s, r) => s + r.list, 0) };
}

