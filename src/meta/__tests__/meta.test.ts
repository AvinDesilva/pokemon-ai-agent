import { describe, expect, it } from 'vitest';
import { cardByKey, printings } from '../../engine/cards';
import { DECKS, DRAGAPULT, ZOROARK } from '../../sim/decks';
import { illegalCards, isLegal, legalSince, markOf, printingLegalFrom, rotatingOut, rotationOn } from '../legality';
import { buildMeta, canonical, type MetaList } from '../meta';
import { guessOppLists, patch, pickGuess } from '../guess';
import { SIM_META_LISTS } from '../../sim/beliefs';

const NEST_BALL = 'sv01-181';     // G mark only: rotated out in 2026
const ULTRA_BALL = 'sv01-196';    // G, but reprinted with I (me01-131)
const HERACROSS = 'me06-1';       // Delta Reign, out 2026-11-06
const DARK = 'mee-15';            // Basic Darkness Energy, no mark
const CLASSIC = '30th-c-1';       // 30th Classic Collection reprint, no mark

describe('legality', () => {
  it('reads regulation marks', () => {
    expect(markOf(NEST_BALL)).toBe('G');
    expect(markOf('me01-131')).toBe('I');
    expect(markOf(HERACROSS)).toBe('J');
    expect(markOf(DARK)).toBe('-');
  });

  it('rotates G out on TCG Live two weeks before tournaments', () => {
    expect(rotationOn('2026-03-25')?.oldest).toBe('G');
    expect(rotationOn('2026-03-26')?.oldest).toBe('H');
    expect(isLegal(NEST_BALL, '2026-03-25')).toBe(true);
    expect(isLegal(NEST_BALL, '2026-03-26')).toBe(false);
    expect(isLegal(NEST_BALL, '2026-04-01', 'tournament')).toBe(true);
    expect(isLegal(NEST_BALL, '2026-04-10', 'tournament')).toBe(false);
  });

  it('keeps a card legal through a reprint with a newer mark', () => {
    expect(printings(ULTRA_BALL)).toContain('me01-131');
    expect(isLegal(ULTRA_BALL, '2026-12-01')).toBe(true);
    // Legal without a break since Scarlet & Violet came out, so every list since then speaks to it.
    expect(legalSince(ULTRA_BALL, '2026-12-01')).toBe('2023-03-31');
    expect(legalSince(NEST_BALL, '2026-12-01')).toBeUndefined();
  });

  it("doesn't allow a set before it's out, and waits two weeks in tournaments", () => {
    expect(isLegal(HERACROSS, '2026-11-05')).toBe(false);
    expect(isLegal(HERACROSS, '2026-11-06')).toBe(true);
    expect(isLegal(HERACROSS, '2026-11-19', 'tournament')).toBe(false);
    expect(isLegal(HERACROSS, '2026-11-20', 'tournament')).toBe(true);
    expect(legalSince(HERACROSS, '2026-12-01')).toBe('2026-11-06');
    // Ascended Heroes was legal in tournaments from 2026-03-06, not release + 14 days.
    const j = 'me02.5-1';
    expect(markOf(j)).toBe('J');
    expect(isLegal(j, '2026-03-05', 'tournament')).toBe(false);
    expect(isLegal(j, '2026-03-06', 'tournament')).toBe(true);
  });

  it('goes by the set mark for a new card TCGdex has no mark for yet, and reads marks in upper case', () => {
    expect(markOf('me06-133')).toBe('-'); // Growing Grass Energy, Delta Reign
    expect(isLegal('me06-133', '2026-12-01')).toBe(true);
    expect(markOf('mep-51')).toBe('J');   // "j" in the data
  });

  it("dates a promo no earlier than the first set with its mark or a lower-numbered promo", () => {
    expect(printingLegalFrom('svp-1')).toBe('2023-03-31');
    // svp-210 has the I mark, first printed in Journey Together (2025-03-28).
    expect(markOf('svp-210')).toBe('I');
    expect(printingLegalFrom('svp-210')).toBe('2025-03-28');
    expect(isLegal('svp-210', '2023-06-01')).toBe(false);
    const order = ['mep-1', 'mep-50', 'mep-100'].map(k => printingLegalFrom(k)!);
    expect([...order].sort()).toEqual(order);
  });

  it('always allows Basic Energy and never classic reprints', () => {
    expect(cardByKey(DARK)?.s).toBe('E');
    expect(isLegal(DARK, '2026-12-01')).toBe(true);
    expect(isLegal(CLASSIC, '2026-12-01')).toBe(false);
  });

  it("finds every simulator deck legal on 2026-12-01, and some not yet legal in March", () => {
    for (const list of Object.values(DECKS)) expect(illegalCards(list, '2026-12-01')).toEqual([]);
    expect(illegalCards(DRAGAPULT, '2026-03-01').length).toBeGreaterThan(0);
  });

  it('lists what the next announced rotation takes out', () => {
    const out = rotatingOut([NEST_BALL, ULTRA_BALL, HERACROSS, DARK], '2026-01-15');
    expect(out).toEqual([NEST_BALL]);
    // No rotation after 2026's is announced yet.
    expect(rotatingOut(DRAGAPULT, '2026-12-01')).toEqual([]);
  });
});

const listOf = (date: string, cards: string[], deck?: string, weight?: number): MetaList => ({ date, cards, deck, weight });
/** A legal 60 with `extra` swapped in for Darkness Energy. */
const withCard = (base: string[], extra: string, n = 1) => {
  const out = [...base];
  for (let i = 0; i < n; i++) out[out.lastIndexOf(DARK)] = extra;
  return out;
};

describe('meta weighting', () => {
  it('halves a list every 30 days and ignores lists after the date', () => {
    const m = buildMeta([listOf('2026-12-01', DRAGAPULT, 'a'), listOf('2026-11-01', ZOROARK, 'b'), listOf('2026-12-02', ZOROARK, 'c')], { date: '2026-12-01' });
    expect(m.lists.map(l => l.w)).toEqual([1, 0.5]);
    expect(m.decks.a).toBeCloseTo(2 / 3);
    expect(m.decks.b).toBeCloseTo(1 / 3);
    expect(m.dropped.map(d => d.why)).toEqual(['after the date']);
    expect(buildMeta([listOf('2026-12-01', DRAGAPULT.slice(1))], { date: '2026-12-01' }).dropped[0].why).toBe('59 cards, not 60');
  });

  it('drops lists holding cards rotated out by the date', () => {
    const old = listOf('2026-03-01', [...Array(4).fill(NEST_BALL), ...Array(56).fill(DARK)]);
    expect(buildMeta([old], { date: '2026-03-10' }).lists).toHaveLength(1);
    const later = buildMeta([old], { date: '2026-04-01' });
    expect(later.lists).toHaveLength(0);
    expect(later.dropped[0].why).toContain(NEST_BALL);
  });

  it("gives a new set's card the prior until lists since its release show it", () => {
    // Lists from before Delta Reign say nothing about Heracross.
    const before = [listOf('2026-11-01', DRAGAPULT), listOf('2026-11-02', ZOROARK)];
    const m0 = buildMeta(before, { date: '2026-11-07' });
    expect(m0.card(HERACROSS)).toMatchObject({ share: 0.02, evidence: 0 });
    // An old card nobody plays, with the same lists behind it, sinks below the prior.
    expect(m0.card('sv06-1').share).toBeLessThan(0.02);
    // Once lists since its release play it, the share follows them.
    const after = [...before, ...Array.from({ length: 6 }, (_, i) => listOf(`2026-11-1${i}`, withCard(DRAGAPULT, HERACROSS, 2)))];
    const m1 = buildMeta(after, { date: '2026-11-20' });
    expect(m1.card(HERACROSS).share).toBeGreaterThan(0.6);
    expect(m1.card(HERACROSS).copies).toBe(2);
    expect(m1.card('sv06-1').share).toBeLessThan(0.01);
  });

  it('counts reprints as one card', () => {
    const m = buildMeta([listOf('2026-12-01', DRAGAPULT)], { date: '2026-12-01' });
    expect(canonical('me01-131')).toBe(canonical(ULTRA_BALL));
    expect(m.card(ULTRA_BALL).copies).toBe(3);
  });
});

describe('opponent deck guessing', () => {
  const meta = buildMeta([listOf('2026-12-01', DRAGAPULT, 'dragapult'), listOf('2026-12-01', ZOROARK, 'zoroark', 3)], { date: '2026-12-01' });

  it('follows the meta before anything is seen, and the cards once they are', () => {
    const none = guessOppLists([], meta);
    expect(none.map(g => [g.deck, g.w])).toEqual([['zoroark', 0.75], ['dragapult', 0.25]]);
    const seen = guessOppLists(['sv06-128', 'sv06-129'], meta); // Dreepy, Drakloak
    expect(seen[0].deck).toBe('dragapult');
    expect(seen[0].w).toBeGreaterThan(0.99);
    expect(pickGuess(seen, 0.5)!.deck).toBe('dragapult');
  });

  it('patches each guess to hold every seen card, in the printing seen', () => {
    const seen = ['me02.5-213', 'me02.5-213', HERACROSS]; // Ultra Ball (another printing) x2, an off-meta Heracross
    for (const g of guessOppLists(seen, meta)) {
      expect(g.list).toHaveLength(60);
      expect(g.list.filter(k => k === 'me02.5-213')).toHaveLength(2);
      expect(g.list).toContain(HERACROSS);
      expect(g.missing).toBe(1);
    }
    // A seen card in another printing is never the one cut, even when it's the least-played card.
    const balls = [ULTRA_BALL, ULTRA_BALL, ...Array(58).fill(DARK)];
    const rare = buildMeta([listOf('2026-12-01', balls), ...Array.from({ length: 5 }, () => listOf('2026-12-01', Array(60).fill(DARK)))], { date: '2026-12-01' });
    const q = patch(balls, ['me01-131', HERACROSS], rare);
    expect(q).toContain('me01-131');
    expect(q).toContain(HERACROSS);
    expect(q).toHaveLength(60);
    // The patch cuts the list's least-played card, not one the seen cards need.
    const p = patch(DRAGAPULT, [HERACROSS], meta);
    expect(p.filter(k => canonical(k) === canonical(ULTRA_BALL))).toHaveLength(3);
  });

  it('keeps deck-building rules when patching: one ACE SPEC, four of a name', () => {
    const sim = buildMeta(SIM_META_LISTS, { date: '2026-12-01' });
    const ace = (k: string) => { const c = cardByKey(k); return c?.s === 'T' && !!c.ace; };
    const secretBox = 'sv06-163';
    const guesses = guessOppLists([secretBox], sim);
    expect(guesses.length).toBe(SIM_META_LISTS.length);
    for (const g of guesses) {
      expect(g.list).toContain(secretBox);
      expect(g.list.filter(ace)).toEqual([secretBox]);
    }
    // Two different Pikachu share the four-copy limit: a seen one replaces a copy of the list's, not a tech.
    const pikas = [...Array(4).fill('me02.5-55'), ...Array(56).fill(DARK)];
    const p = patch(pikas, ['sv05-51'], sim);
    expect(p.filter(k => cardByKey(k)?.n === 'Pikachu')).toHaveLength(4);
    expect(p).toContain('sv05-51');
  });
});
