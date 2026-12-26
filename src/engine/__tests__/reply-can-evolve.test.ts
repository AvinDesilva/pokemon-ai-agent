// Their next attack may come after they evolve (replyEvolution in policy.ts).
import { describe, it, expect } from 'vitest';
import { __test } from '../policy';
import type { OppCards } from '../decks';
import { P, R, k, mon, side } from './board';

const opp = (o: Partial<OppCards> = {}): OppCards => ({ deck: null, left: {}, unknown: 40, handKnown: [], handUnknown: 0, shownGusts: 0, shownEnergy: 0, ...o });
const ctx = (o: Partial<OppCards> = {}, more = {}) => ({ k, pGust: 0, pAttach: 0, stadium: undefined, oppSeen: {}, myEnergy: [], seq: 5, opp: opp(o), ...more }) as never;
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

  it('counts the cards Recon Directive looks at', () => {
    const b = board(); b.opp.bench.push(mon('Drakloak'));
    expect(reply(ctx(), b).q).toBeGreaterThan(reply(ctx()).q);
  });

  it('gives no odds once every copy is in play or discarded', () => {
    const b = board(); b.opp.discard = ['Dragapult ex', 'Dragapult ex', 'Dragapult ex'];
    expect(reply(ctx({ handUnknown: 6 }), b).q).toBe(0);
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
