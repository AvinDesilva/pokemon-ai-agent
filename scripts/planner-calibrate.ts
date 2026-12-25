// Calibration with a stronger bot for some decks (docs/simulator.md, "The gate", "Planner-guided bot" and "Search bot"): the
// meta decks play a round robin, each deck piloted by the bot named for it, and the bots are checked against Regionals
// matches and real players' pace (src/sim/gate.ts). Prints the gate's verdict, each matchup's gap with its noise, the deck
// to fix next, and, for context, the check against our own real games (REAL_RECORDS).
//
//   npx tsx scripts/planner-calibrate.ts [--bot planner|search] [--games 200] [--planner none|all|kangaskhanOgerpon,...]
//       [--worlds 8] [--moves 12] [--splits 12] [--top 12] [--pairs dragapult-excadrill,...] [--seed 1] [--jobs 4] [--records records.json]
//       [--md out.md] [--json run.json] [--before earlier-run.json]
//   npx tsx scripts/planner-calibrate.ts --merge run1.json,run2.json [--before ...] [--md out.md] [--json all.json]
//
// --bot: plannerAgent (the review engine's best line; --top is its look-ahead width) or searchAgent (plays moves out on sampled
// copies; --worlds a move, --moves tried a decision and --splits of an attack's damage counters, 1 for the heuristic
// bot's own). --planner: the decks that bot pilots (none unless named); every other deck gets heuristicAgent. --pairs: only these pairs (no
// verdict then). --json saves the run, and --before compares with one saved earlier: whether a change may go ahead.
// --merge plays nothing: it joins runs of the same bots on different seeds and reports on them together. --before takes a list too.
// .github/workflows/bot-check.yml splits a check over machines this way.
// The verdict needs the heuristic bot for every deck (no --planner), --games 400 and a fresh --seed, at least 10,000 from any used to make the change: nearby seeds
// replay mostly the same games. To compare two versions of the bots, use the same seed for both, since seeds don't depend on
// the bots. --records: a JSON file of REAL_RECORDS' shape for the context tables, where pairs with fewer than 5 real games
// are checked only in the pooled line.
import { spawn } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { heuristicAgent, type Agent } from '../src/sim/agents';
import { REAL_RECORDS, botRate, realTarget } from '../src/sim/compare';
import { botsOf, gateReport, joinRuns, type Run } from '../src/sim/gate';
import { DECKS, newGame, step } from '../src/sim/index';
import { PaceGame, addPace, noPace, type PaceCount } from '../src/sim/pace';
import { plannerAgent, type PlannerStats } from '../src/sim/plannerAgent';
import { searchAgent, type SearchStats } from '../src/sim/searchAgent';

const arg = (name: string, d: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
// A mistyped option would otherwise be ignored, and hours of games played with the wrong bots.
const OPTIONS = ['bot', 'games', 'planner', 'worlds', 'moves', 'splits', 'top', 'pairs', 'seed', 'jobs', 'records', 'md', 'json', 'before', 'merge', 'worker'];
for (let i = 2; i < process.argv.length; i += 2) {
  if (!OPTIONS.some(o => `--${o}` === process.argv[i])) throw new Error(`Unknown option ${process.argv[i]}`);
  if (process.argv[i + 1] === undefined || process.argv[i + 1].startsWith('--')) throw new Error(`${process.argv[i]} needs a value`);
}
const games = Number(arg('games', '200'));
const seed0 = Number(arg('seed', '1'));
const top = Number(arg('top', '12'));
const plannerArg = arg('planner', 'none');
const bot = arg('bot', 'planner');
const worlds = Number(arg('worlds', '8'));
const maxMoves = Number(arg('moves', '12'));
const maxSplits = Number(arg('splits', '12'));
const only = arg('pairs', '');
const names = Object.keys(DECKS);
const planned = new Set(plannerArg === 'all' ? names : plannerArg === 'none' ? [] : plannerArg.split(','));
for (const d of planned) if (!DECKS[d]) throw new Error(`--planner: no deck called ${d}`);
if (process.argv.includes('--bot') && !process.argv.includes('--planner')) throw new Error('--bot needs --planner: the decks it plays');
for (const x of only ? only.split(',') : []) if (!names.some(a => names.some(b => a !== b && x === `${a}-${b}`))) throw new Error(`--pairs: no matchup called ${x}`);
if (bot !== 'planner' && bot !== 'search') throw new Error(`--bot: planner or search, not ${bot}`);
for (const [k, v] of Object.entries({ jobs: Number(arg('jobs', '4')), games, seed: seed0, top, worlds, moves: maxMoves, splits: maxSplits })) if (!Number.isInteger(v) || (v < 1 && (k === 'jobs' || k === 'games'))) throw new Error(`--${k} needs a whole number`);
const records: typeof REAL_RECORDS = process.argv.includes('--records') ? JSON.parse(readFileSync(arg('records', ''), 'utf8')) : REAL_RECORDS;
const MIN_PAIR = 5;

interface PairOut { a: string; b: string; score: number; games: number; stats: PlannerStats; pace: [PaceCount, PaceCount]; sec: number }

/** One pair, `games` games, seats alternating; the same seeds whatever the bots (calibrate's seeding in compare.ts). */
function playPair(i: number, j: number, g0 = 0, g1 = games): PairOut {
  const [a, b] = [names[i], names[j]];
  const stats: PlannerStats = { plans: 0, ms: 0, errors: 0, steered: 0 };
  const ss: SearchStats = { decisions: 0, playouts: 0, ms: 0, changed: 0 };
  const guided = (seed: number) => (bot === 'search' ? searchAgent(seed, { worlds, maxMoves, maxSplits, stats: ss }) : plannerAgent(seed, { top, stats }));
  const make = (deck: string, seed: number): Agent => (planned.has(deck) ? guided(seed) : heuristicAgent(seed));
  const t0 = performance.now();
  let score = 0;
  const pace: [PaceCount, PaceCount] = [noPace(), noPace()]; // a's, then b's
  for (let g = g0; g < g1; g++) {
    const seat = g % 2;
    const seed = seed0 + 7_000_003 + i * 1_009 + j * 101 + g;
    const s = newGame({ deckA: seat === 0 ? DECKS[a] : DECKS[b], deckB: seat === 0 ? DECKS[b] : DECKS[a], seed });
    const agents = [make(seat === 0 ? a : b, seed * 2 + 1), make(seat === 0 ? b : a, seed * 2 + 2)];
    const watch = new PaceGame(seat === 0 ? a : b, seat === 0 ? b : a);
    let n = 0;
    while (s.result === null && s.pending) {
      if (++n > 50_000) throw new Error('Too many decisions in one game');
      const picks = agents[s.pending.player](s, s.pending);
      watch.before(s, picks);
      step(s, picks);
    }
    const r = s.result ?? 0.5;
    score += seat === 0 ? r : 1 - r;
    watch.counts(s).forEach((c, k) => addPace(pace[seat === 0 ? k : 1 - k], c));
  }
  if (bot === 'search') Object.assign(stats, { plans: ss.decisions, ms: ss.ms, steered: ss.changed });
  return { a, b, score, games: g1 - g0, stats, pace, sec: (performance.now() - t0) / 1000 };
}

const readRuns = (files: string) => joinRuns(files.split(',').map(f => JSON.parse(readFileSync(f, 'utf8')) as Run));
const before = arg('before', '') ? readRuns(arg('before', '')) : undefined;
/** Prints the report and saves what --md and --json ask for. */
function save(out: string[], run: Run) {
  const md = out.join('\n');
  console.log(md);
  if (arg('md', '')) writeFileSync(arg('md', ''), md + '\n');
  if (arg('json', '')) writeFileSync(arg('json', ''), JSON.stringify(run) + '\n');
}

const workerPairs = arg('worker', ''), merge = arg('merge', '');
if (merge) {
  const run = readRuns(merge);
  save([`Bots: ${run.bots}; ${run.games} games a matchup, joined from ${merge.split(',').length} runs.`, '', ...gateReport(run, names, d => d, before)], run);
} else if (workerPairs) {
  const out = workerPairs.split(';').map(x => { const [i, j, g0, g1] = x.split(',').map(Number); return playPair(i, j, g0, g1); });
  process.stdout.write(JSON.stringify(out));
} else {
  const pairs: [number, number][] = [];
  for (let i = 0; i < names.length; i++) for (let j = i + 1; j < names.length; j++) {
    if (!only || only.split(',').some(x => x === `${names[i]}-${names[j]}` || x === `${names[j]}-${names[i]}`)) pairs.push([i, j]);
  }
  // Planned pairs first (the slow ones), dealt round the jobs.
  pairs.sort((x, y) => +[y[0], y[1]].some(k => planned.has(names[k])) - +[x[0], x[1]].some(k => planned.has(names[k])));
  const jobs = Number(arg('jobs', '4'));
  // Planned pairs are split over the jobs by game range, so they spread over every core.
  const chunks: number[][] = pairs.flatMap(([i, j]) => {
    const n = [i, j].some(k => planned.has(names[k])) ? jobs : 1;
    return Array.from({ length: n }, (_, k) => [i, j, Math.floor((k * games) / n), Math.floor(((k + 1) * games) / n)]).filter(x => x[3] > x[2]);
  });
  const parts: number[][][] = Array.from({ length: jobs }, () => []);
  chunks.forEach((p, k) => parts[k % jobs].push(p));
  const passOn = process.argv.slice(2).filter((_, k, a) => !['--jobs', '--md', '--json', '--before'].includes(a[k]) && !['--jobs', '--md', '--json', '--before'].includes(a[k - 1]));
  const t0 = performance.now();
  const results = (await Promise.all(parts.filter(x => x.length).map(part => new Promise<PairOut[]>((res, rej) => {
    const ch = spawn('npx', ['tsx', process.argv[1], ...passOn, '--worker', part.map(p => p.join(',')).join(';')], { stdio: ['ignore', 'pipe', 'inherit'] });
    let buf = '';
    ch.stdout.on('data', d => { buf += d; });
    ch.on('close', code => (code === 0 ? res(JSON.parse(buf)) : rej(new Error(`worker exited ${code}`))));
  })))).flat();
  const vs: Record<string, Record<string, number>> = Object.fromEntries(names.map(n => [n, {}]));
  const sum: Record<string, [number, number]> = {};
  for (const r of results) { const k = `${r.a}|${r.b}`; sum[k] ??= [0, 0]; sum[k][0] += r.score; sum[k][1] += r.games; }
  const stats: PlannerStats = { plans: 0, ms: 0, errors: 0, steered: 0 };
  for (const r of results) {
    const [sc, n] = sum[`${r.a}|${r.b}`];
    vs[r.a][r.b] = sc / n;
    vs[r.b][r.a] = 1 - sc / n;
    for (const k of Object.keys(stats) as (keyof PlannerStats)[]) stats[k] += r.stats[k];
  }
  const pace: Record<string, PaceCount> = Object.fromEntries(names.map(n => [n, noPace()]));
  for (const r of results) { addPace(pace[r.a], r.pace[0]); addPace(pace[r.b], r.pace[1]); }
  const p = (x: number) => `${Math.round(x * 100)}%`;
  const out: string[] = [`Bots: ${bot === 'search' ? `search (${worlds} worlds a move)` : 'planner-guided'} for ${planned.size ? [...planned].join(', ') : 'no deck'}, heuristic for the rest; ${games} games a pair, seed ${seed0}.`, ''];
  const tag = (d: string) => (planned.has(d) ? `${d}*` : d);
  pairs.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
  const run: Run = { games, vs, pace, bots: botsOf(bot, planned) };
  out.push(...gateReport(run, names, tag, before));
  out.push('', 'For context, our own real games (not part of the gate):', '', '| Pair | Bots | Real | Games | Margin | Check |', '|---|---|---|---|---|---|');
  let misses = 0, checked = 0;
  for (const [i, j] of pairs) {
    const [a, b] = [names[i], names[j]];
    const rec = records[a]?.[b];
    if (vs[a][b] === undefined) continue;
    if (!rec || rec[1] < MIN_PAIR) continue;
    const real = rec[0] / rec[1];
    const gap = Math.max(0.1, 1.96 * Math.sqrt(Math.max(real * (1 - real), 0.25 / rec[1]) / rec[1]));
    const miss = Math.abs(vs[a][b] - real) > gap;
    checked++; if (miss) misses++;
    out.push(`| ${tag(a)} v ${tag(b)} | ${p(vs[a][b])} | ${p(real)} | ${rec[1]} | ±${Math.round(gap * 100)} | ${miss ? 'miss' : 'ok'} |`);
  }
  out.push('', `${misses} of ${checked} pairs miss.`, '', '| Deck | Bots | Real | Games | Check |', '|---|---|---|---|---|');
  for (const d of names) {
    const old = Object.assign({}, REAL_RECORDS);
    Object.assign(REAL_RECORDS, records);
    const t = realTarget(d, names), bot = botRate(d, names, vs);
    for (const k of Object.keys(REAL_RECORDS)) delete REAL_RECORDS[k];
    Object.assign(REAL_RECORDS, old);
    out.push(`| ${d}${planned.has(d) ? '*' : ''} | ${p(bot)} | ${p(t.rate)} | ${t.games} | ${Math.abs(bot - t.rate) > t.gap ? 'miss' : 'ok'} |`);
  }
  out.push('', `${bot === 'search' ? 'Search: decisions' : 'Planner: plans'} ${stats.plans}, ${(stats.ms / Math.max(1, stats.plans)).toFixed(0)} ms each, ${stats.errors} errors, ${stats.steered} choices changed. ${((performance.now() - t0) / 1000).toFixed(0)} s on ${jobs} jobs.`);
  save(out, run);
}
