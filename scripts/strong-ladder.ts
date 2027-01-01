// How much better one bot plays than another (docs/simulator.md, "Strong bot"): every pair of the simulator's decks,
// mirrors included, with each bot on each side of it, seats alternating. Since each bot gets both decks of every matchup
// equally often, two equal bots score 50% whatever the decks, so the score measures play and not deck choice.
//
//   npx tsx scripts/strong-ladder.ts --a strong --b heuristic [--rounds 1] [--seed 131000001] [--jobs 4]
//       [--decks dragapult,festival] [--options '{"confirm":16}'] [--json out.json]
//
// --a, --b: heuristic, search (searchAgent as is) or strong (strongAgent, with --options for its settings; --options-b for
// b's). A round is 98 games with all 7 decks. The same seed deals the same cards whatever the bots, so runs compare in pairs.
import { spawn } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DECKS, heuristicAgent, newGame, step, type Agent } from '../src/sim/index';
import { searchAgent } from '../src/sim/searchAgent';
import { noStrongStats, strongAgent, type StrongStats } from '../src/sim/strongAgent';

const arg = (name: string, d: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const OPTIONS = ['a', 'b', 'rounds', 'seed', 'jobs', 'decks', 'options', 'options-b', 'json', 'worker'];
for (let i = 2; i < process.argv.length; i += 2) {
  if (!OPTIONS.some(o => `--${o}` === process.argv[i])) throw new Error(`Unknown option ${process.argv[i]}`);
  if (process.argv[i + 1] === undefined) throw new Error(`${process.argv[i]} needs a value`);
}
const names = arg('decks', Object.keys(DECKS).join(',')).split(',');
for (const n of names) if (!DECKS[n]) throw new Error(`No deck called ${n}`);
const seed0 = Number(arg('seed', '1')), rounds = Number(arg('rounds', '1')), jobs = Number(arg('jobs', '4'));

interface Out { g: number; deck: string; against: string; won: number; turns: number; ms: number; stats: StrongStats }
const make = (bot: string, options: string, seed: number, stats: StrongStats): Agent => {
  if (bot === 'heuristic') return heuristicAgent(seed);
  if (bot === 'search') return searchAgent(seed);
  if (bot === 'strong') return strongAgent(seed, { ...JSON.parse(options), stats });
  throw new Error(`No bot called ${bot}`);
};
/** Every game: bot a's deck, bot b's deck, a's seat. */
const list = Array.from({ length: rounds }, (_, r) => names.flatMap((x, i) => names.flatMap((y, j) => [0, 1].map(seat => ({
  x, y, seat,
  // Swapping who plays which deck keeps the deal: the matchup, the round and the seat of the first-named deck fix it.
  seed: seed0 + r * 1_000 + Math.min(i, j) * 100 + Math.max(i, j) * 10 + (i <= j ? seat : 1 - seat),
}))))).flat();

function play(g: number): Out {
  const { x, y, seat, seed } = list[g];
  const t0 = performance.now(), stats = noStrongStats();
  const s = newGame({ deckA: DECKS[seat ? y : x], deckB: DECKS[seat ? x : y], seed });
  const a = make(arg('a', 'strong'), arg('options', '{}'), seed * 2 + 1, stats), b = make(arg('b', 'heuristic'), arg('options-b', '{}'), seed * 2 + 2, noStrongStats());
  const agents = seat ? [b, a] : [a, b];
  for (let n = 0; s.result === null && s.pending; n++) {
    if (n > 50_000) throw new Error('Too many decisions in one game');
    step(s, agents[s.pending.player](s, s.pending));
  }
  const r = s.result ?? 0.5;
  return { g, deck: x, against: y, won: seat ? 1 - r : r, turns: s.turn, ms: performance.now() - t0, stats };
}

if (arg('worker', '')) {
  const [k, n] = arg('worker', '').split('/').map(Number);
  for (let g = k; g < list.length; g += n) process.stdout.write(JSON.stringify(play(g)) + '\n');
} else {
  const out: Out[] = [];
  await Promise.all(Array.from({ length: jobs }, (_, k) => new Promise<void>((ok, no) => {
    const w = spawn('npx', ['tsx', fileURLToPath(import.meta.url), ...process.argv.slice(2), '--worker', `${k}/${jobs}`], { stdio: ['ignore', 'pipe', 'inherit'] });
    let text = '';
    w.stdout.on('data', x => {
      text += x;
      const lines = text.split('\n');
      text = lines.pop()!;
      for (const l of lines) { out.push(JSON.parse(l)); if (out.length % 49 === 0) console.error(`${out.length}/${list.length}: ${(100 * out.reduce((n, r) => n + r.won, 0) / out.length).toFixed(1)}%`); }
    });
    w.on('close', code => (code ? no(new Error(`A worker stopped with code ${code}`)) : ok()));
  })));
  const rate = (rows: Out[]) => {
    const m = rows.reduce((n, r) => n + r.won, 0) / rows.length;
    return `${(100 * m).toFixed(1)}% ±${(196 * Math.sqrt(m * (1 - m) / rows.length)).toFixed(1)}`;
  };
  console.log(`${arg('a', 'strong')} ${arg('options', '')} v ${arg('b', 'heuristic')} ${arg('options-b', '')}: ${rate(out)} over ${out.length} games, seed ${seed0}\n`);
  console.log('| Deck | Playing it | Playing against it |\n|---|---|---|');
  for (const n of names) console.log(`| ${n} | ${rate(out.filter(r => r.deck === n))} | ${rate(out.filter(r => r.against === n))} |`);
  const kinds: StrongStats['kinds'] = {};
  for (const r of out) for (const [k, v] of Object.entries(r.stats.kinds)) { const t = (kinds[k] ??= { decisions: 0, changed: 0, playouts: 0 }); t.decisions += v.decisions; t.changed += v.changed; t.playouts += v.playouts; }
  console.log(`\n${(out.reduce((n, r) => n + r.ms, 0) / out.length / 1000).toFixed(1)} s a game, ${out.reduce((n, r) => n + r.stats.failed, 0)} questions couldn't be dealt again.`);
  if (Object.keys(kinds).length) {
    console.log('\n| Question | Asked a game | Changed | Playouts each |\n|---|---|---|---|');
    for (const [k, v] of Object.entries(kinds).sort((x, y) => y[1].decisions - x[1].decisions)) console.log(`| ${k} | ${(v.decisions / out.length).toFixed(1)} | ${(100 * v.changed / v.decisions).toFixed(0)}% | ${(v.playouts / v.decisions).toFixed(0)} |`);
  }
  if (arg('json', '')) writeFileSync(arg('json', ''), JSON.stringify(out) + '\n');
}
