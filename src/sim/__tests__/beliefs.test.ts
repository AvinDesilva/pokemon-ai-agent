import { describe, expect, it } from 'vitest';
import { DRAGAPULT, ZOROARK, newGame, observe, randomAgent, scriptedAgent, step, type GameState } from '../index';
import { shuffleHandIntoDeck, toHandShown } from '../engine';
import { metaWorlds, oppGuesses, oppSeen, simMeta, SIM_META_LISTS } from '../beliefs';
import { buildMeta } from '../../meta/meta';
import type { PlayerId } from '../types';

/** A game of Dragapult (player 0) against Zoroark, played up to the `k`th main-menu decision. */
function at(seed: number, k: number): GameState {
  const s = newGame({ deckA: DRAGAPULT, deckB: ZOROARK, seed });
  const a = [scriptedAgent(seed), scriptedAgent(seed + 50)];
  let n = 0;
  while (s.result === null) {
    if (s.pending!.kind === 'main' && ++n >= k) return s;
    step(s, a[s.pending!.player](s, s.pending!));
  }
  throw new Error('game ended first');
}
const hiddenKeys = (s: GameState, q: PlayerId) => [...s.p[q].deck, ...s.p[q].prizes, ...s.p[q].hand.filter(u => !s.p[q].shown.includes(u))].map(u => s.keys[u]);

describe('meta-guessed worlds', () => {
  it('builds legal meta lists from the simulator decks', () => {
    const m = simMeta('2026-12-01');
    expect(m.lists).toHaveLength(SIM_META_LISTS.length);
    expect(m.dropped).toEqual([]);
    // Before Perfect Order (2026-03-27), lists playing its cards couldn't exist.
    expect(simMeta('2026-03-01').lists).toHaveLength(0);
  });

  it('names the opponent from what they showed, never from their hidden cards', () => {
    const s = at(3, 6);
    const p = s.pending!.player;
    const q = (1 - p) as PlayerId;
    const meta = simMeta('2026-12-01');
    const g = oppGuesses(s, p, meta);
    expect(g[0].deck).toBe(q === 0 ? 'dragapult' : 'zoroark');
    // Rewrite every hidden card of theirs: the guesses can't change.
    const t = structuredClone(s);
    for (const u of [...t.p[q].deck, ...t.p[q].prizes]) t.keys[u] = 'mee-15';
    expect(oppSeen(t, p)).toEqual(oppSeen(s, p));
    expect(oppGuesses(t, p, meta)).toEqual(g);
  });

  it('still counts a card seen and then shuffled back into hiding', () => {
    const s = at(5, 4);
    const p = s.pending!.player;
    const q = (1 - p) as PlayerId;
    const theirs = q === 0 ? DRAGAPULT : ZOROARK;
    const judge = 'me03-76';
    expect(oppSeen(s, p)).not.toContain(judge);
    // Two lists of their deck that differ only in a Judge (swapped for an Unfair Stamp).
    const variant = [...theirs];
    variant.splice(variant.indexOf(judge), 1, 'sv06-165');
    const meta = buildMeta([
      { date: '2026-12-01', cards: theirs, deck: 'a' },
      { date: '2026-12-01', cards: variant, deck: 'b' },
    ], { date: '2026-12-01' });
    const before = oppGuesses(s, p, meta);
    expect(Math.abs(before[0].w - before[1].w)).toBeLessThan(1e-9);
    // They reveal a Judge from their deck, then shuffle their hand back (as Lillie's Determination does).
    const u = s.p[q].deck.find(x => s.keys[x] === judge)!;
    s.p[q].deck.splice(s.p[q].deck.indexOf(u), 1);
    toHandShown(s.p[q], [u]);
    shuffleHandIntoDeck(s, q);
    expect(s.p[q].shown).toEqual([]);
    expect(oppSeen(s, p).filter(k => k === judge)).toHaveLength(1);
    const after = oppGuesses(s, p, meta);
    expect(after[0].deck).toBe('a');
    expect(after[0].w).toBeGreaterThan(0.9);
    // The worlds still deal: the Judge is hidden again, so it can be anywhere hidden.
    expect(metaWorlds(s, p, 4, 1, meta)).toHaveLength(4);
  });

  it('never forgets seen cards over a whole game', () => {
    const s = newGame({ deckA: DRAGAPULT, deckB: ZOROARK, seed: 11 });
    const a = [scriptedAgent(11), scriptedAgent(12)];
    const prev: Record<string, number>[] = [{}, {}];
    const tally = (keys: string[]) => keys.reduce<Record<string, number>>((t, k) => ({ ...t, [k]: (t[k] ?? 0) + 1 }), {});
    while (s.result === null) {
      if (s.pending!.kind === 'main') {
        for (const p of [0, 1] as PlayerId[]) {
          const now = tally(oppSeen(s, p));
          for (const [k, n] of Object.entries(prev[p])) expect(now[k] ?? 0).toBeGreaterThanOrEqual(n);
          prev[p] = now;
        }
      }
      step(s, a[s.pending!.player](s, s.pending!));
    }
  });

  it('spreads worlds over the lists that fit, keeping what the player sees', () => {
    const s = at(5, 4);
    const p = s.pending!.player;
    const q = (1 - p) as PlayerId;
    const theirs = q === 0 ? DRAGAPULT : ZOROARK;
    // Two lists of their deck, one with a Judge swapped for an Unfair Stamp; nothing seen tells them apart.
    const seen = new Set(oppSeen(s, p));
    const judge = 'me03-76';
    expect(seen.has(judge)).toBe(false);
    const variant = [...theirs];
    variant.splice(variant.indexOf(judge), 1, 'sv06-165');
    const meta = buildMeta([
      { date: '2026-12-01', cards: theirs, deck: 'a' },
      { date: '2026-12-01', cards: variant, deck: 'b' },
    ], { date: '2026-12-01' });
    let withStamp = 0;
    const worlds = metaWorlds(s, p, 40, 7, meta);
    for (const d of worlds) {
      const { choice: c1, ...o1 } = observe(s, p);
      const { choice: c2, ...o2 } = observe(d, p);
      expect(o2).toEqual(o1);
      if (c1) expect(c2!.options.map(x => x.label)).toEqual(c1.options.map(x => x.label));
      const stamps = hiddenKeys(d, q).filter(k => k === 'sv06-165').length - hiddenKeys(s, q).filter(k => k === 'sv06-165').length;
      if (stamps > 0) withStamp++;
    }
    expect(withStamp).toBeGreaterThan(8);
    expect(withStamp).toBeLessThan(32);
    // Every world plays on to the end.
    const d = worlds[0];
    const a = [randomAgent(1), randomAgent(2)];
    while (d.result === null) step(d, a[d.pending!.player](d, d.pending!));
    expect([0, 0.5, 1]).toContain(d.result);
  });

  it('refuses to deal without usable lists, unless told to use their real list', () => {
    const s = at(2, 3);
    const p = s.pending!.player;
    const q = (1 - p) as PlayerId;
    expect(() => metaWorlds(s, p, 1, 1, simMeta('2026-03-01'))).toThrow(/No meta lists usable/);
    const [d] = metaWorlds(s, p, 1, 1, simMeta('2026-03-01'), { realListFallback: true });
    expect(hiddenKeys(d, q).sort()).toEqual(hiddenKeys(s, q).sort());
  });
});
