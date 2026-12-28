// The gate (src/sim/gate.ts) and the pace it checks (src/sim/pace.ts).
import { describe, expect, it } from 'vitest';
import { cardByKey } from '../../engine/cards';
import { ONLINE_RECORDS, regionalTarget } from '../compare';
import { GATE_BOTS, botsOf, compareRuns, discoveries, fixOrder, gate, gateReport, joinRuns, luck, pairGaps, type Rates, type Run } from '../gate';
import { DECKS, heuristicAgent, newGame, step } from '../index';
import { PACE_ATTACKERS, PACE_MARKS, PaceGame, PaceSide, REAL_PACE, paysFor } from '../pace';

const names = Object.keys(DECKS);
/** Bots that match Regionals exactly, but for the matchups in `off` (the first deck's extra win rate). */
function run(off: Record<string, number> = {}, games = 400): Run {
  const vs: Rates = Object.fromEntries(names.map(n => [n, {}]));
  for (const a of names) for (const b of names) if (a !== b) vs[a][b] = regionalTarget(a, b)!.rate + (off[`${a}|${b}`] ?? 0) - (off[`${b}|${a}`] ?? 0);
  return { games, vs, pace: structuredClone(REAL_PACE), bots: GATE_BOTS };
}
const find = (r: Run, a: string, b: string) => pairGaps(r, names).find(g => g.a === a && g.b === b)!;

describe('noise', () => {
  it('gives the chance of a gap from luck alone', () => {
    expect(luck(0)).toBeCloseTo(1, 5);
    expect(luck(1.96)).toBeCloseTo(0.05, 3);
    expect(luck(-2.576)).toBeCloseTo(0.01, 3);
  });

  it('is stricter about one gap when it looks at many', () => {
    expect(discoveries([0.04])).toEqual([true]);
    expect(discoveries([0.04, ...Array<number>(20).fill(0.5)])[0]).toBe(false);
    // Benjamini-Hochberg: every chance up to the last one under its line passes, even one over its own.
    expect(discoveries([0.06, 0.065, 0.9], 0.1)).toEqual([true, true, false]);
  });

  it('counts the luck on both sides, so more bot games narrow it only down to the real side', () => {
    const [few, gate400, many] = [100, 400, 1_000_000].map(n => find(run({}, n), 'dragapult', 'excadrill').noise);
    // 100 bot games give about ±10 points at 50%, 382 matches about ±3.4 on the single-game rate.
    expect(few).toBeCloseTo(0.103, 2);
    expect(gate400).toBeLessThan(few);
    expect(many).toBeCloseTo(0.034, 2);
  });

  it('takes the noise off a gap, and off nothing when luck can explain it', () => {
    const g = find(run({ 'dragapult|zoroark': 0.25 }), 'dragapult', 'zoroark');
    expect(g.gap).toBeCloseTo(0.25);
    expect(g.left).toBeCloseTo(0.25 - g.noise);
    expect(g).toMatchObject({ clears: true, fix: true });
    expect(find(run({ 'dragapult|zoroark': 0.03 }), 'dragapult', 'zoroark')).toMatchObject({ left: 0, clears: false, fix: false });
  });

  it("doesn't chase a gap under 5 points, however sure it is", () => {
    const g = find(run({ 'dragapult|kangaskhanOgerpon': 0.045 }, 1_000_000), 'dragapult', 'kangaskhanOgerpon');
    expect(g).toMatchObject({ clears: true, fix: false });
  });

  it('fixes the deck with the most gap left over its matchups', () => {
    const order = fixOrder(pairGaps(run({ 'excadrill|dragapult': 0.2, 'excadrill|zoroark': -0.2 }), names));
    expect(order[0]).toMatchObject({ deck: 'excadrill', pairs: 2 });
    expect(order.map(d => d.deck).sort()).toEqual(['dragapult', 'excadrill', 'zoroark']);
    expect(fixOrder(pairGaps(run(), names))).toEqual([]);
  });
});

describe('gate', () => {
  it('passes bots that match Regionals and real pace', () => expect(gate(run(), names)).toEqual({ pass: true, why: [] }));

  it('gives no verdict on a run that cannot decide', () => {
    expect(gate(run({}, 100), names).pass).toBeNull();
    expect(gate({ ...run(), pace: undefined }, names).pass).toBeNull();
    expect(gate({ ...run(), bots: botsOf('search', ['excadrill']) }, names).why).toEqual([expect.stringContaining('search for excadrill')]);
    const some = run();
    delete some.vs.dragapult.zoroark;
    expect(gate(some, names).pass).toBeNull();
  });

  it('fails a matchup more than 5 points off after noise, though every deck is near its rate', () => {
    const v = gate(run({ 'dragapult|zoroark': 0.2 }), names);
    expect(v.pass).toBe(false);
    expect(v.why).toEqual([expect.stringContaining('dragapult v zoroark')]);
  });

  it('fails a deck more than 10 points off overall, though no matchup is off by much after noise', () => {
    // Just over 10 points in every matchup is about 5 after the noise at 400 games, so look at what the deck line says.
    const r = run(Object.fromEntries(names.filter(n => n !== 'dragapult').map(n => [`dragapult|${n}`, 0.102])));
    expect(pairGaps(r, names).every(g => g.left <= 0.05)).toBe(true);
    expect(gate(r, names).why).toEqual(['dragapult wins 10 points above Regionals overall']);
  });

  it('fails a deck that wins as often as real players but gets going later', () => {
    const r = run();
    r.pace!.zoroark.ready = 0.54 * r.pace!.zoroark.sides;
    expect(gate(r, names).why).toEqual([expect.stringMatching(/zoroark's pace \(attacker ready\)/)]);
  });
});

describe('before and after a change', () => {
  const start = { 'dragapult|zoroark': 0.25, 'festival|excadrill': -0.2 };
  it('lets a change through that closes a gap, whatever noise does to the others', () => {
    const c = compareRuns(run(start), run({ ...start, 'dragapult|zoroark': 0.1, 'alakazam|excadrill': 0.06 }), names);
    expect(c).toMatchObject({ worse: [], ok: true });
    expect(c.after).toBeLessThan(c.before);
  });

  it('stops a change that opens another gap by more than noise', () => {
    const c = compareRuns(run(start), run({ 'festival|excadrill': -0.2, 'alakazam|excadrill': 0.15 }), names);
    expect(c.after).toBeLessThan(c.before);
    expect(c.worse).toEqual([expect.stringContaining('alakazam v excadrill')]);
    expect(c.ok).toBe(false);
  });

  it("stops a change that closes the win rates but slows a deck down by more than noise", () => {
    const slow = run({ 'festival|excadrill': -0.2 });
    slow.pace!.excadrill.ready = Math.round(0.6 * slow.pace!.excadrill.sides);
    const c = compareRuns(run(start), slow, names);
    expect(c.after).toBeLessThan(c.before);
    expect(c.worse).toEqual([expect.stringMatching(/excadrill's pace \(attacker ready\)/)]);
    expect(c.ok).toBe(false);
  });

  it('stops a change that leaves the total gap no smaller', () => {
    expect(compareRuns(run(start), run(start), names).ok).toBe(false);
  });

  it('says so in the report', () => {
    const md = gateReport(run(), names, d => d, run(start)).join('\n');
    expect(md).toContain('Gate passes.');
    expect(md).toContain('The change may go ahead.');
  });
});

describe('joining runs', () => {
  it('weighs each run by its games and adds up the pace', () => {
    const a = run({ 'dragapult|zoroark': 0.1 }, 100), b = run({ 'dragapult|zoroark': -0.1 }, 300), j = joinRuns([a, b]);
    expect(j.games).toBe(400);
    expect(j.vs.dragapult.zoroark).toBeCloseTo(regionalTarget('dragapult', 'zoroark')!.rate - 0.05);
    expect(j.vs.dragapult.zoroark + j.vs.zoroark.dragapult).toBeCloseTo(1);
    expect(j.pace!.zoroark.sides).toBe(2 * REAL_PACE.zoroark.sides);
    expect(a.pace!.zoroark.sides).toBe(REAL_PACE.zoroark.sides);
    expect(gate(joinRuns([run({}, 200), run({}, 200)]), names).pass).toBe(true);
  });

  it("won't join runs of different matchups", () => {
    const some = run();
    delete some.vs.dragapult.zoroark;
    expect(() => joinRuns([run(), some])).toThrow('different matchups');
    expect(() => joinRuns([run(), { ...run(), bots: botsOf('search', ['excadrill']) }])).toThrow('different bots');
  });
});

describe('pace', () => {
  it('knows every deck, and the attacks are on the cards its list plays', () => {
    for (const d of names) {
      expect(REAL_PACE[d].sides, d).toBeGreaterThan(80);
      const cards = DECKS[d].map(k => cardByKey(k)!);
      const found = Object.entries(PACE_ATTACKERS[d]).filter(([n, as]) => cards.some(c => c.s === 'P' && c.n === n && as.every(a => c.at.some(x => x.n === a))));
      expect(found.length, d).toBeGreaterThan(0);
      // An attacker the list plays must have the attacks named for it.
      for (const [n] of Object.entries(PACE_ATTACKERS[d])) if (cards.some(c => c.n === n)) expect(found.map(f => f[0]), d).toContain(n);
    }
  });

  it('pays costs with typed, Colorless and any-type Energy', () => {
    expect(paysFor('RP', ['Basic Fire Energy', 'Basic Psychic Energy'], false)).toBe(true);
    expect(paysFor('RP', ['Basic Fire Energy', 'Basic Fire Energy'], false)).toBe(false);
    expect(paysFor('RP', ['Basic Fire Energy', 'Telepathic Psychic Energy'], false)).toBe(true);
    expect(paysFor('GC', ['Prism Energy', 'Basic Fire Energy'], true)).toBe(true);
    expect(paysFor('GC', ['Prism Energy', 'Basic Fire Energy'], false)).toBe(false); // Colorless on an Evolution
    expect(paysFor('GG', ['Prism Energy', 'Basic Fire Energy'], true)).toBe(false);
  });

  it('counts marks by the end of the third turn only', () => {
    const late = new PaceSide('dragapult');
    late.turn(3);
    late.mon('Dragapult ex', ['Basic Fire Energy']);
    late.turn(4);
    late.attack('Dragapult ex', 'Phantom Dive');
    late.ko();
    expect(late.count()).toEqual({ sides: 1, ready: 0, attacked: 0, ko: 0 });
    const stall = new PaceSide('dragapult');
    stall.turn(3);
    stall.attack('Budew', 'Itchy Pollen');
    expect(stall.count().attacked).toBe(0);
    stall.attack('Dragapult ex', 'Phantom Dive');
    expect(stall.count()).toMatchObject({ ready: 1, attacked: 1 });
    const short = new PaceSide('dragapult');
    short.turn(2);
    expect(short.count().sides).toBe(0);
  });

  it('follows a simulated game', () => {
    const total = { sides: 0, ready: 0, attacked: 0, ko: 0 };
    for (let g = 0; g < 6; g++) {
      const s = newGame({ deckA: DECKS.excadrill, deckB: DECKS.festival, seed: 40_000 + g }), agents = [heuristicAgent(g), heuristicAgent(g + 50)];
      const watch = new PaceGame('excadrill', 'festival');
      while (s.result === null && s.pending) { const picks = agents[s.pending.player](s, s.pending); watch.before(s, picks); step(s, picks); }
      for (const c of watch.counts(s)) { total.sides += c.sides; for (const m of PACE_MARKS) total[m] += c[m]; }
    }
    expect(total.sides).toBeGreaterThan(6);
    expect(total.ready).toBeGreaterThanOrEqual(total.attacked);
    expect(total.attacked).toBeGreaterThan(0);
    expect(total.ko).toBeGreaterThan(0);
  });
});

describe('the online check', () => {
  // The pair needs under 100 Regionals matches: N's Zoroark v Alakazam has 87.
  const pair = 'zoroark|alakazam';
  it('counts a gap on few Regionals matches when online tournaments show it too', () => {
    const r = run({ [pair]: -0.2 });
    expect(find(r, 'zoroark', 'alakazam')).toMatchObject({ agreed: true, fix: true });
    expect(gate(r, names).why).toContainEqual(expect.stringContaining('zoroark v alakazam'));
  });

  it("leaves out one that online tournaments don't show, unless Regionals has 100 matches", () => {
    const real = ONLINE_RECORDS.zoroark.alakazam;
    try {
      // Online players at the bots' rate: 20 points under Regionals.
      const at = Math.round(1000 * (regionalTarget('zoroark', 'alakazam')!.rate - 0.2));
      ONLINE_RECORDS.zoroark.alakazam = [at, 1000 - at, 0];
      const r = run({ [pair]: -0.2 });
      expect(find(r, 'zoroark', 'alakazam')).toMatchObject({ agreed: false, clears: true, fix: false });
      expect(gate(r, names).why.join()).not.toContain('zoroark v alakazam');
      expect(gateReport(r, names).join('\n')).toMatch(/zoroark v alakazam .* not online \|/);
    } finally { ONLINE_RECORDS.zoroark.alakazam = real; }
    expect(find(run({ 'dragapult|zoroark': 0.2 }), 'dragapult', 'zoroark')).toMatchObject({ agreed: true, fix: true });
  });

  it('has online results for every matchup, near Regionals', () => {
    const gaps = pairGaps(run(), names);
    expect(gaps.every(g => g.online && g.online.games >= 100)).toBe(true);
    expect(gaps.reduce((n, g) => n + Math.abs(g.online!.rate - g.real), 0) / gaps.length).toBeLessThan(0.05);
  });
});
