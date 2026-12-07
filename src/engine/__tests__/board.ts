// Shared by the engine's test files: made-up boards for the policy to plan from. Each test file runs in its own worker,
// so `uid` counts from 1 in every file, as it did when each file had its own copy of these.
import { __test } from '../policy';
import type { Knowledge } from '../knowledge';
import type { Mon, Side, Snapshot } from '../game';

export const D = 'Basic Darkness Energy';
export const P = 'Basic Psychic Energy';
export const R = 'Basic Fire Energy';
export const G = 'Basic Grass Energy';
export const F = 'Basic Fighting Energy';

/** No card knowledge from a log: the engine reads everything from the card data. */
export const k: Knowledge = { mons: {} };

let uid = 1;
/** A Pokemon in play: a new uid each call. */
export const mon = (name: string, energy: string[] = [], damage = 0, extra: Partial<Mon> = {}): Mon =>
  ({ uid: uid++, name, line: [name], energy, tools: [], damage, enteredTurn: 0, ...extra });

/** A player's side: 6 Prize cards, 5 unknown hand cards, 40 in the deck, nothing played this turn. */
export const side = (name: string, active: Mon | null, bench: Mon[] = [], extra: Partial<Side> = {}): Side => ({
  name, active, bench, prizesLeft: 6, handKnown: [], handUnknown: 5, deck: 40, discard: [], seen: {}, prizeCardsSeen: [],
  supporterPlayed: false, energyAttached: false, ...extra,
});

/** The board at the start of the user's turn (`me` against `opp`): turn 3, half-turn 5 unless given. */
export const snap = (me: Side, opp: Side, at: { turn?: number; seq?: number; stadium?: Snapshot['stadium'] } = {}): Snapshot =>
  ({ eventIdx: 0, turn: at.turn ?? 3, seq: at.seq ?? 5, sides: { me, opp }, ...(at.stadium ? { stadium: at.stadium } : {}) });

export type GenArgs = Parameters<typeof __test.generate>[0];
/**
 * The engine's candidate lines for `me` from a board, with `res` the cards in hand. The defaults: half-turn 5, the
 * user's own turn 3, can attack and play a Supporter, no Stadium, Darkness as the Energy to attach. A test file passes
 * its own defaults once; a test passes `extra` for one call.
 */
export const generator = (defaults: Partial<GenArgs> = {}) =>
  (start: Snapshot, res: string[] = [], extra: Partial<GenArgs> = {}) => __test.generate({
    start, user: 'me', opp: 'opp', res, k, seq: 5, ownTurn: 3, canAttack: true, canSupporter: true, stadium: undefined,
    supporterGust: true, fetched: null, defaultEnergy: D, supporterFree: true, ...defaults, ...extra,
  } as GenArgs);

/** A candidate's plan as one line of text. */
export const planText = (c: { plan: { text: string }[] }) => c.plan.map(p => p.text).join(' > ');
