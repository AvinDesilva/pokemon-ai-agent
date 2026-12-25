// The simulator's board as the review engine sees it (src/sim/toEngine.ts), and the engine's planner on it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { withCardIds } from '../../engine/cards';
import type { Mon as EngineMon, Snapshot } from '../../engine/game';
import { planTurn } from '../../engine/policy';
import { heuristicAgent } from '../agents';
import { DECKS, determinise, newGame, step } from '../index';
import { monName, nameOf } from '../engine';
import { checkGame, type CheckInput } from '../replayCheck';
import { ME, THEM, ownCards, simCardIds, simKnowledge, toSnapshot } from '../toEngine';
import type { GameState, Mon, PlayerId } from '../types';
import { board } from './board';
import { plannerAgent, type PlannerStats } from '../plannerAgent';

/** Each main-menu decision at the start of a turn in a heuristic-bot game, with the state at that point (copied). */
function turnStarts(a: string, b: string, seed: number, maxTurn = 40): GameState[] {
  const s = newGame({ deckA: DECKS[a], deckB: DECKS[b], seed });
  const agents = [heuristicAgent(seed * 2 + 1), heuristicAgent(seed * 2 + 2)];
  const out: GameState[] = [];
  let last = -1;
  while (s.result === null && s.pending && s.turn <= maxTurn) {
    const c = s.pending;
    if (c.kind === 'main' && s.turn !== last) { last = s.turn; out.push(structuredClone(s)); }
    step(s, agents[c.player](s, c));
  }
  return out;
}

const plan = (s: GameState, p: PlayerId) => {
  const own = ownCards(s, p);
  const start = toSnapshot(s, p);
  return withCardIds(simCardIds(s), () => planTurn({ start, user: ME, opp: THEM, k: simKnowledge(s), hand: own.hand, pool: own.pool, ownTurn: start.turn }));
};

const desc = (m: EngineMon) => `${m.name} ${m.damage} ${[...m.energy].sort().join('+')} ${m.tools.length}`;
const simDesc = (s: GameState, m: Mon) => `${monName(s, m)} ${m.dmg} ${m.energy.map(u => nameOf(s, u)).sort().join('+')} ${m.tool === null ? 0 : 1}`;

describe('sim board to engine Snapshot', () => {
  const states = [...turnStarts('kangaskhanOgerpon', 'dragapult', 3), ...turnStarts('excadrill', 'kangaskhanRayquaza', 5)];

  it('carries the board over: Pokémon, damage, Energy, Tools, Prize cards, counts and the Stadium', () => {
    expect(states.length).toBeGreaterThan(10);
    for (const s of states) {
      const p = s.pending!.player;
      const sn = toSnapshot(s, p);
      expect(sn.seq).toBe(s.turn);
      expect(sn.turnPlayer).toBe(ME);
      for (const [q, name] of [[p, ME], [1 - p, THEM]] as [PlayerId, string][]) {
        const side = sn.sides[name], pl = s.p[q];
        expect(side.active && desc(side.active)).toBe(pl.active && simDesc(s, pl.active));
        expect(side.bench.map(desc)).toEqual(pl.bench.map(m => simDesc(s, m)));
        expect(side.prizesLeft).toBe(pl.prizes.length);
        expect(side.deck).toBe(pl.deck.length);
        expect(side.handKnown.length + side.handUnknown).toBe(pl.hand.length);
        expect(side.discard.length).toBe(pl.discard.length);
      }
      expect(sn.stadium?.name).toBe(s.stadium ? nameOf(s, s.stadium.uid) : undefined);
    }
  });

  it("names the player's own hand and only the cards of the opponent's they have seen", () => {
    for (const s of states) {
      const p = s.pending!.player, o = s.p[1 - p];
      const sn = toSnapshot(s, p);
      expect([...sn.sides[ME].handKnown].sort()).toEqual(s.p[p].hand.map(u => nameOf(s, u)).sort());
      expect([...sn.sides[THEM].handKnown].sort()).toEqual(o.shown.map(u => nameOf(s, u)).sort());
      expect(sn.sides[THEM].prizeCardsSeen).toEqual([]);
    }
  });

  it("doesn't change when the cards the player can't see are dealt again", () => {
    let checked = 0;
    for (const s of states) {
      const p = s.pending!.player;
      if (s.stack.length) continue;
      const base = toSnapshot(s, p);
      const own = ownCards(s, p);
      for (const seed of [1, 2]) {
        const d = determinise(s, p, seed);
        expect(toSnapshot(d, p)).toEqual(base);
        const o2 = ownCards(d, p);
        expect(o2.hand).toEqual(own.hand);
        expect(o2.pool).toEqual(own.pool);
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(10);
  });

  it("matches the log reader's board on real games replayed through the simulator", () => {
    const dir = join(__dirname, 'fixtures', 'rules-check');
    const games = JSON.parse(readFileSync(join(dir, 'games.json'), 'utf8')) as Pick<CheckInput, 'id' | 'simDecks' | 'floors'>[];
    let boards = 0;
    for (const g of games.slice(0, 3)) {
      const onBoard = (s: GameState, sn: Snapshot) => {
        if (s.phase !== 'main') return;
        const mine = toSnapshot(s, 0);
        for (const [real, ours] of [[sn.sides.Player, mine.sides[ME]], [sn.sides.Opponent, mine.sides[THEM]]]) {
          if (!real?.active) continue;
          const key = (ms: EngineMon[]) => ms.map(desc).sort();
          expect(key([ours.active!, ...ours.bench].filter(Boolean))).toEqual(key([real.active, ...real.bench]));
          expect(ours.prizesLeft).toBe(real.prizesLeft);
        }
        boards++;
      };
      checkGame({ ...g, log: readFileSync(join(dir, `${g.id}.txt`), 'utf8'), onBoard });
    }
    expect(boards).toBeGreaterThan(100);
  });
});

describe('planTurn on sim boards', () => {
  it('plans every turn of a game without throwing', () => {
    for (const s of turnStarts('kangaskhanOgerpon', 'dragapult', 7, 20)) {
      const r = plan(s, s.pending!.player);
      expect(r).not.toBeNull();
      expect(Number.isFinite(r!.score)).toBe(true);
    }
  }, 30_000); // a whole planned game: 2.7 to 5.4 s on the CI runner (2026-12-24), too close to the 5 s default

  it('finds a Knock Out with the printing the simulator plays', () => {
    // Dragapult ex with Fire and Psychic Energy against an Abra: Phantom Dive Knocks it Out.
    const s = board({ a: ['sv06-128', 'sv06-129', 'sv06-130'], energyA: ['mee-10', 'mee-13'], b: ['me01-54'], benchB: [['me01-54']] });
    const r = plan(s, 0)!;
    expect(r.highlight.attacker).toBe('Dragapult ex');
    expect(r.prizesTaken).toBeGreaterThanOrEqual(1);
  });

  it("keeps the opponent's hidden hand out of the plan", () => {
    const s = board({ a: ['sv06-128', 'sv06-129', 'sv06-130'], energyA: ['mee-10', 'mee-13'], b: ['me01-54'], benchB: [['me01-54']] });
    const other = structuredClone(s);
    // Swap the opponent's unseen hand for cards from their deck (same counts): the plan must not move.
    const o = other.p[1];
    o.shown = [];
    o.hand.push(...o.deck.splice(0, 3));
    o.deck.push(...o.hand.splice(0, o.hand.length - 3));
    s.p[1].hand.push(...s.p[1].deck.splice(-3));
    s.p[1].shown = [];
    expect(o.hand.length).toBe(s.p[1].hand.length);
    expect(toSnapshot(other, 0)).toEqual(toSnapshot(s, 0));
    expect(plan(other, 0)!.plan).toEqual(plan(s, 0)!.plan);
  });
});

describe('plannerAgent', () => {
  it('plays whole games for Basic Box and Excadrill, planning each turn without errors', () => {
    for (const [a, b] of [['kangaskhanOgerpon', 'dragapult'], ['excadrill', 'kangaskhanRayquaza']]) {
      const stats: PlannerStats = { plans: 0, ms: 0, errors: 0, steered: 0 };
      const s = newGame({ deckA: DECKS[a], deckB: DECKS[b], seed: 11 });
      const agents = [plannerAgent(23, { stats }), heuristicAgent(24)];
      let n = 0;
      while (s.result === null && s.pending && ++n < 50_000) step(s, agents[s.pending.player](s, s.pending));
      expect(s.result).not.toBeNull();
      expect(stats.plans).toBeGreaterThan(3);
      expect(stats.errors).toBe(0);
    }
  }, 30_000); // two whole planned games: ~2.5 s here, 6.4 s on the CI runner (2026-12-21), past the 5 s default

  it("follows the planner's line: its Energy target, its attacker and its attack", () => {
    // Dragapult ex one Energy short of Phantom Dive on the Bench, an Abra Active, one Psychic Energy in hand.
    const s = board({ a: ['me01-54'], benchA: [['sv06-128', 'sv06-129', 'sv06-130']], b: ['me01-54'], hand: ['mee-13'] });
    s.p[0].bench[0].energy.push(s.keys.push('mee-10') - 1);
    const line = plan(s, 0)!;
    const steps: string[] = [];
    const agent = plannerAgent(5);
    while (s.cur === 0 && s.pending?.player === 0 && steps.length < 20) {
      const c = s.pending;
      const [i] = agent(s, c);
      steps.push(c.options[i].label);
      step(s, [i]);
    }
    const text = steps.join(' / ');
    expect(text).toMatch(new RegExp(`Attach Basic Psychic Energy to ${line.highlight.attachTo}`));
    const atk = /uses ([^:]+?)(?::| for )/.exec(line.plan.map(x => x.text).join(' > '))![1];
    expect(text).toContain(`Attack: ${atk}`);
    expect(line.highlight.attacker).toBe('Dragapult ex');
  });
});
