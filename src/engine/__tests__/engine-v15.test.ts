// Engine 15: Phantom Dive's "put 6 damage counters on your opponent's Benched Pokémon in any way you like" is planned
// (one line per placement), and the look-ahead's follow-up counts the damage counters Adrena-Brain can move next turn.
import { it, expect, describe } from 'vitest';
import { __test } from '../policy';
import { spreadCounters } from '../effects';
import { pinPrinting, withCardIds } from '../cards';
import type { Knowledge } from '../knowledge';
import type { Mon, Side, Snapshot } from '../game';

const k: Knowledge = { mons: {} };
let uid = 1;
const R = 'Basic Fire Energy';
const P = 'Basic Psychic Energy';
const D = 'Basic Darkness Energy';
const mon = (name: string, energy: string[] = [], damage = 0): Mon => ({ uid: uid++, name, line: [name], energy, tools: [], damage, enteredTurn: 0 });
const side = (name: string, active: Mon | null, bench: Mon[] = [], extra: Partial<Side> = {}): Side => ({
  name, active, bench, prizesLeft: 6, handKnown: [], handUnknown: 5, deck: 40, discard: [], seen: {}, prizeCardsSeen: [],
  supporterPlayed: false, energyAttached: true, ...extra,
});
const snap = (me: Side, opp: Side): Snapshot => ({ eventIdx: 0, turn: 3, seq: 5, sides: { me, opp } });
const gen = (start: Snapshot, res: string[] = []) => __test.generate({
  start, user: 'me', opp: 'opp', res, k, seq: 5, ownTurn: 3, canAttack: true, canSupporter: true, stadium: undefined,
  supporterGust: true, fetched: null, defaultEnergy: P, supporterFree: true,
});
const planText = (c: { plan: { text: string }[] }) => c.plan.map(p => p.text).join(' > ');
const ctx = { k, pGust: 0, pAttach: 0.85, stadium: undefined, oppSeen: {}, myEnergy: [P, R] };

describe('spread attacks', () => {
  it('reads the counters and whether they go on the Bench only', () => {
    expect(spreadCounters("Put 6 damage counters on your opponent's Benched Pokémon in any way you like.")).toEqual({ n: 6, benchOnly: true });
    expect(spreadCounters("Put 3 damage counters on your opponent's Pokémon in any way you like.")).toEqual({ n: 3, benchOnly: false });
    expect(spreadCounters('Discard an Energy from this Pokémon.')).toBeNull();
  });

  it('plans Phantom Dive counters that Knock Out two Benched Pokemon', () => {
    const start = snap(
      side('me', mon('Dragapult ex', [R, P])),
      side('opp', mon('Mega Kangaskhan ex'), [mon('Dreepy', [], 40), mon('Drakloak', [], 60), mon('Mega Absol ex')]),
    );
    const cands = gen(start);
    const dives = cands.filter(c => /Phantom Dive: 6 damage counters/.test(planText(c)));
    expect(dives.length, cands.map(planText).join('\n')).toBeGreaterThan(1);
    const two = dives.find(c => /3 on Dreepy \(Knocked Out\)/.test(planText(c)) && /3 on Drakloak \(Knocked Out\)/.test(planText(c)));
    expect(two, dives.map(planText).join('\n')).toBeDefined();
    expect(two!.board.prizesTaken).toBe(2);
    expect(two!.board.opp.bench.map(m => m.name)).toEqual(['Mega Absol ex']);
  });

  it('puts all 6 on one Pokemon too, and scores the two Knock Outs above it', () => {
    const start = snap(
      side('me', mon('Dragapult ex', [R, P])),
      side('opp', mon('Mega Kangaskhan ex'), [mon('Dreepy', [], 40), mon('Drakloak', [], 60), mon('Mega Absol ex')]),
    );
    const dives = gen(start).filter(c => /Phantom Dive/.test(planText(c)));
    const allOnAbsol = dives.find(c => /6 on Mega Absol ex/.test(planText(c)));
    const two = dives.find(c => /3 on Dreepy \(Knocked Out\), 3 on Drakloak \(Knocked Out\)|3 on Drakloak \(Knocked Out\), 3 on Dreepy \(Knocked Out\)/.test(planText(c)));
    expect(allOnAbsol).toBeDefined();
    expect(__test.evalDeep(two!.board, ctx, 0).total).toBeGreaterThan(__test.evalDeep(allOnAbsol!.board, ctx, 0).total);
  });

  it('with no Benched Pokemon the counters go nowhere', () => {
    const op = side('opp', mon('Mega Kangaskhan ex'));
    const v = __test.spreadVariants(k, op, { n: 6, benchOnly: true }, 6, 'Phantom Dive');
    expect(v).toHaveLength(1);
    expect(v[0].taken).toBe(0);
  });
});

describe("the follow-up counts next turn's Adrena-Brain", () => {
  const board = (munkiEnergy: string[]) => ({
    me: side('me', mon('Dragapult ex', [R, P]), [mon('Munkidori', munkiEnergy), mon('Dreepy', [], 30)]),
    opp: side('opp', mon('Mega Kangaskhan ex'), [mon('Drakloak', [], 60)]),
    prizesTaken: 0,
  });

  it('sees a Knock Out the counters finish, only when Munkidori has its Darkness Energy', () => {
    const on = __test.evalDeep(board([D]), ctx, 0);
    const off = __test.evalDeep(board([]), ctx, 0);
    expect(on.terms.followUp).toBeGreaterThan(off.terms.followUp);
  });
});

describe('the follow-up Knock Out on their Active', () => {
  const C = 'Basic Fighting Energy';
  // Their Mega Kangaskhan ex (300 HP, Retreat Cost 3) already has 200 damage and no attack to make: Phantom Dive finishes it.
  const board = (kangaEnergy: string[]) => ({
    me: side('me', mon('Dragapult ex', [R, P])),
    opp: side('opp', mon('Mega Kangaskhan ex', kangaEnergy, 200), [mon('Slowpoke')]),
    prizesTaken: 0,
  });

  it('counts the escape odds: it can retreat with enough Energy, not with none, and never with an empty Bench', () => {
    const b0 = board([]); const b3 = board([C, C, C]);
    expect(__test.escapeOdds(b3.opp.active!, b3.opp, ctx)).toBe(1);
    expect(__test.escapeOdds(b0.opp.active!, b0.opp, ctx)).toBe(0); // no switching cards known without a card ledger
    expect(__test.escapeOdds(b3.opp.active!, { ...b3.opp, bench: [] }, ctx)).toBe(0);
  });

  it('expects the Knock Out only if it stays (or a gust brings it back)', () => {
    const stuck = __test.evalDeep(board([]), ctx, 0);
    const free = __test.evalDeep(board([C, C, C]), ctx, 0);
    const gust = __test.evalDeep(board([C, C, C]), ctx, 1);
    expect(stuck.detail!.follow.prizes).toBeCloseTo(3, 5);
    expect(free.detail!.follow.prizes).toBeCloseTo(0, 5);
    expect(gust.detail!.follow.prizes).toBeCloseTo(3, 5);
  });

  it("doesn't pay twice for its damage: the pressure on a Pokemon the follow-up Knocks Out comes off", () => {
    const b = board([]);
    const one = __test.evalBoard(b, ctx);
    const deep = __test.evalDeep(b, ctx, 0);
    expect(one.terms.pressure).toBeGreaterThan(150); // 3 Prizes x 2/3 of its HP x 80
    expect(deep.terms.pressure).toBeCloseTo(0, 5);
  });
});

describe('log lines', () => {
  it('reads "put a damage counter" as one counter', async () => {
    const { parseLog } = await import('../parser');
    const p = parseLog("Me's Turn\nMe's Dragapult ex used Phantom Dive on Opp's Mew ex for 200 damage.\n- Me put a damage counter on Me's Latias ex.\n");
    const e = p.events.find(x => x.kind === 'damageCounters');
    expect(e).toMatchObject({ count: 1, target: 'Latias ex' });
  });
});

describe("the opponent's cards next turn", () => {
  const o = (left: Record<string, number>, handKnown: string[] = []) => ({
    deck: { key: 'test', name: 'Test', main: [], combos: [], cards: left } as never, left, unknown: 20, handKnown, handUnknown: 4, shownGusts: 0, shownEnergy: 0,
  });

  it('Seek Inspiration: Slowking attacks with what the top card may be, Destined Fight included', () => {
    const me = side('me', mon('Dragapult ex', [R, P]));
    // A Benched Pokemon too: a trade with their last Pokemon in play would hand the user the game (engine 17 review fix).
    const opp = side('opp', mon('Slowking', [P, 'Basic Water Energy']), [mon('Pidgeot ex')]);
    // Two cards are named Slowking: the log's moves pick Seek Inspiration's (fullbench.gg logs carry no ids).
    const ids = { slowking: pinPrinting('Slowking', ['Seek Inspiration'])!, annihilape: pinPrinting('Annihilape', ['Destined Fight'])! };
    expect(ids.slowking).toBeTruthy();
    const none = withCardIds(ids, () => __test.bestReply(me, opp, { ...ctx, opp: o({}) } as never));
    const two = withCardIds(ids, () => __test.bestReply(me, opp, { ...ctx, opp: o({ Annihilape: 2 }) } as never));
    expect(none.q).toBe(0);
    expect(two.q).toBeCloseTo(2 / 20, 5); // the top card is one of 2 Annihilape among 20 unknown cards
    expect(two.target?.name).toBe('Dragapult ex');
  });

  it('reads the top-deck odds from the copies left, Pokemon without a Rule Box only', () => {
    const top = __test.oppTopDeck({ ...ctx, opp: o({ Annihilape: 2, 'Dragapult ex': 2, "Boss's Orders": 2 }) } as never);
    expect(top).toEqual([{ name: 'Annihilape', p: 0.1 }]);
  });

  it('hand disruption: Unfair Stamp only after a Knock Out; a Judge in hand is certain', () => {
    expect(__test.oppDisruption(o({ 'Unfair Stamp': 1 }), 4, false).p).toBe(0);
    expect(__test.oppDisruption(o({ 'Unfair Stamp': 1 }), 4, true).p).toBeGreaterThan(0);
    const judge = __test.oppDisruption(o({}, ['Judge']), 4, false);
    expect(judge).toEqual({ p: 1, draws: 4 });
  });
});
