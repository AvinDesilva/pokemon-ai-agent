// How realistic are simulated games? Compares the shape of real games (the fullbench dataset,
// docs/fullbench-dataset.md) with simulated games between the same decks: how games end, how long they last, when the
// first Knock Out comes, and how often the first player wins. Big gaps mean the agents (or the rules) play unlike people.
//
//   npx tsx scripts/sim-realism.ts <prepared dir>/games.jsonl [--games 40] [--agent scripted|heuristic|random]
//
// Only games where both decks map to the simulator's DECKS are compared pairing by pairing; all real games give the
// overall baseline. Turns are game half-turns in both (1 = the first player's first turn).
import fs from 'node:fs';
import { DECKS, heuristicAgent, newGame, randomAgent, scriptedAgent, step, type GameState } from '../src/sim/index';

interface Row {
  status: string; playerSimDeck: string | null; opponentSimDeck: string | null; winner: 'player' | 'opponent';
  firstPlayer: 'player' | 'opponent'; ending: string; turns: number; firstKo?: { turn: number } | null;
}
interface Shape { n: number; endings: Record<string, number>; turns: number[]; firstKo: number[]; firstWins: number }

const arg = (name: string, d: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const file = process.argv[2];
if (!file || !fs.existsSync(file)) throw new Error('Usage: npx tsx scripts/sim-realism.ts <games.jsonl> [--games 40] [--agent scripted|heuristic|random]');
const perPair = Number(arg('games', '40'));
const make = { random: randomAgent, scripted: scriptedAgent, heuristic: heuristicAgent }[arg('agent', 'scripted')] ?? scriptedAgent;

const rows: Row[] = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map(l => JSON.parse(l)).filter((r: Row) => r.status === 'ok');
const blank = (): Shape => ({ n: 0, endings: {}, turns: [], firstKo: [], firstWins: 0 });
const add = (sh: Shape, ending: string, turns: number, firstKo: number | null, firstWon: boolean) => {
  sh.n++;
  sh.endings[ending] = (sh.endings[ending] ?? 0) + 1;
  sh.turns.push(turns);
  if (firstKo !== null) sh.firstKo.push(firstKo);
  if (firstWon) sh.firstWins++;
};

const realAll = blank();
const realPaired = blank();
const pairs = new Map<string, number>();
for (const r of rows) {
  const args = [r.ending, r.turns, r.firstKo?.turn ?? null, r.winner === r.firstPlayer] as const;
  add(realAll, ...args);
  if (r.playerSimDeck && r.opponentSimDeck) {
    add(realPaired, ...args);
    const key = [r.playerSimDeck, r.opponentSimDeck].sort().join(' v ');
    pairs.set(key, (pairs.get(key) ?? 0) + 1);
  }
}

/** The simulator's ending names, in the dataset's words. */
const endingOf = (s: GameState) => {
  const r = s.reason ?? '';
  if (/Prize/.test(r)) return 'prizes';
  if (/no Pokémon/.test(r)) return 'board';
  if (/no card to draw/.test(r)) return 'deckout';
  if (/turn limit/.test(r)) return 'timeout';
  return r;
};

// Simulate each real pairing as often as it appears (times perPair / its share), so the mix of matchups matches.
const sim = blank();
let seed = 1;
const total = [...pairs.values()].reduce((a, b) => a + b, 0);
for (const [key, count] of pairs) {
  const [a, b] = key.split(' v ');
  const games = Math.max(1, Math.round((perPair * pairs.size * count) / total));
  for (let g = 0; g < games; g++, seed++) {
    const s = newGame({ deckA: DECKS[a], deckB: DECKS[b], seed });
    const ag = [make(seed * 2), make(seed * 2 + 1)];
    let firstKo: number | null = null;
    while (s.result === null) {
      step(s, ag[s.pending!.player](s, s.pending!));
      if (firstKo === null && (s.p[0].koTurn >= 0 || s.p[1].koTurn >= 0)) firstKo = Math.max(s.p[0].koTurn, s.p[1].koTurn);
    }
    const firstWon = s.result === (s.first === 0 ? 1 : 0);
    add(sim, endingOf(s), s.turn, firstKo, firstWon);
  }
}

const median = (a: number[]) => { const b = [...a].sort((x, y) => x - y); return b.length ? b[Math.floor(b.length / 2)] : NaN; };
const pct = (x: number, n: number) => `${Math.round((100 * x) / Math.max(1, n))}%`;
const ENDINGS = ['prizes', 'board', 'conceded', 'deckout', 'timeout'];
const line = (name: string, sh: Shape) =>
  `| ${name} | ${sh.n} | ${ENDINGS.map(e => pct(sh.endings[e] ?? 0, sh.n)).join(' | ')} | ${median(sh.turns)} | ${median(sh.firstKo)} | ${pct(sh.firstKo.length, sh.n)} | ${pct(sh.firstWins, sh.n)} |`;

console.log(`Real pairings with both decks simulated: ${[...pairs].sort((x, y) => y[1] - x[1]).map(([k, n]) => `${k} ${n}`).join(', ')}\n`);
console.log(`| games | n | prizes | no Pokémon | conceded | deck-out | timeout | median turns | median first KO turn | had a KO | first player won |`);
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
console.log(line('real, all', realAll));
console.log(line('real, simulated pairings', realPaired));
console.log(line(`simulated (${arg('agent', 'scripted')} agents)`, sim));
