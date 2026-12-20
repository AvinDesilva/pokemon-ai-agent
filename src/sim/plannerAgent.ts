// The planner-guided bot (docs/simulator.md, "Planner-guided bot"): the heuristic bot, steered once a turn by the review
// engine's turn planner. At the turn's first main-menu decision (and again whenever the hand gains cards) the board is
// converted to the engine's (toEngine.ts) and planTurn picks the best line with its look-ahead. The bot doesn't replay
// that line step by step; it keeps the heuristic bot's choices and bends them toward the line's highlights:
//  - Energy from the hand goes to the Pokémon the line attaches to;
//  - before the turn ends (an attack, or End turn) it first does what the line still has to do: bench the Pokémon the
//    line benches, play the gust on the line's target, retreat or switch the line's attacker in, attach the Energy;
//  - the attack is the line's attack, and the line's attacker is the one promoted or switched in;
//  - a gust's target is the line's.
// Everything else (searches, discards, draw Supporters, the opponent's turn) is the heuristic bot's. heuristicAgent
// itself is unchanged: it stays the independent baseline the calibration compares this bot with.
import { trainer, withCardIds } from '../engine/cards';
import { isSupporter } from '../engine/game';
import { findCopy } from '../engine/copies';
import { planTurn, type PlanResult } from '../engine/policy';
import { heuristicAgent, type Agent } from './agents';
import { monAt, monName, nameOf, opp } from './engine';
import { ME, THEM, ownCards, simCardIds, simKnowledge, toSnapshot } from './toEngine';
import type { Choice, GameState, Mon, Option, PlayerId } from './types';

const A = { END: 0, BENCH: 1, EVOLVE: 2, ATTACH: 3, PLAY: 4, RETREAT: 5, ABILITY: 6, ATTACK: 7, HAND_ABILITY: 8, BENCH_ATTACK: 9 } as const;
const GUSTS = /^(Boss's Orders|Prime Catcher|Counter Catcher|Pokémon Catcher)$/;
const SWITCHES = /^(Switch|Switch Cart|Escape Rope)$/;

export interface PlannerOptions {
  /** How many lines the look-ahead re-ranks (the review's LOOK.top, 12, by default). */
  top?: number;
  /** Counts what the planner did, for the measurement script (planner-bench.ts). */
  stats?: PlannerStats;
}
export interface PlannerStats { plans: number; ms: number; errors: number; steered: number }

/** What the bot takes from a line: where its pieces are, by the sim's uids where the line names a Pokémon in play. */
interface Steer {
  turn: number;
  hand: string;
  res: PlanResult;
  /** The Pokémon the line attaches Energy from the hand to (uid in play at planning time), and the Energy. */
  attach?: { uid?: number; name: string; energy: string };
  /** The line's attacker: its uid if it was in play at planning time (it may evolve), else its name. */
  attacker?: { uid?: number; name: string };
  attack?: string;
  gust?: { card: string; target: string };
  /** The line retreats or switches its attacker in. */
  moveUp: boolean;
  benched: string[];
  gustDone: boolean;
  /** Energy an effect attaches (Crispin, Teal Dance, Metal Maker): which Energy goes to which Pokémon, in order. */
  effectAttach: { energy: string; to: string }[];
  /** The line's Energy Switch moves. */
  moves: { energy: string; from: string; to: string }[];
  /** Trainers the line plays by name (Crispin, Switch...), other than Energy Switch and the gust, not yet played. */
  trainers: string[];
  /** The Energy Switch move being played now. */
  moveNow?: { energy: string; from: string; to: string };
}

const plain = (label: string) => label.trim().replace(/^(?:\d+(?:st|nd|rd|th) )?(?:Active|Benched) /, '').replace(/^Benched /, '');
const uidOf = (sn: ReturnType<typeof toSnapshot>, label: string) => findCopy(sn.sides[ME], label)?.uid;

function steerFrom(s: GameState, p: PlayerId, res: PlanResult, handKey: string): Steer {
  const sn = toSnapshot(s, p);
  const st: Steer = { turn: s.turn, hand: handKey, res, moveUp: false, benched: [...(res.highlight.benched ?? [])], gustDone: false, effectAttach: [], moves: [], trainers: [] };
  const hand = new Set(s.p[p].hand.map(u => nameOf(s, u)));
  for (const { text } of res.plan) {
    let m: RegExpMatchArray | null;
    const head = /^([^:]+): /.exec(text)?.[1];
    if (head && hand.has(head) && trainer(head) && head !== 'Energy Switch' && !GUSTS.test(head)) st.trainers.push(head);
    if ((m = text.match(/^Energy Switch: move (.+? Energy) from (.+?) to (.+)$/))) {
      st.moves.push({ energy: m[1], from: plain(m[2]), to: plain(m[3]) });
      continue;
    }
    // Energy an effect attaches: "Crispin: attach X to Y, Z to your hand", "Teal Dance (X to Y)".
    if (/^[^:]+: /.test(text) && !/^Energy Switch/.test(text)) {
      for (const x of text.matchAll(/(Basic \w+ Energy|[\w' ]+ Energy) to ((?:\d+(?:st|nd|rd|th) )?(?:Active |Benched )?[^,)]+)/g)) {
        if (!/your hand/.test(x[2])) st.effectAttach.push({ energy: x[1].replace(/^.*?(Basic \w+ Energy)$/, '$1'), to: plain(x[2]) });
      }
    }
    if ((m = text.match(/^Attach (.+? Energy) to (.+)$/)) && !/from the Prize card/.test(text)) {
      st.attach ??= { uid: uidOf(sn, m[2]), name: m[2].replace(/^(?:\d+(?:st|nd|rd|th) )?(?:Active|Benched) /, ''), energy: m[1] };
    } else if ((m = text.match(/^(.+?) uses ([^:]+?)(?::| for | on |$)/))) {
      const name = m[1].replace(/^(?:\d+(?:st|nd|rd|th) )?(?:Active|Benched) /, '');
      st.attacker = { uid: uidOf(sn, m[1]), name };
      st.attack = m[2].trim();
    } else if ((m = text.match(/^(.+?) on (.+)$/)) && GUSTS.test(m[1])) {
      st.gust = { card: m[1], target: m[2] };
    } else if (/^Retreat |: bring up |brings up /.test(text)) {
      st.moveUp = true;
    }
  }
  // The attacker the highlight names, when no step said "uses" (it shouldn't happen, but the highlight is the contract).
  if (!st.attacker && res.highlight.attacker) st.attacker = { name: res.highlight.attacker };
  return st;
}

const mons = (s: GameState, p: PlayerId) => [s.p[p].active, ...s.p[p].bench].filter((m): m is Mon => !!m);
/** The sim Pokémon a step means: the one with that uid (its Basic), else the first of that name, the Active first. */
function find(s: GameState, p: PlayerId, t: { uid?: number; name: string }): Mon | undefined {
  const all = mons(s, p);
  return (t.uid !== undefined ? all.find(m => m.stack[0] === t.uid) : undefined) ?? all.find(m => monName(s, m) === t.name);
}
const refOf = (s: GameState, p: PlayerId, m: Mon) => (s.p[p].active === m ? -1 : s.p[p].bench.indexOf(m));

export const plannerAgent = (seed: number, o: PlannerOptions = {}): Agent => {
  const base = heuristicAgent(seed);
  let steer: Steer | null = null;
  let gustPending = false;
  const handKey = (s: GameState, p: PlayerId) => s.p[p].hand.map(u => nameOf(s, u)).sort().join('|');

  const plan = (s: GameState, p: PlayerId): Steer | null => {
    const key = handKey(s, p);
    // Plan once a turn; again only when the hand gained a card the last plan didn't have (a draw or a search).
    if (steer && steer.turn === s.turn) {
      const before = steer.hand.split('|');
      const gained = key.split('|').some(c => { const i = before.indexOf(c); if (i < 0) return true; before.splice(i, 1); return false; });
      if (!gained) { steer.hand = key; return steer; }
    }
    const t0 = performance.now();
    try {
      const own = ownCards(s, p);
      const start = toSnapshot(s, p);
      const res = withCardIds(simCardIds(s), () => planTurn({
        start, user: ME, opp: THEM, k: simKnowledge(s), hand: own.hand, pool: own.pool, ownTurn: start.turn,
        supporterDone: s.flags.supporterPlayed, attachDone: s.flags.energyAttached, retreatDone: s.flags.retreated, top: o.top,
      }));
      const prev = steer?.turn === s.turn ? steer : null;
      steer = res ? steerFrom(s, p, res, key) : null;
      if (steer && prev) steer.gustDone = prev.gustDone;
      if (o.stats) o.stats.plans++;
    } catch {
      steer = null;
      if (o.stats) o.stats.errors++;
    }
    if (o.stats) o.stats.ms += performance.now() - t0;
    return steer;
  };

  const steerMain = (s: GameState, c: Choice, pick: number): number => {
    const p = c.player;
    const pl = s.p[p];
    const st = plan(s, p);
    if (!st) return pick;
    const opts = c.options;
    const chosen = opts[pick];
    const find1 = (f: (x: Option) => boolean) => opts.findIndex(f);
    const name = (uid: number) => nameOf(s, uid);
    const attacker = st.attacker ? find(s, p, st.attacker) : undefined;
    const attachTo = st.attach ? find(s, p, st.attach) : undefined;
    const attachOpt = (energy?: string) => attachTo ? find1(x => x.v[0] === A.ATTACH && x.v[2] === refOf(s, p, attachTo) && (!energy || name(x.v[1]) === energy)) : -1;

    // Energy from the hand: to the line's Pokémon (the line's Energy if held, else the one the heuristic picked).
    if (chosen.v[0] === A.ATTACH && attachTo && chosen.v[2] !== refOf(s, p, attachTo)) {
      const i = Math.max(attachOpt(st.attach!.energy), find1(x => x.v[0] === A.ATTACH && x.v[1] === chosen.v[1] && x.v[2] === refOf(s, p, attachTo)));
      if (i >= 0) return i;
    }
    // The line's Supporter, not another one.
    if (chosen.v[0] === A.PLAY && isSupporter(name(chosen.v[1]))) {
      const want = st.trainers.find(isSupporter);
      if (want && want !== name(chosen.v[1])) {
        const i = find1(x => x.v[0] === A.PLAY && name(x.v[1]) === want);
        if (i >= 0) { st.trainers.splice(st.trainers.indexOf(want), 1); return i; }
      }
    }
    if (chosen.v[0] === A.PLAY) { const j = st.trainers.indexOf(name(chosen.v[1])); if (j >= 0) st.trainers.splice(j, 1); }
    const ending = chosen.v[0] === A.END || chosen.v[0] === A.ATTACK || chosen.v[0] === A.BENCH_ATTACK;
    if (!ending) return pick;
    // Before the turn ends, what the line still has to do.
    for (const b of st.benched) {
      const i = find1(x => x.v[0] === A.BENCH && name(x.v[1]) === b);
      if (i >= 0) { st.benched.splice(st.benched.indexOf(b), 1); return i; }
    }
    if (!s.flags.energyAttached && st.attach) {
      const i = attachOpt(st.attach.energy);
      if (i >= 0) return i;
    }
    if (st.gust && !st.gustDone && mons(s, opp(p)).some(m => monName(s, m) === st.gust!.target) && s.p[opp(p)].active && monName(s, s.p[opp(p)].active!) !== st.gust.target) {
      const i = find1(x => x.v[0] === A.PLAY && name(x.v[1]) === st.gust!.card);
      if (i >= 0) { st.gustDone = true; gustPending = true; return i; }
    }
    for (const t of st.trainers) {
      const i = find1(x => x.v[0] === A.PLAY && name(x.v[1]) === t);
      st.trainers.splice(st.trainers.indexOf(t), 1);
      if (i >= 0) return i;
      break;
    }
    if (st.moves.length) {
      const i = find1(x => x.v[0] === A.PLAY && name(x.v[1]) === 'Energy Switch');
      if (i >= 0) { st.moveNow = st.moves.shift(); return i; }
    }
    if (attacker && pl.active !== attacker && st.moveUp) {
      const sw = find1(x => x.v[0] === A.PLAY && SWITCHES.test(name(x.v[1])));
      if (sw >= 0) return sw;
      const r = find1(x => x.v[0] === A.RETREAT);
      if (r >= 0) return r;
    }
    // The line's attack.
    if (st.attack && chosen.v[0] === A.ATTACK) {
      const i = find1(x => (x.v[0] === A.ATTACK || x.v[0] === A.BENCH_ATTACK) && x.label === `Attack: ${st.attack}`);
      if (i >= 0) return i;
    }
    // The line attacks and the heuristic would end the turn instead.
    if (st.attack && chosen.v[0] === A.END) {
      const i = find1(x => (x.v[0] === A.ATTACK || x.v[0] === A.BENCH_ATTACK) && x.label === `Attack: ${st.attack}`);
      if (i >= 0) return i;
    }
    return pick;
  };

  return (s, c) => {
    const picks = base(s, c);
    const p = c.player;
    if (c.kind === 'main' && s.phase === 'main' && s.cur === p) {
      const i = steerMain(s, c, picks[0]);
      if (i !== picks[0] && o.stats) o.stats.steered++;
      return [i];
    }
    if (!steer || steer.turn !== s.turn || s.cur !== p) return picks;
    // Energy Switch: the line's move, then where it goes.
    const mv = steer.moveNow;
    if (mv && c.prompt === 'Energy Switch: move which Basic Energy?') {
      const i = c.options.findIndex(x => { const m = monAt(s.p[p], x.v[0]); return !!m && monName(s, m) === mv.from && nameOf(s, x.v[1]) === mv.energy; });
      if (i >= 0) return [i];
    }
    if (mv && c.kind === 'target' && c.owner === p && /^Move .+ to which Pokémon\?$/.test(c.prompt)) {
      steer.moveNow = undefined;
      const i = c.options.findIndex(x => { const m = monAt(s.p[p], x.v[0]); return !!m && monName(s, m) === mv.to; });
      if (i >= 0) return [i];
    }
    // Energy an effect attaches: where the line put it.
    const at = c.kind === 'target' && c.owner === p ? /^Attach (.+) to which Pokémon\?$/.exec(c.prompt) : null;
    if (at) {
      const j = steer.effectAttach.findIndex(x => x.energy === at[1]);
      if (j >= 0) {
        const to = steer.effectAttach.splice(j, 1)[0].to;
        const i = c.options.findIndex(x => { const m = monAt(s.p[p], x.v[0]); return !!m && monName(s, m) === to; });
        if (i >= 0) return [i];
      }
    }
    // The gust's target: the line's.
    if (gustPending && c.kind === 'target' && c.owner === opp(p) && steer.gust) {
      gustPending = false;
      const i = c.options.findIndex(x => { const m = monAt(s.p[opp(p)], x.v[0]); return !!m && monName(s, m) === steer!.gust!.target; });
      if (i >= 0) return [i];
    }
    // Who comes up on a retreat or switch: the line's attacker.
    if ((c.kind === 'retreatTo' || (c.kind === 'target' && c.owner === p && /Switch|switch|Active/.test(c.prompt))) && steer.attacker) {
      const a = find(s, p, steer.attacker);
      const i = a ? c.options.findIndex(x => (x.v[0] >= 0 ? s.p[p].bench[x.v[0]] : monAt(s.p[p], x.v[0])) === a) : -1;
      if (i >= 0) return [i];
    }
    return picks;
  };
};
