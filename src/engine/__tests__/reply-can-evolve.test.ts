// Their next attack may come after they evolve (replyEvolutions in policy.ts).
import { describe, it, expect } from 'vitest';
import { __test } from '../policy';
import { pokemon } from '../cards';
import { DECKS as DECK_PRIORS, oddsKey, type OppCards } from '../decks';
import type { Terms } from '../policy';
import counts from '../evolution-counts.json';
import { F, P, R, k, mon, side } from './board';

const opp = (o: Partial<OppCards> = {}): OppCards => ({ deck: null, left: {}, unknown: 40, handKnown: [], handUnknown: 0, out: {}, shownGusts: 0, shownEnergy: 0, ...o });
const ctx = (o: Partial<OppCards> = {}, more = {}) => ({ k, pGust: 0, pAttach: 0, stadium: undefined, oppSeen: {}, myEnergy: [], seq: 5, opp: opp(o), ...more }) as never;
const ZERO: Terms = { prizes: 0, win: 0, reply: 0, followUp: 0, exposure: 0, readyNext: 0, pressure: 0, evolution: 0, bench: 0, energy: 0, added: 0 };
/** Frogadier (100 HP) in front of a powered Drakloak, whose own attack does 70. */
const board = (theirs = mon('Drakloak', [R, P])) => ({
  me: __test.cloneSide(side('me', mon('Frogadier'), [mon("N's Zoroark ex")])), opp: __test.cloneSide(side('opp', theirs, [mon('Duskull')])), prizesTaken: 0,
});
const reply = (c: never, b = board()) => __test.evalDeep(b, c, 0).detail!.reply;

describe('the opponent may evolve before their next attack', () => {
  it('counts the Knock Out for sure when they are known to hold the evolution', () => {
    expect(reply(ctx({ handKnown: ['Dragapult ex'] })).q).toBeCloseTo(1, 5);
  });

  it('weighs an evolution they have not shown by its odds, which more unnamed cards raise', () => {
    const [few, many] = [reply(ctx()).q, reply(ctx({ handUnknown: 6 })).q];
    expect(few).toBeGreaterThan(0);
    expect(many).toBeGreaterThan(few);
    expect(many).toBeLessThan(1);
  });

  it('keeps the average when their deck type is known, since those lists hold no Pokémon', () => {
    const typed = reply(ctx({ handUnknown: 6, left: { "Boss's Orders": 2 }, deck: DECK_PRIORS[0] })).q;
    expect(DECK_PRIORS.flatMap(d => Object.keys(d.cards)).filter(c => pokemon(c))).toEqual([]);
    expect(typed).toBe(reply(ctx({ handUnknown: 6 })).q);
  });

  it('knows the evolutions of the most played decks', () => {
    for (const evo of ['Dragapult ex', 'Kadabra', 'Alakazam', "N's Zoroark ex", 'Mega Excadrill ex']) expect((counts as Record<string, number>)[evo], evo).toBeGreaterThanOrEqual(1);
  });

  it('counts the draws a Knock Out turns on for them, from the hand they have after a Judge', () => {
    const b = board(); b.opp.bench.push(mon('Fezandipiti ex'));
    expect(reply(ctx({ handUnknown: 4 }), { ...b, koOdds: 1 } as never).q).toBeGreaterThan(reply(ctx({ handUnknown: 4 }), b).q);
    const kilo = board(); kilo.opp.bench.push(mon("Iono's Kilowattrel", ['Basic Lightning Energy'])); kilo.opp.hand = 8;
    const at = (handUnknown: number) => reply(ctx({ handUnknown }, { pAttach: 1 }), kilo).q - reply(ctx({ handUnknown }, { pAttach: 1 })).q;
    expect(at(3)).toBeGreaterThan(0);
    expect(at(8)).toBeCloseTo(0, 10);
  });

  it('scores a discard of the evolution they hold apart from any other', () => {
    expect(oddsKey(opp({ handKnown: ['Dragapult ex'] }))).not.toBe(oddsKey(opp({ handKnown: ['Ultra Ball'] })));
  });

  it('says when the attack takes an evolution, and how likely that is', () => {
    const sure = reply(ctx({ handKnown: ['Dragapult ex'] }));
    expect(sure.evolves).toMatchObject({ from: 'Drakloak', p: 1 });
    expect(__test.reasonFor({ ...ZERO, reply: 0 }, { ...ZERO, reply: -100 }, { reply: { ...sure, evolves: { ...sure.evolves!, p: 0.1 } }, follow: {} as never }))
      .toMatch(/^It gives up less next turn\. As you played it, about 10% of the time their Drakloak can evolve into Dragapult ex and hit \S.* for about \d+, a Knock Out\.$/);
  });

  it('counts the damage on a Pokémon that may evolve by the odds of its own Knock Out', () => {
    // Evolved it is worth 2 Prize cards: half a chance to Knock it Out is half a chance, not a sure one.
    // (No Bench: with one, their damaged Active would leave the Active Spot.)
    const b = { me: __test.cloneSide(side('me', mon('Mega Lucario ex', [F]), [mon('Frogadier')])), opp: __test.cloneSide(side('opp', mon('Drakloak', [R, P], 80))), prizesTaken: 0 };
    const next = { gust: 0, energy: { [F]: 0.5 } };
    const share = (hand: string[]) => __test.evalDeep(b, ctx({ handKnown: hand }), next).detail!.follow.koShare;
    expect(share([])).toBeCloseTo(1, 5);
    b.opp.active = { ...b.opp.active!, name: 'Dragapult ex' };
    expect(share([])).toBeCloseTo(0.5, 5);
  });

  it('counts what an attack does more on the turn its Pokémon evolved', () => {
    const L = 'Basic Lightning Energy';
    const b = { me: __test.cloneSide(side('me', mon('Drakloak'), [mon('Frogadier')])), opp: __test.cloneSide(side('opp', mon('Wattrel', [L, L]))), prizesTaken: 0 };
    const r = reply(ctx({ handKnown: ['Kilowattrel'] }), b);
    expect(r).toMatchObject({ dmg: 120, q: 1 });
    // One that evolved earlier gets no bonus.
    expect(reply(ctx(), { ...b, opp: __test.cloneSide(side('opp', { ...mon('Kilowattrel', [L, L]), line: ['Wattrel', 'Kilowattrel'], enteredTurn: 4 })) }).q).toBe(0);
  });

  it('counts the cards Recon Directive looks at', () => {
    const b = board(); b.opp.bench.push(mon('Drakloak'));
    expect(reply(ctx(), b).q).toBeGreaterThan(reply(ctx()).q);
  });

  it('gives no odds once every copy is in play or discarded', () => {
    // (`out` is counted at the start of the turn, so a copy the user's line Knocks Out stays in it.)
    expect(reply(ctx({ handUnknown: 6, out: { 'Dragapult ex': 3 } })).q).toBe(0);
  });

  it("doesn't let the player who went second evolve on their first turn", () => {
    expect(reply(ctx({ handKnown: ['Dragapult ex'] }, { seq: 1 })).q).toBe(0);
  });

  it('never makes the look-ahead better for the user', () => {
    for (const mine of ['Mega Abomasnow ex', 'Frogadier', 'Dragapult ex']) for (const theirs of ['Drakloak', 'Frogadier', 'Kadabra', 'Riolu']) {
      const b = { ...board(mon(theirs, [R, P])), me: __test.cloneSide(side('me', mon(mine, [R, P, R]))) };
      const sum = (c: never) => { const t = __test.evalDeep(b, c, 0).terms; return t.reply + t.followUp + t.exposure; };
      const evo = { Drakloak: 'Dragapult ex', Frogadier: 'Mega Greninja ex', Kadabra: 'Alakazam', Riolu: 'Mega Lucario ex' }[theirs]!;
      expect(sum(ctx({ handKnown: [evo] }))).toBeLessThanOrEqual(sum(ctx({ handKnown: [evo] }, { seq: 1 })) + 1e-6);
    }
  });
});
