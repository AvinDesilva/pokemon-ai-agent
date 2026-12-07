// Your Prize cards: which cards of the deck list may still be in them (the "Your Prize cards" panel), and how the
// replay counts a card put back into the Prize cards.
import { it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { prizeCandidates, parseDecklist, type DeckEntry } from '../prizes';
import { parseLog } from '../parser';
import { replay, type Mon, type Side } from '../game';

const deck: DeckEntry[] = [
  { name: 'Ralts', count: 4, kind: 'pokemon' },
  { name: 'Kirlia', count: 2, kind: 'pokemon' },
  { name: "Boss's Orders", count: 1, kind: 'trainer' },
  { name: 'Basic Psychic Energy', count: 10, kind: 'energy' },
];
const ralts: Mon = { uid: 1, name: 'Ralts', line: ['Ralts'], energy: ['Basic Psychic Energy'], tools: [], damage: 0, enteredTurn: 0 };
// Seen: 2 Ralts (one in play, one in hand), 1 Psychic Energy, the only Boss's Orders. 40 cards in the deck, 6 Prizes.
const me = (extra: Partial<Side> = {}): Side => ({
  name: 'me', active: ralts, bench: [], prizesLeft: 6, handKnown: ['Ralts'], handUnknown: 0, deck: 40,
  discard: ["Boss's Orders"], seen: {}, prizeCardsSeen: [], supporterPlayed: false, energyAttached: false, ...extra,
});
const byName = (r: ReturnType<typeof prizeCandidates>) => Object.fromEntries(r.list.map(c => [c.name, c]));

it('counts the unseen copies of each card, each a Prize card with the Prizes-left / hidden-cards odds', () => {
  const r = prizeCandidates(deck, me(), {});
  expect(r.pool).toBe(46);
  expect(r.prizesLeft).toBe(6);
  const c = byName(r);
  expect(Object.keys(c)).not.toContain("Boss's Orders"); // every copy is seen
  expect(c.Ralts.unaccounted).toBe(2);
  expect(c.Kirlia.unaccounted).toBe(2);
  expect(c['Basic Psychic Energy'].unaccounted).toBe(9);
  expect(c.Kirlia.expectedInPrizes).toBeCloseTo(2 * 6 / 46, 9);
  expect(c.Kirlia.pAtLeastOne).toBeCloseTo(1 - (1 - 6 / 46) ** 2, 9);
  // Most likely first.
  expect(r.list[0].name).toBe('Basic Psychic Energy');
});

it('matches a deck list\'s Energy to the log\'s name for it', () => {
  const list = parseDecklist('Pokémon: 1\n4 Ralts SVI 84\nEnergy: 1\n10 Basic {P} Energy SVE 5');
  expect(byName(prizeCandidates(list, me(), {}))['Basic Psychic Energy'].unaccounted).toBe(9);
});

it('puts a marked card in the Prizes for sure, and spreads the other Prizes over the cards not marked', () => {
  const r = prizeCandidates(deck, me(), { Kirlia: 1 });
  const c = byName(r);
  expect(r.markedTotal).toBe(1);
  expect(c.Kirlia.markedPrized).toBe(1);
  expect(c.Kirlia.pAtLeastOne).toBe(1);
  expect(c.Kirlia.expectedInPrizes).toBeCloseTo(1 + 5 / 45, 9);
  expect(c.Ralts.expectedInPrizes).toBeCloseTo(2 * 5 / 45, 9);
});

it('counts only the marks a card can still hold once some of its copies are seen', () => {
  // Both Kirlia were marked at an earlier deck search; one has since come out of the Prizes and is in play.
  const kirlia: Mon = { ...ralts, uid: 2, name: 'Kirlia', line: ['Ralts', 'Kirlia'], energy: [] };
  const r = prizeCandidates(deck, me({ bench: [kirlia], prizesLeft: 5 }), { Kirlia: 2 });
  const c = byName(r);
  expect(c.Kirlia.unaccounted).toBe(1);
  expect(c.Kirlia.markedPrized).toBe(1);
  // One mark is used up, so 4 of the 5 Prizes left are spread over the other hidden cards.
  expect(r.markedTotal).toBe(1);
  expect(c['Basic Psychic Energy'].expectedInPrizes).toBeCloseTo(9 * 4 / (40 + 5 - 1), 9);
});

it('gives a Prize back when a card is moved to the Prize cards, without putting it in the discard pile', () => {
  const log = readFileSync(new URL('../../sample/realLog2.txt', import.meta.url), 'utf8');
  const lines = log.split('\n');
  const at = lines.findIndex((l, i) => i > 30 && l === "PlayerOpp ended their turn.");
  const moved = [...lines.slice(0, at), "PlayerOpp moved PlayerOpp's Munkidori to the Prize cards.", ...lines.slice(at)].join('\n');
  const p = parseLog(moved);
  const e = p.events.find(x => x.kind === 'moveTo' && /Prize/.test(x.target ?? ''))!;
  expect(e).toMatchObject({ owner: 'PlayerOpp', card: 'Munkidori' });
  const snaps = replay(p);
  const before = snaps[e.idx].sides.PlayerOpp; const after = snaps[e.idx + 1].sides.PlayerOpp;
  expect(after.prizesLeft).toBe(before.prizesLeft + 1);
  expect(after.discard.filter(c => c === 'Munkidori').length).toBe(before.discard.filter(c => c === 'Munkidori').length);
  expect([after.active, ...after.bench].filter(m => m?.name === 'Munkidori').length)
    .toBe([before.active, ...before.bench].filter(m => m?.name === 'Munkidori').length - 1);
});
