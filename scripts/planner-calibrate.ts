// Calibration with the planner-guided bot (docs/simulator.md, "Planner-guided bot"): the meta decks play a round robin,
// each deck piloted by the bot named for it, and each pair's bot win rate is checked against its real record
// (REAL_RECORDS in src/sim/compare.ts). Prints the per-pair check and the pooled check, as in the simulator doc.
//
//   npx tsx scripts/planner-calibrate.ts [--games 200] [--planner kangaskhanOgerpon,excadrill|all|none] [--seed 1]
//                                        [--jobs 4] [--top 12] [--records records.json] [--md out.md]
//
// --planner: the decks the planner-guided bot pilots; every other deck gets heuristicAgent. --records: a JSON file of
// REAL_RECORDS' shape to check against instead (another branch's records, before it merges). Pairs with fewer than 5
// real games are checked only in the pooled line (Avin's per-pair gate, 2026-12-19).
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { heuristicAgent, type Agent } from '../src/sim/agents';
import { REAL_RECORDS, botRate, realTarget } from '../src/sim/compare';
import { DECKS, newGame, step } from '../src/sim/index';
import { plannerAgent, type PlannerStats } from '../src/sim/plannerAgent';

const arg = (name: string, d: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const games = Number(arg('games', '200'));
const seed0 = Number(arg('seed', '1'));
const top = Number(arg('top', '12'));
const plannerArg = arg('planner', 'kangaskhanOgerpon,excadrill');
const names = Object.keys(DECKS);
const planned = new Set(plannerArg === 'all' ? names : plannerArg === 'none' ? [] : plannerArg.split(','));
const records: typeof REAL_RECORDS = process.argv.includes('--records') ? JSON.parse(readFileSync(arg('records', ''), 'utf8')) : REAL_RECORDS;
const MIN_PAIR = 5;

interface PairOut { a: string; b: string; score: number; games: number; stats: PlannerStats; sec: number }

/** One pair, `games` games, seats alternating; the same seeds whatever the bots (calibrate's seeding in compare.ts). */
function playPair(i: number, j: number): PairOut {
  const [a, b] = [names[i], names[j]];
  const stats: PlannerStats = { plans: 0, ms: 0, errors: 0, steered: 0 };
  const make = (deck: string, seed: number): Agent => (planned.has(deck) ? plannerAgent(seed, { top, stats }) : heuristicAgent(seed));
  const t0 = performance.now();
  let score = 0;
  for (let g = 0; g < games; g++) {
    const seat = g % 2;
    const seed = seed0 + 7_000_003 + i * 1_009 + j * 101 + g;
    const s = newGame({ deckA: seat === 0 ? DECKS[a] : DECKS[b], deckB: seat === 0 ? DECKS[b] : DECKS[a], seed });
    const agents = [make(seat === 0 ? a : b, seed * 2 + 1), make(seat === 0 ? b : a, seed * 2 + 2)];
    let n = 0;
    while (s.result === null && s.pending) {
      if (++n > 50_000) throw new Error('Too many decisions in one game');
      step(s, agents[s.pending.player](s, s.pending));
    }
    const r = s.result ?? 0.5;
    score += seat === 0 ? r : 1 - r;
  }
  return { a, b, score, games, stats, sec: (performance.now() - t0) / 1000 };
}

const workerPairs = arg('worker', '');
if (workerPairs) {
  const out = workerPairs.split(';').map(x => { const [i, j] = x.split(',').map(Number); return playPair(i, j); });
  process.stdout.write(JSON.stringify(out));
} else {
  const pairs: [number, number][] = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) pairs.push([i, j]);
  // Planned pairs first (the slow ones), dealt round the jobs.
  pairs.sort((x, y) => +[y[0], y[1]].some(k => planned.has(names[k])) - +[x[0], x[1]].some(k => planned.has(names[k])));
  const jobs = Number(arg('jobs', '4'));
  const parts: [number, number][][] = Array.from({ length: jobs }, () => []);
  pairs.forEach((p, k) => parts[k % jobs].push(p));
  const passOn = process.argv.slice(2).filter((_, k, a) => !['--jobs', '--md'].includes(a[k]) && !['--jobs', '--md'].includes(a[k - 1]));
  const t0 = performance.now();
  const results = (await Promise.all(parts.filter(x => x.length).map(part => new Promise<PairOut[]>((res, rej) => {
    const ch = spawn('npx', ['tsx', process.argv[1], ...passOn, '--worker', part.map(p => p.join(',')).join(';')], { stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    ch.stdout.on('data', d => { buf += d; });
    ch.on('close', code => (code === 0 ? res(JSON.parse(buf)) : rej(new Error(`worker exited ${code}`))));
  })))).flat();
  const vs: Record<string, Record<string, number>> = Object.fromEntries(names.map(n => [n, {}]));
  const stats: PlannerStats = { plans: 0, ms: 0, errors: 0, steered: 0 };
  for (const r of results) {
    vs[r.a][r.b] = r.score / r.games;
    vs[r.b][r.a] = 1 - r.score / r.games;
    for (const k of Object.keys(stats) as (keyof PlannerStats)[]) stats[k] += r.stats[k];
  }
  const p = (x: number) => `${Math.round(x * 100)}%`;
  const out: string[] = [`Bots: planner-guided for ${planned.size ? [...planned].join(', ') : 'no deck'}, heuristic for the rest; ${games} games a pair.`, ''];
  out.push('| Pair | Bots | Real | Games | Margin | Check |', '|---|---|---|---|---|---|');
  let misses = 0, checked = 0;
  for (const [i, j] of pairs.sort((x, y) => x[0] - y[0] || x[1] - y[1])) {
    const [a, b] = [names[i], names[j]];
    const rec = records[a]?.[b];
    if (!rec || rec[1] < MIN_PAIR) continue;
    const real = rec[0] / rec[1];
    const gap = Math.max(0.1, 1.96 * Math.sqrt(Math.max(real * (1 - real), 0.25 / rec[1]) / rec[1]));
    const miss = Math.abs(vs[a][b] - real) > gap;
    checked++; if (miss) misses++;
    const tag = (d: string) => (planned.has(d) ? `${d}*` : d);
    out.push(`| ${tag(a)} v ${tag(b)} | ${p(vs[a][b])} | ${p(real)} | ${rec[1]} | ±${Math.round(gap * 100)} | ${miss ? 'miss' : 'ok'} |`);
  }
  out.push('', `${misses} of ${checked} pairs miss (* planner-guided).`, '', '| Deck | Bots | Real | Games | Check |', '|---|---|---|---|---|');
  for (const d of names) {
    const old = Object.assign({}, REAL_RECORDS);
    Object.assign(REAL_RECORDS, records);
    const t = realTarget(d, names), bot = botRate(d, names, vs);
    for (const k of Object.keys(REAL_RECORDS)) delete REAL_RECORDS[k];
    Object.assign(REAL_RECORDS, old);
    out.push(`| ${d}${planned.has(d) ? '*' : ''} | ${p(bot)} | ${p(t.rate)} | ${t.games} | ${Math.abs(bot - t.rate) > t.gap ? 'miss' : 'ok'} |`);
  }
  out.push('', `Planner: ${stats.plans} plans, ${(stats.ms / Math.max(1, stats.plans)).toFixed(0)} ms each, ${stats.errors} errors, ${stats.steered} choices steered. ${((performance.now() - t0) / 1000).toFixed(0)} s on ${jobs} jobs.`);
  const md = out.join('\n');
  console.log(md);
  const mdOut = arg('md', '');
  if (mdOut) writeFileSync(mdOut, md);
}
