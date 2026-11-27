// "Engine" move policy. Outcome of the agent debate (see docs/ and the debate summary):
//  - B: generate whole turns in a canonical order and score the END-OF-TURN board with labelled terms.
//  - A: attack planner (attacker x attack x target) and hard overrides (missed KO / missed winning KO)
//       that set the label floor and the reason.
//  - C: the opponent's threat is a probability (closed-form odds they hold a gust card), not a flat penalty.
//  - All: cap labels when the engine can't model what the user did.
// Card facts (HP, attack costs and damage, weakness, retreat, abilities) come from the card database,
// with log-learned facts as a fallback.
import type { ParsedLog, LogEvent } from './parser';
import type { Snapshot, Side, Mon } from './game';
import { trainer, pokemon, energyType, type TypeLetter } from './cards';
import {
  type Knowledge, prizeValue, koChance, bestAttack, attackCost, hpEstimate,
  isBasicPokemon, evolvesFrom, basicOf, retreatCost,
} from './knowledge';

export type Label = 'Best' | 'Good' | 'Inaccuracy' | 'Mistake';

export interface Terms { prizes: number; win: number; exposure: number; readyNext: number; pressure: number; evolution: number; bench: number; energy: number }
export const TERM_LABEL: Record<keyof Terms, string> = {
  prizes: 'Prizes this turn', win: 'Winning now', exposure: 'Risk next turn', readyNext: 'Attackers ready',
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
  accuracy: number;
  engineScore: number;
  actualScore: number;
  engineTerms: Terms;
  actualTerms: Terms;
  plan: PlanStep[];
  highlight: Highlight;
  reason: string;
  notes: string[];
  engineBetter: boolean;
}

const W = { prizes: 250, win: 3000, exposure: -120, readyNext: 90, pressure: 80, evolution: 40, bench: 15, energy: 20 };

const isGust = (c: string) => /switch in 1 of your opponent's benched/i.test(trainer(c)?.t ?? '') || ["Boss's Orders", 'Counter Catcher', 'Prime Catcher'].includes(c);
const isSwitch = (c: string) => /switch your active pok[eé]mon with 1 of your benched/i.test(trainer(c)?.t ?? '') || ['Switch', 'Switch Cart', 'Escape Rope'].includes(c);

/** Abilities we can simulate: "attach a Basic X Energy card from your hand/discard pile to this Pokemon / 1 of your Pokemon". */
function accelAbility(name: string): { type: TypeLetter; from: 'hand' | 'discard'; self: boolean; times: number; ability: string } | null {
  for (const a of pokemon(name)?.ab ?? []) {
    const m = a.t.match(/attach (?:a|up to \d+) Basic (\w+) Energy cards? from your (hand|discard pile) to (this Pok[eé]mon|1 of your Pok[eé]mon)/i);
    if (m) return { type: energyType(`Basic ${m[1]} Energy`), from: m[2].startsWith('hand') ? 'hand' : 'discard', self: m[3].startsWith('this'), times: /as often as you like/i.test(a.t) ? 3 : 1, ability: a.n };
  }
  return null;
}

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

interface EvalCtx { k: Knowledge; pGust: number }

const TYPE_NAME: Record<string, string> = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal' };

/**
 * The opponent's Pokemon after their next turn's energy: one manual attachment of its own type, plus
 * any energy-acceleration Abilities on their board we understand (e.g. Teal Dance on this Pokemon).
 */
function withAttach(m: Mon, board: Mon[]): Mon {
  const t = pokemon(m.name)?.ty?.[0];
  const extra = [t && TYPE_NAME[t] ? `Basic ${TYPE_NAME[t]} Energy` : 'Colorless Energy'];
  for (const o of board) {
    const ab = accelAbility(o.name);
    if (ab && (ab.self ? o.uid === m.uid : true) && TYPE_NAME[ab.type]) extra.push(`Basic ${TYPE_NAME[ab.type]} Energy`);
  }
  return { ...m, energy: [...m.energy, ...extra] };
}

function expectedLoss(b: SimBoard, c: EvalCtx): { loss: number; by?: string; dmg?: number; victim?: string } {
  let best = { loss: 0 } as { loss: number; by?: string; dmg?: number; victim?: string };
  for (const a0 of mons(b.opp)) {
    const isActive = b.opp.active?.uid === a0.uid;
    const act = isActive || !b.opp.active ? 1 : 0.6; // a benched attacker needs a switch or retreat
    for (const t of mons(b.me)) {
      const reach = b.me.active?.uid === t.uid ? 1 : c.pGust;
      const ctx = { defender: t, myBench: b.opp.bench.length, oppBench: b.me.bench.length };
      const now = bestAttack(c.k, a0, ctx);
      const next = bestAttack(c.k, withAttach(a0, mons(b.opp)), ctx);
      const p = (atk: typeof now, pe: number) => atk ? act * pe * reach * koChance(c.k, t, atk.damage) * prizeValue(t.name) : 0;
      const l = Math.max(p(now, 1), p(next, 0.85));
      if (l > best.loss) best = { loss: l, by: a0.name, dmg: Math.max(now?.damage ?? 0, next?.damage ?? 0), victim: t.name };
    }
  }
  return best;
}

function evalBoard(b: SimBoard, c: EvalCtx): { total: number; terms: Terms; threat: ReturnType<typeof expectedLoss> } {
  const my = mons(b.me);
  const threat = expectedLoss(b, c);
  let ready = 0;
  for (const m of my) {
    const cost = attackCost(c.k, m.name);
    if (cost !== null && m.energy.length + 1 >= cost) ready++;
  }
  let pressure = 0;
  for (const o of mons(b.opp)) {
    if (o.damage <= 0) continue;
    pressure += prizeValue(o.name) * Math.min(1, o.damage / hpEstimate(c.k, o.name).hp);
  }
  const terms: Terms = {
    prizes: W.prizes * b.prizesTaken,
    win: W.win * (b.me.prizesLeft <= 0.01 ? 1 : 0),
    exposure: W.exposure * threat.loss,
    readyNext: W.readyNext * Math.min(2, ready),
    pressure: W.pressure * pressure,
    evolution: W.evolution * my.reduce((n, m) => n + m.line.length - 1, 0),
    bench: W.bench * Math.min(4, b.me.bench.length),
    energy: W.energy * my.reduce((n, m) => n + m.energy.length, 0),
  };
  return { total: Object.values(terms).reduce((a, x) => a + x, 0), terms, threat };
}

interface Candidate { board: SimBoard; plan: PlanStep[]; hl: Highlight; koP: number }

interface GenArgs { start: Snapshot; user: string; opp: string; res: string[]; k: Knowledge; seq: number; ownTurn: number; canAttack: boolean; canSupporter: boolean }

function generate({ start, user, opp, res, k, seq, ownTurn, canAttack, canSupporter }: GenArgs): Candidate[] {
  const out: Candidate[] = [];
  const resCount = countOf(res);
  const has = (c: string) => (resCount[c] ?? 0) > 0;
  const basics = res.filter(c => isBasicPokemon(k, c) && (pokemon(c) || k.mons[c]));
  const evos = res.filter(c => !isBasicPokemon(k, c) && evolvesFrom(k, c));
  const candy = has('Rare Candy') ? res.filter(c => basicOf(k, c) && (pokemon(c)?.st === 2 || k.mons[c]?.candyFrom)) : [];
  const energies = [...new Set(res.filter(c => trainer(c) === undefined && /energy/i.test(c)))].slice(0, 3);
  const gustCard = res.find(c => isGust(c) && (trainer(c)?.k !== 'Supporter' || canSupporter));
  const switchCard = res.find(isSwitch);
  const twoPrizeBasics = basics.some(b => prizeValue(b) >= 2);
  const startDiscard = start.sides[user].discard;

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
    const gustOpts: (number | null)[] = [null, ...(gustCard && canAttack ? opp0.bench.map((_, i) => i) : [])];
    const actives: (number | null)[] = [null, ...me0.bench.map((_, i) => i)];
    const attachOpts: ([number, string] | null)[] = [null];
    for (const m of mons(me0)) for (const en of energies) attachOpts.push([m.uid, en]);

    for (const g of gustOpts) for (const a of actives) for (const at of attachOpts) {
      const me = cloneSide(me0); const op = cloneSide(opp0);
      const plan = [...steps0]; const hl: Highlight = { ...hl0 };
      const hand = countOf(res);
      if (at) {
        const m = mons(me).find(x => x.uid === at[0])!;
        m.energy.push(at[1]); hand[at[1]]--;
        plan.push({ text: `Attach ${at[1]} to ${m.name}` }); hl.attachTo = m.name;
      }
      // energy-acceleration Abilities we understand (e.g. "attach a Basic Grass Energy from your hand to this Pokemon")
      const discardPool = countOf(startDiscard);
      for (const m of mons(me)) {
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
        if (switchCard) plan.push({ text: `${switchCard}: bring up ${newA.name}` });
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
        op.bench.splice(g, 1); if (op.active) op.bench.push(op.active); op.active = t;
        plan.push({ text: `${gustCard} on ${t.name}` }); hl.gust = t.name;
      }
      let koP = 0; let taken = 0; let attacked = false;
      if (canAttack && me.active && op.active) {
        const atk = bestAttack(k, me.active, { defender: op.active, myBench: me.bench.length, oppBench: op.bench.length });
        if (atk) {
          attacked = true;
          koP = koChance(k, op.active, atk.damage);
          const pv = prizeValue(op.active.name);
          hl.attacker = me.active.name; hl.target = op.active.name;
          plan.push({ text: `${me.active.name} uses ${atk.name} for ${atk.fromDb ? '' : '~'}${atk.damage} on ${op.active.name}${koP >= 0.9 ? ', Knocking it Out' : koP >= 0.5 ? ', likely a KO' : ''}` });
          op.active.damage += atk.damage;
          if (koP >= 0.5) { taken = koP * Math.min(pv, me.prizesLeft); op.active = null; }
        }
      }
      if (g !== null && !attacked) continue;
      me.prizesLeft -= taken;
      out.push({ board: { me, opp: op, prizesTaken: taken }, plan, hl, koP });
    }
  }
  return out;
}

/** Cards the user could use this turn: known hand at the start, plus anything found and used during it. */
function resources(start: Side, end: Side, used: string[]): string[] {
  const a = countOf(start.handKnown); const u = countOf(used); const e = countOf(end.handKnown);
  const out: string[] = [];
  for (const n of new Set([...Object.keys(a), ...Object.keys(u), ...Object.keys(e)])) {
    const c = Math.max(a[n] ?? 0, (u[n] ?? 0) + (e[n] ?? 0));
    for (let i = 0; i < c; i++) out.push(n);
  }
  return out;
}

function reasonFor(best: Terms, actual: Terms, threat: ReturnType<typeof expectedLoss>): string {
  const diffs = (Object.keys(best) as (keyof Terms)[]).map(t => [t, best[t] - actual[t]] as const).sort((x, y) => y[1] - x[1]);
  const [top, v] = diffs[0];
  if (v <= 0) return 'Your turn matches or beats the engine on every count.';
  switch (top) {
    case 'prizes': return 'It takes more Prize cards this turn.';
    case 'win': return 'It wins the game on the spot.';
    case 'exposure': return threat.by ? `It leaves you less open. As you played it, ${threat.by} can hit ${threat.victim} for about ${threat.dmg} next turn.` : 'It leaves you less open to a KO next turn.';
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
    const isAttack = pokemon(e.card)?.at.some(a => a.n === e.attack);
    return `Engine can't simulate ${e.card}'s ${e.attack}${isAttack ? ' (an attack with no damage)' : ''}.`;
  }
  if (e.kind === 'playTrainer' && !e.sub && e.card) {
    const t = trainer(e.card);
    if (!t) return `${e.card} isn't in the card database, so the engine doesn't know what it does.`;
    if (isGust(e.card) || isSwitch(e.card) || e.card === 'Rare Candy') return null;
    if (/attach|move|damage counter|devolve|heal/i.test(t.t)) return `Engine can't simulate ${e.card}.`;
  }
  return null;
}

export function reviewGame(parsed: ParsedLog, snaps: Snapshot[], k: Knowledge, user: string, opp: string): TurnReview[] {
  const evs = parsed.events;
  const out: TurnReview[] = [];
  const headers = evs.filter(e => e.kind === 'turn');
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
    let lastTop: LogEvent | undefined;
    for (const e of evs.slice(startEvent + 1, endEvent + 1)) {
      if (!e.sub) lastTop = e;
      if (e.player !== user) continue;
      if (['playToSpot', 'playTrainer', 'evolve', 'playStadium', 'drawToBench'].includes(e.kind) && e.card) used.push(e.card);
      if (e.kind === 'drawManyToBench') used.push(...(e.cards ?? []));
      if (e.kind === 'attach' && e.card && (!e.sub || lastTop?.kind === 'ability')) used.push(e.card);
      const n = unmodeled(e);
      if (n && !notes.includes(n)) notes.push(n);
    }
    const res = resources(start.sides[user], end.sides[user], used);
    const first = h.seq === 1;
    const ctx: EvalCtx = { k, pGust: gustOdds(end.sides[opp]) };
    const cands = generate({ start, user, opp, res, k, seq: h.seq, ownTurn: h.count ?? 1, canAttack: !first, canSupporter: !first });

    const prizesTaken = start.sides[user].prizesLeft - end.sides[user].prizesLeft;
    const actual = evalBoard({ me: cloneSide(end.sides[user]), opp: cloneSide(end.sides[opp]), prizesTaken }, ctx);

    let best: { c?: Candidate; e: ReturnType<typeof evalBoard> } = { e: actual };
    for (const c of cands) {
      const e = evalBoard(c.board, ctx);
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
    if (notes.some(n => /simulate|database/.test(n)) && label === 'Mistake' && !wins) label = 'Inaccuracy';
    const tgt = best.c?.hl.target;
    if (tgt && hpEstimate(k, tgt).known === 'guess') notes.push(`${tgt}'s HP is a guess (~${hpEstimate(k, tgt).hp}); it isn't in the card database.`);
    const engineBetter = !!best.c && gap > 15;
    out.push({
      turn: h.count ?? 0, seq: h.seq, startEvent: h.idx, endEvent, label, gap: Math.round(gap),
      accuracy: Math.round(100 * Math.exp(-gap / 250)),
      engineScore: Math.round(best.e.total), actualScore: Math.round(actual.total),
      engineTerms: best.e.terms, actualTerms: actual.terms,
      plan: best.c ? (best.c.plan.length ? best.c.plan : [{ text: 'Pass' }]) : [{ text: 'Your line' }],
      highlight: best.c?.hl ?? {},
      reason: engineBetter ? reasonFor(best.e.terms, actual.terms, actual.threat) : 'Your turn matches or beats the engine on every count.',
      notes, engineBetter,
    });
  });
  return out;
}
