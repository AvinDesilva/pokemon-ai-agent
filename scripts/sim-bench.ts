// Plays simulator games between two agents and reports results and speed (docs/simulator.md):
//
//   npx tsx scripts/sim-bench.ts [--games 200] [--agent scripted|random] [--seed 1] [--a dragapult] [--b zoroark]
//
// Deck names are the keys of DECKS in src/sim/decks.ts.
import { DECKS, playGame, randomAgent, scriptedAgent, unsupported } from '../src/sim/index';

const arg = (name: string, d: string) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : d; };
const games = Number(arg('games', '200'));
const kind = arg('agent', 'scripted');
const seed0 = Number(arg('seed', '1'));
const make = kind === 'random' ? randomAgent : scriptedAgent;
const [nameA, nameB] = [arg('a', 'dragapult'), arg('b', 'zoroark')];
const [deckA, deckB] = [DECKS[nameA], DECKS[nameB]];
if (!deckA || !deckB) throw new Error(`Decks: ${Object.keys(DECKS).join(', ')}`);

const gaps = unsupported([...deckA, ...deckB]);
if (gaps.length) console.log(`Not simulated: ${gaps.join('; ')}`);

let wins = 0, draws = 0, decisions = 0, turns = 0;
const reasons: Record<string, number> = {};
const t0 = performance.now();
for (let g = 0; g < games; g++) {
  const seed = seed0 + g;
  const s = playGame({ deckA, deckB, seed }, [make(seed * 2 + 1), make(seed * 2 + 2)]);
  if (s.result === 1) wins++; else if (s.result === 0.5) draws++;
  decisions += s.decisions;
  turns += s.turn;
  reasons[s.reason ?? '?'] = (reasons[s.reason ?? '?'] ?? 0) + 1;
}
const sec = (performance.now() - t0) / 1000;
console.log(`${games} games, ${kind} agents: ${nameA} won ${wins}, ${nameB} won ${games - wins - draws}, ${draws} draws`);
console.log(`Endings: ${JSON.stringify(reasons)}`);
console.log(`${(turns / games).toFixed(1)} turns and ${(decisions / games).toFixed(0)} decisions a game`);
console.log(`${sec.toFixed(2)} s: ${(games / sec).toFixed(0)} games/s, ${(decisions / sec).toFixed(0)} decisions/s on one core`);
