// Deck comparison (src/sim/compare.ts) and reading TCG Live deck exports (src/sim/deckList.ts).
import { describe, expect, it } from 'vitest';
import { COMPARE_LISTS, DECKS } from '../index';
import { botRate, compareDecks, coverage, realTarget, wilson, REAL_RECORDS, REGIONAL_RECORDS, gameRate, regionalDeck, regionalTarget, sameList } from '../compare';
import { deckKeys } from '../deckList';

const EXPORT = `Pokémon: 3
4 Teal Mask Ogerpon ex TWM 25
1 Fezandipiti ex ASC 288
1 Mystery Mon XYZ 9

Trainer: 2
4 Lillie’s Determination MEG 119
2 Ultra Ball MEG 999

Energy: 1
11 Basic {G} Energy MEE 1

Total Cards: 23`;

describe('deckKeys', () => {
  it('reads set codes and numbers, falls back to the name, and says what it could not read', () => {
    const d = deckKeys(EXPORT);
    const count = (k: string) => d.keys.filter(x => x === k).length;
    expect(count('sv06-25')).toBe(4);
    expect(count('me02.5-288')).toBe(1); // the secret-rare printing, as listed
    expect(count('me01-119')).toBe(4); // curly apostrophe
    expect(count('mee-1')).toBe(11);
    expect(d.keys.filter(k => k.endsWith('-131') || k.includes('Ultra'))).toHaveLength(0);
    expect(d.keys.length).toBe(4 + 1 + 4 + 2 + 11);
    expect(d.problems.some(p => p.includes('Mystery Mon'))).toBe(true);
  });
});

describe('compareDecks', () => {
  it('rates both lists against the same opponents with intervals, and is the same run to run', () => {
    const o = { decks: [{ name: 'A', keys: COMPARE_LISTS.ogerponMeganium }, { name: 'B', keys: COMPARE_LISTS.ogerponRegigigas }], opponents: [{ name: 'zoroark', keys: DECKS.zoroark, weight: 1 }, { name: 'festival', keys: DECKS.festival, weight: 3 }], games: 6, seed: 5 };
    const r = compareDecks(o);
    expect(r.decks.map(d => d.matchups.map(m => m.games))).toEqual([[6, 6], [6, 6]]);
    for (const d of r.decks) for (const m of d.matchups) {
      expect(m.wins + m.losses + m.draws).toBe(6);
      expect(m.lo).toBeLessThanOrEqual(m.rate);
      expect(m.hi).toBeGreaterThanOrEqual(m.rate);
    }
    // Meta weights: festival counts three times zoroark.
    const [z, f] = r.decks[0].matchups;
    expect(r.decks[0].overall!.rate).toBeCloseTo(0.25 * z.rate + 0.75 * f.rate);
    expect(r.diff.map(x => x.opp)).toEqual(['zoroark', 'festival', 'overall']);
    expect(compareDecks(o)).toEqual(r);
    expect(r.trust.reasons.length).toBeGreaterThan(0);
  });

  it('calibrates the opponents against each other and flags the ones far from their real win rate', () => {
    const opponents = ['zoroark', 'festival', 'dragapult'].map(n => ({ name: n, keys: DECKS[n], weight: 1 }));
    const r = compareDecks({ decks: [{ name: 'A', keys: COMPARE_LISTS.ogerponMeganium }], opponents, games: 4, calibrate: 6 });
    const st = r.oppStrength!, vs = r.oppVs!, tg = r.oppTarget!;
    expect(Object.keys(st).sort()).toEqual(['dragapult', 'festival', 'zoroark']);
    // A round robin: each pair's two rates add to one.
    expect(vs.zoroark.festival + vs.festival.zoroark).toBeCloseTo(1);
    // Real records among these three: Dragapult 10-20 v Zoroark and 6-8 v Festival, so 16 of 28, weighted the same way.
    expect(tg.dragapult).toMatchObject({ rate: 16 / 28, games: 28 });
    expect(st.dragapult).toBeCloseTo((20 * vs.dragapult.zoroark + 8 * vs.dragapult.festival) / 28);
    for (const m of r.decks[0].matchups) expect(!!m.oppMisplayed).toBe(Math.abs(st[m.opp] - tg[m.opp].rate) > tg[m.opp].gap);
  });

  it('checks a deck with no real games against an even mix and 50% ± 15', () => {
    expect(realTarget('dragapult', ['ogerponMeganium'])).toEqual({ rate: 0.5, games: 0, gap: 0.15 });
    expect(botRate('x', ['x', 'y', 'z'], { x: { y: 0.2, z: 0.6 } })).toBeCloseTo(0.4);
  });

  it("won't rate a list with cards the simulator can't play, and says why", () => {
    const keys = [...COMPARE_LISTS.ogerponMeganium.slice(1), 'sv08-57']; // a Pokémon we don't simulate
    expect(coverage(keys).unsupported.length).toBeGreaterThan(0);
    const r = compareDecks({ decks: [{ name: 'X', keys }], opponents: [{ name: 'zoroark', keys: DECKS.zoroark, weight: 1 }], games: 2 });
    expect(r.decks[0].matchups).toEqual([]);
    expect(r.trust.level).toBe('low');
    expect(r.trust.reasons.some(x => x.startsWith("X can't be rated"))).toBe(true);
  });

  it('gives a Wilson interval', () => {
    const w = wilson(0.5, 100);
    expect(w.lo).toBeCloseTo(0.404, 2);
    expect(w.hi).toBeCloseTo(0.596, 2);
    expect(wilson(1, 10).hi).toBe(1);
  });

  it('turns a best-of-three rate into a single-game rate', () => {
    expect(gameRate(0.5)).toBeCloseTo(0.5);
    expect(gameRate(0.648)).toBeCloseTo(0.6); // 0.6² × (3 − 1.2)
  });

  it('reads a Regionals pair from either side, ties left out', () => {
    const [w, l] = REGIONAL_RECORDS.dragapult.zoroark;
    const t = regionalTarget('dragapult', 'zoroark')!, back = regionalTarget('zoroark', 'dragapult')!;
    expect(t.games).toBe(w + l);
    expect(t.rate).toBeCloseTo(gameRate(w / (w + l)));
    expect(back.rate).toBeCloseTo(1 - t.rate);
    expect(regionalTarget('dragapult', 'nothing')).toBeNull();
    // Every pair of the simulator's decks has one.
    const names = Object.keys(DECKS);
    for (const a of names) for (const b of names) if (a !== b) expect(regionalTarget(a, b), `${a} v ${b}`).not.toBeNull();
  });

  it("weighs the bots' rate by the same Regionals matches as the target", () => {
    const [a, b] = ['zoroark', 'festival'].map(o => regionalTarget('dragapult', o)!);
    const x = regionalDeck('dragapult', ['dragapult', 'zoroark', 'festival'], { dragapult: { zoroark: 0.7, festival: 0.6 } })!;
    expect(x.bots).toBeCloseTo((0.7 * a.games + 0.6 * b.games) / (a.games + b.games));
    expect(x.target.rate).toBeCloseTo((a.rate * a.games + b.rate * b.games) / (a.games + b.games));
  });

  it("counts only Kangaskhan/Ogerpon games with the simulator's Crispin build in its real record", () => {
    const cards = (...ns: string[]) => Object.fromEntries(ns.map(n => [n, 1]));
    expect(sameList('kangaskhanOgerpon', cards('Crispin', 'Basic Grass Energy'))).toBe(true);
    expect(sameList('kangaskhanOgerpon', cards('Tera Orb', 'Bug Catching Set'))).toBe(false);
    // Neither card shown: the Energy types tell the builds apart, and too few cards leaves the game out.
    expect(sameList('kangaskhanOgerpon', cards('Basic Fighting Energy', 'Basic Lightning Energy'))).toBe(true);
    expect(sameList('kangaskhanOgerpon', cards('Basic Fighting Energy', 'Basic Psychic Energy', 'Bug Catching Set'))).toBe(false);
    expect(sameList('kangaskhanOgerpon', cards('Basic Grass Energy'))).toBe(false);
    expect(sameList('dragapult', {})).toBe(true);
    // Both sides of each pair hold the same games.
    for (const [a, o] of Object.entries(REAL_RECORDS)) for (const [b, [w, n]] of Object.entries(o)) expect(REAL_RECORDS[b][a]).toEqual([n - w, n]);
  });
});
