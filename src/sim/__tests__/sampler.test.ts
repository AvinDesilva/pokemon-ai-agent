import { describe, expect, it } from 'vitest';
import { DRAGAPULT, ZOROARK, determinise, newGame, observe, randomAgent, scriptedAgent, step, type GameState } from '../index';
import { cardsOf, seenMax } from '../engine';
import type { PlayerId } from '../types';

const all = (s: GameState, p: PlayerId) => {
  const pl = s.p[p];
  return [...pl.deck, ...pl.hand, ...pl.discard, ...pl.prizes, ...(pl.active ? cardsOf(pl.active) : []), ...pl.bench.flatMap(cardsOf), ...(s.stadium?.owner === p ? [s.stadium.uid] : [])];
};
const sorted = (s: GameState, uids: number[]) => uids.map(u => s.keys[u]).sort();

/** Plays a game with scripted agents and calls `at` at each main-menu decision. */
function walk(seed: number, at: (s: GameState) => void, every = 7) {
  const s = newGame({ deckA: DRAGAPULT, deckB: ZOROARK, seed });
  const a = [scriptedAgent(seed), scriptedAgent(seed + 50)];
  let n = 0;
  while (s.result === null) {
    if (s.pending!.kind === 'main' && ++n % every === 0) at(s);
    step(s, a[s.pending!.player](s, s.pending!));
  }
}

describe('determinise', () => {
  it('keeps everything the player can see, and every card, while re-dealing the rest', () => {
    let checked = 0;
    for (let seed = 1; seed <= 12; seed++) {
      walk(seed, s => {
        for (const p of [0, 1] as PlayerId[]) {
          const d = determinise(s, p, seed * 100 + checked);
          // What p sees is unchanged, including the main menu when it's p's turn.
          const { choice: c1, ...o1 } = observe(s, p);
          const { choice: c2, ...o2 } = observe(d, p);
          expect(o2).toEqual(o1);
          if (c1) expect(c2!.options.map(x => x.label)).toEqual(c1.options.map(x => x.label));
          for (const q of [0, 1] as PlayerId[]) {
            const a = all(d, q);
            expect(new Set(a).size).toBe(60);
            expect(sorted(d, a)).toEqual(sorted(s, all(s, q)));
            for (const z of ['deck', 'hand', 'prizes'] as const) expect(d.p[q][z]).toHaveLength(s.p[q][z].length);
          }
          expect(d.rng).not.toBe(s.rng);
          expect(d.p[p].hand).toEqual(s.p[p].hand);
          checked++;
        }
      });
    }
    expect(checked).toBeGreaterThan(100);
  });

  it("re-deals the opponent's unseen hand, Prize cards and deck", () => {
    const s = newGame({ deckA: DRAGAPULT, deckB: ZOROARK, seed: 3 });
    const a = [scriptedAgent(1), scriptedAgent(2)];
    while (s.pending!.kind !== 'main') step(s, a[s.pending!.player](s, s.pending!));
    const p = s.pending!.player;
    const q = (1 - p) as PlayerId;
    const hands = new Set<string>();
    const prizes = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const d = determinise(s, p, i);
      hands.add(sorted(d, d.p[q].hand).join());
      prizes.add(sorted(d, d.p[q].prizes).join());
      // p hasn't searched yet, so p's own Prize cards are unknown too.
      expect(d.p[p].prizes.length).toBe(6);
    }
    expect(hands.size).toBeGreaterThan(20);
    expect(prizes.size).toBeGreaterThan(20);
    // Different samples, different worlds: the deck orders differ.
    expect(determinise(s, p, 1).p[q].deck).not.toEqual(determinise(s, p, 2).p[q].deck);
  });

  it('keeps revealed cards in the hand, known Prize cards and the known bottom of the deck', () => {
    let sawShown = 0, sawPrizes = 0, sawBottom = 0;
    for (let seed = 1; seed <= 12; seed++) {
      walk(seed, s => {
        for (const p of [0, 1] as PlayerId[]) {
          const q = (1 - p) as PlayerId;
          const d = determinise(s, p, seed);
          for (const u of s.p[q].shown) { expect(d.p[q].hand).toContain(u); sawShown++; }
          if (s.p[p].prizesSeen) { expect(d.p[p].prizes).toEqual(s.p[p].prizes); sawPrizes++; }
          const b = observe(s, p).bottom;
          if (b.length) { expect(d.p[p].deck.slice(-b.length)).toEqual(s.p[p].deck.slice(-b.length)); sawBottom++; }
        }
      }, 3);
    }
    expect(sawShown).toBeGreaterThan(0);
    expect(sawPrizes).toBeGreaterThan(0);
    expect(sawBottom).toBeGreaterThan(0);
  });

  it("remembers the most of each card a player has seen at once, after it's hidden again", () => {
    let remembered = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const prev: Record<string, number>[] = [{}, {}];
      walk(seed, s => {
        for (const q of [0, 1] as PlayerId[]) {
          const pl = s.p[q];
          const now = new Map<string, number>();
          for (const u of [...(pl.active ? cardsOf(pl.active) : []), ...pl.bench.flatMap(cardsOf), ...pl.discard, ...pl.shown, ...(s.stadium?.owner === q ? [s.stadium.uid] : [])]) now.set(s.keys[u], (now.get(s.keys[u]) ?? 0) + 1);
          const seen = seenMax(s, q);
          for (const [k, c] of now) expect(seen[k] ?? 0).toBeGreaterThanOrEqual(c);
          for (const [k, c] of Object.entries(prev[q])) expect(seen[k]).toBeGreaterThanOrEqual(c);
          remembered += Object.entries(seen).filter(([k, c]) => c > (now.get(k) ?? 0)).length;
          prev[q] = seen;
        }
      }, 1);
    }
    expect(remembered).toBeGreaterThan(0);
  });

  it('plays on to the end from any sampled world', () => {
    for (let seed = 1; seed <= 8; seed++) {
      walk(seed, s => {
        const d = determinise(s, s.pending!.player, seed);
        const a = [randomAgent(seed), randomAgent(seed + 1)];
        while (d.result === null) step(d, a[d.pending!.player](d, d.pending!));
        expect([0, 0.5, 1]).toContain(d.result);
      }, 25);
    }
  });

  it("deals from a guessed opponent list, and refuses one that can't explain what was seen", () => {
    const s = newGame({ deckA: DRAGAPULT, deckB: ZOROARK, seed: 5 });
    const a = [scriptedAgent(1), scriptedAgent(2)];
    while (s.pending!.kind !== 'main') step(s, a[s.pending!.player](s, s.pending!));
    const p = s.pending!.player;
    const q = (1 - p) as PlayerId;
    const theirs = q === 0 ? DRAGAPULT : ZOROARK;
    // Swap one card nobody has seen for a card from outside the list (a Judge is in neither opening board).
    const seen = new Set([...all(s, q)].filter(u => !s.p[q].deck.includes(u) && !s.p[q].hand.includes(u) && !s.p[q].prizes.includes(u)).map(u => s.keys[u]));
    const swap = theirs.find(k => !seen.has(k) && k === 'me03-76')!; // Judge POR 76
    expect(swap).toBeDefined();
    const guess = [...theirs];
    guess.splice(guess.indexOf(swap), 1, 'sv06-165'); // Unfair Stamp
    let stamps = 0;
    for (let i = 0; i < 10; i++) {
      const d = determinise(s, p, i, { oppList: guess });
      const hidden = [...d.p[q].deck, ...d.p[q].hand, ...d.p[q].prizes].map(u => d.keys[u]);
      stamps += hidden.filter(k => k === 'sv06-165').length;
      expect(hidden.filter(k => k === swap).length).toBe(theirs.filter(k => k === swap).length - 1);
    }
    expect(stamps).toBeGreaterThan(0);
    // The real state's keys are untouched.
    expect(s.keys.filter(k => k === 'sv06-165').length).toBe(DRAGAPULT.filter(k => k === 'sv06-165').length + ZOROARK.filter(k => k === 'sv06-165').length);
    // A list without the Active Pokémon they showed can't be right.
    const active = s.keys[s.p[q].active!.stack[0]];
    const bad = theirs.map(k => (k === active ? 'me03-76' : k));
    expect(() => determinise(s, p, 1, { oppList: bad })).toThrow(/can't explain/);
  });

  it('only runs at a main-menu decision', () => {
    const s = newGame({ deckA: DRAGAPULT, deckB: ZOROARK, seed: 1 });
    expect(() => determinise(s, 0, 1)).toThrow(/main-menu/);
  });
});
