// Writes src/engine/evolution-counts.json: for each evolution, the average copies in a deck that plays the Pokémon it
// evolves from. The engine reads it for the odds that an opponent evolves next turn into a card they haven't shown
// (replyEvolutions in src/engine/policy.ts). The lists are the simulator's one per
// archetype: the decks its bots play (src/sim/decks.ts) and the replay-only ones (src/sim/replay-decks.json, each with its
// source). Each is weighted by the sides that played it in the fullbench training split.
//
//   npx tsx scripts/evolution-counts.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { cardByKey, pokemon } from '../src/engine/cards';
import { DECKS } from '../src/sim/decks';

const root = new URL('..', import.meta.url);
const decks = Object.values(JSON.parse(readFileSync(new URL('src/sim/replay-decks.json', root), 'utf8')) as Record<string, { list?: string[]; games?: number }>);
/** Sides per bot deck in the training split, engine regression games left out (names as fullbench-prep.ts simDeck maps
 *  them; counted 2026-12-26), less the few a replay-only list stands for. */
const BOT_SIDES: Record<string, number> = { dragapult: 434, zoroark: 233, festival: 90, kangaskhanRayquaza: 219, alakazam: 101, excadrill: 195, kangaskhanOgerpon: 129 };
decks.push(...Object.entries(DECKS).map(([key, list]) => ({ list, games: BOT_SIDES[key] })));
const lists = decks.filter(d => d.list?.length).map(d => {
  const n: Record<string, number> = {};
  for (const key of d.list!) { const name = cardByKey(key)?.n; if (name) n[name] = (n[name] ?? 0) + 1; }
  return { n, games: Math.max(1, d.games ?? 1) };
});
const evolutions = [...new Set(lists.flatMap(l => Object.keys(l.n)))].filter(name => pokemon(name)?.ef).sort();
const out = Object.fromEntries(evolutions.map(evo => {
  const from = pokemon(evo)!.ef!;
  const having = lists.filter(l => l.n[from]);
  const games = having.reduce((x, l) => x + l.games, 0);
  return [evo, games ? +(having.reduce((x, l) => x + l.games * (l.n[evo] ?? 0), 0) / games).toFixed(1) : 0];
}).filter(([, n]) => +n > 0));
writeFileSync(new URL('src/engine/evolution-counts.json', root), `${JSON.stringify(out, null, 1)}\n`);
console.log(`${Object.keys(out).length} evolutions from ${lists.length} lists`);
