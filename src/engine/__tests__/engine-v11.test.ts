// Engine version 11 (docs/engine-evaluation-roadmap.md, Phase A): hindsight fixes, the format rules, exact own gust
// odds and the comeback-card conditions. The pro scenarios are in pro-scenarios.test.ts.
import { describe, it, expect } from 'vitest';
import { hpEstimate, knowledgeBefore, koChance, type Knowledge } from '../knowledge';
import { ownGustOdds } from '../policy';
import { isGust, legalTurn, maxCopies, comebacksTurnedOn } from '../format';
import type { Mon } from '../game';

const mon = (name: string, damage = 0): Mon => ({ uid: 1, name, line: [name], energy: [], tools: [], damage, enteredTurn: 0 });

describe('HP limits learned later in the game', () => {
  // A Pokemon missing from the card data: an attack at event 3 left it standing on 100 damage, and a Knock Out at
  // event 10 showed it has at most 120 HP.
  const k: Knowledge = { mons: { Mystery: { name: 'Mystery', attacks: {}, hpLower: 100, hpUpper: 120, isBasic: true,
    hpFacts: [{ at: 3, lower: 100 }, { at: 10, upper: 120 }] } } };

  it('leaves out a limit learned at or after the turn being judged', () => {
    const early = knowledgeBefore(k, 5);
    expect(early.mons.Mystery.hpLower).toBe(100);
    expect(early.mons.Mystery.hpUpper).toBeUndefined();
    // With only "more than 100" known, 130 damage isn't a sure Knock Out; with the later limit it was.
    expect(koChance(k, mon('Mystery'), 130)).toBe(1);
    expect(koChance(early, mon('Mystery'), 130)).toBeLessThan(1);
    expect(hpEstimate(knowledgeBefore(k, 0), 'Mystery').known).toBe('guess');
  });

  it('keeps everything learned before the turn, and the same object when nothing is left out', () => {
    expect(knowledgeBefore(k, 11)).toBe(k);
  });
});

describe('format rules', () => {
  it('allows one Supporter and one ACE SPEC a turn', () => {
    expect(legalTurn(["Boss's Orders", 'Crispin'])).toBe(false);
    expect(legalTurn(["Boss's Orders", 'Prime Catcher'])).toBe(true);
    expect(legalTurn(['Prime Catcher', 'Unfair Stamp'])).toBe(false);
  });

  it('knows the gust cards and the copy limits', () => {
    expect(['Boss\'s Orders', 'Prime Catcher', 'Counter Catcher'].every(isGust)).toBe(true);
    expect(isGust('Switch')).toBe(false);
    expect(maxCopies('Prime Catcher')).toBe(1);
    expect(maxCopies("Boss's Orders")).toBe(4);
    expect(maxCopies('Basic Darkness Energy')).toBe(Infinity);
  });
});

describe('comeback cards a Knock Out turns on', () => {
  const on = (p: { meBefore: number; meAfter: number; oppLeft: number }, seen: Record<string, number>) => comebacksTurnedOn({ ...p, myHand: 0 }, seen).map(c => c.card);

  it('Special Red Card: once the user is on 3 or fewer Prize cards, if they have shown one', () => {
    expect(on({ meBefore: 4, meAfter: 3, oppLeft: 3 }, { 'Special Red Card': 1 })).toContain('Special Red Card');
    expect(on({ meBefore: 4, meAfter: 3, oppLeft: 3 }, {})).not.toContain('Special Red Card');
    // Already playable before the Knock Out: this Knock Out doesn't turn it on.
    expect(on({ meBefore: 3, meAfter: 2, oppLeft: 3 }, { 'Special Red Card': 1 })).not.toContain('Special Red Card');
  });

  it('Briar: when the user would be on exactly 2 Prize cards (its text counts the Briar player\'s opponent)', () => {
    expect(on({ meBefore: 4, meAfter: 2, oppLeft: 5 }, { Briar: 1 })).toContain('Briar');
    expect(on({ meBefore: 4, meAfter: 3, oppLeft: 5 }, { Briar: 1 })).not.toContain('Briar');
  });

  it('Counter Catcher: when the Knock Out puts them behind', () => {
    expect(on({ meBefore: 4, meAfter: 2, oppLeft: 3 }, { 'Counter Catcher': 1 })).toContain('Counter Catcher');
    expect(on({ meBefore: 6, meAfter: 5, oppLeft: 3 }, { 'Counter Catcher': 1 })).not.toContain('Counter Catcher');
  });

  it('none when the Knock Out wins the game', () => {
    expect(comebacksTurnedOn({ meBefore: 2, meAfter: 0, oppLeft: 3, myHand: 8 }, { Briar: 1 })).toEqual([]);
  });
});

describe('own gust odds for next turn', () => {
  it('is the turn\'s one draw from the unseen cards', () => {
    expect(ownGustOdds(3, 30)).toBeCloseTo(0.1);
    expect(ownGustOdds(0, 30)).toBe(0);
    expect(ownGustOdds(2, 0)).toBe(0);
  });

  it('counts hand cards the log never named as cards already drawn', () => {
    // 3 gusts among 12 unknown cards (10 in the deck and Prizes, 2 unnamed in hand): 3 of the 12 reach the hand.
    const p = ownGustOdds(3, 12, 3);
    expect(p).toBeCloseTo(1 - (9 * 8 * 7) / (12 * 11 * 10));
    expect(p).toBeLessThan(0.75); // not 3 gusts over a 10-card deck, all drawable
  });

  it("after the line's own hand shuffle, counts the new hand's draws (Judge: 4, plus next turn's)", () => {
    // 3 gusts (1 shuffled back from hand) in 30 cards, 5 draws: well above one draw's 10%.
    expect(ownGustOdds(3, 30, 5)).toBeCloseTo(1 - choose(27, 5) / choose(30, 5));
    expect(ownGustOdds(3, 30, 5)).toBeGreaterThan(0.4);
  });
});

function choose(n: number, k: number): number {
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

describe('self-shuffle disruption draws', () => {
  it("knows how many cards the user draws after Judge and Unfair Stamp", async () => {
    const { handDisruption } = await import('../effects');
    expect(handDisruption('Judge')?.selfDraw).toBe(4);
    expect(handDisruption('Unfair Stamp')).toMatchObject({ to: 2, selfDraw: 5 });
  });
});

describe('deck list names', () => {
  it('names Basic Energy the way the log does', async () => {
    const { parseDecklist, canonicalName } = await import('../prizes');
    expect(canonicalName('Basic {P} Energy')).toBe('Basic Psychic Energy');
    expect(canonicalName('Psychic Energy')).toBe('Basic Psychic Energy');
    expect(canonicalName('Basic Darkness Energy')).toBe('Basic Darkness Energy');
    expect(canonicalName('Jet Energy')).toBe('Jet Energy');
    expect(parseDecklist('Energy: 10\n6 Psychic Energy\n4 Basic {D} Energy').map(d => d.name)).toEqual(['Basic Psychic Energy', 'Basic Darkness Energy']);
  });
});

describe('comeback notes count whole Prize cards', () => {
  it('counts only a sure Knock Out, rounded', async () => {
    const { __test } = await import('../policy');
    expect(__test.prizesAfter(0.95, 4, 2.1)).toBe(2);
    expect(__test.prizesAfter(0.05, 6, 5.95)).toBe(6);
  });
});

describe('last-copy note, end to end (the demo game)', () => {
  it('notes Ultra Ball discarding the last Fighting Energy the list has left, and only then', async () => {
    const { analyze } = await import('../analyze');
    const { DEMO_LOG, DEMO_DECKLIST } = await import('../../sample/demoGame');
    const notesOf = (deck: string) => {
      const a = analyze(DEMO_LOG, deck);
      if ('error' in a) throw new Error(a.error);
      return a.reviews.find(r => r.turn === 1)!.notes;
    };
    const last = /Ultra Ball discarded your last Basic Fighting Energy you could still get\. You need it for /;
    // Ultra Ball discards two Fighting Energy; a third, in hand, is attached later. With 2 in the list, the discards are
    // the last two (noted once); with 3, one is still in hand; with the real 12, plenty are left.
    const listOf = (n: number) => DEMO_DECKLIST.replace('12 Basic Fighting Energy', `${n} Basic Fighting Energy`);
    expect(notesOf(listOf(2)).filter(n => last.test(n))).toHaveLength(1);
    expect(notesOf(listOf(3)).some(n => last.test(n))).toBe(false);
    expect(notesOf(DEMO_DECKLIST).some(n => last.test(n))).toBe(false);
  });
});
