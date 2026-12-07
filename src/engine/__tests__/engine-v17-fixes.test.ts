// Engine 17 review fixes: a disruption that lets the user choose what to keep (Xerosic's Machinations) leaves a held gust
// alone; Destined Fight drawn by Seek Inspiration gives the user a Prize card for the attacker; and the follow-up's
// "their Active may leave" applies whenever the Active stood in front, not only when no Prize card was taken.
import { it, expect, describe } from 'vitest';
import { __test } from '../policy';
import { pinPrinting, withCardIds } from '../cards';
import type { Knowledge } from '../knowledge';
import type { Mon, Side } from '../game';

const k: Knowledge = { mons: {} };
let uid = 1;
const R = 'Basic Fire Energy';
const P = 'Basic Psychic Energy';
const mon = (name: string, energy: string[] = [], damage = 0): Mon => ({ uid: uid++, name, line: [name], energy, tools: [], damage, enteredTurn: 0 });
const side = (name: string, active: Mon | null, bench: Mon[] = [], extra: Partial<Side> = {}): Side => ({
  name, active, bench, prizesLeft: 6, handKnown: [], handUnknown: 5, deck: 40, discard: [], seen: {}, prizeCardsSeen: [],
  supporterPlayed: false, energyAttached: true, ...extra,
});
const ctx = { k, pGust: 0, pAttach: 0.85, stadium: undefined, oppSeen: {}, myEnergy: [P, R] };
const o = (left: Record<string, number>, handKnown: string[] = []) => ({
  deck: { key: 'test', name: 'Test', main: [], combos: [], cards: left } as never, left, unknown: 20, handKnown, handUnknown: 4, shownGusts: 0, shownEnergy: 0,
});

describe('hand disruption the user survives by choice', () => {
  it("Xerosic's Machinations doesn't count: the user keeps the gust they hold", () => {
    expect(__test.oppDisruption(o({}, ["Xerosic's Machinations"]), 4, 0)).toEqual({ p: 0, draws: 0 });
    expect(__test.oppDisruption(o({ "Xerosic's Machinations": 2 }), 4, 0).p).toBe(0);
    // A random one still does.
    expect(__test.oppDisruption(o({}, ["Xerosic's Machinations", 'Judge']), 4, 0)).toEqual({ p: 1, draws: 4 });
  });
});

// (The user has a Benched Pokemon in these: a Knock Out on their last one in play wins the opponent the game.)
describe('Destined Fight Knocks Out its own attacker too', () => {
  const ids = () => ({ slowking: pinPrinting('Slowking', ['Seek Inspiration'])!, annihilape: pinPrinting('Annihilape', ['Destined Fight'])! });

  it('the reply gives the Prize card for the attacker back', () => {
    const me = side('me', mon('Dragapult ex', [R, P]), [mon('Pidgeot ex')]);
    const opp = side('opp', mon('Slowking', [P, 'Basic Water Energy']), [mon('Pidgeot ex')]);
    const r = withCardIds(ids(), () => __test.bestReply(me, opp, { ...ctx, opp: o({ Annihilape: 2 }) } as never));
    expect(r.q).toBeCloseTo(0.1, 5);
    expect(r.prizes).toBeCloseTo(0.2, 5); // 2 Prize cards for Dragapult ex, 1 time in 10
    expect(r.back).toBeCloseTo(0.1, 5); // and 1 for Slowking
    expect(r.backWin).toBe(0);
  });

  it('a trade of one-Prize Pokemon is no threat at all', () => {
    const me = side('me', mon('Dreepy', [P]));
    const opp = side('opp', mon('Slowking', [P, 'Basic Water Energy']));
    const c = { ...ctx, opp: o({ Annihilape: 2 }) } as never;
    expect(withCardIds(ids(), () => __test.bestReply(me, opp, c)).q).toBe(0);
    expect(withCardIds(ids(), () => __test.lossFrom(opp, me, c)).loss).toBe(0);
  });

  it('when the trade wins the user the game, the reply is a win for the user', () => {
    const me = side('me', mon('Dragapult ex', [R, P]), [mon('Pidgeot ex')], { prizesLeft: 1 });
    const opp = side('opp', mon('Slowking', [P, 'Basic Water Energy']));
    const r = withCardIds(ids(), () => __test.bestReply(me, opp, { ...ctx, opp: o({ Annihilape: 2 }) } as never));
    expect(r.q).toBe(0); // they wouldn't: it hands the user the game
  });
});

describe('the Active that stood in front this turn', () => {
  it("still may leave after a Benched Knock Out (Prize cards taken don't make it a promoted one)", () => {
    // Their Active has nothing to attack with and can retreat for free; the user can Knock it Out next turn, but has no gust.
    const me = { ...side('me', mon('Dragapult ex', [R, P])), hand: 5 };
    const stuck = mon('Dreepy');
    const opp = side('opp', stuck, [mon('Pidgeot ex')]);
    const board = (taken: number, promoted?: number) => ({ me: __test.cloneSide(me), opp: { ...__test.cloneSide(opp), promoted }, prizesTaken: taken });
    const none = __test.evalDeep(board(0), ctx as never, 0).detail!.follow.prizes;
    const some = __test.evalDeep(board(0.3), ctx as never, 0).detail!.follow.prizes;
    const promoted = __test.evalDeep(board(0.3, stuck.uid), ctx as never, 0).detail!.follow.prizes;
    expect(some).toBeCloseTo(none, 5);
    expect(promoted).toBeGreaterThan(some);
  });
});

describe('which Active was put in after a Knock Out (the actual board)', () => {
  const snapOf = (opp: Side) => ({ eventIdx: 0, turn: 3, seq: 5, sides: { me: side('me', mon('Dragapult ex')), opp } });
  it('a Knock Out on the Active: the one they put in; a gust: none', () => {
    const a = mon('Dreepy'); const b = mon('Drakloak'); const c = mon('Pidgeot ex');
    const ko = [snapOf(side('opp', a, [b, c])), snapOf(side('opp', null, [b, c])), snapOf(side('opp', b, [c]))];
    expect(__test.promotedAfterKo(ko, 'opp', 0, 2)).toBe(b.uid);
    const gust = [snapOf(side('opp', a, [b, c])), snapOf(side('opp', c, [a, b]))];
    expect(__test.promotedAfterKo(gust, 'opp', 0, 1)).toBeUndefined();
    // Gusted up, then Knocked Out: the next one is promoted.
    const both = [snapOf(side('opp', a, [b, c])), snapOf(side('opp', c, [a, b])), snapOf(side('opp', a, [b]))];
    expect(__test.promotedAfterKo(both, 'opp', 0, 2)).toBe(a.uid);
    // A Benched Knock Out leaves the Active where it stood.
    const bench = [snapOf(side('opp', a, [b, c])), snapOf(side('opp', a, [c]))];
    expect(__test.promotedAfterKo(bench, 'opp', 0, 1)).toBeUndefined();
  });
});

describe('Destined Fight review follow-ups', () => {
  const ids = () => ({ slowking: pinPrinting('Slowking', ['Seek Inspiration'])!, annihilape: pinPrinting('Annihilape', ['Destined Fight'])! });

  it('gives nothing back when the Knock Out wins them the game', () => {
    const me = side('me', mon('Dragapult ex', [R, P]));
    const opp = side('opp', mon('Slowking', [P, 'Basic Water Energy']), [mon('Dreepy')], { prizesLeft: 2 });
    const c = { ...ctx, opp: o({ Annihilape: 2 }) } as never;
    const r = withCardIds(ids(), () => __test.bestReply(me, opp, c));
    expect(r.pWin).toBeCloseTo(0.1, 5);
    expect(r.back).toBe(0);
    expect(withCardIds(ids(), () => __test.lossFrom(opp, me, c)).loss).toBeCloseTo(0.2, 5); // 2 Prize cards, nothing back
  });

  it('a trade with their last Pokemon in play wins the user the game', () => {
    const me = side('me', mon('Dragapult ex', [R, P]), [mon('Dreepy')]);
    const opp = side('opp', mon('Slowking', [P, 'Basic Water Energy']));
    const r = withCardIds(ids(), () => __test.bestReply(me, opp, { ...ctx, opp: o({ Annihilape: 2 }) } as never));
    expect(r.q).toBe(0); // they wouldn't
  });

  it("the follow-up after the trade doesn't Knock Out their attacker a second time", () => {
    const me = { ...side('me', mon('Dragapult ex', [R, P]), [mon('Dragapult ex', [R, P])]), hand: 5 };
    const slow = mon('Slowking', [P, 'Basic Water Energy']);
    const opp = side('opp', slow, [mon('Pidgeot ex')]);
    const c = { ...ctx, opp: o({ Annihilape: 2 }) } as never;
    const board = { me: __test.cloneSide(me), opp: __test.cloneSide(opp), prizesTaken: 0 };
    const d = withCardIds(ids(), () => __test.evalDeep(board, c, 0)).detail!;
    expect(d.reply.self).toBeCloseTo(d.reply.q, 5); // every Knock Out here is Destined Fight
    // Branch 1 is the board with both Actives gone (they promote Pidgeot ex) and the user one Prize card further.
    const me1 = __test.cloneSide(me); me1.active = null; me1.prizesLeft -= 1;
    const op1 = __test.cloneSide(opp); op1.active = op1.bench.shift()!;
    const gone = withCardIds(ids(), () => __test.bestFollowUp(me1, op1, c, 0));
    // Not the old answer, which let the follow-up Knock Out Slowking (1 Prize card) in branch 1.
    const op1old = __test.cloneSide(opp); const me1old = __test.cloneSide(me); me1old.active = null;
    const keep = withCardIds(ids(), () => __test.bestFollowUp(me1old, op1old, c, 0));
    expect(keep.target).toBe('Slowking');
    expect(gone.target).not.toBe('Slowking');
  });
});

describe("Unfair Stamp's Knock Out condition", () => {
  it('weights its odds by the chance the turn Knocked Out a Pokemon, not by any expected Prize card', () => {
    const full = __test.oppDisruption(o({}, ['Unfair Stamp']), 4, 1);
    const some = __test.oppDisruption(o({}, ['Unfair Stamp']), 4, 0.3);
    expect(full.p).toBe(1);
    expect(some.p).toBeCloseTo(0.3, 5);
    expect(some.draws).toBe(2);
    expect(__test.oppDisruption(o({}, ['Unfair Stamp']), 4, 0).p).toBe(0);
  });

  it("a line's chance of a Knock Out: an attack's by its odds, none without one", () => {
    const mon2 = (name: string, energy: string[] = [], damage = 0) => mon(name, energy, damage);
    const start = { eventIdx: 0, turn: 3, seq: 5, sides: {
      me: side('me', mon2('Dragapult ex', [R, P])),
      opp: side('opp', mon2('Pidgeot ex'), [mon2('Dreepy', [], 10)]),
    } };
    const cands = __test.generate({
      start, user: 'me', opp: 'opp', res: [], k, seq: 5, ownTurn: 3, canAttack: true, canSupporter: true, stadium: undefined,
      supporterGust: true, fetched: null, defaultEnergy: P, supporterFree: true,
    } as never);
    for (const c of cands) {
      const odds = c.board.koOdds ?? 0;
      expect(odds).toBeGreaterThanOrEqual(0);
      expect(odds).toBeLessThanOrEqual(1);
      if (c.board.prizesTaken <= 0) expect(odds).toBe(0);
      else expect(odds).toBeGreaterThanOrEqual(Math.min(1, c.board.prizesTaken / 2) - 1e-9);
    }
    // Phantom Dive's counters Knock Out the Benched Dreepy for sure.
    expect(cands.some(c => /Dreepy \(Knocked Out\)/.test(c.plan.map(p => p.text).join(' ')) && c.board.koOdds === 1)).toBe(true);
  });
});

describe('second review', () => {
  const ids = () => ({ slowking: pinPrinting('Slowking', ['Seek Inspiration'])!, annihilape: pinPrinting('Annihilape', ['Destined Fight'])! });

  it('the threat agrees with the reply: a trade that wins the user the game is no threat', () => {
    const me = side('me', mon('Dragapult ex', [R, P]), [mon('Dreepy')], { prizesLeft: 1 });
    const opp = side('opp', mon('Slowking', [P, 'Basic Water Energy']), [mon('Pidgeot ex')]);
    const c = { ...ctx, opp: o({ Annihilape: 2 }) } as never;
    expect(withCardIds(ids(), () => __test.bestReply(me, opp, c)).q).toBe(0);
    expect(withCardIds(ids(), () => __test.lossFrom(opp, me, c)).loss).toBe(0);
  });

  it("trading their last Pokemon for the user's last is no win for the user", () => {
    const me = side('me', mon('Dragapult ex', [R, P]));
    const opp = side('opp', mon('Slowking', [P, 'Basic Water Energy']));
    const r = withCardIds(ids(), () => __test.bestReply(me, opp, { ...ctx, opp: o({ Annihilape: 2 }) } as never));
    expect(r.q).toBe(0); // a tie: no win for either side, so not worth more than any other reply
    expect(r.pWin).toBe(0);
    expect(r.backWin).toBe(0);
  });

  it('counts a Knock Out under even odds in the chance of one', () => {
    const odds = __test.spreadVariants(k, side('opp', mon('Pidgeot ex'), [mon('Dreepy', [], 0)]), { n: 7, benchOnly: true }, 6, 'Phantom Dive');
    expect(odds.every(v => v.koOdds >= 0 && v.koOdds <= 1)).toBe(true);
    expect(odds.some(v => v.koOdds === 1)).toBe(true); // 7 counters on 70-HP Dreepy
  });
});
