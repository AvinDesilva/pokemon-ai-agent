// "Engine" move policy. Outcome of the agent debate (see docs/ and the debate summary):
//  - B: generate whole turns in a canonical order and score the END-OF-TURN board with labelled terms.
//  - A: attack planner (attacker x attack x target) and hard overrides (missed KO / missed winning KO)
//       that set the label floor and the reason.
//  - C: the opponent's threat is a probability (closed-form odds they hold a gust card), not a flat penalty.
//  - All: when the user did something the engine can't simulate and the engine found nothing better,
//    the turn is "Unrated" rather than "Best": the engine can't claim the turn was right.
// Card facts (HP, attack costs and damage, weakness, retreat, abilities) come from the card database,
// with log-learned facts as a fallback. Effects simulated from card text live in effects.ts.
import type { ParsedLog, LogEvent } from './parser';
import { type Snapshot, type Side, type Mon, attachSource, inferHiddenHand } from './game';
import { trainer, pokemon, energyType, canPay, type TypeLetter } from './cards';
import {
  type Knowledge, prizeValue, koChance, bestAttack, attackCost, hpEstimate,
  isBasicPokemon, evolvesFrom, basicOf, retreatCost,
} from './knowledge';
import {
  type Stadium, abilitiesOn, accelAbility, deckAttach, expectedDeckAttach, moveEnergy, freeRetreat, boostedTypes,
} from './effects';

export type Label = 'Best' | 'Good' | 'Inaccuracy' | 'Mistake' | 'Unrated';

export interface Terms { prizes: number; win: number; reply: number; followUp: number; exposure: number; readyNext: number; pressure: number; evolution: number; bench: number; energy: number }
export const TERM_LABEL: Record<keyof Terms, string> = {
  prizes: 'Prizes this turn', win: 'Winning now', reply: 'Their next attack', followUp: 'Your next attack',
  exposure: 'Risk after that', readyNext: 'Attackers ready',
  pressure: 'Damage on board', evolution: 'Evolutions', bench: 'Bench', energy: 'Energy in play',
};

export interface PlanStep { text: string }
export interface Highlight { attacker?: string; target?: string; attachTo?: string; gust?: string; benched?: string[]; evolved?: string[] }

export interface TurnReview {
  turn: number;            // the user's own turn number
  seq: number;
  startEvent: number;
  endEvent: number;
  label: Label;
  gap: number;
  accuracy: number | null; // null when Unrated
  engineScore: number;
  actualScore: number;
  engineTerms: Terms;
  actualTerms: Terms;
  plan: PlanStep[];
  highlight: Highlight;
  reason: string;
  notes: string[];
  engineBetter: boolean;
  /** Cards the engine let itself use this turn. */
  resources: string[];
  /** Of those, cards we only know were in hand because they were revealed later. */
  inferred: string[];
}

const W = { prizes: 250, win: 3000, exposure: -120, readyNext: 90, pressure: 80, evolution: 40, bench: 15, energy: 20 };

const gustText = (c: string) => trainer(c)?.t ?? '';
const isGust = (c: string) => /switch in 1 of your opponent's benched/i.test(gustText(c)) || ["Boss's Orders", 'Counter Catcher', 'Prime Catcher'].includes(c);
const gustBasicOnly = (c: string) => /opponent's benched basic/i.test(gustText(c));
const isSwitch = (c: string) => /switch your active pok[eé]mon with 1 of your benched/i.test(trainer(c)?.t ?? '') || ['Switch', 'Switch Cart', 'Escape Rope'].includes(c);

interface SimSide { active: Mon | null; bench: Mon[]; prizesLeft: number }
interface SimBoard { me: SimSide; opp: SimSide; prizesTaken: number }

const cloneSide = (s: Side | SimSide): SimSide => ({ active: s.active ? structuredClone(s.active) : null, bench: structuredClone(s.bench), prizesLeft: s.prizesLeft });
const mons = (s: SimSide) => (s.active ? [s.active, ...s.bench] : [...s.bench]);
const countOf = (arr: string[]) => arr.reduce<Record<string, number>>((m, c) => ((m[c] = (m[c] ?? 0) + 1), m), {});

function choose(n: number, k: number): number {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 1; i <= k; i++) r = (r * (n - k + i)) / i;
  return r;
}

/** Odds the opponent can gust next turn: hypergeometric on their unseen cards. */
export function gustOdds(opp: Side): number {
  const seen = Object.entries(opp.seen).reduce((n, [c, v]) => n + (isGust(c) ? v : 0), 0);
  const g = seen >= 4 ? 0 : Math.max(1, 3 - seen); // prior: ~3 gust cards in a 60-card deck
  const hand = opp.handUnknown;
  const pool = Math.max(1, opp.deck + hand + opp.prizesLeft);
  const k = Math.min(pool, hand + 1);
  return 1 - choose(pool - g, k) / choose(pool, k);
}

/** myEnergy: the Basic Energy kinds the user plays, for "one more attachment powers it up". */
interface EvalCtx { k: Knowledge; pGust: number; stadium: Stadium; oppSeen: Record<string, number>; myEnergy: string[] }

const TYPE_NAME: Record<string, string> = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal' };

/**
 * The opponent's Pokemon after their next turn's energy: one manual attachment of its own type, plus
 * any energy-acceleration Abilities on their board we understand (e.g. Teal Dance on this Pokemon).
 */
function withAttach(m: Mon, board: Mon[], stadium: Stadium): Mon {
  const t = pokemon(m.name)?.ty?.[0];
  const extra = [t && TYPE_NAME[t] ? `Basic ${TYPE_NAME[t]} Energy` : 'Colorless Energy'];
  for (const o of board) {
    if (!abilitiesOn(o.name, stadium)) continue;
    const ab = accelAbility(o.name);
    if (ab && (ab.self ? o.uid === m.uid : true) && TYPE_NAME[ab.type]) extra.push(`Basic ${TYPE_NAME[ab.type]} Energy`);
  }
  return { ...m, energy: [...m.energy, ...extra] };
}

/**
 * The opponent's board if they evolve next turn: for each Pokemon, an evolution of it we've seen in their deck
 * but not all copies of which are in play (Bayleef -> Meganium once a Meganium has shown up).
 */
function evolvedOpp(opp: SimSide, c: EvalCtx): SimSide | null {
  const inPlay = countOf(mons(opp).map(m => m.name));
  let changed = false;
  const out = cloneSide(opp);
  for (const m of mons(out)) {
    const evo = Object.keys(c.oppSeen).find(n => evolvesFrom(c.k, n) === m.name && (inPlay[n] ?? 0) < c.oppSeen[n]);
    if (evo) { m.name = evo; m.line.push(evo); inPlay[evo] = (inPlay[evo] ?? 0) + 1; changed = true; }
  }
  return changed ? out : null;
}

type Threat = { loss: number; by?: string; dmg?: number; victim?: string };

/**
 * Odds the Active attacks normally next turn given its Special Condition. Confused: a coin flip, unless it
 * retreats first (then it isn't the attacker). Asleep/Paralyzed: likely can't attack.
 */
function statusOdds(m: Mon): number {
  if (m.status === 'Confused') return 0.5;
  if (m.status === 'Paralyzed') return 0;
  if (m.status === 'Asleep') return 0.5;
  return 1;
}

function lossFrom(opp: SimSide, me: SimSide, c: EvalCtx): Threat {
  let best: Threat = { loss: 0 };
  const oppBoost = boostedTypes(mons(opp), c.stadium);
  const myBoost = boostedTypes(mons(me), c.stadium);
  for (const a0 of mons(opp)) {
    const isActive = opp.active?.uid === a0.uid;
    const act = isActive ? statusOdds(a0) : !opp.active ? 1 : 0.6; // a benched attacker needs a switch or retreat
    const powered = withAttach(a0, mons(opp), c.stadium);
    for (const t of mons(me)) {
      const reach = me.active?.uid === t.uid ? 1 : c.pGust;
      const ctx = { defender: t, myBench: opp.bench.length, oppBench: me.bench.length, myBoost: oppBoost, oppBoost: myBoost };
      const now = bestAttack(c.k, a0, ctx);
      const next = bestAttack(c.k, powered, ctx);
      const p = (atk: typeof now, pe: number) => atk ? act * pe * reach * koChance(c.k, t, atk.damage) * prizeValue(t.name) : 0;
      const l = Math.max(p(now, 1), p(next, 0.85));
      if (l > best.loss) best = { loss: l, by: a0.name, dmg: Math.max(now?.damage ?? 0, next?.damage ?? 0), victim: t.name };
    }
  }
  return best;
}

function expectedLoss(b: SimBoard, c: EvalCtx): Threat {
  const best = lossFrom(b.opp, b.me, c);
  const evo = evolvedOpp(b.opp, c);
  if (evo) {
    const e = lossFrom(evo, b.me, c);
    if (0.6 * e.loss > best.loss) return { ...e, loss: 0.6 * e.loss };
  }
  return best;
}

/** Can this Pokemon use a damaging attack next turn after one more Energy of a kind the user plays? */
function readyNextTurn(m: Mon, c: EvalCtx, boost: TypeLetter[]): boolean {
  const card = pokemon(m.name);
  if (!card) {
    const cost = attackCost(c.k, m.name);
    return cost !== null && m.energy.length + 1 >= cost;
  }
  const options = c.myEnergy.length ? c.myEnergy : ['Colorless Energy'];
  return card.at.some(a => a.d && options.some(e => canPay(a.c, [...m.energy, e], boost)));
}

function evalBoard(b: SimBoard, c: EvalCtx): { total: number; terms: Terms; threat: Threat } {
  const my = mons(b.me);
  const threat = expectedLoss(b, c);
  let ready = 0;
  const myBoost = boostedTypes(my, c.stadium);
  for (const m of my) if (readyNextTurn(m, c, myBoost)) ready++;
  let pressure = 0;
  for (const o of mons(b.opp)) {
    if (o.damage <= 0) continue;
    pressure += prizeValue(o.name) * Math.min(1, o.damage / hpEstimate(c.k, o.name).hp);
  }
  const terms: Terms = {
    prizes: W.prizes * b.prizesTaken,
    win: W.win * (b.me.prizesLeft <= 0.01 ? 1 : 0),
    reply: 0,
    followUp: 0,
    exposure: W.exposure * threat.loss,
    readyNext: W.readyNext * Math.min(2, ready),
    pressure: W.pressure * pressure,
    evolution: W.evolution * my.reduce((n, m) => n + m.line.length - 1, 0),
    bench: W.bench * Math.min(4, b.me.bench.length),
    energy: W.energy * my.reduce((n, m) => n + m.energy.length, 0),
  };
  return { total: Object.values(terms).reduce((a, x) => a + x, 0), terms, threat };
}

// ---------------------------------------------------------------------------------------------------------
// Look-ahead (re-ranks the best few lines). One-turn scoring can't see that a turn's setup decides who has to
// attack next, and who is then left in front. So for the top lines and the user's own board we play out:
//   1. their reply: the opponent's best attack next turn, split into "it KOs" and "it doesn't";
//   2. your follow-up: your best attack after that (one more Energy, a gust if you still hold one);
//   3. the risk after that: how open your follow-up attacker is to their next reply.
// ---------------------------------------------------------------------------------------------------------
const LOOK = { top: 8, follow: 0.8, later: 0.7, gustDraw: 0.15 };

interface Reply { q: number; prizes: number; pWin: number; a0?: Mon; attacker?: Mon; target?: Mon; dmg: number }

/** The opponent's best attack next turn, by expected Prize cards taken (a winning KO counts most). */
function bestReply(me: SimSide, opp: SimSide, c: EvalCtx): Reply {
  let best: Reply & { score: number } = { score: 0, q: 0, prizes: 0, pWin: 0, dmg: 0 };
  const oppBoost = boostedTypes(mons(opp), c.stadium);
  const myBoost = boostedTypes(mons(me), c.stadium);
  for (const a0 of mons(opp)) {
    const act = opp.active?.uid === a0.uid ? statusOdds(a0) : !opp.active ? 1 : 0.6;
    const powered = withAttach(a0, mons(opp), c.stadium);
    for (const t of mons(me)) {
      const reach = me.active?.uid === t.uid ? 1 : c.pGust;
      const ctx = { defender: t, myBench: opp.bench.length, oppBench: me.bench.length, myBoost: oppBoost, oppBoost: myBoost };
      for (const [m, pe] of [[a0, 1], [powered, 0.85]] as const) {
        const atk = bestAttack(c.k, m, ctx);
        if (!atk) continue;
        const q = act * pe * reach * koChance(c.k, t, atk.damage);
        const pv = prizeValue(t.name);
        const wins = pv >= opp.prizesLeft;
        const score = q * (wins ? W.win / W.prizes : pv);
        if (score > best.score) best = { score, q, prizes: q * Math.min(pv, opp.prizesLeft), pWin: wins ? q : 0, a0, attacker: m, target: t, dmg: atk.damage };
      }
    }
  }
  return best;
}

interface FollowUp { prizes: number; pWin: number; loss3: number; by?: string; target?: string; value: number }

/** Your best attack on the turn after their reply, and how open it leaves the attacker. */
function bestFollowUp(me: SimSide, opp: SimSide, c: EvalCtx, gustNext: boolean): FollowUp {
  const myBoost = boostedTypes(mons(me), c.stadium);
  const oppBoost = boostedTypes(mons(opp), c.stadium);
  const canMove = (m: Mon) => {
    if (!me.active || me.active.uid === m.uid) return 1;
    if (freeRetreat(mons(me), me.active, c.stadium)) return 1;
    return me.active.energy.length >= retreatCost(c.k, me.active.name) ? 0.9 : 0.5;
  };
  const kinds = c.myEnergy.length ? c.myEnergy.slice(0, 3) : ['Colorless Energy'];
  type Opt = { m: Mon; pm: Mon; t: Mon; koP: number; w: number; dmg: number; quick: number };
  const opts: Opt[] = [];
  for (const m of mons(me)) {
    const wm = canMove(m);
    for (const e of kinds) {
      const pm = { ...m, energy: [...m.energy, e] };
      for (const t of mons(opp)) {
        const wt = !opp.active || opp.active.uid === t.uid ? 1 : gustNext ? 1 : LOOK.gustDraw;
        const atk = bestAttack(c.k, pm, { defender: t, myBench: me.bench.length, oppBench: opp.bench.length, myBoost, oppBoost });
        if (!atk) continue;
        const koP = koChance(c.k, t, atk.damage);
        const w = wm * wt;
        const pv = Math.min(prizeValue(t.name), me.prizesLeft);
        opts.push({ m, pm, t, koP, w, dmg: atk.damage, quick: w * koP * (pv >= me.prizesLeft ? W.win / W.prizes : pv) });
      }
    }
  }
  opts.sort((x, y) => y.quick - x.quick);
  // Not attacking at all is an option too: then the risk is just their next reply to this board.
  const idle = lossFrom(opp, me, c).loss;
  let best: FollowUp = { prizes: 0, pWin: 0, loss3: idle, value: W.exposure * LOOK.later * idle };
  const seen = new Set<string>();
  for (const o of opts) {
    const key = `${o.m.uid}>${o.t.uid}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (seen.size > 4) break;
    const pv = Math.min(prizeValue(o.t.name), me.prizesLeft);
    const pWin = pv >= me.prizesLeft ? o.w * o.koP : 0;
    const prizes = o.w * o.koP * pv;
    let loss3 = 0;
    if (!pWin) {
      const me2 = cloneSide(me); const opp2 = cloneSide(opp);
      const i = me2.bench.findIndex(b => b.uid === o.m.uid);
      if (i >= 0) { const [nb] = me2.bench.splice(i, 1); if (me2.active) me2.bench.push(me2.active); me2.active = nb; }
      me2.active = { ...me2.active!, energy: o.pm.energy };
      const tgt = mons(opp2).find(x => x.uid === o.t.uid)!;
      if (o.koP >= 0.5) { if (opp2.active?.uid === tgt.uid) opp2.active = null; else opp2.bench = opp2.bench.filter(x => x.uid !== tgt.uid); }
      else tgt.damage += o.dmg;
      loss3 = lossFrom(opp2, me2, c).loss;
    }
    const value = W.prizes * prizes + W.win * pWin + W.exposure * LOOK.later * loss3;
    if (value > best.value) best = { prizes, pWin, loss3, by: o.m.name, target: o.t.name, value };
  }
  return best;
}

export interface LookDetail { reply: Reply; follow: FollowUp }

/** Two more turns played out from the end of this one. Replaces the one-turn "exposure" estimate. */
function lookAhead(b: SimBoard, c: EvalCtx, gustNext: boolean): { reply: number; followUp: number; exposure: number; detail?: LookDetail } {
  if (b.me.prizesLeft <= 0.01) return { reply: 0, followUp: 0, exposure: 0 };
  const r = bestReply(b.me, b.opp, c);
  // Their board after their turn: the attacker in front with its new Energy.
  const theirs = (s: SimSide, ko: boolean) => {
    const o = cloneSide(s);
    const a = r.a0 && mons(o).find(x => x.uid === r.a0!.uid);
    if (a && r.attacker) {
      a.energy = [...r.attacker.energy];
      if (o.active?.uid !== a.uid) { o.bench = o.bench.filter(x => x.uid !== a.uid); if (o.active) o.bench.push(o.active); o.active = a; }
    } else if (o.active) o.active = withAttach(o.active, mons(o), c.stadium);
    else if (o.bench.length) { // they promote: assume their sturdiest Pokemon
      const i = o.bench.reduce((bi, m, j) => (hpEstimate(c.k, m.name).hp - m.damage > hpEstimate(c.k, o.bench[bi].name).hp - o.bench[bi].damage ? j : bi), 0);
      [o.active] = o.bench.splice(i, 1);
    }
    if (ko) o.prizesLeft -= r.prizes / Math.max(r.q, 1e-9);
    return o;
  };
  // Branch 1: they Knock Out r.target.
  let f1: FollowUp = { prizes: 0, pWin: 0, loss3: 0, value: 0 };
  if (r.q > 0 && r.pWin < r.q) {
    const me1 = cloneSide(b.me);
    if (me1.active?.uid === r.target!.uid) me1.active = null; else me1.bench = me1.bench.filter(x => x.uid !== r.target!.uid);
    if (mons(me1).length) f1 = bestFollowUp(me1, theirs(b.opp, true), c, gustNext);
  }
  // Branch 2: no Knock Out.
  const f0 = bestFollowUp(cloneSide(b.me), theirs(b.opp, false), c, gustNext);
  const pKoNoWin = r.q - r.pWin;
  const mix = (k: 'prizes' | 'pWin' | 'loss3') => pKoNoWin * f1[k] + (1 - r.q) * f0[k];
  const follow: FollowUp = { prizes: mix('prizes'), pWin: mix('pWin'), loss3: mix('loss3'), by: (pKoNoWin > 1 - r.q ? f1 : f0).by, target: (pKoNoWin > 1 - r.q ? f1 : f0).target, value: 0 };
  return {
    reply: -(W.prizes * r.prizes + W.win * r.pWin),
    followUp: LOOK.follow * (W.prizes * follow.prizes + W.win * follow.pWin),
    exposure: W.exposure * LOOK.later * follow.loss3,
    detail: { reply: r, follow },
  };
}

/** Full score: the one-turn terms, with exposure replaced by the look-ahead. */
function evalDeep(b: SimBoard, c: EvalCtx, gustNext: boolean): { total: number; terms: Terms; detail?: LookDetail } {
  const one = evalBoard(b, c);
  const la = lookAhead(b, c, gustNext);
  const terms: Terms = { ...one.terms, reply: la.reply, followUp: la.followUp, exposure: la.exposure };
  return { total: Object.values(terms).reduce((a, x) => a + x, 0), terms, detail: la.detail };
}

interface Candidate { board: SimBoard; plan: PlanStep[]; hl: Highlight; koP: number; uses: string[] }

interface GenArgs {
  start: Snapshot; user: string; opp: string; res: string[]; k: Knowledge; seq: number; ownTurn: number;
  canAttack: boolean; canSupporter: boolean; stadium: Stadium;
  /** May the line play a Supporter gust (Boss's Orders)? False when it would be a second Supporter this turn. */
  supporterGust: boolean;
  /** Energy a search-and-attach attack actually fetched this turn (null: it wasn't used). */
  fetched: string[] | null; defaultEnergy: string;
}

/** Ways to spread fetched Energy: all on one Pokemon, or split between two. */
function placements(me: SimSide, pool: string[], to: 'any' | 'bench' | 'self'): { side: SimSide; text: string }[] {
  const targets = to === 'self' ? (me.active ? [me.active] : []) : to === 'bench' ? me.bench : mons(me);
  const uids = targets.map(t => t.uid);
  const out: { side: SimSide; text: string }[] = [];
  const give = (split: [number, string[]][]) => {
    const s = cloneSide(me);
    const parts: string[] = [];
    for (const [uid, en] of split) {
      const m = mons(s).find(x => x.uid === uid)!;
      m.energy.push(...en);
      parts.push(`${en.length} to ${m.name}`);
    }
    out.push({ side: s, text: parts.join(', ') });
  };
  for (const u of uids) give([[u, pool]]);
  if (pool.length >= 2) {
    const h = Math.ceil(pool.length / 2);
    for (let i = 0; i < uids.length; i++) for (let j = 0; j < uids.length; j++) {
      if (i !== j) give([[uids[i], pool.slice(0, h)], [uids[j], pool.slice(h)]]);
    }
  }
  return out;
}

function boardKey(me: SimSide, op: SimSide, taken: number): string {
  const m = (x: Mon | null) => x ? `${x.name}:${[...x.energy].sort().join(',')}:${x.damage}` : '-';
  return [m(me.active), me.bench.map(m).sort().join('|'), m(op.active), op.bench.map(m).sort().join('|'), taken].join('#');
}

function generate({ start, user, opp, res, k, seq, ownTurn, canAttack, canSupporter, supporterGust, stadium, fetched, defaultEnergy }: GenArgs): Candidate[] {
  const out: Candidate[] = [];
  const seenBoards = new Set<string>();
  const resCount = countOf(res);
  const has = (c: string) => (resCount[c] ?? 0) > 0;
  const basics = res.filter(c => isBasicPokemon(k, c) && (pokemon(c) || k.mons[c]));
  const evos = res.filter(c => !isBasicPokemon(k, c) && evolvesFrom(k, c));
  const candy = has('Rare Candy') ? res.filter(c => basicOf(k, c) && (pokemon(c)?.st === 2 || k.mons[c]?.candyFrom)) : [];
  const energies = [...new Set(res.filter(c => trainer(c) === undefined && /energy/i.test(c)))].slice(0, 3);
  const gusts = res.filter(c => isGust(c) && (trainer(c)?.k !== 'Supporter' || (canSupporter && supporterGust))).sort((a, b) => +gustBasicOnly(a) - +gustBasicOnly(b));
  const gustCard = gusts[0];
  const switchCard = res.find(isSwitch);
  const moveCards = res.filter(c => moveEnergy(c));
  const moveCount = moveCards.reduce((n, c) => n + moveEnergy(c)!.count, 0);
  const twoPrizeBasics = basics.some(b => prizeValue(b) >= 2);
  const startDiscard = start.sides[user].discard;

  const push = (me: SimSide, op: SimSide, plan: PlanStep[], hl: Highlight, koP: number, taken: number, uses: string[]) => {
    const key = boardKey(me, op, taken);
    if (seenBoards.has(key)) return;
    seenBoards.add(key);
    me.prizesLeft -= taken;
    out.push({ board: { me, opp: op, prizesTaken: taken }, plan, hl, koP, uses });
  };

  for (const benchMode of twoPrizeBasics ? ['all', 'safe'] : ['all']) {
    const me0 = cloneSide(start.sides[user]);
    const steps0: PlanStep[] = [];
    const hl0: Highlight = { benched: [], evolved: [] };
    for (const b of basics) {
      if (me0.bench.length >= 5) break;
      if (benchMode === 'safe' && prizeValue(b) >= 2) continue;
      me0.bench.push({ uid: -1000 - me0.bench.length, name: b, line: [b], energy: [], tools: [], damage: 0, enteredTurn: seq });
      steps0.push({ text: `Bench ${b}` }); hl0.benched!.push(b);
    }
    if (ownTurn > 1) {
      for (const evo of evos) {
        const from = evolvesFrom(k, evo)!;
        const m = mons(me0).find(x => x.name === from && x.enteredTurn < seq);
        if (m) { m.name = evo; m.line.push(evo); m.enteredTurn = seq; steps0.push({ text: `Evolve ${from} into ${evo}` }); hl0.evolved!.push(evo); }
      }
      let candies = resCount['Rare Candy'] ?? 0;
      for (const st2 of candy) {
        if (candies <= 0) break;
        const from = basicOf(k, st2)!;
        const m = mons(me0).find(x => x.name === from && x.enteredTurn < seq);
        if (m) { m.name = st2; m.line.push(st2); m.enteredTurn = seq; candies--; steps0.push({ text: `Rare Candy ${from} into ${st2}` }); hl0.evolved!.push(st2); }
      }
    }

    const opp0 = cloneSide(start.sides[opp]);
    const gustable = opp0.bench.map((t, i) => [t, i] as const).filter(([t]) => !gustCard || !gustBasicOnly(gustCard) || isBasicPokemon(k, t.name));
    const gustOpts: (number | null)[] = [null, ...(gustCard && canAttack ? gustable.map(([, i]) => i) : [])];
    const actives: (number | null)[] = [null, ...me0.bench.map((_, i) => i)];
    const attachOpts: ([number, string] | null)[] = [null];
    for (const m of mons(me0)) for (const en of energies) attachOpts.push([m.uid, en]);

    for (const g of gustOpts) for (const a of actives) for (const at of attachOpts) {
      const me = cloneSide(me0); const op = cloneSide(opp0);
      const plan = [...steps0]; const hl: Highlight = { ...hl0 };
      const uses: string[] = [];
      const hand = countOf(res);
      if (at) {
        const m = mons(me).find(x => x.uid === at[0])!;
        m.energy.push(at[1]); hand[at[1]]--;
        plan.push({ text: `Attach ${at[1]} to ${m.name}` }); hl.attachTo = m.name;
      }
      // energy-acceleration Abilities we understand (e.g. "attach a Basic Grass Energy from your hand to this Pokemon")
      const discardPool = countOf(startDiscard);
      for (const m of mons(me)) {
        if (!abilitiesOn(m.name, stadium)) continue;
        const ab = accelAbility(m.name);
        if (!ab) continue;
        for (let i = 0; i < ab.times; i++) {
          const pool = ab.from === 'hand' ? hand : discardPool;
          const en = Object.keys(pool).find(n => pool[n] > 0 && energyType(n) === ab.type);
          if (!en) break;
          const target = ab.self ? m : (me.active ?? m);
          target.energy.push(en); pool[en]--;
          plan.push({ text: `${m.name}: ${ab.ability} (${en} to ${target.name})` });
        }
      }
      if (a !== null) {
        if (!me.active) continue;
        const newA = me.bench[a];
        if (switchCard) { plan.push({ text: `${switchCard}: bring up ${newA.name}` }); uses.push(switchCard); }
        else if (freeRetreat(mons(me), me.active, stadium)) plan.push({ text: `Retreat ${me.active.name} for ${newA.name} (no Retreat Cost)` });
        else {
          const cost = retreatCost(k, me.active.name);
          if (me.active.energy.length < cost) continue;
          me.active.energy.splice(0, cost);
          plan.push({ text: `Retreat ${me.active.name} for ${newA.name}` });
        }
        me.bench.splice(a, 1); me.bench.push(me.active); me.active = newA;
      }
      if (g !== null) {
        const t = op.bench[g];
        op.bench.splice(g, 1); if (op.active) { op.active.status = undefined; op.bench.push(op.active); }
        op.active = { ...t, status: /new Active Pok[eé]mon is now Confused/i.test(gustText(gustCard!)) ? 'Confused' : undefined };
        plan.push({ text: `${gustCard} on ${t.name}` }); hl.gust = t.name; uses.push(gustCard!);
      }

      // Energy Switch and friends: move Energy from one Benched Pokemon onto the Active.
      const moveOpts: (number | null)[] = [null];
      if (moveCount && me.active) for (const d of me.bench) if (d.energy.some(e => !moveEnergy(moveCards[0])!.basicOnly || /^basic /i.test(e))) moveOpts.push(d.uid);
      for (const mv of moveOpts) {
        const me2 = cloneSide(me); const plan2 = [...plan]; const uses2 = [...uses];
        if (mv !== null && me2.active) {
          const d = me2.bench.find(x => x.uid === mv)!;
          const moved = d.energy.filter(e => !moveEnergy(moveCards[0])!.basicOnly || /^basic /i.test(e)).slice(0, moveCount);
          for (const e of moved) { d.energy.splice(d.energy.indexOf(e), 1); me2.active.energy.push(e); }
          plan2.push({ text: `${moveCards[0]}: move ${moved.join(', ')} from ${d.name} to ${me2.active.name}` });
          uses2.push(moveCards[0]);
        }

        // Option 1: the best damaging attack.
        const op2 = cloneSide(op); const hl2 = { ...hl }; const plan3 = [...plan2];
        let koP = 0; let taken = 0; let attacked = false;
        if (canAttack && me2.active && op2.active) {
          const myBoost = boostedTypes(mons(me2), stadium);
          const oppBoost = boostedTypes(mons(op2), stadium);
          const atk = bestAttack(k, me2.active, { defender: op2.active, myBench: me2.bench.length, oppBench: op2.bench.length, myBoost, oppBoost });
          if (atk) {
            attacked = true;
            koP = koChance(k, op2.active, atk.damage);
            const pv = prizeValue(op2.active.name);
            hl2.attacker = me2.active.name; hl2.target = op2.active.name;
            plan3.push({ text: `${me2.active.name} uses ${atk.name} for ${atk.fromDb ? '' : '~'}${atk.damage} on ${op2.active.name}${koP >= 0.9 ? ', Knocking it Out' : koP >= 0.5 ? ', likely a KO' : ''}` });
            op2.active.damage += atk.damage;
            if (koP >= 0.5) { taken = koP * Math.min(pv, me2.prizesLeft); op2.active = null; }
          }
        }
        if (g === null || attacked) push(me2, op2, plan3, hl2, koP, taken, uses2);

        // Option 2: an attack that fetches Energy from the deck and spreads it (Kaleidowaltz).
        if (g !== null || !canAttack || !me2.active) continue;
        const act = me2.active;
        const da = pokemon(act.name)?.at.map(x => deckAttach(act.name, x.n)).find(d => d?.isAttack);
        if (!da) continue;
        const myBoost = boostedTypes(mons(me2), stadium);
        if (!canPay(da.cost, act.energy, myBoost)) continue;
        const pool = fetched ?? Array(expectedDeckAttach(da)).fill(da.type ? `Basic ${TYPE_NAME[da.type]} Energy` : defaultEnergy);
        for (const p of placements(me2, pool, da.to)) {
          const hl3 = { ...hl, attacker: act.name };
          const plan4 = [...plan2, { text: `${act.name} uses ${da.name}${fetched ? '' : ` (assuming ${pool.length} Energy)`}: ${p.text}` }];
          push(p.side, cloneSide(op), plan4, hl3, 0, 0, uses2);
        }
      }
    }
  }
  return out;
}

const isSupporter = (c: string) => trainer(c)?.k === 'Supporter';

function without(cards: string[], remove: string[]): string[] {
  const r = countOf(remove);
  return cards.filter(c => (r[c] ?? 0) > 0 ? (r[c]--, false) : true);
}

/** Cards the user could use this turn: known hand at the start, plus anything found and used during it. */
function resources(start: Side, end: Side, used: string[], inferred: string[]): string[] {
  const a = countOf(start.handKnown); const u = countOf(used); const e = countOf([...end.handKnown, ...inferred]);
  const out: string[] = [];
  for (const n of new Set([...Object.keys(a), ...Object.keys(u), ...Object.keys(e)])) {
    const c = Math.max(a[n] ?? 0, (u[n] ?? 0) + (e[n] ?? 0));
    for (let i = 0; i < c; i++) out.push(n);
  }
  return out;
}

function reasonFor(best: Terms, actual: Terms, mine?: LookDetail, theirs?: LookDetail): string {
  const diffs = (Object.keys(best) as (keyof Terms)[]).map(t => [t, best[t] - actual[t]] as const).sort((x, y) => y[1] - x[1]);
  const [top, v] = diffs[0];
  if (v <= 0) return 'Your turn matches or beats the engine on every count.';
  switch (top) {
    case 'prizes': return 'It takes more Prize cards this turn.';
    case 'win': return 'It wins the game on the spot.';
    case 'reply': {
      const r = mine?.reply;
      return r?.attacker && r.target
        ? `It gives up less next turn. As you played it, ${r.a0!.name} can hit ${r.target.name} for about ${r.dmg}${r.pWin > 0.3 ? ' and win the game' : r.q >= 0.5 ? ', a Knock Out' : ''}.`
        : 'It gives up less to their next attack.';
    }
    case 'followUp': {
      const f = theirs?.follow;
      return f?.by && f.target ? `It sets up your next turn: ${f.by} can then Knock Out ${f.target}.` : 'It sets up a stronger attack for your next turn.';
    }
    case 'exposure': {
      const f = mine?.follow;
      return f?.by ? `It keeps your next attacker safer. As you played it, your next attack comes from ${f.by}, which is then open to a Knock Out.` : 'It leaves you less open over the next two turns.';
    }
    case 'readyNext': return 'It gets another attacker powered up for next turn.';
    case 'pressure': return 'It puts more damage on the Pokémon that matter.';
    case 'evolution': return 'It develops your evolution lines further.';
    case 'bench': return 'It builds a deeper Bench.';
    case 'energy': return 'It gets more Energy into play.';
  }
}

/** Card effects we can't simulate: anything not in the database, or that attaches, moves or places damage. */
function unmodeled(e: LogEvent): string | null {
  if (e.kind === 'ability' && !e.sub && e.card) {
    if (accelAbility(e.card)?.ability === e.attack) return null;
    if (e.attack && deckAttach(e.card, e.attack)?.isAttack) return null;
    const isAttack = pokemon(e.card)?.at.some(a => a.n === e.attack);
    return `Engine can't simulate ${e.card}'s ${e.attack}${isAttack ? ' (an attack with no damage)' : ''}.`;
  }
  if (e.kind === 'playTrainer' && !e.sub && e.card) {
    const t = trainer(e.card);
    if (!t) return `${e.card} isn't in the card database, so the engine doesn't know what it does.`;
    if (isGust(e.card) || isSwitch(e.card) || moveEnergy(e.card) || e.card === 'Rare Candy') return null;
    if (/attach|move|damage counter|devolve|heal/i.test(t.t)) return `Engine can't simulate ${e.card}.`;
  }
  return null;
}

/** Hand-disruption cards the user held but didn't play (the engine doesn't score them, so it points them out). */
function unusedDisruption(res: string[], used: string[], oppPrizes: number): string[] {
  const out: string[] = [];
  if (oppPrizes > 3) return out; // disruption matters most when they're close to winning
  for (const c of new Set(res)) {
    if (used.includes(c) || (isSupporter(c) && used.some(isSupporter))) continue;
    const t = trainer(c)?.t ?? '';
    if (!/your opponent shuffles their hand|each player shuffles their hand/i.test(t)) continue;
    const lim = t.match(/only if your opponent has (\d+) or fewer Prize cards/i);
    if (lim && oppPrizes > +lim[1]) continue;
    out.push(c);
  }
  return out;
}

export function reviewGame(parsed: ParsedLog, snaps: Snapshot[], k: Knowledge, user: string, opp: string): TurnReview[] {
  const evs = parsed.events;
  const out: TurnReview[] = [];
  const headers = evs.filter(e => e.kind === 'turn');
  const hidden = inferHiddenHand(parsed, snaps, user);
  headers.forEach((h, hi) => {
    if (h.player !== user) return;
    const nextH = headers[hi + 1];
    const endEvent = (nextH ? nextH.idx : evs.length) - 1;
    let startEvent = h.idx;
    const d = evs[h.idx + 1];
    if (d && !d.sub && d.player === user && (d.kind === 'draw' || d.kind === 'drawHidden')) startEvent = d.idx;
    const start = snaps[startEvent + 1];
    const end = snaps[endEvent + 1];
    const used: string[] = [];
    const notes: string[] = [];
    let fetched: string[] | null = null;
    const viaSupporter: string[] = []; // cards a Supporter the user played found for them
    let lastTop: LogEvent | undefined;
    for (const e of evs.slice(startEvent + 1, endEvent + 1)) {
      if (!e.sub) lastTop = e;
      if (e.player !== user) continue;
      if (e.sub && lastTop?.kind === 'playTrainer' && lastTop.player === user && isSupporter(lastTop.card ?? '')) {
        if (e.kind === 'draw' && e.card) viaSupporter.push(e.card);
        if (e.kind === 'drawHidden' && e.cards) viaSupporter.push(...e.cards);
      }
      if (['playToSpot', 'playTrainer', 'evolve', 'playStadium', 'drawToBench'].includes(e.kind) && e.card) used.push(e.card);
      if (e.kind === 'drawManyToBench') used.push(...(e.cards ?? []));
      if (e.kind === 'attach' && e.card && e.sub && lastTop?.kind === 'ability' && lastTop.card && lastTop.attack && deckAttach(lastTop.card, lastTop.attack)) {
        (fetched ??= []).push(e.card);
      } else if (e.kind === 'attach' && e.card && (!e.sub || (lastTop?.kind === 'ability' && attachSource(lastTop) !== 'deck'))) used.push(e.card);
      const n = unmodeled(e);
      if (n && !notes.includes(n)) notes.push(n);
    }
    const inferred = hidden[endEvent + 1] ?? [];
    const res = resources(start.sides[user], end.sides[user], used, inferred);
    const first = h.seq === 1;
    const stadium = end.stadium;
    const userSeen = end.sides[user].seen;
    const myEnergy = Object.keys(userSeen).filter(n => /^basic \w+ energy$/i.test(n)).sort((a, b) => userSeen[b] - userSeen[a]);
    const defaultEnergy = myEnergy[0] ?? 'Colorless Energy';
    const ctx: EvalCtx = { k, pGust: gustOdds(end.sides[opp]), stadium, oppSeen: end.sides[opp].seen, myEnergy };
    const gen = { start, user, opp, k, seq: h.seq, ownTurn: h.count ?? 1, canAttack: !first, canSupporter: !first, stadium, fetched, defaultEnergy };
    const playedSupporters = used.filter(isSupporter);
    const cands = generate({ ...gen, res, supporterGust: !playedSupporters.length || playedSupporters.some(isGust) });
    // A line that spends the turn's Supporter on an unplayed gust instead loses the played Supporter and what it found.
    if (playedSupporters.length && !playedSupporters.some(isGust) && res.some(c => isGust(c) && isSupporter(c))) {
      cands.push(...generate({ ...gen, res: without(res, [...playedSupporters, ...viaSupporter]), supporterGust: true }));
    }

    const prizesTaken = start.sides[user].prizesLeft - end.sides[user].prizesLeft;
    const holdsGust = (cards: string[]) => cards.some(isGust);
    const actual = evalDeep({ me: cloneSide(end.sides[user]), opp: cloneSide(end.sides[opp]), prizesTaken }, ctx, holdsGust([...end.sides[user].handKnown, ...inferred]));

    // Shortlist by the one-turn score, then re-rank the shortlist with the look-ahead.
    const shortlist = cands.map(c => ({ c, one: evalBoard(c.board, ctx).total })).sort((x, y) => y.one - x.one).slice(0, LOOK.top);
    let best: { c?: Candidate; e: ReturnType<typeof evalDeep> } = { e: actual };
    for (const { c } of shortlist) {
      const e = evalDeep(c.board, ctx, holdsGust(without(res, c.uses)));
      if (e.total > best.e.total) best = { c, e };
    }
    const gap = Math.max(0, best.e.total - actual.total);
    let label: Label = gap <= 15 ? 'Best' : gap <= 60 ? 'Good' : gap <= 150 ? 'Inaccuracy' : 'Mistake';
    const rank = (l: Label) => ['Best', 'Good', 'Inaccuracy', 'Mistake'].indexOf(l);
    const wins = !!best.c && best.c.board.me.prizesLeft <= 0;
    if (best.c && best.c.koP >= 0.9 && prizesTaken === 0) {
      const floor: Label = wins ? 'Mistake' : 'Inaccuracy';
      if (rank(label) < rank(floor)) label = floor;
      notes.unshift(wins ? 'You had a KO that would have won the game.' : 'You had a KO available.');
    }
    const blind = notes.some(n => /simulate|database/.test(n));
    if (blind && label === 'Mistake' && !wins) label = 'Inaccuracy';
    if (blind && label === 'Best') label = 'Unrated';
    const tgt = best.c?.hl.target;
    if (tgt && hpEstimate(k, tgt).known === 'guess') notes.push(`${tgt}'s HP is a guess (~${hpEstimate(k, tgt).hp}); it isn't in the card database.`);
    const engineBetter = !!best.c && gap > 15;
    if (engineBetter) {
      for (const c of new Set(best.c!.uses)) {
        if (inferred.includes(c) && !used.includes(c)) notes.push(`${c} was in your hand this turn (it was revealed later in the game).`);
      }
    }
    for (const c of unusedDisruption(res, used, start.sides[opp].prizesLeft)) {
      notes.push(`You had ${c} available. The engine doesn't score hand disruption, so weigh it yourself.`);
    }
    const unrated = label === 'Unrated';
    out.push({
      turn: h.count ?? 0, seq: h.seq, startEvent: h.idx, endEvent, label, gap: Math.round(gap),
      accuracy: unrated ? null : Math.round(100 * Math.exp(-gap / 250)),
      engineScore: Math.round(best.e.total), actualScore: Math.round(actual.total),
      engineTerms: best.e.terms, actualTerms: actual.terms,
      plan: best.c ? (best.c.plan.length ? best.c.plan : [{ text: 'Pass' }]) : [{ text: 'Your line' }],
      highlight: best.c?.hl ?? {},
      reason: engineBetter ? reasonFor(best.e.terms, actual.terms, actual.detail, best.e.detail)
        : unrated ? "Not rated: you used an effect the engine can't simulate, and it found nothing better, so it can't confirm this was the best line."
        : 'Your turn matches or beats the engine on every count.',
      notes, engineBetter, resources: res, inferred,
    });
  });
  return out;
}
