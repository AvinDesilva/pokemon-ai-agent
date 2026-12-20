// What the engine's turn planner costs on simulator boards (docs/simulator.md, "Planner-guided bot"): plays heuristic-bot
// games and, at the start of each turn, converts the board (src/sim/toEngine.ts) and runs planTurn on it. Reports the
// time per planned turn and how often the planner throws.
//
//   npx tsx scripts/planner-bench.ts [--games 10] [--a kangaskhanOgerpon] [--b dragapult] [--seed 1] [--top 12]
import { withCardIds } from '../src/engine/cards';
import { planTurn } from '../src/engine/policy';
import { heuristicAgent, type Agent } from '../src/sim/agents';
import { DECKS, newGame, step } from '../src/sim/index';
import { ME, THEM, ownCards, simCardIds, simKnowledge, toSnapshot } from '../src/sim/toEngine';
import type { GameState, PlayerId } from '../src/sim/types';

const arg = (name: string, d: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const games = Number(arg('games', '10'));
const seed0 = Number(arg('seed', '1'));
const top = Number(arg('top', '12'));
const [nameA, nameB] = [arg('a', 'kangaskhanOgerpon'), arg('b', 'dragapult')];

const times: number[] = [];
const lines: number[] = [];
let errors = 0, firstError = '';
const plan = (s: GameState, p: PlayerId) => {
  const ids = simCardIds(s);
  const t0 = performance.now();
  try {
    const own = ownCards(s, p);
    const r = withCardIds(ids, () => planTurn({
      start: toSnapshot(s, p), user: ME, opp: THEM, k: simKnowledge(s), hand: own.hand, pool: own.pool,
      ownTurn: p === s.first ? Math.ceil(s.turn / 2) : Math.floor(s.turn / 2), top,
    }));
    if (r) lines.push(r.lines);
  } catch (e) {
    errors++;
    firstError ||= String((e as Error).stack ?? e).split('\n').slice(0, 4).join(' | ');
  }
  times.push(performance.now() - t0);
};

for (let g = 0; g < games; g++) {
  const seed = seed0 + g;
  const s = newGame({ deckA: DECKS[nameA], deckB: DECKS[nameB], seed });
  const agents: Agent[] = [heuristicAgent(seed * 2 + 1), heuristicAgent(seed * 2 + 2)];
  let lastTurn = -1;
  while (s.result === null && s.pending) {
    const c = s.pending;
    if (c.kind === 'main' && s.turn !== lastTurn) { lastTurn = s.turn; plan(s, c.player); }
    step(s, agents[c.player](s, c));
  }
}
const sorted = [...times].sort((a, b) => a - b);
const q = (f: number) => sorted[Math.min(sorted.length - 1, Math.floor(f * sorted.length))];
const mean = times.reduce((a, b) => a + b, 0) / times.length;
console.log(`${nameA} v ${nameB}, ${games} games, ${times.length} planned turns (shortlist ${top})`);
console.log(`ms per turn: mean ${mean.toFixed(0)}, median ${q(0.5).toFixed(0)}, p90 ${q(0.9).toFixed(0)}, max ${q(1).toFixed(0)}`);
console.log(`lines generated per turn: mean ${(lines.reduce((a, b) => a + b, 0) / Math.max(1, lines.length)).toFixed(0)}, max ${Math.max(0, ...lines)}`);
console.log(`errors: ${errors}${firstError ? ` (first: ${firstError})` : ''}`);
