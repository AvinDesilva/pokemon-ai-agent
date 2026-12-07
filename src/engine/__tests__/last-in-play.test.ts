// A Knock Out on a side's last Pokemon in play wins the game, whatever the Prize cards left.
import { it, expect } from 'vitest';
import { __test } from '../policy';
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
const ctx = { k, pGust: 0, pAttach: 0.85, stadium: undefined, oppSeen: {}, myEnergy: [P, R] } as never;

it("their reply on the user's last Pokemon wins them the game", () => {
  const alone = __test.bestReply(side('me', mon('Dreepy')), side('opp', mon('Dragapult ex', [R, P])), ctx);
  const benched = __test.bestReply(side('me', mon('Dreepy'), [mon('Dreepy')]), side('opp', mon('Dragapult ex', [R, P])), ctx);
  expect(alone.q).toBeGreaterThan(0.9);
  expect(alone.pWin).toBeCloseTo(alone.q, 5);
  expect(benched.pWin).toBe(0);
});

it("the user's follow-up doesn't count their last Pokemon as a win: they may Bench more on their turn first", () => {
  const me = { ...__test.cloneSide(side('me', mon('Dragapult ex', [R, P]))), hand: 5 };
  const f = __test.bestFollowUp(me, __test.cloneSide(side('opp', mon('Dreepy'))), ctx, 0);
  expect(f.pWin).toBe(0);
  expect(f.prizes).toBeGreaterThan(0.9);
});

it("a line that Knocks Out their last Pokemon scores the win", () => {
  const start = { eventIdx: 0, turn: 3, seq: 5, sides: { me: side('me', mon('Dragapult ex', [R, P])), opp: side('opp', mon('Dreepy')) } };
  const cands = __test.generate({
    start, user: 'me', opp: 'opp', res: [], k, seq: 5, ownTurn: 3, canAttack: true, canSupporter: true, stadium: undefined,
    supporterGust: true, fetched: null, defaultEnergy: P, supporterFree: true,
  } as never);
  const ko = cands.find(c => !c.board.opp.active && !c.board.opp.bench.length);
  expect(ko).toBeTruthy();
  expect(__test.evalBoard(ko!.board, ctx).terms.win).toBeGreaterThan(0);
});

it("Destined Fight on the user's last Pokemon is their win, with nothing given back", async () => {
  const { pinPrinting, withCardIds } = await import('../cards');
  const ids = { slowking: pinPrinting('Slowking', ['Seek Inspiration'])!, annihilape: pinPrinting('Annihilape', ['Destined Fight'])! };
  const o = { deck: { key: 't', name: 'T', main: [], combos: [], cards: { Annihilape: 2 } } as never, left: { Annihilape: 2 }, unknown: 20, handKnown: [], handUnknown: 4, shownGusts: 0, shownEnergy: 0 };
  const me = side('me', mon('Dragapult ex', [R, P]));
  const opp = side('opp', mon('Slowking', [P, 'Basic Water Energy']), [mon('Pidgeot ex')]);
  const c = { ...(ctx as object), opp: o } as never;
  const r = withCardIds(ids, () => __test.bestReply(me, opp, c));
  expect(r.pWin).toBeCloseTo(0.1, 5);
  expect(r.back).toBe(0);
  expect(withCardIds(ids, () => __test.lossFrom(opp, me, c)).loss).toBeCloseTo(0.2, 5); // 2 Prize cards, nothing back
});
